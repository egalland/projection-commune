"use client";

import { Eye, EyeOff, Eraser, ImagePlus, Move, Pencil, Pipette, RotateCw, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { boardColors, boardImageBytes, boardMaxPoints, boardScale,
  type BoardBox, type BoardImage, type BoardInk, type BoardItem, type BoardPoint, type BoardSnapshot } from "@/lib/room-board";

type Mode = "view" | "draw" | "image" | "erase";
type ImageAction = "move" | "resize" | "rotate";
type Gesture = { pointer: number; generation: number } & (
  { ink: BoardInk; group: string } |
  { origin: BoardPoint; originAngle: number; original: BoardImage; image: BoardImage; action: ImageAction; changed?: boolean }
);
type LiveWrite = { id: string; action: string; data: Record<string, unknown>; generation: number; final: boolean };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
const normalAngle = (angle: number) => ((Math.round(angle) % 360 + 540) % 360) - 180;
function mergeItems(previous: BoardItem[], incoming: BoardItem[]) {
  const merged = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  return [...merged.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.id.localeCompare(b.id));
}

const visibilityKey = "projection-board-visible";

function placed(box: BoardBox, dx: number, dy: number): BoardBox {
  return { ...box, x: clamp(box.x + dx, 0, boardScale - box.w), y: clamp(box.y + dy, 0, boardScale - box.h) };
}

function resized(box: BoardBox, dx: number, dy: number): BoardBox {
  const scale = (dx * box.w + dy * box.h) / (box.w ** 2 + box.h ** 2) + 1;
  const min = Math.max(8 / box.w, 8 / box.h);
  const max = Math.min((boardScale - box.x) / box.w, (boardScale - box.y) / box.h);
  const next = Math.min(max, Math.max(min, scale));
  return { ...box, w: Math.round(box.w * next), h: Math.round(box.h * next) };
}

async function prepareImage(file: File) {
  if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type) || file.size > 25 * 1024 * 1024) {
    throw new Error("Choisis un PNG, JPEG, WebP, GIF ou AVIF de 25 Mo maximum.");
  }
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Impossible de redimensionner cette image.");
    for (const edge of [1200, 900, 640, 480]) {
      const ratio = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
      if (blob?.type === "image/webp" && blob.size <= boardImageBytes) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return { data: btoa(binary), width: bitmap.width, height: bitmap.height };
      }
    }
    throw new Error("Cette image est trop lourde après compression.");
  } finally { bitmap.close(); }
}

function BoardRaster({ endpoint, id, getToken }: { endpoint: string; id: string; getToken(): string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    async function load() {
      const response = await fetch(`${endpoint}?image=${id}`, {
        headers: { "X-Projection-Session": getToken() }, signal: controller.signal,
      });
      if (!response.ok) throw new Error("Image indisponible.");
      const blob = await response.blob();
      if (!controller.signal.aborted) {
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      }
    }
    void load().catch(() => {});
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [endpoint, id, getToken]);
  return src ? <img src={src} alt="" draggable={false}/> : null;
}

function BoardDrawing({ ink }: { ink: BoardInk[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let frame = 0;
    function paint() {
      if (!canvas) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      const brush = canvas.getContext("2d");
      if (!brush) return;
      brush.setTransform(ratio, 0, 0, ratio, 0, 0);
      brush.clearRect(0, 0, width, height);
      brush.lineCap = "round";
      brush.lineJoin = "round";
      for (const mark of ink) {
        const erase = mark.kind === "erase";
        brush.globalCompositeOperation = erase ? "destination-out" : "source-over";
        brush.strokeStyle = brush.fillStyle = erase ? "#000000" : mark.color;
        brush.lineWidth = mark.width;
        const [[x, y], ...tail] = mark.points;
        brush.beginPath();
        if (!tail.length) {
          brush.arc(x / boardScale * width, y / boardScale * height, mark.width / 2, 0, Math.PI * 2);
          brush.fill();
        } else {
          brush.moveTo(x / boardScale * width, y / boardScale * height);
          for (const point of tail) brush.lineTo(point[0] / boardScale * width, point[1] / boardScale * height);
          brush.stroke();
        }
      }
    }
    function schedulePaint() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    }
    const observer = new ResizeObserver(schedulePaint);
    observer.observe(canvas);
    schedulePaint();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [ink]);
  return <canvas ref={ref} className="room-board-drawing" aria-hidden="true"/>;
}

