"use client";

import { Eye, EyeOff, Eraser, FileVideo, ImagePlus, Move, Pencil, Pipette, Rotate3D, RotateCw, Trash2, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { filmType } from "@/lib/film-format";
import { fitBoardBox, resizeBoardBox, type BoardResizeAxis } from "@/lib/board-transform";
import { boardColors, boardGifBytes, boardImageBytes, boardImageLifetimeMaxSeconds, boardMaxPoints, boardMediaPath, boardScale, boardVideoBytes, boardVideoCaptionMaxLength, boardVideoMaxSeconds,
  type BoardBox, type BoardImage, type BoardInk, type BoardItem, type BoardPoint, type BoardSnapshot, type BoardVideo } from "@/lib/room-board";
import { mediaRequest, uploadBoardMedia } from "./file-upload";
import { BoardVideoAudioControls, BoardVideoPlayer, useBoardVideoAudio } from "./board-video";
import { BoardVideoCaption } from "./board-video-caption";
import { pastedImageBox, useBoardImagePaste } from "./board-image-paste";
import { loadKeptBoardImage, loadKeptBoardVideo, removeKeptBoardImage, removeKeptBoardVideo, saveKeptBoardImage, saveKeptBoardVideo,
  type PreparedBoardImage, type PreparedBoardVideo } from "./kept-board-video";

type Mode = "view" | "draw" | "image" | "erase";
type Visual = BoardImage | BoardVideo;
type VideoDraft = PreparedBoardVideo & { kind: "video-draft"; id: string; src: string };
type ImageDraft = PreparedBoardImage & { kind: "image-draft"; id: string; src: string; lifetimeText: string; data?: string };
type MediaDraft = VideoDraft | ImageDraft;
type MediaOptions = { muted: boolean; loop: boolean; caption: string; tiltX: number; tiltY: number; lifetime: string; opacity: number };
type MediaPatch = Partial<MediaOptions>;
type KeptStorageStatus = "load" | "saving" | "saved" | "save" | "remove" | null;
export type BoardQuickImage = { code: string; label: string; file?: File; sendAt(clientX: number, clientY: number): void };
export type BoardQuickVideo = BoardQuickImage & { muted: boolean };
type Transformable = Visual | MediaDraft;
const tiltHandles = [
  { axis: "tiltX", label: "Incliner sur l’axe horizontal" },
  { axis: "tiltY", label: "Incliner sur l’axe vertical" },
] as const;
type TiltAxis = (typeof tiltHandles)[number]["axis"];
type ImageAction = "move" | BoardResizeAxis | "rotate" | TiltAxis;
type Gesture = { pointer: number; generation: number } & (
  { ink: BoardInk; group: string } |
  { origin: BoardPoint; originAngle: number; original: Transformable; image: Transformable; action: ImageAction; changed?: boolean }
);
type LiveWrite = {
  id: string; action: string; data: Record<string, unknown>; generation: number; final: boolean;
  options?: MediaPatch; notBefore?: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
const normalAngle = (angle: number) => ((Math.round(angle) % 360 + 540) % 360) - 180;
const mediaAspect = (width: number, height: number) => Math.min(boardScale, Math.max(1 / boardScale, width / height));
const isTiltAxis = (action: ImageAction): action is TiltAxis => action === "tiltX" || action === "tiltY";
const optionWriteKey = (id: string) => `${id}:options`;
const lifetimeWriteKey = (id: string) => `${id}:lifetime`;

function tiltMedia<T extends Transformable>(media: T, axis: TiltAxis, degrees: number): T {
  const previous = media[axis] ?? 0;
  const angle = clamp(previous + degrees, -180, 180);
  return angle === previous ? media : { ...media, [axis]: angle };
}
function mergeItems(previous: BoardItem[], incoming: BoardItem[]) {
  const merged = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  return [...merged.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.id.localeCompare(b.id));
}

const visibilityKey = "projection-board-visible";
const videoStorage = { load: loadKeptBoardVideo, save: saveKeptBoardVideo, remove: removeKeptBoardVideo, name: "Vidéo", article: "La vidéo" };
const imageStorage = { load: loadKeptBoardImage, save: saveKeptBoardImage, remove: removeKeptBoardImage, name: "Image", article: "L’image" };

function useKeptMedia<T>(code: string, storage: { load(code: string): Promise<T | null>; save(code: string, value: T): Promise<void>;
  remove(code: string): Promise<void>; name: string; article: string }) {
  const [media, setMedia] = useState<T | null>(null);
  const [status, setStatus] = useState<KeptStorageStatus>(null);
  const version = useRef(0);
  const stored = useRef<boolean | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    const request = version.current;
    void storage.load(code).then((value) => {
      if (!active) return;
      stored.current = Boolean(value);
      if (request === version.current) setMedia(value);
    }, () => {
      if (active && request === version.current) setStatus("load");
    });
    return () => { active = false; mounted.current = false; };
  }, [code, storage]);

  function keep(value: T) {
    if (status === "saving") return;
    const request = ++version.current;
    setMedia(value);
    setStatus("saving");
    void storage.save(code, value).then(() => {
      if (!mounted.current) return;
      stored.current = true;
      if (request === version.current) setStatus("saved");
    }, () => {
      if (mounted.current && request === version.current) setStatus("save");
    });
  }

  function forget() {
    const request = ++version.current;
    setMedia(null);
    setStatus(null);
    void storage.remove(code).then(() => {
      if (mounted.current) stored.current = false;
    }, () => {
      if (mounted.current && request === version.current && stored.current !== false) setStatus("remove");
    });
  }

  const { name, article } = storage;
  const feedback = status && {
    load: `${article} enregistrée ne peut pas être retrouvée dans ce navigateur.`,
    saving: "Enregistrement dans ce navigateur…",
    saved: `${name} gardée dans ce navigateur`,
    save: `${name} gardée dans cet onglet seulement. L’enregistrement dans le navigateur a échoué.`,
    remove: `${article} a été retirée de cet onglet. Réessaie d’effacer sa copie enregistrée.`,
  }[status];
  return { media, keep, forget, feedback, status, issue: status === "load" || status === "save" || status === "remove" };
}

function placed(box: BoardBox, dx: number, dy: number): BoardBox {
  return { ...box, x: clamp(box.x + dx, 0, boardScale - box.w), y: clamp(box.y + dy, 0, boardScale - box.h) };
}

const isVisual = (item: BoardItem): item is Visual => item.kind === "image" || item.kind === "video";
const isMediaDraft = (item: Transformable): item is MediaDraft => item.kind === "image-draft" || item.kind === "video-draft";
const isVideo = (item: Transformable): item is BoardVideo | VideoDraft => item.kind === "video" || item.kind === "video-draft";
const gifFile = (file: File) => /\.gif$/i.test(file.name) || file.type === "image/gif";

function videoPlacement({ box, aspect, angle, tiltX, tiltY, duration, muted, loop, caption, opacity }: PreparedBoardVideo) {
  return { box, aspect, angle, tiltX, tiltY, duration, muted, loop, caption, opacity };
}

function imagePlacement({ box, aspect, angle, tiltX, tiltY, caption, lifetime, opacity }: PreparedBoardImage) {
  return { box, aspect, angle, tiltX, tiltY, caption, lifetime, opacity };
}

function mediaOptions(media: Transformable): MediaOptions {
  return { muted: isVideo(media) && media.muted === true, loop: isVideo(media) && media.loop === true, caption: media.caption ?? "",
    tiltX: media.tiltX ?? 0, tiltY: media.tiltY ?? 0,
    lifetime: media.kind === "image-draft" ? media.lifetimeText : media.kind === "image" && media.lifetime ? String(media.lifetime) : "",
    opacity: media.opacity ?? 1 };
}

function replaceMediaPatch(patches: Map<string, MediaPatch>, id: string, patch?: MediaPatch) {
  const updated = new Map(patches);
  if (patch && Object.keys(patch).length) updated.set(id, patch);
  else if (!updated.delete(id)) return patches;
  return updated;
}

