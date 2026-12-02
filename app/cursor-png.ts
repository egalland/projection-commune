import { maxCursorImageEdge, cursorPngBytes, pngDimensions } from "@/lib/cursor-png";

export async function makeCursorPng(file: Blob, edge?: number) {
  const size = pngDimensions(new Uint8Array(await file.slice(0, 33).arrayBuffer()));
  if (!size) throw new Error("Choisis un fichier PNG valide.");
  const longest = Math.max(size.width, size.height);
  const scale = (edge ?? Math.min(longest, maxCursorImageEdge)) / longest;
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const bitmap = await createImageBitmap(file, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" })
    .catch(() => { throw new Error("Le navigateur ne peut pas ouvrir ce PNG."); });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Impossible de préparer ce PNG.");
    context.drawImage(bitmap, 0, 0, width, height);
    const data = canvas.toDataURL("image/png");
    if (!cursorPngBytes(data)) throw new Error("Impossible de préparer ce PNG.");
    return data;
  } finally { bitmap.close(); }
}

export async function nativeCursorCss(source: string, bytes: Uint8Array<ArrayBuffer>, edge: number) {
  const dimensions = pngDimensions(bytes);
  const longest = Math.max(dimensions?.width ?? 0, dimensions?.height ?? 0);
  const png = new Blob([bytes], { type: "image/png" });
  const normal = longest === edge ? source : await makeCursorPng(png, edge);
  const fallback = `url("${normal}") 0 0, auto`;
  if (longest < edge * 2) return fallback;
  const prefix = ["image-set", "-webkit-image-set"].find((name) =>
    CSS.supports("cursor", `${name}(url("data:,") 1x) 0 0, auto`));
  if (!prefix) return fallback;
  try {
    const sharp = longest === edge * 2 ? source : await makeCursorPng(png, edge * 2);
    return `${prefix}(url("${normal}") 1x, url("${sharp}") 2x) 0 0, ${fallback}`;
  } catch {
    return fallback;
  }
}
