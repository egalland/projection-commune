"use client";

import { useEffect, useEffectEvent } from "react";
import { boardScale, type BoardBox } from "@/lib/room-board";

export function pastedImageBox(bounds: Pick<DOMRectReadOnly, "width" | "height">, width: number, height: number): BoardBox {
  const scale = Math.min(1, bounds.width / width, bounds.height / height);
  const w = Math.max(8, Math.round(width * scale / bounds.width * boardScale));
  const h = Math.max(8, Math.round(height * scale / bounds.height * boardScale));
  return { x: Math.round((boardScale - w) / 2), y: Math.round((boardScale - h) / 2), w, h };
}

export function useBoardImagePaste(enabled: boolean, addImage: (file: File) => void) {
  const receive = useEffectEvent(addImage);

  useEffect(() => {
    if (!enabled) return;

    function paste(event: ClipboardEvent) {
      if (event.defaultPrevented || !event.clipboardData) return;
      const target = event.composedPath()[0];
      if (target instanceof HTMLElement
        && (target.isContentEditable || target.closest("input, textarea, dialog[open]"))) return;

      const { files, items } = event.clipboardData;
      const image = Array.from(files).find((file) => file.type.startsWith("image/"))
        ?? Array.from(items).find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
      if (!image) return;

      event.preventDefault();
      receive(image);
    }

    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [enabled]);
}
