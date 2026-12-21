import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { test } from 'vitest';

import { createNodeSqliteDatabase } from '../src/node-sqlite-database.ts';
import { assertEquals, assertRejects } from '@floway-dev/test-utils';

const withTempDb = async (fn: (dbPath: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'node-sqlite-db-'));
  try {
    await fn(join(dir, 'test.db'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

test('batch rolls back on mid-batch failure', () => withTempDb(async path => {
  const db = createNodeSqliteDatabase(path);
  await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)').run();
  await db.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(1, 'a').run();

  await assertRejects(
    () => db.batch!([
      db.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(2, 'b'),
      // Duplicate primary key — fails after the first succeeds.
      db.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(1, 'dup'),
    ]),
  );

  const rows = await db.prepare('SELECT id FROM t ORDER BY id').all<{ id: number }>();
  // Only the pre-batch insert should remain — the in-batch INSERT(id=2) was rolled back.
  assertEquals(rows.results, [{ id: 1 }]);
}));

test('concurrent batch calls do not interleave transactions', () => withTempDb(async path => {
  // Regression: an `await` between BEGIN and COMMIT used to yield a microtask,
  // letting a second batch call's BEGIN run while the first transaction was
  // still open and trip "cannot start a transaction within a transaction".
  const db = createNodeSqliteDatabase(path);
  await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY)').run();

  await Promise.all([
    db.batch!([db.prepare('INSERT INTO t (id) VALUES (?)').bind(1)]),
    db.batch!([db.prepare('INSERT INTO t (id) VALUES (?)').bind(2)]),
  ]);

  const rows = await db.prepare('SELECT id FROM t ORDER BY id').all<{ id: number }>();
  assertEquals(rows.results, [{ id: 1 }, { id: 2 }]);
}));

test('reuses cached prepared statements and invalidates them after DDL exec', async () => {
  const db = createNodeSqliteDatabase(':memory:');
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, label TEXT)');
  for (let i = 1; i <= 5; i++) {
    await db.prepare('INSERT INTO t (id, label) VALUES (?, ?)').bind(i, `v${i}`).run();
  }
  const before = await db.prepare('SELECT id, label FROM t WHERE id = ?').bind(3).first<{ id: number; label: string }>();
  assertEquals(before, { id: 3, label: 'v3' });

  await db.exec('ALTER TABLE t ADD COLUMN extra TEXT DEFAULT \'ok\'');
  const after = await db.prepare('SELECT id, label, extra FROM t WHERE id = ?').bind(3).first<{ id: number; label: string; extra: string }>();
  assertEquals(after, { id: 3, label: 'v3', extra: 'ok' });
});
