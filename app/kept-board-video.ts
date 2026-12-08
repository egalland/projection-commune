import { filmType } from "@/lib/film-format";
import {
  boardVideoBytes, boardVideoCaptionMaxLength, boardVideoMaxSeconds, readBoardAspect, readBoardBox,
  type BoardBox,
} from "@/lib/room-board";

export type PreparedBoardVideo = {
  file: File;
  box: BoardBox;
  aspect: number;
  angle?: number;
  duration: number;
  muted: boolean;
  loop: boolean;
  caption: string;
};

type VideoSettings = Omit<PreparedBoardVideo, "file">;
type KeptVideoRecord = VideoSettings & { blob: Blob; name: string; lastModified: number };

const databaseName = "projection-board-quick-video";
const storeName = "videos-by-room";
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

function readRecord(value: unknown): KeptVideoRecord | null {
  if (!value || typeof value !== "object") return null;
  const { blob, name, lastModified, box: rawBox, aspect: rawAspect, angle, duration, muted, loop, caption } =
    value as Partial<KeptVideoRecord>;
  const box = readBoardBox(rawBox);
  const aspect = readBoardAspect(rawAspect);
  if (!(blob instanceof Blob) || blob.size < 12 || blob.size > boardVideoBytes
    || typeof name !== "string" || !filmType(name) || typeof lastModified !== "number" || !Number.isSafeInteger(lastModified)
    || !box || aspect === null
    || (angle !== undefined && (!Number.isInteger(angle) || angle < -180 || angle > 180))
    || typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 || duration > boardVideoMaxSeconds
    || typeof muted !== "boolean" || typeof loop !== "boolean"
    || typeof caption !== "string" || caption.length > boardVideoCaptionMaxLength) return null;
  return { blob, name, lastModified, box, aspect, angle, duration, muted, loop, caption };
}

export function loadKeptBoardVideo(code: string): Promise<PreparedBoardVideo | null> {
  return inRoomOrder(code, async () => {
    const record = readRecord(await transact("readonly", (store) => store.get(code)));
    if (!record) return null;
    const { blob, name, lastModified, ...settings } = record;
    const file = blob instanceof File && blob.name === name && blob.lastModified === lastModified
      ? blob : new File([blob], name, { type: blob.type, lastModified });
    return { ...settings, file };
  });
}

export function saveKeptBoardVideo(code: string, value: PreparedBoardVideo): Promise<void> {
  const { file, ...settings } = value;
  const record = readRecord({ ...settings, blob: file, name: file.name, lastModified: file.lastModified });
  if (!record) return Promise.reject(new Error("Vidéo préparée invalide."));
  return inRoomOrder(code, async () => {
    await transact("readwrite", (store) => store.put(record, code));
  });
}

export function removeKeptBoardVideo(code: string): Promise<void> {
  return inRoomOrder(code, () => transact("readwrite", (store) => store.delete(code)));
}
