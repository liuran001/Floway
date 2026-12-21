import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(scriptDir, '..');
const entryFile = resolve(pkgRoot, 'entry.ts');
const outFile = resolve(pkgRoot, 'dist', 'entry.mjs');

// Resolve esbuild through tsx (already a direct dependency of @floway-dev/platform-node)
// so production images can execute pre-bundled JS with plain `node` without keeping
// pnpm, tsx, or esbuild resident at runtime.
const pkgRequire = createRequire(resolve(pkgRoot, 'package.json'));
const tsxRequire = createRequire(pkgRequire.resolve('tsx'));
const esbuild = tsxRequire('esbuild');

mkdirSync(dirname(outFile), { recursive: true });

const result = await esbuild.build({
  entryPoints: [entryFile],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  minifySyntax: true,
  // Keep native addon (`sharp`) and direct Node transport packages (`undici`, `ws`)
  // external; all workspace packages and pure-JS libraries are bundled into a single
  // ESM entry point so runtime startup does not need pnpm or tsx.
  external: ['sharp', 'undici', 'ws'],
  banner: {
    js: [
      "import { createRequire as __flowayCreateRequire } from 'node:module';",
      'const require = __flowayCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  metafile: true,
});

const outputMeta = Object.values(result.metafile.outputs)[0];
const sizeKb = outputMeta ? (outputMeta.bytes / 1024).toFixed(1) : 'unknown';
console.log(`Bundled ${outFile} (${sizeKb} KB)`);
