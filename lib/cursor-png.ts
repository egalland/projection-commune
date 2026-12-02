export const cursorEdge = 45;
export const defaultCursorSize = 40;
export const minCursorSize = 16;
export const maxNativeCursorSize = 100;
export const maxCursorSize = 256;
export const maxCursorImageEdge = 256;
export const maxSharedCursorBytes = 320 * 1024;
export const cursorImageId = /^[a-f0-9]{32}$/;
const signature = [137, 80, 78, 71, 13, 10, 26, 10];

export function pngDimensions(bytes: Uint8Array) {
  if (bytes.length < 33 || !signature.every((byte, index) => bytes[index] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width && height ? { width, height } : null;
}

export function isSharedCursorPng(bytes: Uint8Array) {
  const size = pngDimensions(bytes);
  if (!size || bytes.length > maxSharedCursorBytes || Math.max(size.width, size.height) > maxCursorImageEdge) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Only serve static PNGs. Refuse truncated chunks, animation, and trailing data.
  let pixels = false;
  for (let i = 33; i <= bytes.length - 12;) {
    const length = view.getUint32(i);
    const type = view.getUint32(i + 4);
    i += length + 12;
    if (i > bytes.length || type === 0x6163544c || type === 0x6663544c || type === 0x66644154) return false;
    if (type === 0x49444154) pixels = true;
    if (type === 0x49454e44) return pixels && length === 0 && i === bytes.length;
  }
  return false;
}

export function cursorImagePath(code: string) {
  return `/api/rooms/${code}/cursor-image`;
}

export function cursorPngBytes(data: unknown) {
  if (typeof data !== "string" || data.length > maxSharedCursorBytes * 1.4 + 30 ||
      !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  try {
    const bytes = Uint8Array.from(atob(data.slice(22)), (ch) => ch.charCodeAt(0));
    return isSharedCursorPng(bytes) ? bytes : null;
  } catch {
    return null;
  }
}
