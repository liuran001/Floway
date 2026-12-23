import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { createMemoryRouter, redirect, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authFetch } from '../src/api/auth-fetch';
import { clearSessionToken, setSessionToken } from '../src/auth/session';
import { forgetPages, loadPage, newerPageData, type PageLoadOptions } from '../src/page-data';
import { restartOnNewerData, usePageData, useSeededState } from '../src/use-page-data';
import { stubLocalStorage } from '@floway-dev/web-lib/testing';

interface Data { names: string[]; error: string | null }

const address = 'http://localhost/dashboard/admin/users';
const MINUTE = 60_000;

let answer: Data;
const run = vi.fn(async (): Promise<Data> => structuredClone(answer));
const open = (options?: PageLoadOptions, url = address) => loadPage({ url }, run, options);

stubLocalStorage();

beforeEach(() => {
  vi.useFakeTimers();
  window.__flowayPageFiles = { version: 'build1', files: [], pages: [], locales: {}, requests: [] };
  forgetPages();
  setSessionToken('session');
  answer = { names: ['alice'], error: null };
  run.mockClear();
});

afterEach(() => {
  cleanup();
  delete window.__flowayPageFiles;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('loadPage', () => {
  it('answers with what the last visit loaded and has newer data load behind it', async () => {
    await open();
    vi.advanceTimersByTime(MINUTE);
    answer = { names: ['alice', 'bob'], error: null };

    const shown = await open();
    expect(shown.names).toEqual(['alice']);
    await expect(newerPageData(shown)).resolves.toEqual(answer);
    expect((await open()).names).toEqual(['alice', 'bob']);
  });

  it('asks for nothing behind data it has only just loaded, and reports none that is the same', async () => {
    await open();
    expect(newerPageData(await open())).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(MINUTE);
    await expect(newerPageData(await open())).resolves.toBeUndefined();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('shares a load that is under way', async () => {
    await Promise.all([open(), open()]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('tells addresses apart by their search', async () => {
    await open();
    answer = { names: ['group'], error: null };
    expect((await open(undefined, `${address}?tab=groups`)).names).toEqual(['group']);
    expect((await open(undefined, `${address}?index`)).names).toEqual(['alice']);
  });

  it('never keeps a failed load, and shows a later failure beside what was loaded before it', async () => {
    answer = { names: [], error: 'down' };
    await open();
    answer = { names: ['alice'], error: null };
    expect((await open()).names).toEqual(['alice']);

    vi.advanceTimersByTime(MINUTE);
    answer = { names: [], error: 'down' };
    await expect(newerPageData(await open())).resolves.toEqual({ names: ['alice'], error: 'down' });
    expect((await open()).error).toBeNull();
  });

  it('shows no session what another one loaded', async () => {
    await open({ stored: true });
    vi.runAllTimers();
    setSessionToken('other');
    answer = { names: ['mallory'], error: null };
    expect((await open({ stored: true })).names).toEqual(['mallory']);
  });

  it('takes older data for a form only within its limit, and leaves that alone', async () => {
    await open();
    vi.advanceTimersByTime(20_000);
    answer = { names: ['alice', 'bob'], error: null };
    const recent = await open({ settledWithinMs: 30_000 });
    expect(recent.names).toEqual(['alice']);
    expect(newerPageData(recent)).toBeUndefined();

    vi.advanceTimersByTime(20_000);
    expect((await open({ settledWithinMs: 30_000 })).names).toEqual(['alice', 'bob']);
  });
});

describe('pages stored for the next page load', () => {
  const reopen = async () => {
    vi.resetModules();
    const pageData = await import('../src/page-data');
    return await pageData.loadPage({ url: address }, run, { stored: true });
  };

  it('opens from storage, for the same build only', async () => {
    await open({ stored: true });
    vi.runAllTimers();
    run.mockClear();

    expect((await reopen()).names).toEqual(['alice']);
    expect(run).not.toHaveBeenCalled();

    window.__flowayPageFiles = { ...window.__flowayPageFiles!, version: 'build2' };
    await reopen();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('writes only pages that ask for it', async () => {
    await open();
    vi.runAllTimers();
    expect(localStorage.getItem('floway-page:/dashboard/admin/users')).toBeNull();
  });

  it('goes without when there is no room', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await open({ stored: true });
    vi.runAllTimers();
    expect((await open({ stored: true })).names).toEqual(['alice']);
  });
});

describe('changes', () => {
  const send = async (path: string, method: string, status = 200) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
    await authFetch(path, { method });
  };

  it('forgets every page once the gateway has accepted one, including loads that began before it', async () => {
    await open({ stored: true });
    vi.runAllTimers();
    vi.advanceTimersByTime(MINUTE);
    const shown = await open({ stored: true });
    const slow = loadPage({ url: `${address}?slow` }, run);
    await send('/api/users/1', 'PATCH');

    await expect(newerPageData(shown)).resolves.toBeUndefined();
    await slow;
    vi.runAllTimers();
    expect(localStorage.length).toBe(1);
    run.mockClear();
    await open({ stored: true });
    await loadPage({ url: `${address}?slow` }, run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a refused change', '/api/users/1', 'PATCH', 400],
    ['a read', '/api/users', 'GET', 200],
    ['a trial of a configuration', '/api/proxies/test', 'POST', 200],
  ])('keeps them through %s', async (_, path, method, status) => {
    await open();
    await send(path, method, status);
    await open();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps what a signed-out page loaded through a sign-in and sign-out', async () => {
    clearSessionToken();
    await open();
    await send('/auth/login', 'POST');
    await open();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('pages on screen', () => {
  function List({ loaderData }: { loaderData: Data }) {
    const data = usePageData(loaderData);
    const [names, setNames] = useSeededState(data.names);
    const [query, setQuery] = useState('');
    return <>
      <input aria-label="query" onChange={event => setQuery(event.target.value)} value={query} />
      <button onClick={() => setNames(current => [...current, 'own'])}>add</button>
      <p>{names.join(',')}{data.error}</p>
    </>;
  }
  const Form = restartOnNewerData(function Form({ loaderData }: { loaderData: Data }) {
    const [draft, setDraft] = useState(loaderData.names[0]!);
    return <input aria-label="draft" onChange={event => setDraft(event.target.value)} value={draft} />;
  });
  const show = (page: React.ReactNode) => render(<RouterProvider router={createMemoryRouter([
    { path: '/', element: page },
    { path: '/elsewhere', element: <p>elsewhere</p> },
  ])} />);
  const opened = async () => {
    await open();
    vi.advanceTimersByTime(MINUTE);
  };

  it('puts newer data in place without losing what the visitor has done', async () => {
    await opened();
    answer = { names: ['alice', 'bob'], error: null };
    show(<List loaderData={await open()} />);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.change(screen.getByLabelText('query'), { target: { value: 'a' } });
    expect(screen.getByText('alice,own')).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('alice,bob')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('query').value).toBe('a');
  });

  it('starts a form over only when its data has changed', async () => {
    await opened();
    show(<Form loaderData={await open()} />);
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'typed' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByLabelText<HTMLInputElement>('draft').value).toBe('typed');
    cleanup();

    vi.advanceTimersByTime(MINUTE);
    answer = { names: ['bob'], error: null };
    show(<Form loaderData={await open()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByLabelText<HTMLInputElement>('draft').value).toBe('bob');
  });

  it('follows the redirect that the newer load ends in', async () => {
    await opened();
    run.mockImplementationOnce(async () => { throw redirect('/elsewhere'); });
    show(<List loaderData={await open()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('elsewhere')).toBeTruthy();
  });
});
