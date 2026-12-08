import { filmType } from "@/lib/film-format";
import {
  boardGifBytes, boardImageLifetimeMaxSeconds, boardVideoBytes, boardVideoCaptionMaxLength, boardVideoMaxSeconds, readBoardAspect, readBoardBox,
  readBoardOpacity,
  type BoardBox,
} from "@/lib/room-board";

type PreparedBoardFrame = {
  file: File;
  box: BoardBox;
  aspect: number;
  angle?: number;
  tiltX?: number;
  tiltY?: number;
  caption: string;
  opacity?: number;
};

export type PreparedBoardVideo = PreparedBoardFrame & {
  duration: number;
  muted: boolean;
  loop: boolean;
};

export type PreparedBoardImage = PreparedBoardFrame & { lifetime?: number };

type KeptFile = { blob: Blob; name: string; lastModified: number };
type KeptFrame = KeptFile & Omit<PreparedBoardFrame, "file">;
type KeptVideoRecord = KeptFile & Omit<PreparedBoardVideo, "file">;
type KeptImageRecord = KeptFile & Omit<PreparedBoardImage, "file">;

const databaseName = "projection-board-quick-video";
const storeName = "videos-by-room";
const stillSourceBytes = 25 * 1024 * 1024;
const stillSourceType = /^image\/(png|jpeg|webp|avif)$/;
const roomOperations = new Map<string, Promise<void>>();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("Le stockage local est indisponible dans ce navigateur."));
      return;
    }
    const request = globalThis.indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => { request.result.createObjectStore(storeName); };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => { database.close(); };
      resolve(database);
    };
    request.onerror = () => { reject(request.error); };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Un autre onglet bloque l’accès au stockage local."));
    };
  });
}

async function transact<T>(mode: "readonly" | "readwrite", run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = mode === "readwrite"
        ? database.transaction(storeName, mode, { durability: "strict" })
        : database.transaction(storeName, mode);
      const request = run(transaction.objectStore(storeName));
      transaction.oncomplete = () => { resolve(request.result); };
      transaction.onabort = () => { reject(transaction.error ?? new Error("Stockage local interrompu.")); };
    });
  } finally { database.close(); }
}

function inRoomOrder<T>(code: string, operation: () => Promise<T>): Promise<T> {
  if (!/^[a-f0-9]{12}$/.test(code)) return Promise.reject(new Error("Code du salon invalide."));
  const result = (roomOperations.get(code) ?? Promise.resolve()).then(operation);
  const completion = result.then(() => {}, () => {});
  roomOperations.set(code, completion);
  void completion.then(() => {
    if (roomOperations.get(code) === completion) roomOperations.delete(code);
  });
  return result;
}

function validAngle(value: number | undefined): boolean {
  return value === undefined || (Number.isInteger(value) && value >= -180 && value <= 180);
}

function readFrame(value: unknown): KeptFrame | null {
  if (!value || typeof value !== "object") return null;
  const { blob, name, lastModified, box: rawBox, aspect: rawAspect, angle, tiltX, tiltY, caption, opacity } =
    value as Partial<KeptFrame>;
  const box = readBoardBox(rawBox);
  const aspect = readBoardAspect(rawAspect);
  if (!(blob instanceof Blob) || !blob.size || typeof name !== "string" || !name
    || typeof lastModified !== "number" || !Number.isSafeInteger(lastModified) || !box || aspect === null
    || !validAngle(angle) || !validAngle(tiltX) || !validAngle(tiltY)
    || typeof caption !== "string" || caption.length > boardVideoCaptionMaxLength) return null;
  return { blob, name, lastModified, box, aspect, angle, tiltX, tiltY, caption, opacity: readBoardOpacity(opacity) ?? undefined };
}

function readVideoRecord(value: unknown): KeptVideoRecord | null {
  const frame = readFrame(value);
  if (!frame) return null;
  const { duration, muted, loop } = value as Partial<KeptVideoRecord>;
  if (frame.blob.size < 12 || frame.blob.size > boardVideoBytes || !filmType(frame.name)
    || typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 || duration > boardVideoMaxSeconds
    || typeof muted !== "boolean" || typeof loop !== "boolean") return null;
  return { ...frame, duration, muted, loop };
}

function readImageRecord(value: unknown): KeptImageRecord | null {
  const frame = readFrame(value);
  if (!frame) return null;
  const { blob, name } = frame;
  const gif = blob.type === "image/gif" || /\.gif$/i.test(name);
  if (gif ? blob.size < 12 || blob.size > boardGifBytes
    : !stillSourceType.test(blob.type) || blob.size > stillSourceBytes) return null;
  const { lifetime } = value as Partial<KeptImageRecord>;
  if (lifetime !== undefined && (!Number.isSafeInteger(lifetime) || lifetime < 1 || lifetime > boardImageLifetimeMaxSeconds)) return null;
  return { ...frame, lifetime };
}

function loadRecord<T extends KeptFrame>(code: string, key: string, read: (value: unknown) => T | null) {
  return inRoomOrder(code, async () => {
    const record = read(await transact("readonly", (store) => store.get(key)));
    if (!record) return null;
    const { blob, name, lastModified, ...settings } = record;
    const file = blob instanceof File && blob.name === name && blob.lastModified === lastModified
      ? blob : new File([blob], name, { type: blob.type, lastModified });
    return { ...settings, file };
  });
}

function saveRecord(
  code: string,
  key: string,
  value: PreparedBoardFrame,
  read: (value: unknown) => KeptFrame | null,
): Promise<void> {
  const { file, ...settings } = value;
  const record = file instanceof File
    ? read({ ...settings, blob: file, name: file.name, lastModified: file.lastModified }) : null;
  if (!record) return Promise.reject(new Error("Média préparé invalide."));
  return inRoomOrder(code, async () => {
    await transact("readwrite", (store) => store.put(record, key));
  });
}

function removeRecord(code: string, key: string): Promise<void> {
  return inRoomOrder(code, () => transact("readwrite", (store) => store.delete(key)));
}

// Keep the original video keys readable by older versions of the site.
function imageKey(code: string) { return `image:${code}`; }

export function loadKeptBoardVideo(code: string): Promise<PreparedBoardVideo | null> {
  return loadRecord(code, code, readVideoRecord);
}

export function saveKeptBoardVideo(code: string, value: PreparedBoardVideo): Promise<void> {
  return saveRecord(code, code, value, readVideoRecord);
}

export function removeKeptBoardVideo(code: string): Promise<void> {
  return removeRecord(code, code);
}

export function loadKeptBoardImage(code: string): Promise<PreparedBoardImage | null> {
  return loadRecord(code, imageKey(code), readImageRecord);
}

export function saveKeptBoardImage(code: string, value: PreparedBoardImage): Promise<void> {
  return saveRecord(code, imageKey(code), value, readImageRecord);
}

export function removeKeptBoardImage(code: string): Promise<void> {
  return removeRecord(code, imageKey(code));
}
