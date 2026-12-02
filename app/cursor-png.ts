import { cursorEdge, cursorPngBytes, maxCursorFileBytes, maxCursorFileEdge, pngDimensions } from "@/lib/cursor-png";

export async function makeCursorPng(file: File) {
  if (file.size > maxCursorFileBytes) throw new Error("Choisis un PNG de 256 Kio maximum.");
  const size = pngDimensions(new Uint8Array(await file.arrayBuffer()));
  if (!size) throw new Error("Choisis un fichier PNG valide.");
  if (Math.max(size.width, size.height) > maxCursorFileEdge) throw new Error("Choisis une image de 256 × 256 pixels maximum.");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Impossible de lire ce PNG."); });
  try {
    const scale = cursorEdge / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Impossible de préparer ce PNG.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/png");
    if (!cursorPngBytes(data)) throw new Error("Impossible de préparer ce PNG.");
    return data;
  } finally { bitmap.close(); }
}
