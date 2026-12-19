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

export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    webCrypto.subtle.digest('SHA-256', encoder.encode(a)),
    webCrypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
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

function parseIpv6Words(host: string): number[] | null {
  const withoutZone = host.split('%')[0]!;
  const halves = withoutZone.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const octets = tok.split('.').map((p) => Number(p));
        if (
          octets.length !== 4 ||
          octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
        ) {
          return null;
        }
        out.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (halves.length === 1) {
    const words = parseGroups(halves[0]!);
    return words && words.length === 8 ? words : null;
  }

  const left = parseGroups(halves[0]!);
  const right = parseGroups(halves[1]!);
  if (!left || !right || left.length + right.length >= 8) return null;
  const fill = new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...fill, ...right];
}

function isBlockedIpv6(host: string): boolean {
  const words = parseIpv6Words(host);
  if (!words) return true; // Fail closed on malformed bracketed IPv6 syntax
  const [w0, w1, w2, w3, w4, w5, w6, w7] = words as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // ::/96 (covers ::, ::1, and deprecated IPv4-compatible addresses)
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped)
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0xffff) {
    return true;
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (w0 === 0x0064 && w1 === 0xff9b && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
    return true;
  }
  // 100::/64 (discard-only prefix)
  if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) {
    return true;
  }
  // fc00::/7 (ULA)
  if ((w0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local)
  if ((w0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (site-local)
  if ((w0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (multicast)
  if ((w0 & 0xff00) === 0xff00) return true;
  void w6;
  void w7;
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

  if (host.includes(':')) {
    return isBlockedIpv6(host);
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
