import {
  effectGifBytes, effectImageDimensions, effectImageId, effectImageMaxHeight, effectImageMaxWidth, effectImagePath,
  effectStillBytes, validEffectAspect,
} from "@/lib/effect-image";

export type EffectPicture = { blob: Blob; aspect: number };
export type PreparedPicture = EffectPicture & { name: string };

export async function preparePicture(file: File): Promise<PreparedPicture> {
  const gif = file.type === "image/gif" || /\.gif$/i.test(file.name);
  if (!file.size || (!gif && !/^image\/(png|jpeg|webp|avif)$/.test(file.type))) {
    throw new Error("Choisis un PNG, JPEG, WebP, AVIF ou GIF.");
  }
  if (gif && file.size > effectGifBytes) throw new Error("Choisis un GIF de 12 Mo maximum.");
  if (file.size > 25 * 1024 * 1024) throw new Error("Choisis une image de 25 Mo maximum.");
  if (gif && !effectImageDimensions(new Uint8Array(await file.slice(0, 16).arrayBuffer()), "image/gif")) {
    throw new Error("Choisis un GIF valide de 4 mégapixels maximum.");
  }
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Impossible de lire cette image."); });
  try {
    const aspect = bitmap.width / bitmap.height;
    if (!validEffectAspect(aspect)) throw new Error("Cette image est trop panoramique pour un effet.");
    // The bitmap is only a decode check for GIFs. Keep every frame and its timing.
    if (gif) return { blob: file.type === "image/gif" ? file : file.slice(0, file.size, "image/gif"), aspect, name: file.name };
    const scale = Math.min(1, effectImageMaxHeight / bitmap.height, effectImageMaxWidth / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Impossible de redimensionner cette image.");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", .86));
    if (!blob || blob.size > effectStillBytes) throw new Error("Cette image reste trop lourde après compression.");
    return { blob, aspect, name: file.name };
  } finally { bitmap.close(); }
}

async function responseError(response: Response) {
  const detail = await response.json().catch(() => null);
  const message = detail && typeof detail === "object" && "error" in detail && typeof detail.error === "string" ? detail.error : "";
  return new Error(message || "Impossible de partager l’image.");
}

// One store per room. Repeated clicks share both the upload and the in-flight download.
export function createEffectImages(code: string, getToken: () => string) {
  const uploads = new WeakMap<PreparedPicture, Promise<string>>();
  const recent = new Map<string, Promise<EffectPicture>>();
  function remember(id: string, picture: Promise<EffectPicture>) {
    recent.set(id, picture);
    if (recent.size > 3) recent.delete(recent.keys().next().value!);
    return picture;
  }
  async function upload(picture: PreparedPicture) {
    const response = await fetch(effectImagePath(code), {
      method: "PUT", headers: { "X-Projection-Session": getToken(), "X-Effect-Aspect": String(picture.aspect) },
      body: picture.blob, signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw await responseError(response);
    const { id } = await response.json() as { id: string };
    if (!effectImageId.test(id)) throw new Error("Réponse invalide pour cette image.");
    remember(id, Promise.resolve(picture));
    return id;
  }
  async function download(id: string): Promise<EffectPicture> {
    const response = await fetch(effectImagePath(code, id), {
      headers: { "X-Projection-Session": getToken() }, signal: AbortSignal.timeout(8_000),
    });
    const aspect = Number(response.headers.get("X-Effect-Aspect"));
    if (!response.ok || !validEffectAspect(aspect)) throw new Error("Image indisponible.");
    return { blob: await response.blob(), aspect };
  }
  return {
    share(picture: PreparedPicture, expiredId?: string) {
      const current = uploads.get(picture);
      if (current && !expiredId) return current;
      const task = upload(picture).catch((error) => { uploads.delete(picture); throw error; });
      uploads.set(picture, task);
      return task;
    },
    get(id: string) {
      return recent.get(id) ?? remember(id, download(id).catch((error) => { recent.delete(id); throw error; }));
    },
  };
}

export type EffectImages = ReturnType<typeof createEffectImages>;
