const encoder = new TextEncoder();
const webCrypto = crypto;

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function randomId(prefix = '', bytes = 12): string {
  const buf = new Uint8Array(bytes);
  webCrypto.getRandomValues(buf);
  const hex = toHex(buf);
  return prefix ? `${prefix}_${hex}` : hex;
}

export function generateApiKey(): string {
  const buf = new Uint8Array(16);
  webCrypto.getRandomValues(buf);
  return `rb_live_${toHex(buf)}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await webCrypto.subtle.digest(
    'SHA-256',
    encoder.encode(input)
  );
  return toHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(
  secret: string,
  payload: string
): Promise<string> {
  const key = await webCrypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await webCrypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(payload)
  );
  return toHex(new Uint8Array(sig));
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replaceAll('-', '+').replaceAll('_', '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const bin = atob(padded + '='.repeat(padLen));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export async function signActionToken(
  secret: string,
  payload: Record<string, unknown>
): Promise<string> {
  const encoded = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await hmacSha256Hex(secret, encoded);
  return `${encoded}.${sig}`;
}

export async function verifyActionToken<T extends Record<string, unknown>>(
  secret: string,
  token: string
): Promise<T | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts as [string, string];
  if (!encoded || !/^[0-9a-f]{64}$/i.test(sig)) return null;
  const expected = await hmacSha256Hex(secret, encoded);
  let diff = 0;
  const norm = sig.toLowerCase();
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ norm.charCodeAt(i);
  }
  if (diff !== 0) return null;
  const bytes = fromBase64Url(encoded);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as T;
    if (
      typeof parsed.exp === 'number' &&
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return isPrivateOrBlockedIpv4(host);
  }

  // Numeric/hex/octal single-token IP obfuscation (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/.test(host)) {
    return true;
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10), IPv4-mapped (::ffff:...)
  if (host.includes(':')) {
    if (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  return false;
}

export function validatePublicUrl(
  rawUrl: string,
  allowLocal = false
): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Invalid URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }

  if (!parsed.hostname) {
    return { ok: false, reason: 'URL is missing a hostname' };
  }

  if (!allowLocal && isPrivateOrBlockedHost(parsed.hostname)) {
    return {
      ok: false,
      reason: `Private or local host is not allowed: ${parsed.hostname}`,
    };
  }

  return { ok: true, url: parsed.toString() };
}
