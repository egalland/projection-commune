export const maxFilmSize = 2 * 1024 ** 3;
export const filmPartSize = 16 * 1024 ** 2;
export const filmLifetime = 24 * 60 * 60 * 1000;

export function filmType(name: string) {
  const extension = name.split(".").at(-1)?.toLowerCase();
  if (extension === "mp4" || extension === "m4v") return "video/mp4";
  if (extension === "webm") return "video/webm";
  return null;
}

export function mediaPath(code: string, id?: string) {
  const root = `/api/rooms/${code}/media`;
  return id ? `${root}/${id}` : root;
}
