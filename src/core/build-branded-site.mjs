import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Bundle only these checked-in public files. Never walk the working directory or include private files.
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/sitemap.xml': ['sitemap.xml', 'application/xml; charset=utf-8'],
  '/robots.txt': ['robots.txt', 'text/plain; charset=utf-8'],
  '/privacy.html': ['privacy.html', 'text/html; charset=utf-8'],
  '/assets/architecture-poster.svg': ['assets/architecture-poster.svg', 'image/svg+xml'],
  '/assets/console-showcase.svg': ['assets/console-showcase.svg', 'image/svg+xml'],
  '/assets/favicon.svg': ['assets/favicon.svg', 'image/svg+xml'],
  '/assets/logo-banner.svg': ['assets/logo-banner.svg', 'image/svg+xml'],
  '/assets/logo-mark.svg': ['assets/logo-mark.svg', 'image/svg+xml'],
  '/assets/logo-showcase.svg': ['assets/logo-showcase.svg', 'image/svg+xml'],
  '/assets/logo.svg': ['assets/logo.svg', 'image/svg+xml'],
  '/assets/og-card.svg': ['assets/og-card.svg', 'image/svg+xml'],
  '/assets/platforms-banner.svg': ['assets/platforms-banner.svg', 'image/svg+xml'],
  '/assets/readbell-poster.png': ['assets/readbell-poster.png', 'image/png'],
};
const entries = await Promise.all(Object.entries(files).map(async ([url, [path, contentType]]) => {
  const raw = await readFile(new URL(`../../docs/${path}`, import.meta.url));
  const encoding = contentType === 'image/png' ? 'base64' : 'utf8';
  return [url, { contentType, body: raw.toString(encoding), encoding }];
}));
const dir = new URL('../generated/', import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL('readbell-branded-site.ts', dir),
  `// Generated from docs/ by src/core/build-branded-site.mjs. Do not edit.\n` +
  `export const siteFiles: Record<string, { contentType: string; body: string; encoding: 'utf8' | 'base64' }> = ${JSON.stringify(Object.fromEntries(entries))};\n`);
