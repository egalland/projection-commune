import { filmType } from "./film-format";

export const boardScale = 1000;
export const boardMaxPoints = 256;
export const boardGifBytes = 25_000_000;
export const boardVideoBytes = 150_000_000;
export const boardVideoMaxSeconds = 2 * 60 * 60;
export const boardVideoCaptionMaxLength = 240;
export const boardImageLifetimeMaxSeconds = 100000;
export const boardAssetId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const boardImageBytes = 240 * 1024;
export const boardColors = ["#dcff87", "#ffffff", "#ff8ac4", "#86dbff", "#ffb46f"] as const;

export type BoardPoint = [number, number];
export type BoardBox = { x: number; y: number; w: number; h: number };
export type BoardStroke = { id: string; kind: "stroke"; points: BoardPoint[]; color: string; width: number };
type BoardMediaFrame = { box: BoardBox; angle?: number; aspect?: number; tiltX?: number; tiltY?: number };
export type BoardImage = BoardMediaFrame & {
  id: string; kind: "image"; mime?: "image/gif"; caption?: string; lifetime?: number; expiresAt?: number; opacity?: number;
};
export type BoardVideo = BoardMediaFrame & {
  id: string; kind: "video"; expiresAt: number; duration: number; muted?: boolean; loop?: boolean; caption?: string;
  playbackEpoch?: number;
};
export type BoardEraser = { id: string; kind: "erase"; points: BoardPoint[]; width: number };
export type BoardInk = (BoardStroke | BoardEraser) & { gesture?: string };
export type BoardItem = (BoardInk | BoardImage | BoardVideo) & { at?: number };
export type BoardSnapshot = { generation: number; revision: number; replace: boolean; items: BoardItem[] };

export function boardAssetType(name: string) {
  return /\.gif$/i.test(name) ? "image/gif" : filmType(name);
}

export function boardMediaPath(code: string, id?: string) {
  const root = `/api/rooms/${code}/board-media`;
  return id ? `${root}/${id}` : root;
}

export function readBoardBox(input: unknown): BoardBox | null {
  if (!input || typeof input !== "object") return null;
  const { x, y, w, h } = input as BoardBox;
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 8 || h < 8
    || x + w > boardScale || y + h > boardScale) return null;
  return { x, y, w, h };
}

export function readBoardAspect(input: unknown): number | null {
  return typeof input === "number" && Number.isFinite(input) && input >= 1 / boardScale && input <= boardScale
    ? input : null;
}

export function readBoardOpacity(input: unknown): number | null {
  return typeof input === "number" && Number.isFinite(input) && input >= 0 && input <= 1 ? input : null;
}