function acknowledgeMediaPatch(patches: Map<string, MediaPatch>, id: string, sent: MediaPatch) {
  const patch = patches.get(id);
  if (!patch) return patches;
  const remaining = { ...patch };
  for (const key of Object.keys(sent) as (keyof MediaPatch)[]) {
    if (patch[key] === sent[key]) delete remaining[key];
  }
  return replaceMediaPatch(patches, id, remaining);
}

function imageLifetime(text: string) {
  const seconds = Number(text);
  if (!text) return undefined;
  return /^\d+$/.test(text) && seconds >= 1 && seconds <= boardImageLifetimeMaxSeconds ? seconds : null;
}

function watchedVideoKey({ id, playbackEpoch }: BoardVideo) {
  return playbackEpoch ? `${id}:${playbackEpoch}` : id;
}

function readWatchedVideoKey(key: string) {
  const [id, epoch] = key.split(":");
  return { id, playbackEpoch: Number(epoch ?? 0) };
}

function BoardMediaOptionFields({ value, onChange, video }: {
  value: MediaOptions; onChange<K extends keyof MediaOptions>(key: K, value: MediaOptions[K]): void; video: boolean;
}) {
  const opacity = Math.round(value.opacity * 100);
  const opacityLabel = video ? "Opacité de la vidéo" : "Opacité de l’image";
  const [textEdit, setTextEdit] = useState<{ key: "caption" | "lifetime"; value: string }>();
  const lifetime = textEdit?.key === "lifetime" ? textEdit.value : value.lifetime;
  function changeText(key: "caption" | "lifetime", text: string) {
    setTextEdit({ key, value: text });
    onChange(key, text);
  }
  return <>
    {video ? <div className="room-board-private-options">
      <label><input type="checkbox" checked={value.muted}
        onChange={(event) => onChange("muted", event.currentTarget.checked)}/> Sans son pour tout le salon</label>
      <label><input type="checkbox" checked={value.loop}
        onChange={(event) => onChange("loop", event.currentTarget.checked)}/> Lire en boucle</label>
    </div> : <>
      <label className="room-board-private-timer">Durée d’affichage en secondes
        <input type="number" min="1" max={boardImageLifetimeMaxSeconds} step="1" placeholder="Illimitée" value={lifetime}
          aria-invalid={imageLifetime(lifetime) === null || undefined}
          onChange={(event) => changeText("lifetime", event.currentTarget.value)} onBlur={() => setTextEdit(undefined)}/>
      </label>
      {imageLifetime(lifetime) === null && <span className="room-board-kept-notice" role="status">Entre un nombre entier de 1 à 100 000 secondes.</span>}
    </>}
    <div className="room-board-media-tilt">
      <label><span>{opacityLabel}</span>
        <input type="range" min="0" max="100" step="1" aria-label={opacityLabel}
          aria-valuetext={`${opacity} %`} value={opacity}
          onChange={(event) => onChange("opacity", event.currentTarget.valueAsNumber / 100)}/>
        <output aria-hidden="true">{opacity}%</output>
      </label>
      {([['tiltX', 'Inclinaison horizontale'], ['tiltY', 'Inclinaison verticale']] as const).map(([axis, label]) =>
        <label key={axis}><span>{label}</span><input type="range" min="-180" max="180" step="1" aria-label={label}
          aria-valuetext={`${value[axis]} °`} value={value[axis]}
          onChange={(event) => onChange(axis, Number(event.currentTarget.value))}/><output aria-hidden="true">{value[axis]}°</output></label>)}
    </div>
    <label className="room-board-private-caption">{video ? "Texte sous la vidéo" : "Texte sous l’image"}
      <textarea maxLength={boardVideoCaptionMaxLength} rows={2} placeholder="Facultatif"
        value={textEdit?.key === "caption" ? textEdit.value : value.caption}
        onChange={(event) => changeText("caption", event.currentTarget.value)} onBlur={() => setTextEdit(undefined)}/>
    </label>
  </>;
}

function KeptMediaControl({ storage, media, status, forget }: {
  storage: "vidéo" | "image"; media: { file: File } | null; status: KeptStorageStatus; forget(): void;
}) {
  if (!media && status !== "remove") return null;
  const article = storage === "vidéo" ? "la vidéo" : "l’image";
  const forgetLabel = `Retirer ${article} du clic droit`;
  return <div className="room-board-kept-video" role="group" aria-label={`${storage === "vidéo" ? "Vidéo" : "Image"} gardée pour le clic droit`}>
    {media ? <>
      <span title={media.file.name}>{storage === "vidéo" ? "Vidéo" : "Image"} · {media.file.name}</span>
      <button type="button" className="icon-btn" title={forgetLabel} aria-label={forgetLabel} onClick={forget}><X size={15}/></button>
    </> : <button type="button" className="button secondary" onClick={forget}>Réessayer d’effacer {article} gardée</button>}
  </div>;
}

function placeVideoControls(surface: DOMRectReadOnly, frame: HTMLElement | null, controls: HTMLDivElement | null, afterCaption = false) {
  if (!frame || !controls) return;
  const margin = 6;
  const { width, height } = controls.getBoundingClientRect();
  const video = frame.getBoundingClientRect();
  const caption = afterCaption ? frame.querySelector(".room-board-video-caption")?.getBoundingClientRect() : undefined;
  const bottom = video.bottom - surface.top;
  const ideal = Math.max(video.bottom, caption?.bottom ?? video.bottom) - surface.top;
  const left = video.left - surface.left + (video.width - width) / 2;
  const fitsBelow = ideal + height + 2 * margin <= surface.height;
  const top = fitsBelow ? ideal + margin : bottom - height - 23;
  controls.style.left = `${clamp(left, margin, Math.max(margin, surface.width - width - margin))}px`;
  controls.style.top = `${clamp(top, margin, Math.max(margin, surface.height - height - margin))}px`;
}

function readVideoMetadata(url: string, signal: AbortSignal) {
  return new Promise<{ width: number; height: number; duration: number }>((resolve, reject) => {
    const video = document.createElement("video");
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
    };
    const fail = () => { cleanup(); reject(new Error("Ce fichier vidéo ne peut pas être lu dans le navigateur.")); };
    function cancel() { cleanup(); reject(signal.reason); }
    const timer = window.setTimeout(fail, 15000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const { videoWidth: width, videoHeight: height, duration } = video;
      if (!width || !height || !Number.isFinite(duration) || duration <= 0) { fail(); return; }
      cleanup();
      resolve({ width, height, duration });
    };
    video.onerror = fail;
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener("abort", cancel, { once: true });
    video.src = url;
  });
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

