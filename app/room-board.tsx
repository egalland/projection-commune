"use client";

import { Eye, EyeOff, Eraser, ImagePlus, Move, Pencil, PenLine, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { boardColors, boardImageBytes, boardMaxPoints, boardScale,
  type BoardBox, type BoardImage, type BoardItem, type BoardPoint, type BoardStroke } from "@/lib/room-board";

type Mode = "view" | "draw" | "image" | "erase";
type ImageAction = "move" | "resize" | "rotate";
type Gesture =
  | { pointer: number; stroke: BoardStroke }
  | { pointer: number; origin: BoardPoint; originAngle: number; original: BoardImage; image: BoardImage; action: ImageAction };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
const normalAngle = (angle: number) => ((Math.round(angle) % 360 + 540) % 360) - 180;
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

export function RoomBoard({ code, getToken, onClose }: {
  code: string; getToken(): string; onClose(): void;
}) {
  const endpoint = `/api/rooms/${code}/board`;
  const layer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pending = useRef(0);
  const writeEpoch = useRef(0);
  const etag = useRef("");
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
  const tool = shown && !confirmClear && !clearing ? mode : "view";

  useEffect(() => {
    if (!selected) return;
    function deselect(event: globalThis.PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-board-image]")) setSelected("");
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) setSelected("");
    }
    document.addEventListener("pointerdown", deselect, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", deselect, true);
      document.removeEventListener("keydown", escape);
    };
  }, [selected]);

  useEffect(() => { setShown(localStorage.getItem(visibilityKey) !== "false"); }, []);

  useEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    let reading = false;
    async function refresh() {
      if (reading || pending.current || document.hidden) return;
      const epoch = writeEpoch.current;
      reading = true;
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal, headers: {
          "X-Projection-Session": getToken(),
          ...(etag.current ? { "If-None-Match": etag.current } : {}),
        } });
        if (response.status === 304 || !response.ok) return;
        const next: BoardItem[] = await response.json();
        if (epoch !== writeEpoch.current || controller.signal.aborted) return;
        etag.current = response.headers.get("ETag") ?? "";
        setItems(next);
      } catch { /* Retry on the next poll. */ }
      finally { reading = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 1800);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [endpoint, getToken, shown]);

  async function save(id: string, action: string, body: Record<string, unknown> = {}) {
    pending.current++;
    writeEpoch.current++;
    etag.current = "";
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: {
        "Content-Type": "application/json", "X-Projection-Session": getToken(),
      }, body: JSON.stringify({ ...body, action, id }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) {
        const result = await response.json<{ error?: string }>().catch(() => null);
        throw new Error(result?.error || "Impossible d’enregistrer le calque.");
      }
      const item = await response.json<BoardItem | null>();
      setItems((previous) => action === "clear" ? [] : item
        ? previous.some((entry) => entry.id === id)
          ? previous.map((entry) => entry.id === id ? item : entry)
          : [...previous, item]
        : previous.filter((entry) => entry.id !== id));
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le calque.");
      return false;
    } finally { pending.current--; }
  }

  async function clearBoard() {
    if (pending.current || clearing) return;
    setClearing(true);
    if (await save("", "clear")) {
      setSelected("");
      setDraft(null);
    }
    setClearing(false);
    setConfirmClear(false);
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
    if (tool !== "draw" || gesture.current || event.button !== 0 || !layer.current) return;
    const stroke: BoardStroke = { id: crypto.randomUUID(), kind: "stroke", points: [point(event)], color, width };
    gesture.current = { pointer: event.pointerId, stroke };
    layer.current.setPointerCapture(event.pointerId);
    setDraft(stroke);
  }

  function startImage(event: PointerEvent, image: BoardImage, action: ImageAction) {
    if (tool === "draw" || tool === "erase" || confirmClear || clearing || gesture.current || event.button !== 0 || !layer.current) return;
    event.preventDefault();
    event.stopPropagation();
    setMode("image");
    setSelected(image.id);
    gesture.current = { pointer: event.pointerId, origin: point(event), originAngle: pointerAngle(event, image.box), original: image, image, action };
    layer.current.setPointerCapture(event.pointerId);
  }

  function updateGesture(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    const next = point(event);
    if ("stroke" in active) {
      const previous = active.stroke.points;
      const last = previous[previous.length - 1];
      if (Math.hypot(next[0] - last[0], next[1] - last[1]) < 2) return;
      const points = previous.length >= boardMaxPoints ? previous.filter((_, index) => index % 2 === 0) : previous;
      active.stroke = { ...active.stroke, points: [...points, next] };
      setDraft(active.stroke);
      return;
    }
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
    setDraft(active.image);
  }

  function finishGesture(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (event.type === "pointerup") updateGesture(event);
    gesture.current = null;
    if (event.type !== "pointerup") {
      setDraft(null);
      return;
    }
    const write = "stroke" in active
      ? save(active.stroke.id, "stroke", active.stroke)
      : JSON.stringify(active.image) === JSON.stringify(active.original) ? Promise.resolve()
      : save(active.image.id, "move", { box: active.image.box, ...(active.action === "rotate" ? { angle: active.image.angle } : {}) });
    void write.finally(() => setDraft((current) => current && current.id === ("stroke" in active ? active.stroke.id : active.image.id) ? null : current));
  }

  async function addImage(file?: File) {
    if (!file || loadingImage || !layer.current) return;
    setLoadingImage(true);
    setError("");
    try {
      const image = await prepareImage(file);
      if (!layer.current) return;
      const bounds = layer.current.getBoundingClientRect();
      const ratio = image.width / image.height * bounds.height / bounds.width;
      const w = clamp(280 * Math.min(1, ratio), 8, 280);
      const h = clamp(280 / Math.max(1, ratio), 8, 280);
      const id = crypto.randomUUID();
      setMode("image");
      setSelected(id);
      await save(id, "image", { image: image.data, box: { x: 90, y: 90, w, h } });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible de charger l’image.");
    } finally { setLoadingImage(false); }
  }

  function toggleVisibility() {
    localStorage.setItem(visibilityKey, String(!shown));
    setShown(!shown);
    if (shown) setMode("view");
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
  const strokes = items.filter((item): item is BoardStroke => item.kind === "stroke");
  if (draft?.kind === "stroke" && !strokes.some((entry) => entry.id === draft.id)) strokes.push(draft);
  const editable = !confirmClear && !clearing && (tool === "view" || tool === "image");

  return <section className="panel-card room-board-panel" aria-labelledby="room-board-heading" data-deposit-control>
    <header className="rail-heading">
      <div><PenLine size={18}/><h2 id="room-board-heading">Calque partagé</h2></div>
      <button type="button" className="icon-btn open-room-board" title="Revenir à la playlist" aria-label="Revenir à la playlist" onClick={onClose}><X size={17}/></button>
    </header>
    <div className="room-board-workspace">
    {!shown && <p className="room-board-hidden">Calque masqué</p>}
    <div ref={layer} className="room-board" data-tool={tool} data-deposit-control hidden={!shown}
      onPointerDown={startStroke} onPointerMove={updateGesture} onPointerUp={finishGesture}
      onPointerCancel={finishGesture} onLostPointerCapture={finishGesture}>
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
      <svg className="room-board-drawing" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {strokes.map((stroke) => {
          const points = stroke.points.length === 1 ? [stroke.points[0], [stroke.points[0][0] + 1, stroke.points[0][1]]] : stroke.points;
          return <polyline key={stroke.id} points={points.map(([x, y]) => `${x},${y}`).join(" ")}
            fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round"
            vectorEffect="non-scaling-stroke" onClick={tool === "erase" ? () => { void save(stroke.id, "remove"); } : undefined}/>;
        })}
      </svg>
    </div>
    {confirmClear && <div className="room-board-confirm" role="group" aria-label="Confirmer l’effacement du calque">
      <p>Effacer tous les traits et les images pour tout le salon ?</p>
      <div className="room-board-actions">
        <button type="button" className="button secondary" disabled={clearing} onClick={() => setConfirmClear(false)}>Annuler</button>
        <button type="button" className="button primary" disabled={clearing} onClick={() => void clearBoard()}>
          {clearing ? "Effacement…" : "Tout effacer"}
        </button>
      </div>
    </div>}
    </div>
    <div className="room-board-menu" aria-label="Outils du calque">
        <div className="room-board-actions">
          <button type="button" className="icon-btn" title={shown ? "Masquer le calque" : "Afficher le calque"}
            aria-label={shown ? "Masquer le calque" : "Afficher le calque"} aria-pressed={shown} onClick={toggleVisibility}>{shown ? <Eye size={16}/> : <EyeOff size={16}/>}</button>
          <button type="button" className="icon-btn" aria-label="Dessiner" title="Dessiner" aria-pressed={tool === "draw"} disabled={!shown}
            onClick={() => setMode(tool === "draw" ? "view" : "draw")}><Pencil size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Effacer un trait" title="Effacer un trait" aria-pressed={tool === "erase"} disabled={!shown}
            onClick={() => setMode(tool === "erase" ? "view" : "erase")}><Eraser size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Déplacer ou redimensionner les images" title="Déplacer ou redimensionner les images"
            aria-pressed={tool === "image"} disabled={!shown || !images.length}
            onClick={() => setMode(tool === "image" ? "view" : "image")}><Move size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Ajouter une image au calque" title="Ajouter une image" disabled={!shown || loadingImage}
            onClick={() => input.current?.click()}><ImagePlus size={16}/></button>
          <button type="button" className="icon-btn clear-room-board" aria-label="Tout effacer du calque" title="Tout effacer"
            disabled={!items.length || clearing || confirmClear || loadingImage}
            onClick={() => { if (!pending.current) setConfirmClear(true); }}><Trash2 size={16}/></button>
        </div>
        {tool === "draw" && <div className="room-board-actions">
          {boardColors.map((choice, index) => <button key={choice} type="button" className="room-board-color"
            style={{ backgroundColor: choice }} aria-pressed={color === choice} title={["Vert", "Blanc", "Rose", "Bleu", "Orange"][index]}
            aria-label={["Vert", "Blanc", "Rose", "Bleu", "Orange"][index]} onClick={() => setColor(choice)}/>)}
          <select aria-label="Épaisseur du trait" value={width} onChange={(event) => setWidth(Number(event.target.value))}>
            <option value="2">Fin</option><option value="4">Moyen</option><option value="7">Épais</option>
          </select>
        </div>}
        {loadingImage && <span role="status">Préparation de l’image…</span>}
        {error && <span role="alert">{error}</span>}
    </div>
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden
      onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void addImage(file); }}/>
  </section>;
}
