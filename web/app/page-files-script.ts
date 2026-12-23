import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { pageRequests, startPage, type PageFiles } from './src/page-files.ts';
import { SUPPORTED_LANGUAGES as supportedLanguages } from '@floway-dev/gateway-contracts';

/** What React Router writes about a route into the client's manifest. */
export interface ManifestRoute {
  id: string;
  parentId?: string | undefined;
  path?: string | undefined;
  index?: boolean | undefined;
  module: string;
  imports?: readonly string[] | undefined;
}

export const pageFilesOf = (
  routes: Readonly<Record<string, ManifestRoute>>,
  locales: Readonly<Record<string, string>>,
  shell: ReadonlySet<string>,
  version: string,
): PageFiles => {
  const files: string[] = [];
  const indexOf = (file: string): number => {
    const known = files.indexOf(file);
    return known < 0 ? files.push(file) - 1 : known;
  };
  const parents = new Set(Object.values(routes).map(route => route.parentId));
  const pages = Object.values(routes).filter(route => !parents.has(route.id)).flatMap((page): PageFiles['pages'] => {
    const chain: ManifestRoute[] = [];
    for (let route: ManifestRoute | undefined = page; route; route = route.parentId === undefined ? undefined : routes[route.parentId]) chain.unshift(route);
    const segments = chain.flatMap(route => route.path?.split('/').filter(Boolean) ?? []);
    // The catch-all only redirects or refuses.
    if (segments.includes('*')) return [];
    const pattern = segments.map(segment => segment.startsWith(':') ? '[^/]+' : segment.replaceAll(/[^\w-]/g, '\\$&')).join('/');
    const wanted = new Set(chain.flatMap(route => [route.module, ...route.imports ?? []]));
    return [[`^/${pattern}$`, [...wanted].filter(file => !shell.has(file)).map(indexOf)]];
  });
  return { version, files, pages, requests: pageRequests, locales: Object.fromEntries(Object.entries(locales).map(([language, file]) => [language, indexOf(file)])) };
};

const only = <T>(found: readonly T[], what: string): T => {
  if (found.length !== 1) throw new Error(`Expected exactly one ${what} in the client build; found ${found.length}`);
  return found[0]!;
};

export const withPageFiles = (html: string, table: PageFiles): string => {
  const anchor = '<meta charSet="utf-8"/>';
  only(html.split(anchor).slice(1), anchor);
  // Ahead of the stylesheet, which a script after it would wait for. It takes
  // itself out so that hydration finds the document as it was prerendered.
  return html.replace(anchor, () =>
    `${anchor}<script>(${startPage})(${JSON.stringify(table).replaceAll('<', '\\u003c')});document.currentScript.remove()</script>`);
};

/** Writes the table and its script into the built index.html. */
export const writePageFiles = async (client: string): Promise<void> => {
  const names = await readdir(join(client, 'assets'));
  const manifestSource = await readFile(join(client, 'assets', only(names.filter(name => /^manifest-[\w-]+\.js$/.test(name)), 'route manifest')), 'utf8');
  const { routes } = JSON.parse(/^window\.__reactRouterManifest=(.*?);?\s*$/s.exec(manifestSource)![1]!) as { routes: Record<string, ManifestRoute> };
  const locales = Object.fromEntries(supportedLanguages.map(language =>
    [language, `/assets/${only(names.filter(name => name.startsWith(`${language}-`) && /^[\w-]{8}\.js$/.test(name.slice(language.length + 1))), `${language} locale`)}`]));
  const page = join(client, 'index.html');
  const html = await readFile(page, 'utf8');
  const shell = new Set([...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(match => match[1]!));
  // Every name carries the hash of what is in the file.
  const version = createHash('sha256').update(names.toSorted().join('\n')).digest('hex').slice(0, 16);
  await writeFile(page, withPageFiles(html, pageFilesOf(routes, locales, shell, version)));
};