function BoardRaster({ endpoint, asset, id, getToken }: { endpoint: string; asset?: string; id: string; getToken(): string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    async function load() {
      if (asset) {
        const { url } = await mediaRequest<{ url: string }>(asset, getToken(), {
          body: { action: "access" }, signal: controller.signal,
        });
        if (!controller.signal.aborted) setSrc(url);
        return;
      }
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
  }, [endpoint, asset, id, getToken]);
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

export function RoomBoard({ code, getToken, anchor, open, onOpen, onClose, onQuickVideoChange, onQuickImageChange }: {
  code: string; getToken(): string; anchor: HTMLButtonElement | null; open: boolean; onOpen(): void; onClose(): void;
  onQuickVideoChange?(quick: BoardQuickVideo | null): void;
  onQuickImageChange?(quick: BoardQuickImage | null): void;
}) {
  const endpoint = `/api/rooms/${code}/board`;
  const layer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const uploading = useRef<AbortController | null>(null);
  const mediaDraftRef = useRef<MediaDraft | null>(null);
  const previewVideo = useRef<HTMLDivElement>(null);
  const previewControls = useRef<HTMLDivElement>(null);
  const settingsVideo = useRef<HTMLDivElement>(null);
  const settingsControls = useRef<HTMLDivElement>(null);
  const focusVideoSettings = useRef(false);
  const quickSend = useRef<BoardQuickVideo["sendAt"]>(null);
  const quickImageSend = useRef<BoardQuickImage["sendAt"]>(null);
  const dropDepth = useRef(0);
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
  const acknowledgedVideos = useRef(new Map<string, number>());
  const currentPlaybackEpochs = useRef(new Map<string, number>());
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
  const [mediaDraft, setMediaDraft] = useState<MediaDraft | null>(null);
  const [dismissedDraftId, setDismissedDraftId] = useState("");
  const [settingsId, setSettingsId] = useState("");
  const [pendingMediaOptions, setPendingMediaOptions] = useState(() => new Map<string, MediaPatch>());
  const keptVideo = useKeptMedia(code, videoStorage);
  const keptImage = useKeptMedia(code, imageStorage);
  const [videoAudio, setVideoAudio] = useBoardVideoAudio();
  const [selected, setSelected] = useState("");
  const [uploadStatus, setUploadStatus] = useState("");
  const [dropActive, setDropActive] = useState(false);
  const [finishedVideos, setFinishedVideos] = useState<Record<string, number>>({});
  const [closedLoops, setClosedLoops] = useState<Set<string>>(() => new Set());
  const [legacyVideoAspects, setLegacyVideoAspects] = useState<Record<string, number>>({});
  const [viewportAspect, setViewportAspect] = useState(1);
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [undoMessage, setUndoMessage] = useState("");
  const showPreviewControls = shown && Boolean(mediaDraft) && mediaDraft?.id !== dismissedDraftId && !uploadStatus;
  const draftKept = mediaDraft?.kind === "image-draft" ? keptImage : keptVideo;
  const tool = open && shown && ready && !confirmClear && !clearing && !undoing ? mode : "view";
  const editedMedia = settingsId ? items.find((item): item is Visual => item.id === settingsId && isVisual(item)) : undefined;
  const mediaPatch = pendingMediaOptions.get(settingsId);
  const mediaOptionsAvailable = shown && ready && !confirmClear && !clearing && !undoing && tool !== "draw" && tool !== "erase";
  const showMediaSettings = Boolean(editedMedia && mediaOptionsAvailable && (editedMedia.expiresAt === undefined || editedMedia.expiresAt > Date.now())
    && (editedMedia.kind === "image" || (!finishedVideos[watchedVideoKey(editedMedia)] && !closedLoops.has(watchedVideoKey(editedMedia)))));
  const mediaSettingsId = showMediaSettings ? editedMedia?.id : undefined;
  const previewSettingsId = showPreviewControls ? mediaDraft?.id : undefined;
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

  const positionControls = useCallback(() => {
    const surface = layer.current?.getBoundingClientRect();
    if (!surface) return;
    placeVideoControls(surface, previewVideo.current, previewControls.current, true);
    placeVideoControls(surface, settingsVideo.current, settingsControls.current, true);
  }, []);

  useLayoutEffect(positionControls);
  useLayoutEffect(() => {
    const surface = layer.current;
    if ((!showPreviewControls && !showMediaSettings) || !surface) return;
    const observer = new ResizeObserver(positionControls);
    const caption = settingsVideo.current?.querySelector(".room-board-video-caption");
    const previewCaption = previewVideo.current?.querySelector(".room-board-video-caption");
    for (const element of [surface, previewVideo.current, previewControls.current, settingsVideo.current, settingsControls.current, caption, previewCaption]) {
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", positionControls);
    window.addEventListener("projection-layout", positionControls);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", positionControls);
      window.removeEventListener("projection-layout", positionControls);
    };
  }, [showPreviewControls, showMediaSettings, editedMedia?.id, editedMedia?.caption, mediaDraft?.caption, positionControls]);

  useLayoutEffect(() => {
    if (!showMediaSettings || !focusVideoSettings.current) return;
    focusVideoSettings.current = false;
    settingsControls.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [showMediaSettings, editedMedia?.id]);

  useLayoutEffect(() => {
    quickSend.current = sendKeptVideo;
    quickImageSend.current = sendKeptImage;
  });
  const quickVideoFile = keptVideo.media;
  const quickImageFile = keptImage.media;
  useEffect(() => {
    onQuickVideoChange?.(quickVideoFile ? { code, label: quickVideoFile.file.name, muted: quickVideoFile.muted,
      sendAt: (clientX, clientY) => quickSend.current?.(clientX, clientY) } : null);
  }, [code, quickVideoFile, onQuickVideoChange]);
  useEffect(() => {
    onQuickImageChange?.(quickImageFile ? { code, label: quickImageFile.file.name, file: quickImageFile.file,
      sendAt: (clientX, clientY) => quickImageSend.current?.(clientX, clientY) } : null);
  }, [code, quickImageFile, onQuickImageChange]);
  useEffect(() => () => onQuickVideoChange?.(null), [onQuickVideoChange]);
  useEffect(() => () => onQuickImageChange?.(null), [onQuickImageChange]);

  useLayoutEffect(() => {
    const surface = layer.current;
    if (!surface) return;
    const measure = () => {
      const { width, height } = surface.getBoundingClientRect();
      if (width && height) setViewportAspect(width / height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
      uploading.current?.abort();
      if (mediaDraftRef.current) URL.revokeObjectURL(mediaDraftRef.current.src);
      if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
      liveTimer.current = null;
      writes.current.clear();
      liveIdle.current?.();
      liveIdle.current = null;
    };
  }, []);

  function updateMediaDraft(next: MediaDraft) {
    mediaDraftRef.current = next;
    setMediaDraft(next);
  }

  function updateMediaDraftFrame(media: MediaDraft, axis?: TiltAxis) {
    const { id, box, aspect, angle } = media;
    const current = mediaDraftRef.current;
    if (current?.id === id) updateMediaDraft({ ...current, box, aspect, angle, ...(axis ? { [axis]: media[axis] } : {}) });
  }

  function tiltOrigin(image: Transformable, axis: TiltAxis) {
    const activePreview = draft && isVisual(draft) && draft.id === image.id ? draft : image;
    const pending = pendingMediaOptions.get(image.id)?.[axis];
    return pending === undefined ? activePreview : { ...activePreview, [axis]: pending };
  }

  function previewTilt(image: Visual, axis: TiltAxis) {
    setPendingMediaOptions((current) => {
      const previous = current.get(image.id);
      if (previous?.[axis] === undefined) return current;
      const patch = { ...previous };
      delete patch[axis];
      return replaceMediaPatch(current, image.id, patch);
    });
    setDraft(image);
  }

  function updateMediaDraftOptions<K extends keyof MediaOptions>(key: K, value: MediaOptions[K]) {
    const current = mediaDraftRef.current;
    if (!current) return;
    if (key === "lifetime" && current.kind === "image-draft") updateMediaDraft({ ...current, lifetimeText: String(value) });
    else updateMediaDraft({ ...current, [key]: value });
  }

  function openMediaSettings(id: string, keyboard = false) {
    if (!mediaOptionsAvailable) return;
    setSelected(id);
    if (settingsId === id) {
      if (keyboard) settingsControls.current?.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    focusVideoSettings.current = keyboard;
    setSettingsId(id);
  }

  function changeMediaOption<K extends keyof MediaOptions>(key: K, value: MediaOptions[K]) {
    if (!editedMedia) return;
    const { id, kind } = editedMedia;
    const generation = clock.current.generation;
    const delayed = key === "lifetime";
    const writeKey = delayed ? lifetimeWriteKey(id) : optionWriteKey(id);
    const lifetime = delayed ? imageLifetime(String(value)) : undefined;
    if (lifetime === null) {
      writes.current.delete(writeKey);
      setPendingMediaOptions((current) => {
        const patch = current.get(id);
        if (patch?.lifetime === undefined) return current;
        const next = { ...patch };
        delete next.lifetime;
        return replaceMediaPatch(current, id, next);
      });
      flushLive();
      return;
    }
    let next: MediaOptions[keyof MediaOptions] | null = value;
    let baseline: MediaOptions[keyof MediaOptions] | null = mediaOptions(editedMedia)[key];
    if (delayed) {
      next = lifetime ?? null;
      baseline = editedMedia.kind === "image" ? editedMedia.lifetime ?? null : null;
    } else if (key === "caption") next = String(value).trim();
    if (next === baseline && pendingMediaOptions.get(id)?.[key] === undefined) return;
    setPendingMediaOptions((current) => {
      const patch = { ...current.get(id), [key]: value };
      return replaceMediaPatch(current, id, patch);
    });
    const queued = writes.current.get(writeKey);
    writes.current.set(writeKey, {
      id, action: kind === "image" ? "image-options" : "video-options", generation, final: queued?.final ?? false,
      options: { ...queued?.options, [key]: value }, data: { ...queued?.data, [key]: next },
      notBefore: delayed ? performance.now() + 450 : undefined,
    });
    flushLive();
  }

  function discardMediaDraft() {
    const current = mediaDraftRef.current;
    if (!current) return;
    if (gesture.current && "image" in gesture.current && gesture.current.image.id === current.id) gesture.current = null;
    URL.revokeObjectURL(current.src);
    mediaDraftRef.current = null;
    setMediaDraft(null);
    setSelected((selectedId) => selectedId === current.id ? "" : selectedId);
  }

  useEffect(() => {
    if (open) return;
    setSelected("");
    setMode("view");
    setConfirmClear(false);
  }, [open]);

  useEffect(() => {
    if (!open && !showMediaSettings) return;
    function deselect(event: globalThis.PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-board-image], .room-board-private-actions")) setSelected("");
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setMode("view");
      setSelected("");
      setConfirmClear(false);
      setSettingsId("");
    }
    document.addEventListener("pointerdown", deselect, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", deselect, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open, showMediaSettings]);

  useEffect(() => {
    if (!mediaSettingsId && !previewSettingsId) return;
    function dismissOutside(event: globalThis.PointerEvent) {
      const { target } = event;
      if (!(target instanceof Node)) return;
      if (mediaSettingsId && !settingsVideo.current?.contains(target) && !settingsControls.current?.contains(target)) {
        setSettingsId((current) => current === mediaSettingsId ? "" : current);
      }
      if (previewSettingsId && !previewVideo.current?.contains(target) && !previewControls.current?.contains(target)) {
        setDismissedDraftId(previewSettingsId);
      }
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [mediaSettingsId, previewSettingsId]);

  useEffect(() => { setShown(localStorage.getItem(visibilityKey) !== "false"); }, []);
  const videoHistoryKey = `projection-board-played-${code}`;
  useEffect(() => {
    try {
      const history: Record<string, number> = JSON.parse(sessionStorage.getItem(videoHistoryKey) || "{}");
      setFinishedVideos(Object.fromEntries(Object.entries(history).filter(([, until]) => until > Date.now())));
    } catch { setFinishedVideos({}); }
  }, [videoHistoryKey]);

  const reconcileVideoPlayback = useCallback((incoming: BoardItem[]) => {
    const updated = new Map(incoming.flatMap((item) => item.kind === "video" ? [[item.id, item.playbackEpoch ?? 0] as const] : []));
    if (!updated.size) return;
    for (const [id, epoch] of updated) currentPlaybackEpochs.current.set(id, epoch);
    const obsolete = (key: string) => {
      const { id, playbackEpoch } = readWatchedVideoKey(key);
      return updated.has(id) && updated.get(id) !== playbackEpoch;
    };
    for (const key of acknowledgedVideos.current.keys()) if (obsolete(key)) acknowledgedVideos.current.delete(key);
    setFinishedVideos((previous) => {
      const entries = Object.entries(previous);
      if (!entries.some(([key]) => obsolete(key))) return previous;
      const next = Object.fromEntries(entries.filter(([key]) => !obsolete(key)));
      try { sessionStorage.setItem(videoHistoryKey, JSON.stringify(next)); } catch {}
      return next;
    });
    setClosedLoops((previous) => {
      const next = [...previous].filter((key) => !obsolete(key));
      return next.length === previous.size ? previous : new Set(next);
    });
  }, [videoHistoryKey]);

  const rememberFinished = useCallback((videos: BoardVideo[]) => {
    setFinishedVideos((previous) => {
      const pending = videos.filter((video) => {
        const latest = currentPlaybackEpochs.current.get(video.id);
        return !video.loop && !previous[watchedVideoKey(video)] && (latest === undefined || latest === (video.playbackEpoch ?? 0));
      });
      if (!pending.length) return previous;
      const next = Object.fromEntries(Object.entries(previous).filter(([, until]) => until > Date.now()));
      for (const video of pending) next[watchedVideoKey(video)] = video.expiresAt;
      try { sessionStorage.setItem(videoHistoryKey, JSON.stringify(next)); } catch {}
      return next;
    });
  }, [videoHistoryKey]);

  function finishVideo(video: BoardVideo) {
    const latest = currentPlaybackEpochs.current.get(video.id);
    if (latest !== undefined && latest !== (video.playbackEpoch ?? 0)) return;
    setSelected((current) => current === video.id ? "" : current);
    setSettingsId((current) => current === video.id ? "" : current);
    setPendingMediaOptions((current) => replaceMediaPatch(current, video.id));
    if (video.loop) setClosedLoops((previous) => new Set(previous).add(watchedVideoKey(video)));
    else rememberFinished([video]);
  }

  useEffect(() => {
    if (shown) return;
    const videos = items.filter((item): item is BoardVideo => item.kind === "video" && !item.loop && item.expiresAt > Date.now());
    if (videos.length) rememberFinished(videos);
  }, [items, shown, rememberFinished]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function reportFinished() {
      const now = Date.now();
      const acknowledged = acknowledgedVideos.current;
      for (const [key, until] of acknowledged) if (until <= now) acknowledged.delete(key);
      const matchesEpoch = (id: string, playbackEpoch: number) => {
        const current = currentPlaybackEpochs.current.get(id);
        return current === undefined || current === playbackEpoch;
      };
      const pending = Object.entries(finishedVideos).filter(([key, until]) => until > now && !acknowledged.has(key));
      const results = await Promise.allSettled(pending.map(async ([key, until]) => {
        const { id, playbackEpoch } = readWatchedVideoKey(key);
        if (!matchesEpoch(id, playbackEpoch)) return;
        await mediaRequest<void>(boardMediaPath(code, id), getToken(), {
          body: { action: "played", playbackEpoch }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
        });
        if (matchesEpoch(id, playbackEpoch)) acknowledged.set(key, until);
      }));
      if (!controller.signal.aborted && results.some((result) => result.status === "rejected")) {
        timer = window.setTimeout(reportFinished, 2000);
      }
    }
    void reportFinished();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [code, getToken, finishedVideos]);

  useEffect(() => {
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
          setSettingsId("");
          setPendingMediaOptions(new Map());
        } else if (next.replace) {
          const known = new Set(next.items.filter(isVisual).map(({ id }) => id));
          setSettingsId((current) => known.has(current) ? current : "");
          setPendingMediaOptions((current) => {
            if ([...current.keys()].every((id) => known.has(id))) return current;
            return new Map([...current].filter(([id]) => known.has(id)));
          });
        }
        clock.current = { generation: next.generation, revision: next.revision };
        reconcileVideoPlayback(next.items);
        setItems((previous) => next.replace ? next.items : mergeItems(previous, next.items));
        setReady(true);
        idle = 0;
      } catch { idle++; }
      finally {
        reading = false;
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, document.hidden || !shown ? 900 : idle > 6 ? 230 : 115);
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
  }, [endpoint, getToken, shown, reconcileVideoPlayback]);

  async function save(id: string, action: string, body: Record<string, unknown> = {}, generation = clock.current.generation, signal?: AbortSignal) {
    if (generation < 0 || generation !== clock.current.generation) return false;
    try {
      const timeout = AbortSignal.timeout(6000);
      const response = await fetch(endpoint, { method: "POST", headers: {
        "Content-Type": "application/json", "X-Projection-Session": getToken(),
      }, body: JSON.stringify({ ...body, action, id, generation }), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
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
        setSettingsId("");
        setPendingMediaOptions(new Map());
      }
      latestWrite.current = Math.max(latestWrite.current, revision);
      setError("");
      if (Array.isArray(payload)) {
        const removed = new Set(payload);
        setSettingsId((current) => removed.has(current) ? "" : current);
        setPendingMediaOptions((current) => {
          if (![...removed].some((id) => current.has(id))) return current;
          return new Map([...current].filter(([id]) => !removed.has(id)));
        });
        setItems((previous) => previous.filter((entry) => !removed.has(entry.id)));
        setUndoMessage(removed.size ? "Dernier geste annulé." : "Aucun geste à annuler.");
      } else {
        if (payload?.kind === "video") reconcileVideoPlayback([payload]);
        if (action === "remove") {
          setSettingsId((current) => current === id ? "" : current);
          setPendingMediaOptions((current) => replaceMediaPatch(current, id));
        }
        setItems((previous) => action === "clear" ? [] : payload
          ? mergeItems(previous, [payload]) : previous.filter((entry) => entry.id !== id));
      }
      return true;
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le calque.");
      return false;
    }
  }

  function flushLive() {
    if (stopped.current || sendingLive.current) return;
    if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    liveTimer.current = null;
    if (!writes.current.size) {
      liveIdle.current?.();
      liveIdle.current = null;
      return;
    }
    const now = performance.now();
    const earliest = Math.min(...Array.from(writes.current.values(), (write) => write.notBefore ?? now));
    liveTimer.current = window.setTimeout(() => {
      liveTimer.current = null;
      const currentTime = performance.now();
      const entry = Array.from(writes.current.entries()).find(([, write]) => !write.notBefore || write.notBefore <= currentTime);
      if (!entry || stopped.current) {
        flushLive();
        return;
      }
      const [key, next] = entry;
      writes.current.delete(key);
      sendingLive.current = true;
      lastSent.current = performance.now();
      void save(next.id, next.action, next.data, next.generation).finally(() => {
        const options = next.options;
        if (options && !stopped.current && next.generation === clock.current.generation) {
          setPendingMediaOptions((current) => acknowledgeMediaPatch(current, next.id, options));
        }
        const active = gesture.current;
        const activeId = active && ("ink" in active ? active.ink.id : active.image.id);
        if (next.final && activeId !== next.id && !writes.current.has(next.id) && !writes.current.get(optionWriteKey(next.id))?.final) {
          setDraft((current) => current?.id === next.id ? null : current);
        }
        sendingLive.current = false;
        flushLive();
      });
    }, Math.max(0, earliest - now, 90 - (now - lastSent.current)));
  }

  function queueTilt(image: Visual, axis: TiltAxis, final: boolean, generation = clock.current.generation) {
    const action = image.kind === "image" ? "image-options" : "video-options";
    const key = optionWriteKey(image.id);
    const pending = writes.current.get(key);
    const data = { ...pending?.data, [axis]: image[axis] ?? 0 };
    const options = { ...pending?.options };
    delete options[axis];
    writes.current.set(key, { id: image.id, action, generation, data, final, options });
    flushLive();
  }

  function publishGesture(active: Gesture, final = false) {
    const item = "ink" in active ? active.ink : active.image;
    if (item.kind === "video-draft" || item.kind === "image-draft") return;
    if (!("ink" in active) && isTiltAxis(active.action)) {
      if (isVisual(item)) queueTilt(item, active.action, final, active.generation);
      return;
    }
    const update: LiveWrite = {
      id: item.id, action: isVisual(item) ? "move" : item.kind, generation: active.generation, final,
      data: "ink" in active ? { ...active.ink, gesture: active.group } : {
        box: active.image.box,
        ...(active.action === "rotate" ? { angle: active.image.angle } : {}),
        ...(active.action !== "rotate" && active.action !== "move" ? { aspect: active.image.aspect } : {}),
      },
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
      discardMediaDraft();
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

  function startImage(event: PointerEvent, image: Transformable, action: ImageAction) {
    if (tool === "draw" || tool === "erase" || confirmClear || clearing || gesture.current || undoBusy.current || event.button !== 0 || !layer.current) return;
    event.preventDefault();
    event.stopPropagation();
    setMode("image");
    setSelected(image.id);
    const original = isTiltAxis(action) ? tiltOrigin(image, action)
      : action === "move" || action === "rotate" || image.aspect ? image
      : { ...image, aspect: legacyVideoAspects[image.id] ?? mediaAspect(image.box.w * viewportAspect, image.box.h) };
    gesture.current = { pointer: event.pointerId, generation: clock.current.generation, origin: point(event), originAngle: pointerAngle(event, image.box), original, image: original, action };
    layer.current.setPointerCapture(event.pointerId);
  }

  function displayedBox(media: Transformable, screenAspect = viewportAspect) {
    return fitBoardBox(media.box, screenAspect, media.aspect ?? legacyVideoAspects[media.id]);
  }

  function resizeMedia<T extends Transformable>(media: T, dx: number, dy: number, action: BoardResizeAxis, proportional: boolean, screenAspect: number): T {
    if ((action === "height" || Math.abs(dx) < 0.5) && (action === "width" || Math.abs(dy) < 0.5)) return media;
    const fitted = displayedBox(media, screenAspect);
    const box = resizeBoardBox(fitted, dx, dy, action, proportional);
    const aspect = action === "both" && proportional
      ? media.aspect ?? legacyVideoAspects[media.id] ?? mediaAspect(fitted.w * screenAspect, fitted.h)
      : mediaAspect(box.w * screenAspect, box.h);
    return { ...media, box, aspect };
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
    } else if (action !== "move") {
      const area = layer.current!.getBoundingClientRect();
      const radians = angle * Math.PI / 180;
      const x = dx * Math.cos(radians) + dy * Math.sin(radians) * area.height / area.width;
      const y = dy * Math.cos(radians) - dx * Math.sin(radians) * area.width / area.height;
      if (isTiltAxis(action)) {
        const pixels = action === "tiltX" ? y * area.height / boardScale : x * area.width / boardScale;
        active.image = tiltMedia(original, action, pixels * 1.2);
      } else active.image = resizeMedia(original, x, y, action, event.shiftKey, area.width / area.height);
    } else {
      active.image = { ...original, box: placed(box, dx, dy) };
    }
    if (JSON.stringify(active.image) === JSON.stringify(previousImage)) return;
    active.changed = true;
    const axis = isTiltAxis(active.action) ? active.action : undefined;
    if (isMediaDraft(active.image)) updateMediaDraftFrame(active.image, axis);
    else {
      if (axis) previewTilt(active.image, axis);
      else setDraft(active.image);
      publishGesture(active);
    }
  }

  function finishGesture(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (event.type === "pointerup") updateGesture(event);
    gesture.current = null;
    if ("image" in active && isMediaDraft(active.image)) {
      if (active.action === "move" && !active.changed && event.type === "pointerup") {
        setDismissedDraftId("");
      }
      return;
    }
    if (event.type === "pointerup" && "image" in active && active.action === "move" && !active.changed) {
      openMediaSettings(active.image.id);
    }
    if ("ink" in active || active.changed) {
      publishGesture(active, true);
    } else setDraft(null);
  }

  function mediaBox(bounds: DOMRectReadOnly, width: number, height: number, edge: number, target?: BoardPoint): BoardBox {
    const ratio = width / height * bounds.height / bounds.width;
    const w = clamp(edge * Math.min(1, ratio), 8, edge);
    const h = clamp(edge / Math.max(1, ratio), 8, edge);
    const [x, y] = target ? [target[0] - w / 2, target[1] - h / 2] : [90, 90];
    return { x: clamp(x, 0, boardScale - w), y: clamp(y, 0, boardScale - h), w, h };
  }

  async function addMedia(originalFile?: File, target?: BoardPoint, fromClipboard = false) {
    if (!originalFile || uploading.current || !layer.current || !ready || (!shown && !fromClipboard)) return;
    if (mediaDraftRef.current) {
      setError("Envoie ou annule le média en préparation avant d’en ajouter un autre.");
      return;
    }
    const surface = shown ? layer.current : layer.current.closest(".screen-app");
    const bounds = surface?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const gif = gifFile(originalFile);
    const file = gif && !/\.gif$/i.test(originalFile.name)
      ? new File([originalFile], (originalFile.name || "image") + ".gif", { type: "image/gif", lastModified: originalFile.lastModified })
      : originalFile;
    const video = !gif && Boolean(filmType(file.name));
    if (video && file.size > boardVideoBytes || gif && file.size > boardGifBytes) {
      setError(video ? "La vidéo dépasse 150 Mo." : "Le GIF dépasse 25 Mo.");
      return;
    }
    const controller = new AbortController();
    uploading.current = controller;
    setError("");
    setUploadStatus(video ? "Préparation de la vidéo…" : gif ? "Préparation du GIF…" : "Préparation de l’image…");
    const generation = clock.current.generation;
    let src = "";
    try {
      src = URL.createObjectURL(file);
      const id = crypto.randomUUID();
      let next: MediaDraft;
      if (video) {
        const { duration, width, height } = await readVideoMetadata(src, controller.signal);
        if (duration > boardVideoMaxSeconds) throw new Error("Choisis une vidéo de deux heures maximum.");
        next = { kind: "video-draft", id, file, src, duration, muted: false, loop: false, caption: "",
          box: mediaBox(bounds, width, height, 340, target), aspect: mediaAspect(width, height) };
      } else {
        const bitmap = gif ? await createImageBitmap(file) : undefined;
        const prepared = bitmap ?? await prepareImage(file);
        const { width, height } = prepared;
        bitmap?.close();
        const box = fromClipboard ? pastedImageBox(bounds, width, height) : mediaBox(bounds, width, height, 280, target);
        next = { kind: "image-draft", id, file, src, box, aspect: mediaAspect(width, height), caption: "", lifetimeText: "",
          data: "data" in prepared ? prepared.data : undefined };
      }
      if (controller.signal.aborted || stopped.current || generation !== clock.current.generation) return;
      updateMediaDraft(next);
      src = "";
      if (!shown) showBoard();
      onOpen();
      setMode("image");
      setSelected(id);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Impossible de charger ce média.");
    } finally {
      if (src) URL.revokeObjectURL(src);
      if (uploading.current === controller) uploading.current = null;
      if (!stopped.current) setUploadStatus("");
    }
  }

  useBoardImagePaste(ready, (file) => { void addMedia(file, undefined, true); });

  function showBoard() {
    localStorage.setItem(visibilityKey, "true");
    setShown(true);
  }

  async function sharePreparedMedia(current: PreparedBoardVideo | PreparedBoardImage, draftId?: string, imageData?: string) {
    if (uploading.current || !ready || confirmClear || clearing || undoing) return;
    if (draftId && gesture.current && "image" in gesture.current && gesture.current.image.id === draftId) gesture.current = null;
    const { file } = current;
    const generation = clock.current.generation;
    const controller = new AbortController();
    uploading.current = controller;
    setError("");
    const name = "duration" in current ? "de la vidéo" : gifFile(file) ? "du GIF" : "de l’image";
    setUploadStatus("Envoi " + name + "…");
    try {
      const progress = (sent: number) => setUploadStatus("Envoi " + name + " · " + Math.round(sent / file.size * 100) + " %");
      let asset: Visual | undefined;
      let id: string;
      if ("duration" in current) {
        asset = await uploadBoardMedia(code, getToken(), file, { ...videoPlacement(current), generation }, controller.signal, progress);
        id = asset.id;
      } else if (gifFile(file)) {
        asset = await uploadBoardMedia(code, getToken(), file, { ...imagePlacement(current), generation }, controller.signal, progress);
        id = asset.id;
      } else {
        const image = imageData ?? (await prepareImage(file)).data;
        if (controller.signal.aborted || stopped.current || generation !== clock.current.generation) return;
        id = crypto.randomUUID();
        if (!await save(id, "image", { ...imagePlacement(current), image }, generation, controller.signal)) return;
      }
      if (stopped.current || generation !== clock.current.generation) return;
      if (draftId && mediaDraftRef.current?.id === draftId) {
        discardMediaDraft();
        setMode("image");
        setSelected(id);
      }
      const shared = asset;
      if (shared) setItems((previous) => mergeItems(previous, [shared]));
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Impossible d’envoyer ce média.");
    } finally {
      if (uploading.current === controller) uploading.current = null;
      if (!stopped.current) setUploadStatus("");
    }
  }

  function sendMediaDraft() {
    const current = mediaDraftRef.current;
    if (!shown || !current) return;
    if (current.kind === "video-draft") void sharePreparedMedia(current, current.id);
    else {
      const lifetime = imageLifetime(current.lifetimeText);
      if (lifetime !== null) void sharePreparedMedia({ ...current, lifetime }, current.id, current.data);
    }
  }

  function keepMediaDraft() {
    const current = mediaDraftRef.current;
    if (!current) return;
    if (current.kind === "video-draft") keptVideo.keep({ ...videoPlacement(current), file: current.file });
    else {
      const lifetime = imageLifetime(current.lifetimeText);
      if (lifetime !== null) keptImage.keep({ ...imagePlacement(current), file: current.file, lifetime });
    }
  }

  function sendKeptMedia(current: PreparedBoardVideo | PreparedBoardImage | null, clientX: number, clientY: number) {
    if (!current || !layer.current || uploading.current || !ready || confirmClear || clearing || undoing) return;
    const surface = shown ? layer.current : layer.current.closest(".screen-app");
    const bounds = surface?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const fitted = fitBoardBox(current.box, bounds.width / bounds.height, current.aspect);
    const w = clamp(fitted.w, 8, boardScale);
    const h = clamp(fitted.h, 8, boardScale);
    const x = clamp((clientX - bounds.left) / bounds.width * boardScale - w / 2, 0, boardScale - w);
    const y = clamp((clientY - bounds.top) / bounds.height * boardScale - h / 2, 0, boardScale - h);
    if (!shown) showBoard();
    void sharePreparedMedia({ ...current, box: { x, y, w, h } });
  }

  function sendKeptVideo(clientX: number, clientY: number) {
    sendKeptMedia(keptVideo.media, clientX, clientY);
  }

  function sendKeptImage(clientX: number, clientY: number) {
    sendKeptMedia(keptImage.media, clientX, clientY);
  }

  const receiveDrop = useEffectEvent((file: File, clientX: number, clientY: number) => {
    if (!layer.current) return;
    const bounds = layer.current.getBoundingClientRect();
    const target: BoardPoint = [clamp((clientX - bounds.left) / bounds.width * boardScale, 0, boardScale),
      clamp((clientY - bounds.top) / bounds.height * boardScale, 0, boardScale)];
    if (!filmType(file.name) && !gifFile(file) && !file.type.startsWith("image/")) {
      setError("Choisis un fichier image, GIF, MP4 ou WebM.");
      return;
    }
    void addMedia(file, target);
  });

  useEffect(() => {
    if (!ready || !shown || !layer.current) return;
    const surface = layer.current.closest(".screen-app");
    if (!surface) return;
    function accepts(event: DragEvent) {
      return !!event.dataTransfer && [...event.dataTransfer.types].includes("Files");
    }
    function enter(event: Event) {
      if (!(event instanceof DragEvent) || !accepts(event)) return;
      event.preventDefault();
      dropDepth.current++;
      setDropActive(true);
    }
    function over(event: Event) {
      if (!(event instanceof DragEvent) || !accepts(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = uploading.current ? "none" : "copy";
    }
    function leave(event: Event) {
      if (!(event instanceof DragEvent) || !accepts(event)) return;
      dropDepth.current = Math.max(0, dropDepth.current - 1);
      if (!dropDepth.current || !event.relatedTarget) { dropDepth.current = 0; setDropActive(false); }
    }
    function drop(event: Event) {
      if (!(event instanceof DragEvent) || !accepts(event)) return;
      event.preventDefault();
      event.stopPropagation();
      dropDepth.current = 0;
      setDropActive(false);
      const file = event.dataTransfer?.files[0];
      if (file) receiveDrop(file, event.clientX, event.clientY);
    }
    surface.addEventListener("dragenter", enter, true);
    surface.addEventListener("dragover", over, true);
    surface.addEventListener("dragleave", leave, true);
    surface.addEventListener("drop", drop, true);
    return () => {
      surface.removeEventListener("dragenter", enter, true);
      surface.removeEventListener("dragover", over, true);
      surface.removeEventListener("dragleave", leave, true);
      surface.removeEventListener("drop", drop, true);
      dropDepth.current = 0;
      setDropActive(false);
    };
  }, [ready, shown]);

  function toggleVisibility() {
    localStorage.setItem(visibilityKey, String(!shown));
    setShown(!shown);
    if (shown) {
      uploading.current?.abort();
      setMode("view");
      setSelected("");
    }
  }

  function imageKeys(event: KeyboardEvent, image: Transformable, action: ImageAction) {
    const directions: Record<string, BoardPoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const delta = directions[event.key];
    if (!delta || tool === "draw" || tool === "erase" || (isMediaDraft(image) && uploading.current)) return;
    event.preventDefault();
    setMode("image");
    setSelected(image.id);
    const [dx, dy] = delta;
    if (isTiltAxis(action)) {
      const original = tiltOrigin(image, action);
      const updated = tiltMedia(original, action, (dx || dy) * 5);
      if (updated === original) return;
      if (isMediaDraft(updated)) updateMediaDraftFrame(updated, action);
      else {
        previewTilt(updated, action);
        queueTilt(updated, action, true);
      }
      return;
    }
    const updated = action === "move" ? { ...image, box: placed(image.box, dx * 15, dy * 15) }
      : action === "rotate" ? { ...image, angle: normalAngle((image.angle ?? 0) + (dx || dy) * 5) }
      : resizeMedia(image, dx * 15, dy * 15, action, event.shiftKey, viewportAspect);
    if (updated === image) return;
    if (isMediaDraft(updated)) updateMediaDraftFrame(updated);
    else void save(image.id, "move", { box: updated.box, ...(action === "rotate" ? { angle: updated.angle }
      : action === "move" ? {} : { aspect: updated.aspect }) });
  }

  const visuals = items.filter(isVisual);
  const now = Date.now();
  const videos = visuals.filter((item): item is BoardVideo => {
    if (item.kind !== "video" || item.expiresAt <= now) return false;
    const key = watchedVideoKey(item);
    return !finishedVideos[key] && !closedLoops.has(key);
  });
  const images = visuals.filter((item): item is BoardImage => item.kind === "image" && (item.expiresAt === undefined || item.expiresAt > now));
  const nextExpiry = [...videos, ...images].reduce((earliest, visual) => Math.min(earliest, visual.expiresAt ?? Infinity), Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => {
      setFinishedVideos((previous) => ({ ...previous }));
    }, Math.max(0, nextExpiry - Date.now() + 10));
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
  const watched = new Set(videos.map((video) => video.id));
  const shownImages = new Set(images.map((image) => image.id));
  const media: Transformable[] = visuals.filter((item) => shownImages.has(item.id) || (shown && watched.has(item.id)));
  if (shown && mediaDraft) media.push(mediaDraft);
  const ink = items.filter((item): item is BoardInk => !isVisual(item));
  if (draft && !isVisual(draft)) {
    const index = ink.findIndex((entry) => entry.id === draft.id);
    if (index >= 0) ink[index] = draft;
    else ink.push(draft);
  }
  const editable = open && ready && !confirmClear && !clearing && !undoing && (tool === "view" || tool === "image");
  const editedFrame = draft && isVisual(draft) && draft.id === editedMedia?.id ? draft : editedMedia;
  const displayedMediaOptions = editedMedia && editedFrame ? { ...mediaOptions(editedMedia),
    tiltX: editedFrame.tiltX ?? 0, tiltY: editedFrame.tiltY ?? 0, ...mediaPatch } : undefined;
  const draftLifetimeInvalid = mediaDraft?.kind === "image-draft" && imageLifetime(mediaDraft.lifetimeText) === null;

  return <>
    <div ref={layer} className="room-board" data-tool={tool} data-drop-active={dropActive || undefined} data-deposit-control hidden={!shown}
      onPointerDown={startStroke} onPointerMove={updateGesture} onPointerUp={finishGesture}
      onPointerCancel={finishGesture} onLostPointerCapture={finishGesture}
      onDragStart={(event) => { if (tool === "draw" || tool === "erase") event.preventDefault(); }}>
      {media.map((image) => {
        const visibleImage = draft && isVisual(draft) && draft.id === image.id ? draft : image;
        const box = displayedBox(visibleImage);
        const angle = visibleImage.angle ?? 0;
        const privatePreview = isMediaDraft(image);
        const video = isVideo(image);
        const settingsAttached = !privatePreview && showMediaSettings && editedMedia?.id === image.id;
        const canTransform = settingsAttached || (editable && (!privatePreview || !uploadStatus));
        const canOpenSettings = mediaOptionsAvailable && (!privatePreview || !uploadStatus);
        const editing = canTransform && (image.id === selected || settingsAttached);
        const description = video ? "la vidéo" : "l’image";
        const settingsLabel = "Modifier les réglages de " + description;
        const pending = pendingMediaOptions.get(image.id);
        const tiltX = pending?.tiltX ?? visibleImage.tiltX ?? 0;
        const tiltY = pending?.tiltY ?? visibleImage.tiltY ?? 0;
        const opacity = pending?.opacity ?? visibleImage.opacity;
        const caption = (pending?.caption ?? image.caption)?.trim();
        return <div key={image.id} ref={privatePreview ? previewVideo : settingsAttached ? settingsVideo : undefined}
          className="room-board-image" data-board-image data-selected={editing || undefined}
          data-board-video-draft={image.kind === "video-draft" || undefined}
          data-board-image-draft={image.kind === "image-draft" || undefined}
          data-board-published-video={image.kind === "video" || undefined}
          data-board-published-image={image.kind === "image" || undefined}
          data-aspect={Boolean(visibleImage.aspect || legacyVideoAspects[image.id]) || undefined}
          style={{ left: `${box.x / 10}%`, top: `${box.y / 10}%`, width: `${box.w / 10}%`, height: `${box.h / 10}%`, "--board-angle": `${angle}deg` } as CSSProperties}>
          <div className="room-board-media-visual" style={{ "--board-tilt-x": `${tiltX}deg`, "--board-tilt-y": `${tiltY}deg`,
            "--board-media-opacity": opacity } as CSSProperties}>
            {image.kind === "video-draft" ? <video className="room-board-video" src={image.src} muted playsInline preload="auto" aria-label="Aperçu vidéo privé"/>
              : image.kind === "image-draft" ? <img src={image.src} alt="Aperçu privé de l’image" draggable={false}/>
              : image.kind === "video" ? <BoardVideoPlayer endpoint={boardMediaPath(code, image.id)} getToken={getToken} onFinished={() => finishVideo(image)}
                audio={videoAudio} sharedMuted={image.muted === true} loop={image.loop === true} playbackEpoch={image.playbackEpoch ?? 0}
                onAspect={image.aspect ? undefined : (aspect) => setLegacyVideoAspects((previous) => ({ ...previous, [image.id]: aspect }))}/>
                : <BoardRaster endpoint={endpoint} asset={image.mime === "image/gif" ? boardMediaPath(code, image.id) : undefined}
                  id={image.id} getToken={getToken}/>}
            {caption && <BoardVideoCaption text={caption}/>}
          </div>
          {(canTransform || canOpenSettings) && <button type="button" className="room-board-grab"
            data-open-video={!canTransform || undefined}
            aria-label={!editable ? settingsLabel : `Sélectionner ou déplacer ${description}`}
            aria-expanded={privatePreview ? showPreviewControls : settingsAttached}
            title={!privatePreview ? settingsLabel : undefined}
            onPointerDown={canTransform ? (event) => startImage(event, image, "move") : undefined}
            onClick={(event) => {
              if (privatePreview) {
                setDismissedDraftId("");
                setSelected(image.id);
              }
              else if (!canTransform || event.detail === 0) openMediaSettings(image.id, event.detail === 0);
            }} onKeyDown={canTransform ? (event) => imageKeys(event, image, "move") : undefined}/>}
          {editing && <>
            <button type="button" className="room-board-handle room-board-remove" aria-label={privatePreview ? "Retirer l’aperçu privé" : `Supprimer ${description}`}
              title={privatePreview ? "Retirer l’aperçu privé" : `Supprimer ${description}`} onClick={() => {
                if (privatePreview) discardMediaDraft();
                else { setSelected(""); void save(image.id, "remove"); }
              }}><X size={14}/></button>
            <button type="button" className="room-board-handle room-board-rotate" aria-label={`Faire pivoter ${description}`} title="Fais glisser pour faire pivoter"
              onPointerDown={(event) => startImage(event, image, "rotate")} onKeyDown={(event) => imageKeys(event, image, "rotate")}><RotateCw size={13}/></button>
            {tiltHandles.map(({ axis, label }) => <button key={axis} type="button"
              className={`room-board-handle room-board-tilt ${axis === "tiltX" ? "room-board-tilt-x" : "room-board-tilt-y"}`}
              aria-label={label} title={label} onPointerDown={(event) => startImage(event, image, axis)}
              onKeyDown={(event) => imageKeys(event, image, axis)}><Rotate3D size={13} aria-hidden="true"/></button>)}
            {(["width", "height", "both"] as const).map((axis) => <button key={axis} type="button"
              className={`room-board-handle room-board-resize room-board-resize-${axis}`}
              aria-label={axis === "width" ? `Modifier la largeur de ${description}`
                : axis === "height" ? `Modifier la hauteur de ${description}` : `Redimensionner ${description}`}
              title={axis === "both" ? "Redimensionner · Maj pour garder les proportions" : axis === "width" ? "Modifier la largeur" : "Modifier la hauteur"}
              onPointerDown={(event) => startImage(event, image, axis)} onKeyDown={(event) => imageKeys(event, image, axis)}>
              <span aria-hidden="true">{axis === "width" ? "↔" : axis === "height" ? "↕" : "↘"}</span>
            </button>)}
          </>}
        </div>;
      })}
      <BoardDrawing ink={ink}/>
      {dropActive && <div className="room-board-drop-hint" aria-hidden="true">Dépose le média ici</div>}
    </div>
    {showPreviewControls && mediaDraft && <div ref={previewControls} className="room-board-private-actions"
        role="group" aria-label={`Aperçu privé de ${isVideo(mediaDraft) ? "la vidéo" : "l’image"}`} data-deposit-control
        onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("textarea, input")) event.stopPropagation();
        }}>
        <BoardMediaOptionFields video={isVideo(mediaDraft)} value={mediaOptions(mediaDraft)} onChange={updateMediaDraftOptions}/>
        <div className="room-board-actions">
          <button type="button" className="button secondary" title={draftKept.media ? "Remplacer le média gardé" : undefined}
            disabled={draftKept.status === "saving" || draftLifetimeInvalid} onClick={keepMediaDraft}>Garder pour le clic droit</button>
          <button type="button" className="button secondary" onClick={discardMediaDraft}>Annuler la préparation</button>
          <button type="button" className="button primary" disabled={confirmClear || clearing || undoing || draftLifetimeInvalid} onClick={sendMediaDraft}>Envoyer</button>
        </div>
        {draftKept.feedback && <span className={draftKept.issue ? "room-board-kept-notice" : undefined} role="status">{draftKept.feedback}</span>}
      </div>}
      {showMediaSettings && editedMedia && displayedMediaOptions && <div ref={settingsControls}
        className="room-board-private-actions room-board-video-settings" role="group" aria-label={`Réglages de ${isVideo(editedMedia) ? "la vidéo" : "l’image"} du calque`}
        data-deposit-control onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("textarea, input")) event.stopPropagation();
        }}>
        <header className="room-board-video-settings-head">
          <strong>Réglages de {isVideo(editedMedia) ? "la vidéo" : "l’image"}</strong>
          <button type="button" className="icon-btn" aria-label={`Fermer les réglages de ${isVideo(editedMedia) ? "la vidéo" : "l’image"}`}
            onClick={() => setSettingsId("")}><X size={15}/></button>
        </header>
        <BoardMediaOptionFields key={editedMedia.id} video={isVideo(editedMedia)} value={displayedMediaOptions} onChange={changeMediaOption}/>
        <small>Modifications partagées en direct</small>
      </div>}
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
          <button type="button" className="icon-btn" aria-label="Déplacer ou redimensionner les médias" title="Déplacer ou redimensionner les médias"
            aria-pressed={tool === "image"} disabled={!shown || !ready || !media.length || confirmClear}
            onClick={() => setMode(tool === "image" ? "view" : "image")}><Move size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Ajouter une image au calque" title="Ajouter une image ou un GIF" disabled={!shown || !ready || Boolean(uploadStatus) || Boolean(mediaDraft) || confirmClear}
            onClick={() => input.current?.click()}><ImagePlus size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Ajouter une vidéo temporaire" title="Ajouter une vidéo temporaire · 150 Mo max"
            disabled={!shown || !ready || Boolean(uploadStatus) || Boolean(mediaDraft) || confirmClear}
            onClick={() => videoInput.current?.click()}><FileVideo size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Annuler le dernier geste" title="Annuler · Ctrl+Z ou ⌘Z"
            aria-keyshortcuts="Control+Z Meta+Z" disabled={!ready || !shown || clearing || confirmClear || undoing}
            onClick={() => void undoBoard()}><Undo2 size={16}/></button>
          <button type="button" className="icon-btn clear-room-board" aria-label="Tout effacer du calque" title="Tout effacer"
            disabled={!ready || (!items.length && !draft && !mediaDraft) || clearing || confirmClear || undoing}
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
        <BoardVideoAudioControls audio={videoAudio} onChange={setVideoAudio}/>
        <KeptMediaControl storage="vidéo" {...keptVideo}/>
        <KeptMediaControl storage="image" {...keptImage}/>
        {[keptVideo, keptImage].map((kept, index) => (!(showPreviewControls && kept === draftKept) && kept.feedback)
          ? <span key={index} className={kept.issue ? "room-board-kept-notice" : undefined} role="status">{kept.feedback}</span> : null)}
        {undoMessage && <span role="status">{undoMessage}</span>}
    </section>}
    {(uploadStatus || error) && <div className="room-board-transfer" data-deposit-control role={error ? "alert" : "status"}>
      {error || uploadStatus}
      {error ? <button type="button" className="icon-btn" aria-label="Fermer le message" onClick={() => setError("")}><X size={15}/></button> :
        <button type="button" className="icon-btn" aria-label="Annuler l’envoi" onClick={() => uploading.current?.abort()}><X size={15}/></button>}
    </div>}
    <input ref={videoInput} type="file" accept=".mp4,.m4v,.webm,video/mp4,video/webm" hidden
      onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void addMedia(file); }}/>
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden
      onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void addMedia(file); }}/>
  </>;
}