export function RoomBoard({ code, getToken, anchor, open, onClose }: {
  code: string; getToken(): string; anchor: HTMLButtonElement | null; open: boolean; onClose(): void;
}) {
  const endpoint = `/api/rooms/${code}/board`;
  const layer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const clock = useRef({ generation: -1, revision: -1 });
  const latestWrite = useRef(-1);
  const writes = useRef(new Map<string, LiveWrite>());
  const sendingLive = useRef(false);
  const liveIdle = useRef<(() => void) | null>(null);
  const undoBusy = useRef(false);
  const liveTimer = useRef<number | null>(null);
  const stopped = useRef(false);
  const lastSent = useRef(0);
  const colorInput = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const menu = toolbar.current;
    if (!open || !menu || !anchor) return;
    function placeMenu() {
      if (!menu || !anchor) return;
      const button = anchor.getBoundingClientRect();
      const bounds = menu.getBoundingClientRect();
      const top = button.bottom + bounds.height + 8 <= window.innerHeight
        ? button.bottom + 5 : Math.max(6, button.top - bounds.height - 5);
      menu.style.top = `${top}px`;
      menu.style.right = `${Math.max(6, Math.min(window.innerWidth - bounds.width - 6, window.innerWidth - button.right))}px`;
    }
    const observer = new ResizeObserver(placeMenu);
    observer.observe(menu);
    observer.observe(anchor);
    window.addEventListener("resize", placeMenu);
    window.addEventListener("projection-layout", placeMenu);
    placeMenu();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("projection-layout", placeMenu);
    };
  }, [open, anchor]);
  const [ready, setReady] = useState(false);
  const [shown, setShown] = useState(true);
  const [mode, setMode] = useState<Mode>("view");
  const [color, setColor] = useState<string>(boardColors[0]);
  const [width, setWidth] = useState(4);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [draft, setDraft] = useState<BoardItem | null>(null);
  const [selected, setSelected] = useState("");
  const [loadingImage, setLoadingImage] = useState(false);
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [undoMessage, setUndoMessage] = useState("");
  const tool = open && shown && ready && !confirmClear && !clearing && !undoing ? mode : "view";
  const requestUndo = useEffectEvent(() => { void undoBoard(); });

  useEffect(() => {
    if (!open || !shown) return;
    function keyboardUndo(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey
        || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']")) return;
      event.preventDefault();
      if (!event.repeat) requestUndo();
    }
    document.addEventListener("keydown", keyboardUndo);
    return () => document.removeEventListener("keydown", keyboardUndo);
  }, [open, shown]);
  const eraserWidth = Math.max(12, width * 5);

  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
      if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
      liveTimer.current = null;
      writes.current.clear();
      liveIdle.current?.();
      liveIdle.current = null;
    };
  }, []);

  useEffect(() => {
    if (open) return;
    setSelected("");
    setMode("view");
    setConfirmClear(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function deselect(event: globalThis.PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-board-image]")) setSelected("");
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setMode("view");
      setSelected("");
      setConfirmClear(false);
    }
    document.addEventListener("pointerdown", deselect, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", deselect, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  useEffect(() => { setShown(localStorage.getItem(visibilityKey) !== "false"); }, []);

  useEffect(() => {
    if (!shown && !open) return;
    const controller = new AbortController();
    let timer: number | undefined;
    let reading = false;
    let idle = 0;
    async function refresh() {
      if (reading || controller.signal.aborted) return;
      reading = true;
      try {
        if (document.hidden) return;
        const response = await fetch(`${endpoint}?live=1&since=${clock.current.revision}`, {
          cache: "no-store", signal: controller.signal, headers: { "X-Projection-Session": getToken() },
        });
        if (response.status === 204) { idle++; return; }
        if (!response.ok) return;
        const next = await response.json<BoardSnapshot>();
        if (next.revision < latestWrite.current || controller.signal.aborted) return;
        if (clock.current.generation >= 0 && next.generation !== clock.current.generation) {
          gesture.current = null;
          writes.current.clear();
          setDraft(null);
          setSelected("");
        }
        clock.current = { generation: next.generation, revision: next.revision };
        setItems((previous) => next.replace ? next.items : mergeItems(previous, next.items));
        setReady(true);
        idle = 0;
      } catch { idle++; }
      finally {
        reading = false;
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, document.hidden ? 900 : idle > 6 ? 230 : 115);
      }
    }
    function onVisibility() {
      if (document.hidden || reading) return;
      window.clearTimeout(timer);
      void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [endpoint, getToken, open, shown]);

  async function save(id: string, action: string, body: Record<string, unknown> = {}, generation = clock.current.generation) {
    if (generation < 0 || generation !== clock.current.generation) return false;
    try {
      const response = await fetch(endpoint, { method: "POST", headers: {
        "Content-Type": "application/json", "X-Projection-Session": getToken(),
      }, body: JSON.stringify({ ...body, action, id, generation }), signal: AbortSignal.timeout(6000) });
      if (!response.ok) {
        const result = await response.json<{ error?: string }>().catch(() => null);
        throw new Error(result?.error || "Impossible d’enregistrer le calque.");
      }
      const payload = await response.json<BoardItem | string[] | null>();
      const revision = Number(response.headers.get("X-Board-Revision") ?? -1);
      if (generation !== clock.current.generation || revision >= 0 && revision < Math.max(clock.current.revision, latestWrite.current)) return true;
      if (action === "clear") {
        clock.current.generation = generation + 1;
        writes.current.clear();
        gesture.current = null;
      }
      latestWrite.current = Math.max(latestWrite.current, revision);
      setError("");
      if (Array.isArray(payload)) {
        const removed = new Set(payload);
        setItems((previous) => previous.filter((entry) => !removed.has(entry.id)));
        setUndoMessage(removed.size ? "Dernier geste annulé." : "Aucun geste à annuler.");
      } else {
        setItems((previous) => action === "clear" ? [] : payload
          ? mergeItems(previous, [payload]) : previous.filter((entry) => entry.id !== id));
      }
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le calque.");
      return false;
    }
  }

  function flushLive() {
    if (stopped.current || sendingLive.current || liveTimer.current !== null) return;
    if (!writes.current.size) {
      liveIdle.current?.();
      liveIdle.current = null;
      return;
    }
    liveTimer.current = window.setTimeout(() => {
      liveTimer.current = null;
      const next = writes.current.values().next().value;
      if (!next || stopped.current) {
        flushLive();
        return;
      }
      writes.current.delete(next.id);
      sendingLive.current = true;
      lastSent.current = performance.now();
      void save(next.id, next.action, next.data, next.generation).finally(() => {
        if (next.final && !writes.current.has(next.id)) setDraft((current) => current?.id === next.id ? null : current);
        sendingLive.current = false;
        flushLive();
      });
    }, Math.max(0, 90 - (performance.now() - lastSent.current)));
  }

  function publishGesture(active: Gesture, final = false) {
    const item = "ink" in active ? active.ink : active.image;
    const update: LiveWrite = {
      id: item.id, action: item.kind === "image" ? "move" : item.kind, generation: active.generation, final,
      data: "ink" in active ? { ...active.ink, gesture: active.group } : { box: active.image.box, ...(active.action === "rotate" ? { angle: active.image.angle } : {}) },
    };
    writes.current.set(item.id, update);
    flushLive();
  }

  async function undoBoard() {
    if (!open || !shown || !ready || confirmClear || clearing || undoBusy.current) return;
    undoBusy.current = true;
    setUndoing(true);
    setUndoMessage("");
    const generation = clock.current.generation;
    try {
      const active = gesture.current;
      if (active && "ink" in active) {
        gesture.current = null;
        publishGesture(active, true);
      }
      if (sendingLive.current || liveTimer.current !== null || writes.current.size) {
        await new Promise<void>((resolve) => {
          liveIdle.current = resolve;
          flushLive();
        });
      }
      if (!stopped.current) await save("", "undo", {}, generation);
    } finally {
      undoBusy.current = false;
      if (!stopped.current) setUndoing(false);
    }
  }

  async function clearBoard() {
    if (clearing || undoBusy.current) return;
    setUndoMessage("");
    setClearing(true);
    if (await save("", "clear")) {
      setSelected("");
      setDraft(null);
    }
    setClearing(false);
    setConfirmClear(false);
  }

  async function sampleColor() {
    const picker = (window as Window & { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!picker) {
      colorInput.current?.click();
      return;
    }
    try { setColor((await new picker().open()).sRGBHex); }
    catch (reason) {
      if (!(reason instanceof DOMException) || reason.name !== "AbortError") colorInput.current?.click();
    }
  }

  function pointerAngle(event: PointerEvent, box: BoardBox) {
    const bounds = layer.current!.getBoundingClientRect();
    const x = bounds.left + (box.x + box.w / 2) / boardScale * bounds.width;
    const y = bounds.top + (box.y + box.h / 2) / boardScale * bounds.height;
    return Math.atan2(event.clientY - y, event.clientX - x) * 180 / Math.PI;
  }

  function point(event: PointerEvent): BoardPoint {
    const bounds = layer.current!.getBoundingClientRect();
    return [clamp((event.clientX - bounds.left) / bounds.width * boardScale, 0, boardScale),
      clamp((event.clientY - bounds.top) / bounds.height * boardScale, 0, boardScale)];
  }

  function startStroke(event: PointerEvent<HTMLDivElement>) {
    if ((tool !== "draw" && tool !== "erase") || gesture.current || undoBusy.current || event.button !== 0 || !layer.current) return;
    event.preventDefault();
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) selection.removeAllRanges();
    setSelected("");
    const id = crypto.randomUUID();
    const points = [point(event)];
    const ink: BoardInk = tool === "erase" ? { id, kind: "erase", points, width: eraserWidth }
      : { id, kind: "stroke", points, color, width };
    const active: Gesture = { pointer: event.pointerId, generation: clock.current.generation, ink, group: id };
    setUndoMessage("");
    gesture.current = active;
    layer.current.setPointerCapture(event.pointerId);
    setDraft(ink);
    publishGesture(active);
  }

  function startImage(event: PointerEvent, image: BoardImage, action: ImageAction) {
    if (tool === "draw" || tool === "erase" || confirmClear || clearing || gesture.current || undoBusy.current || event.button !== 0 || !layer.current) return;
    event.preventDefault();
    event.stopPropagation();
    setMode("image");
    setSelected(image.id);
    gesture.current = { pointer: event.pointerId, generation: clock.current.generation, origin: point(event), originAngle: pointerAngle(event, image.box), original: image, image, action };
    layer.current.setPointerCapture(event.pointerId);
  }

  function updateGesture(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    const next = point(event);
    if ("ink" in active) {
      const previous = active.ink.points;
      const last = previous[previous.length - 1];
      if (Math.hypot(next[0] - last[0], next[1] - last[1]) < 2) return;
      if (previous.length >= boardMaxPoints) {
        publishGesture(active, true);
        active.ink = { ...active.ink, id: crypto.randomUUID(), points: [last] };
      }
      active.ink = { ...active.ink, points: [...active.ink.points, next] };
      setDraft(active.ink);
      publishGesture(active);
      return;
    }
    const previousImage = active.image;
    const { original, action, origin, originAngle } = active;
    const { box } = original;
    const angle = original.angle ?? 0;
    const [dx, dy] = [next[0] - origin[0], next[1] - origin[1]];
    if (action === "rotate") {
      active.image = { ...original, angle: normalAngle(angle + pointerAngle(event, box) - originAngle) };
    } else if (action === "resize") {
      const area = layer.current!.getBoundingClientRect();
      const radians = angle * Math.PI / 180;
      const x = dx * Math.cos(radians) + dy * Math.sin(radians) * area.height / area.width;
      const y = dy * Math.cos(radians) - dx * Math.sin(radians) * area.width / area.height;
      active.image = { ...original, box: resized(box, x, y) };
    } else {
      active.image = { ...original, box: placed(box, dx, dy) };
    }
    if (JSON.stringify(active.image) === JSON.stringify(previousImage)) return;
    active.changed = true;
    setDraft(active.image);
    publishGesture(active);
  }

  function finishGesture(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (event.type === "pointerup") updateGesture(event);
    gesture.current = null;
    if ("ink" in active || active.changed) {
      publishGesture(active, true);
    } else setDraft(null);
  }

  async function addImage(file?: File) {
    if (!file || loadingImage || !layer.current) return;
    setLoadingImage(true);
    setError("");
    try {
      const generation = clock.current.generation;
      const image = await prepareImage(file);
      if (!layer.current) return;
      const bounds = layer.current.getBoundingClientRect();
      const ratio = image.width / image.height * bounds.height / bounds.width;
      const w = clamp(280 * Math.min(1, ratio), 8, 280);
      const h = clamp(280 / Math.max(1, ratio), 8, 280);
      const id = crypto.randomUUID();
      setMode("image");
      setSelected(id);
      await save(id, "image", { image: image.data, box: { x: 90, y: 90, w, h } }, generation);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible de charger l’image.");
    } finally { setLoadingImage(false); }
  }

  function toggleVisibility() {
    localStorage.setItem(visibilityKey, String(!shown));
    setShown(!shown);
    if (shown) { setMode("view"); setSelected(""); }
  }

  function imageKeys(event: KeyboardEvent, image: BoardImage, action: ImageAction) {
    const directions: Record<string, BoardPoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const delta = directions[event.key];
    if (!delta || tool === "draw" || tool === "erase") return;
    event.preventDefault();
    setMode("image");
    setSelected(image.id);
    const [dx, dy] = delta;
    const box = action === "resize" ? resized(image.box, dx * 15, dy * 15) : action === "move" ? placed(image.box, dx * 15, dy * 15) : image.box;
    const rotation = action === "rotate" ? { angle: normalAngle((image.angle ?? 0) + (dx || dy) * 5) } : {};
    void save(image.id, "move", { box, ...rotation });
  }

  const images = items.filter((item): item is BoardImage => item.kind === "image");
  const ink = items.filter((item): item is BoardInk => item.kind !== "image");
  if (draft && draft.kind !== "image") {
    const index = ink.findIndex((entry) => entry.id === draft.id);
    if (index >= 0) ink[index] = draft;
    else ink.push(draft);
  }
  const editable = open && ready && !confirmClear && !clearing && !undoing && (tool === "view" || tool === "image");

  return <>
    <div ref={layer} className="room-board" data-tool={tool} data-deposit-control hidden={!shown}
      onPointerDown={startStroke} onPointerMove={updateGesture} onPointerUp={finishGesture}
      onPointerCancel={finishGesture} onLostPointerCapture={finishGesture}
      onDragStart={(event) => { if (tool === "draw" || tool === "erase") event.preventDefault(); }}>
      {images.map((image) => {
        const { box, angle = 0 } = draft?.kind === "image" && draft.id === image.id ? draft : image;
        const editing = editable && image.id === selected;
        return <div key={image.id} className="room-board-image" data-board-image data-selected={editing || undefined}
          style={{ left: `${box.x / 10}%`, top: `${box.y / 10}%`, width: `${box.w / 10}%`, height: `${box.h / 10}%`, "--board-angle": `${angle}deg` } as CSSProperties}>
          <BoardRaster endpoint={endpoint} id={image.id} getToken={getToken}/>
          {editable && <button type="button" className="room-board-grab" aria-label="Sélectionner ou déplacer l’image"
            onPointerDown={(event) => startImage(event, image, "move")} onClick={() => setSelected(image.id)}
            onKeyDown={(event) => imageKeys(event, image, "move")}/>}
          {editing && <>
            <button type="button" className="room-board-handle room-board-remove" aria-label="Supprimer l’image" title="Supprimer l’image"
              onClick={() => { setSelected(""); void save(image.id, "remove"); }}><X size={14}/></button>
            <button type="button" className="room-board-handle room-board-rotate" aria-label="Faire pivoter l’image" title="Fais glisser pour faire pivoter"
              onPointerDown={(event) => startImage(event, image, "rotate")} onKeyDown={(event) => imageKeys(event, image, "rotate")}><RotateCw size={13}/></button>
            <button type="button" className="room-board-handle room-board-resize"
              aria-label="Redimensionner l’image" title="Fais glisser pour redimensionner"
              onPointerDown={(event) => startImage(event, image, "resize")} onKeyDown={(event) => imageKeys(event, image, "resize")}><span aria-hidden="true">↘</span></button>
          </>}
        </div>;
      })}
      <BoardDrawing ink={ink}/>
    </div>
    {open && <section ref={toolbar} id="room-board-tools" className="room-board-menu" aria-label="Outils du calque" data-deposit-control>
      <header className="room-board-toolbar-head">
        <strong>Calque partagé</strong>
        <button type="button" className="icon-btn" title="Fermer les outils" aria-label="Fermer les outils du calque" onClick={onClose}><X size={17}/></button>
      </header>
      {confirmClear && <div className="room-board-confirm" role="group" aria-label="Confirmer l’effacement du calque">
        <p>Remettre le calque à zéro pour tout le salon ?</p>
        <div className="room-board-actions">
          <button type="button" className="button secondary" disabled={clearing} onClick={() => setConfirmClear(false)}>Annuler</button>
          <button type="button" className="button primary" disabled={clearing} onClick={() => void clearBoard()}>
            {clearing ? "Effacement…" : "Tout effacer"}
          </button>
        </div>
      </div>}
        <div className="room-board-actions">
          <button type="button" className="icon-btn" title={shown ? "Masquer le calque" : "Afficher le calque"}
            aria-label={shown ? "Masquer le calque" : "Afficher le calque"} aria-pressed={shown} onClick={toggleVisibility}>{shown ? <Eye size={16}/> : <EyeOff size={16}/>}</button>
          <button type="button" className="icon-btn" aria-label="Dessiner" title="Dessiner" aria-pressed={tool === "draw"} disabled={!shown || !ready || confirmClear}
            onClick={() => { setSelected(""); setMode(tool === "draw" ? "view" : "draw"); }}><Pencil size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Gomme" title="Gomme" aria-pressed={tool === "erase"} disabled={!shown || !ready || confirmClear}
            onClick={() => { setSelected(""); setMode(tool === "erase" ? "view" : "erase"); }}><Eraser size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Déplacer ou redimensionner les images" title="Déplacer ou redimensionner les images"
            aria-pressed={tool === "image"} disabled={!shown || !ready || !images.length || confirmClear}
            onClick={() => setMode(tool === "image" ? "view" : "image")}><Move size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Ajouter une image au calque" title="Ajouter une image" disabled={!shown || !ready || loadingImage || confirmClear}
            onClick={() => input.current?.click()}><ImagePlus size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Annuler le dernier geste" title="Annuler · Ctrl+Z ou ⌘Z"
            aria-keyshortcuts="Control+Z Meta+Z" disabled={!ready || !shown || clearing || confirmClear || undoing}
            onClick={() => void undoBoard()}><Undo2 size={16}/></button>
          <button type="button" className="icon-btn clear-room-board" aria-label="Tout effacer du calque" title="Tout effacer"
            disabled={!ready || (!items.length && !draft) || clearing || confirmClear || undoing}
            onClick={() => setConfirmClear(true)}><Trash2 size={16}/></button>
        </div>
        {(tool === "draw" || tool === "erase") && <div className="room-board-actions">
          {tool === "draw" && <>
          <button type="button" className="icon-btn" title="Pipette" aria-label="Prélever une couleur" onClick={() => void sampleColor()}><Pipette size={16}/></button>
          <input ref={colorInput} type="color" aria-label="Couleur du dessin" value={color}
            onChange={(event) => setColor(event.currentTarget.value)}/>
          {boardColors.map((choice, index) => <button key={choice} type="button" className="room-board-color"
            style={{ backgroundColor: choice }} aria-pressed={color === choice} title={["Vert", "Blanc", "Rose", "Bleu", "Orange"][index]}
            aria-label={["Vert", "Blanc", "Rose", "Bleu", "Orange"][index]} onClick={() => setColor(choice)}/>)}
          </>}
          <select aria-label="Épaisseur du trait" value={width} onChange={(event) => setWidth(Number(event.target.value))}>
            <option value="2">Fin</option><option value="4">Moyen</option><option value="7">Épais</option>
          </select>
        </div>}
        {loadingImage && <span role="status">Préparation de l’image…</span>}
        {error && <span role="alert">{error}</span>}
        {undoMessage && <span role="status">{undoMessage}</span>}
    </section>}
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden
      onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void addImage(file); }}/>
  </>;
}
