import { boardScale, type BoardBox } from "./room-board";

export type BoardResizeAxis = "width" | "height" | "both";

const minSize = 8;

function limit(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function fitBoardBox(box: BoardBox, viewportAspect: number, aspect?: number): BoardBox {
  if (!aspect || !Number.isFinite(viewportAspect) || viewportAspect <= 0) return box;
  const boxAspect = box.w / box.h * viewportAspect;
  const w = box.w * Math.min(1, aspect / boxAspect);
  const h = box.h * Math.min(1, boxAspect / aspect);
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

export function resizeBoardBox(
  box: BoardBox,
  dx: number,
  dy: number,
  axis: BoardResizeAxis,
  proportional = false,
): BoardBox {
  const x = limit(Math.round(box.x), 0, boardScale - minSize);
  const y = limit(Math.round(box.y), 0, boardScale - minSize);
  const maxWidth = boardScale - x;
  const maxHeight = boardScale - y;
  const w = limit(Math.round(box.w), minSize, maxWidth);
  const h = limit(Math.round(box.h), minSize, maxHeight);

  if (axis === "both" && proportional) {
    const scale = 1 + (dx * w + dy * h) / (w ** 2 + h ** 2);
    const minScale = Math.max(minSize / w, minSize / h);
    const maxScale = Math.min(maxWidth / w, maxHeight / h);
    const next = limit(scale, minScale, maxScale);
    return { x, y, w: Math.round(w * next), h: Math.round(h * next) };
  }

  return {
    x, y,
    w: axis === "height" ? w : limit(Math.round(w + dx), minSize, maxWidth),
    h: axis === "width" ? h : limit(Math.round(h + dy), minSize, maxHeight),
  };
}
