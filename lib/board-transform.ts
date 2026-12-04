import { boardScale, type BoardBox } from "./room-board";

export type BoardResizeAxis = "width" | "height" | "both";

const minSize = 8;

function limit(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function resizeBoardBox(
  box: BoardBox,
  dx: number,
  dy: number,
  axis: BoardResizeAxis,
  proportional = false,
): BoardBox {
  const maxWidth = boardScale - box.x;
  const maxHeight = boardScale - box.y;

  if (axis === "both" && proportional) {
    const scale = 1 + (dx * box.w + dy * box.h) / (box.w ** 2 + box.h ** 2);
    const minScale = Math.max(minSize / box.w, minSize / box.h);
    const maxScale = Math.min(maxWidth / box.w, maxHeight / box.h);
    const next = limit(scale, minScale, maxScale);
    return { ...box, w: Math.round(box.w * next), h: Math.round(box.h * next) };
  }

  return {
    ...box,
    w: axis === "height" ? box.w : limit(Math.round(box.w + dx), minSize, maxWidth),
    h: axis === "width" ? box.h : limit(Math.round(box.h + dy), minSize, maxHeight),
  };
}
