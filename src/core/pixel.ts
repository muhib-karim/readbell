function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

// 43-byte 1x1 transparent GIF (classic mode compatibility)
export const TRANSPARENT_GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
  0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00,
  0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02,
  0x44, 0x01, 0x00, 0x3b,
]);

// 198-byte neutral 2x2 transparent RGBA PNG (standard sRGB/gAMA/cHRM/pHYs/bKGD chunks; no tEXt metadata)
export const CLEAN_TRANSPARENT_PNG_BYTES = decodeBase64Bytes(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAgY0hSTQAAeiYAAICEAAD6AAAAgOgAAHUwAADqYAAAOpgAABdwnLpRPAAAAAlwSFlzAAALEwAACxMBAJqcGAAAAAZiS0dEAAAAAAAA+UO7fwAAAB1JREFUeAEBEgDt/wAAAAAAAAAAAAAAAAAAAAAAAAASAAGJjomMAAAAAElFTkSuQmCC'
);

// 355-byte 16x16 Brand Red (#C62828) checkmark seal PNG (signature_badge mode)
export const SIGNATURE_BADGE_PNG_BYTES = decodeBase64Bytes(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAALXRFWHRTb2Z0d2FyZQByZWFkQmVsbCBTaWduYXR1cmUgU3RhdHVzIEJhZGdlIHYwLjLmZoSPAAAAT3RFWHRDb21tZW50AFZpc2libGUgMTZ4MTYgYnJhbmQgaW5kaWNhdG9yIGljb24gZm9yIGVtYWlsIHNpZ25hdHVyZXMgYW5kIG5ld3NsZXR0ZXJzvwzkiwAAAA90RVh0QXV0aG9yAHJlYWRCZWxsoGoWzwAAAHtJREFUeNpjYKAFOKahYXNMQ6P9mIbGOigGsW2I0SgB1fAfBwbJSeDTfBWPZhi+itUQAjZjuASbn4nSDAJQtg2yAe3EakYyoJ0k56NpRvUGsgFYFGIVQzegHZcGHJoxvGCDy8k4NP/HSFjYwgGP5nXUT0gUJ2WqZCZyAACz1F8TZBNqYQAAAABJRU5ErkJggg=='
);

const NO_CACHE_DIRECTIVES = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '-1',
};

export const PIXEL_HEADERS: Record<string, string> = {
  'Content-Type': 'image/gif',
  'Content-Length': String(TRANSPARENT_GIF_BYTES.byteLength),
  ...NO_CACHE_DIRECTIVES,
};

export const PNG_HEADERS: Record<string, string> = {
  'Content-Type': 'image/png',
  'Content-Length': String(CLEAN_TRANSPARENT_PNG_BYTES.byteLength),
  ...NO_CACHE_DIRECTIVES,
};

export function pngHeadersFor(bytes: Uint8Array): Record<string, string> {
  return {
    'Content-Type': 'image/png',
    'Content-Length': String(bytes.byteLength),
    ...NO_CACHE_DIRECTIVES,
  };
}
