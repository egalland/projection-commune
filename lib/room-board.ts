export const boardScale = 1000;
export const boardMaxPoints = 256;
export const boardImageBytes = 240 * 1024;
export const boardColors = ["#dcff87", "#ffffff", "#ff8ac4", "#86dbff", "#ffb46f"] as const;

export type BoardPoint = [number, number];
export type BoardBox = { x: number; y: number; w: number; h: number };
export type BoardStroke = { id: string; kind: "stroke"; points: BoardPoint[]; color: string; width: number };
export type BoardImage = { id: string; kind: "image"; box: BoardBox; angle?: number };
export type BoardEraser = { id: string; kind: "erase"; points: BoardPoint[]; width: number };
export type BoardInk = (BoardStroke | BoardEraser) & { gesture?: string };
export type BoardItem = (BoardInk | BoardImage) & { at?: number };
export type BoardSnapshot = { generation: number; revision: number; replace: boolean; items: BoardItem[] };

export function readBoardBox(input: unknown): BoardBox | null {
  if (!input || typeof input !== "object") return null;
  const { x, y, w, h } = input as BoardBox;
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 8 || h < 8
    || x + w > boardScale || y + h > boardScale) return null;
  return { x, y, w, h };
}
