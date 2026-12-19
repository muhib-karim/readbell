import { siteFiles } from '../generated/readbell-branded-site.js';

const origin = 'https://readbell.muhibkarim.me';

export function brandedRoot(request: Request): boolean {
  const url = new URL(request.url);
  return url.origin === origin && url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD');
}

function prefersHtml(request: Request): boolean {
  if (request.headers.has('authorization')) return false;
  let html = 0;
  let json = 0;
  for (const range of (request.headers.get('accept') ?? '').split(',')) {
    const [type, ...params] = range.trim().toLowerCase().split(';');
    const weight = params.find((part) => /^\s*q\s*=/.test(part));
    const q = weight === undefined ? 1 : Number(weight.split('=')[1]);
    if (!Number.isFinite(q) || q < 0 || q > 1) continue;
    if (type?.trim() === 'text/html') html = Math.max(html, q);
    if (type?.trim() === 'application/json') json = Math.max(json, q);
  }
  return html > json;
}

export function brandedSiteResponse(request: Request): Response | undefined {
  const url = new URL(request.url);
  if (url.origin !== origin || (request.method !== 'GET' && request.method !== 'HEAD')) return;
  if (url.pathname === '/privacy') {
    return Response.redirect(new URL('/privacy.html', origin).href, 308);
  }
  if (url.pathname === '/' && !prefersHtml(request)) return;
  if (!Object.hasOwn(siteFiles, url.pathname)) return;
  const asset = siteFiles[url.pathname]!;
  const headers = new Headers({
    'Content-Type': asset.contentType,
    'Cache-Control': url.pathname === '/' ? 'no-store' : 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  if (url.pathname === '/' || url.pathname === '/privacy.html') {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set('X-Frame-Options', 'DENY');
  }
  if (url.pathname === '/') headers.set('Vary', 'Accept');
  const body = request.method === 'HEAD' ? null : asset.encoding === 'base64'
    ? Uint8Array.from(atob(asset.body), (char) => char.charCodeAt(0)) : asset.body;
  return new Response(body, { headers });
}
