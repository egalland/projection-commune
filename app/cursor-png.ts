import { maxCursorSize, cursorPngBytes, pngDimensions } from "@/lib/cursor-png";

export async function makeCursorPng(file: Blob, edge = maxCursorSize) {
  const size = pngDimensions(new Uint8Array(await file.slice(0, 33).arrayBuffer()));
  if (!size) throw new Error("Choisis un fichier PNG valide.");
  const scale = edge / Math.max(size.width, size.height);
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
