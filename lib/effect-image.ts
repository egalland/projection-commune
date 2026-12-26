import { pngDimensions } from "./cursor-png";

export const effectImageHeight = 100;
export const effectImageMaxHeight = 2 * effectImageHeight;
export const effectImageMaxWidth = 1600;
export const effectStillBytes = 1024 * 1024;
export const effectGifBytes = 12 * 1024 * 1024;
export const effectImageId = /^[a-f0-9]{32}$/;

export function effectImagePath(code: string, id?: string) {
  return `/api/rooms/${code}/effect-image${id ? `?id=${id}` : ""}`;
}

export function validEffectAspect(aspect: number) {
  return Number.isFinite(aspect) && aspect > 0 && aspect <= 20;
}

// Canvas exports VP8, VP8L or VP8X (transparency). Only GIFs may be animated.
function webpDimensions(bytes: Uint8Array, view: DataView) {
  if (bytes.length < 25 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250
    || view.getUint32(4, true) + 8 !== bytes.length) return null;
  switch (view.getUint32(12)) {
    case 0x56503820: // VP8
      if (bytes.length < 30 || (view.getUint32(22) & 0xffffff) !== 0x9d012a) return null;
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    case 0x5650384c: { // VP8L
      if (bytes[20] !== 0x2f) return null;
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 0x56503858: // VP8X
      if (bytes.length < 30 || (bytes[20] & 2)) return null;
      return { width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(26, true) >>> 8) + 1 };
    default: return null;
  }
}

export function effectImageDimensions(bytes: Uint8Array, type: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === "image/gif") {
    if (bytes.length < 14 || bytes.length > effectGifBytes || !/^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6)))) return null;
    const width = view.getUint16(6, true), height = view.getUint16(8, true);
    return width && height && width * height <= 4096 * 1024 && validEffectAspect(width / height) ? { width, height } : null;
  }
  if (bytes.length > effectStillBytes) return null;
  const size = type === "image/webp" ? webpDimensions(bytes, view) : type === "image/png" ? pngDimensions(bytes) : null;
  return size && size.width && size.height && size.width <= effectImageMaxWidth && size.height <= effectImageMaxHeight ? size : null;
}
