"use client";

import { Eye, EyeOff, Eraser, FileVideo, ImagePlus, Move, Pencil, Pipette, RotateCw, Trash2, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { filmType } from "@/lib/film-format";
import { fitBoardBox, resizeBoardBox, type BoardResizeAxis } from "@/lib/board-transform";
import { boardColors, boardGifBytes, boardImageBytes, boardMaxPoints, boardMediaPath, boardScale, boardVideoBytes, boardVideoCaptionMaxLength, boardVideoMaxSeconds,
  type BoardBox, type BoardImage, type BoardInk, type BoardItem, type BoardPoint, type BoardSnapshot, type BoardVideo } from "@/lib/room-board";
import { mediaRequest, uploadBoardMedia } from "./file-upload";
import { BoardVideoAudioControls, BoardVideoPlayer, useBoardVideoAudio } from "./board-video";
import { BoardVideoCaption } from "./board-video-caption";
import { pastedImageBox, useBoardImagePaste } from "./board-image-paste";
import { loadKeptBoardVideo, removeKeptBoardVideo, saveKeptBoardVideo, type PreparedBoardVideo } from "./kept-board-video";

type Mode = "view" | "draw" | "image" | "erase";
type Visual = BoardImage | BoardVideo;
type VideoDraft = PreparedBoardVideo & { kind: "video-draft"; id: string; src: string };
type VideoOptions = Pick<PreparedBoardVideo, "muted" | "loop" | "caption">;
type VideoEdit = { id: string; patch: Partial<VideoOptions> };
type KeptStorageIssue = "load" | "save" | "remove";
export type BoardQuickVideo = { code: string; label: string; muted: boolean; sendAt(clientX: number, clientY: number): void };
type Transformable = Visual | VideoDraft;
type ImageAction = "move" | BoardResizeAxis | "rotate";
type Gesture = { pointer: number; generation: number } & (
  { ink: BoardInk; group: string } |
  { origin: BoardPoint; originAngle: number; original: Transformable; image: Transformable; action: ImageAction; changed?: boolean }
);
type LiveWrite = { id: string; action: string; data: Record<string, unknown>; generation: number; final: boolean };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
const normalAngle = (angle: number) => ((Math.round(angle) % 360 + 540) % 360) - 180;
const mediaAspect = (width: number, height: number) => Math.min(boardScale, Math.max(1 / boardScale, width / height));
function mergeItems(previous: BoardItem[], incoming: BoardItem[]) {
  const merged = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  return [...merged.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.id.localeCompare(b.id));
}

const visibilityKey = "projection-board-visible";
const keptStorageMessage: Record<KeptStorageIssue, string> = {
  load: "La vidéo enregistrée ne peut pas être retrouvée dans ce navigateur.",
  save: "Vidéo gardée dans cet onglet seulement. L’enregistrement dans le navigateur a échoué.",
  remove: "La vidéo a été retirée de cet onglet. Réessaie d’effacer sa copie enregistrée.",
};

function placed(box: BoardBox, dx: number, dy: number): BoardBox {
  return { ...box, x: clamp(box.x + dx, 0, boardScale - box.w), y: clamp(box.y + dy, 0, boardScale - box.h) };
}

const isVisual = (item: BoardItem): item is Visual => item.kind === "image" || item.kind === "video";
const gifFile = (file: File) => /\.gif$/i.test(file.name);

function videoPlacement({ box, aspect, angle, duration, muted, loop, caption }: PreparedBoardVideo) {
  return { box, aspect, angle, duration, muted, loop, caption };
}

function videoOptions(video: BoardVideo): VideoOptions {
  return { muted: video.muted === true, loop: video.loop === true, caption: video.caption ?? "" };
}

function watchedVideoKey({ id, playbackEpoch }: BoardVideo) {
  return playbackEpoch ? `${id}:${playbackEpoch}` : id;
}

function readWatchedVideoKey(key: string) {
  const [id, epoch] = key.split(":");
  return { id, playbackEpoch: Number(epoch ?? 0) };
}

function BoardVideoOptionFields({ value, onChange, disabled }: {
  value: VideoOptions; onChange<K extends keyof VideoOptions>(key: K, value: VideoOptions[K]): void; disabled?: boolean;
}) {
  return <>
    <div className="room-board-private-options">
      <label><input type="checkbox" checked={value.muted} disabled={disabled}
        onChange={(event) => onChange("muted", event.currentTarget.checked)}/> Sans son pour tout le salon</label>
      <label><input type="checkbox" checked={value.loop} disabled={disabled}
        onChange={(event) => onChange("loop", event.currentTarget.checked)}/> Lire en boucle</label>
    </div>
    <label className="room-board-private-caption">Texte sous la vidéo
      <textarea maxLength={boardVideoCaptionMaxLength} rows={2} placeholder="Facultatif" value={value.caption} disabled={disabled}
        onChange={(event) => onChange("caption", event.currentTarget.value)}/>
    </label>
  </>;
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

export function RoomBoard({ code, getToken, anchor, open, onOpen, onClose, onQuickVideoChange }: {
  code: string; getToken(): string; anchor: HTMLButtonElement | null; open: boolean; onOpen(): void; onClose(): void;
  onQuickVideoChange?(quick: BoardQuickVideo | null): void;
}) {
  const endpoint = `/api/rooms/${code}/board`;
  const layer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const uploading = useRef<AbortController | null>(null);
  const videoDraftRef = useRef<VideoDraft | null>(null);
  const previewVideo = useRef<HTMLDivElement>(null);
  const previewControls = useRef<HTMLDivElement>(null);
  const settingsVideo = useRef<HTMLDivElement>(null);
  const settingsControls = useRef<HTMLDivElement>(null);
  const focusVideoSettings = useRef(false);
  const savingVideoOptions = useRef(false);
  const quickSend = useRef<BoardQuickVideo["sendAt"]>(null);
  const keptVersion = useRef(0);
  const storedVideoPresent = useRef<boolean | null>(null);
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
  const [videoDraft, setVideoDraft] = useState<VideoDraft | null>(null);
  const [videoEdit, setVideoEdit] = useState<VideoEdit | null>(null);
  const [optionsBusy, setOptionsBusy] = useState(false);
  const [optionsApplied, setOptionsApplied] = useState(false);
  const [keptVideo, setKeptVideo] = useState<PreparedBoardVideo | null>(null);
  const [keptStorageIssue, setKeptStorageIssue] = useState<KeptStorageIssue | null>(null);
  const [keptSaveStatus, setKeptSaveStatus] = useState<"saving" | "saved" | null>(null);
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
  const showPreviewControls = shown && Boolean(videoDraft) && !uploadStatus;
  const keptFeedback = keptStorageIssue ? keptStorageMessage[keptStorageIssue]
    : keptSaveStatus === "saving" ? "Enregistrement dans ce navigateur…"
    : keptSaveStatus === "saved" ? "Vidéo gardée dans ce navigateur" : "";
  const tool = open && shown && ready && !confirmClear && !clearing && !undoing ? mode : "view";
  const editedVideo = videoEdit ? items.find((item): item is BoardVideo => item.id === videoEdit.id && item.kind === "video") : undefined;
  const videoOptionsAvailable = shown && ready && !confirmClear && !clearing && !undoing && tool !== "draw" && tool !== "erase";
  const showVideoSettings = Boolean(editedVideo && videoOptionsAvailable && editedVideo.expiresAt > Date.now()
    && !finishedVideos[watchedVideoKey(editedVideo)] && !closedLoops.has(watchedVideoKey(editedVideo)));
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
    placeVideoControls(surface, previewVideo.current, previewControls.current);
    placeVideoControls(surface, settingsVideo.current, settingsControls.current, true);
  }, []);

  useLayoutEffect(positionControls);
  useLayoutEffect(() => {
    const surface = layer.current;
    if ((!showPreviewControls && !showVideoSettings) || !surface) return;
    const observer = new ResizeObserver(positionControls);
    const caption = settingsVideo.current?.querySelector(".room-board-video-caption");
    for (const element of [surface, previewVideo.current, previewControls.current, settingsVideo.current, settingsControls.current, caption]) {
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", positionControls);
    window.addEventListener("projection-layout", positionControls);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", positionControls);
      window.removeEventListener("projection-layout", positionControls);
    };
  }, [showPreviewControls, showVideoSettings, editedVideo?.id, editedVideo?.caption, positionControls]);

  useLayoutEffect(() => {
    if (!showVideoSettings || !focusVideoSettings.current) return;
    focusVideoSettings.current = false;
    settingsControls.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [showVideoSettings, editedVideo?.id]);

  useLayoutEffect(() => {
    quickSend.current = sendKeptVideo;
  });
  useEffect(() => {
    let active = true;
    const version = keptVersion.current;
    void loadKeptBoardVideo(code).then((video) => {
      if (!active) return;
      storedVideoPresent.current = Boolean(video);
      if (version === keptVersion.current) setKeptVideo(video);
    }, () => {
      if (active && version === keptVersion.current) setKeptStorageIssue("load");
    });
    return () => { active = false; };
  }, [code]);
  useEffect(() => {
    onQuickVideoChange?.(keptVideo ? { code, label: keptVideo.file.name, muted: keptVideo.muted,
      sendAt: (clientX, clientY) => quickSend.current?.(clientX, clientY) } : null);
  }, [code, keptVideo, onQuickVideoChange]);
  useEffect(() => () => onQuickVideoChange?.(null), [onQuickVideoChange]);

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
      if (videoDraftRef.current) URL.revokeObjectURL(videoDraftRef.current.src);
      if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
      liveTimer.current = null;
      writes.current.clear();
      liveIdle.current?.();
      liveIdle.current = null;
    };
  }, []);

  function updateVideoDraft(next: VideoDraft) {
    videoDraftRef.current = next;
    setVideoDraft(next);
  }

  function updateVideoDraftFrame({ id, box, aspect, angle }: VideoDraft) {
    const current = videoDraftRef.current;
    if (current?.id === id) updateVideoDraft({ ...current, box, aspect, angle });
  }

  function updateVideoDraftOptions(options: Partial<Pick<VideoDraft, "muted" | "loop" | "caption">>) {
    const current = videoDraftRef.current;
    if (current) updateVideoDraft({ ...current, ...options });
  }

  function openVideoSettings(id: string, keyboard = false) {
    if (!videoOptionsAvailable || savingVideoOptions.current) return;
    setSelected(id);
    if (videoEdit?.id === id) {
      if (keyboard) settingsControls.current?.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    focusVideoSettings.current = keyboard;
    setOptionsApplied(false);
    setVideoEdit({ id, patch: {} });
  }

  function changeVideoOption<K extends keyof VideoOptions>(key: K, value: VideoOptions[K]) {
    if (!editedVideo) return;
    const baseline = videoOptions(editedVideo);
    setOptionsApplied(false);
    setVideoEdit((current) => {
      if (current?.id !== editedVideo.id) return current;
      const patch = { ...current.patch };
      if (value === baseline[key]) delete patch[key];
      else patch[key] = value;
      return { id: current.id, patch };
    });
  }

  async function applyVideoOptions() {
    if (!editedVideo || !videoEdit || savingVideoOptions.current) return;
    const baseline = videoOptions(editedVideo);
    const { muted, loop, caption } = videoEdit.patch;
    const patch: Partial<VideoOptions> = {};
    if (muted !== undefined && muted !== baseline.muted) patch.muted = muted;
    if (loop !== undefined && loop !== baseline.loop) patch.loop = loop;
    if (caption !== undefined && caption.trim() !== baseline.caption) patch.caption = caption.trim();
    const { id } = editedVideo;
    if (!Object.keys(patch).length) {
      setVideoEdit({ id, patch: {} });
      return;
    }
    savingVideoOptions.current = true;
    setOptionsBusy(true);
    const saved = await save(id, "video-options", patch);
    savingVideoOptions.current = false;
    if (stopped.current) return;
    setOptionsBusy(false);
    if (saved) {
      setVideoEdit((current) => current?.id === id ? { id, patch: {} } : current);
      setOptionsApplied(true);
    }
  }

  function discardVideoDraft() {
    const current = videoDraftRef.current;
    if (!current) return;
    if (gesture.current && "image" in gesture.current && gesture.current.image.id === current.id) gesture.current = null;
    URL.revokeObjectURL(current.src);
    videoDraftRef.current = null;
    setVideoDraft(null);
    setSelected((selectedId) => selectedId === current.id ? "" : selectedId);
  }

  useEffect(() => {
    if (open) return;
    setSelected("");
    setMode("view");
    setConfirmClear(false);
  }, [open]);

  useEffect(() => {
    if (!open && !showVideoSettings) return;
    function deselect(event: globalThis.PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-board-image], .room-board-private-actions")) setSelected("");
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setMode("view");
      setSelected("");
      setConfirmClear(false);
      setVideoEdit(null);
    }
    document.addEventListener("pointerdown", deselect, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", deselect, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open, showVideoSettings]);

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
    setVideoEdit((current) => current?.id === video.id ? null : current);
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
          setVideoEdit(null);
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
        setVideoEdit(null);
      }
      latestWrite.current = Math.max(latestWrite.current, revision);
      setError("");
      if (Array.isArray(payload)) {
        const removed = new Set(payload);
        setItems((previous) => previous.filter((entry) => !removed.has(entry.id)));
        setUndoMessage(removed.size ? "Dernier geste annulé." : "Aucun geste à annuler.");
      } else {
        if (payload?.kind === "video") reconcileVideoPlayback([payload]);
        if (action === "remove") setVideoEdit((current) => current?.id === id ? null : current);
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
    if (item.kind === "video-draft") return;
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
      discardVideoDraft();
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
    const original = action === "move" || action === "rotate" || image.aspect ? image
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
      active.image = resizeMedia(original, x, y, action, event.shiftKey, area.width / area.height);
    } else {
      active.image = { ...original, box: placed(box, dx, dy) };
    }
    if (JSON.stringify(active.image) === JSON.stringify(previousImage)) return;
    active.changed = true;
    if (active.image.kind === "video-draft") updateVideoDraftFrame(active.image);
    else {
      setDraft(active.image);
      publishGesture(active);
    }
  }

  function finishGesture(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (event.type === "pointerup") updateGesture(event);
    gesture.current = null;
    if ("image" in active && active.image.kind === "video-draft") return;
    if (event.type === "pointerup" && "image" in active && active.image.kind === "video" && active.action === "move" && !active.changed) {
      openVideoSettings(active.image.id);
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

  async function addMedia(file?: File, target?: BoardPoint, fromClipboard = false) {
    if (!file || uploading.current || !layer.current || !ready || (!shown && !fromClipboard)) return;
    const surface = shown ? layer.current : layer.current.closest(".screen-app");
    const bounds = surface?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const video = Boolean(filmType(file.name));
    const gif = gifFile(file);
    if (video && videoDraftRef.current) {
      setError("Envoie ou annule la vidéo en préparation avant d’en ajouter une autre.");
      return;
    }
    if (video && file.size > boardVideoBytes || gif && file.size > boardGifBytes) {
      setError(video ? "La vidéo dépasse 150 Mo." : "Le GIF dépasse 25 Mo.");
      return;
    }
    const controller = new AbortController();
    uploading.current = controller;
    setError("");
    setUploadStatus(video ? "Préparation de la vidéo…" : gif ? "Préparation du GIF…" : "Préparation de l’image…");
    const generation = clock.current.generation;
    let previewUrl = "";
    try {
      if (video) {
        previewUrl = URL.createObjectURL(file);
        const { duration, width, height } = await readVideoMetadata(previewUrl, controller.signal);
        if (duration > boardVideoMaxSeconds) throw new Error("Choisis une vidéo de deux heures maximum.");
        if (controller.signal.aborted || stopped.current || generation !== clock.current.generation) return;
        const id = crypto.randomUUID();
        updateVideoDraft({ kind: "video-draft", id, file, src: previewUrl, duration, muted: false, loop: false, caption: "",
          box: mediaBox(bounds, width, height, 340, target), aspect: mediaAspect(width, height) });
        previewUrl = "";
        onOpen();
        setMode("image");
        setSelected(id);
      } else if (gif) {
        const metadata = await createImageBitmap(file);
        const box = mediaBox(bounds, metadata.width, metadata.height, 280, target);
        const aspect = mediaAspect(metadata.width, metadata.height);
        metadata.close();
        if (controller.signal.aborted || generation !== clock.current.generation) return;
        const item = await uploadBoardMedia(code, getToken(), file, { box, aspect, generation }, controller.signal, (sent) => {
          setUploadStatus(`Envoi du GIF · ${Math.round(sent / file.size * 100)} %`);
        });
        if (stopped.current || generation !== clock.current.generation) return;
        setItems((previous) => mergeItems(previous, [item]));
        if (target) onOpen();
        setMode("image");
        setSelected(item.id);
      } else {
        const image = await prepareImage(file);
        if (controller.signal.aborted || generation !== clock.current.generation) return;
        const id = crypto.randomUUID();
        const box = fromClipboard ? pastedImageBox(bounds, image.width, image.height) : mediaBox(bounds, image.width, image.height, 280, target);
        const data = { image: image.data, box, aspect: mediaAspect(image.width, image.height) };
        if (fromClipboard) {
          if (!await save(id, "image", data, generation)
            || controller.signal.aborted || stopped.current || generation !== clock.current.generation) return;
          if (!shown) {
            localStorage.setItem(visibilityKey, "true");
            setShown(true);
          }
          onOpen();
          setMode("image");
          setSelected(id);
          return;
        }
        if (target) onOpen();
        setMode("image");
        setSelected(id);
        await save(id, "image", data, generation);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Impossible de charger ce média.");
    } finally {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (uploading.current === controller) uploading.current = null;
      if (!stopped.current) setUploadStatus("");
    }
  }

  useBoardImagePaste(ready, (file) => { void addMedia(file, undefined, true); });

  async function sharePreparedVideo(current: PreparedBoardVideo, draftId?: string) {
    if (uploading.current || !ready || confirmClear || clearing || undoing) return;
    if (draftId && gesture.current && "image" in gesture.current && gesture.current.image.id === draftId) gesture.current = null;
    const { file } = current;
    const generation = clock.current.generation;
    const controller = new AbortController();
    uploading.current = controller;
    setError("");
    setUploadStatus("Envoi de la vidéo…");
    try {
      const item = await uploadBoardMedia(code, getToken(), file, { ...videoPlacement(current), generation }, controller.signal, (sent) => {
        setUploadStatus(`Envoi de la vidéo · ${Math.round(sent / file.size * 100)} %`);
      });
      if (stopped.current || generation !== clock.current.generation) return;
      if (draftId && videoDraftRef.current?.id === draftId) {
        discardVideoDraft();
        setMode("image");
        setSelected(item.id);
      }
      setItems((previous) => mergeItems(previous, [item]));
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Impossible d’envoyer cette vidéo.");
    } finally {
      if (uploading.current === controller) uploading.current = null;
      if (!stopped.current) setUploadStatus("");
    }
  }

  function sendVideoDraft() {
    const current = videoDraftRef.current;
    if (shown && current) void sharePreparedVideo(current, current.id);
  }

  function keepVideoDraft() {
    const current = videoDraftRef.current;
    if (!current || keptSaveStatus === "saving") return;
    const version = ++keptVersion.current;
    const video = { ...videoPlacement(current), file: current.file };
    setKeptVideo(video);
    setKeptStorageIssue(null);
    setKeptSaveStatus("saving");
    void saveKeptBoardVideo(code, video).then(() => {
      if (stopped.current) return;
      storedVideoPresent.current = true;
      if (version === keptVersion.current) setKeptSaveStatus("saved");
    }, () => {
      if (stopped.current || version !== keptVersion.current) return;
      setKeptSaveStatus(null);
      setKeptStorageIssue("save");
    });
  }

  function forgetKeptVideo() {
    const version = ++keptVersion.current;
    setKeptVideo(null);
    setKeptStorageIssue(null);
    setKeptSaveStatus(null);
    void removeKeptBoardVideo(code).then(() => {
      if (!stopped.current) storedVideoPresent.current = false;
    }, () => {
      if (!stopped.current && version === keptVersion.current && storedVideoPresent.current !== false) setKeptStorageIssue("remove");
    });
  }

  function sendKeptVideo(clientX: number, clientY: number) {
    if (!keptVideo || !layer.current || uploading.current || !ready || confirmClear || clearing || undoing) return;
    const surface = shown ? layer.current : layer.current.closest(".screen-app");
    const bounds = surface?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const fitted = fitBoardBox(keptVideo.box, bounds.width / bounds.height, keptVideo.aspect);
    const w = clamp(fitted.w, 8, boardScale);
    const h = clamp(fitted.h, 8, boardScale);
    const x = clamp((clientX - bounds.left) / bounds.width * boardScale - w / 2, 0, boardScale - w);
    const y = clamp((clientY - bounds.top) / bounds.height * boardScale - h / 2, 0, boardScale - h);
    if (!shown) {
      localStorage.setItem(visibilityKey, "true");
      setShown(true);
    }
    void sharePreparedVideo({ ...keptVideo, box: { x, y, w, h } });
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
    if (!delta || tool === "draw" || tool === "erase" || (image.kind === "video-draft" && uploading.current)) return;
    event.preventDefault();
    setMode("image");
    setSelected(image.id);
    const [dx, dy] = delta;
    const updated = action === "move" ? { ...image, box: placed(image.box, dx * 15, dy * 15) }
      : action === "rotate" ? { ...image, angle: normalAngle((image.angle ?? 0) + (dx || dy) * 5) }
      : resizeMedia(image, dx * 15, dy * 15, action, event.shiftKey, viewportAspect);
    if (updated === image) return;
    if (updated.kind === "video-draft") updateVideoDraftFrame(updated);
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
  const nextExpiry = videos.reduce((earliest, video) => Math.min(earliest, video.expiresAt), Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => {
      setFinishedVideos((previous) => ({ ...previous }));
    }, Math.max(0, nextExpiry - Date.now() + 10));
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
  const watched = new Set(videos.map((video) => video.id));
  const media: Transformable[] = visuals.filter((item) => item.kind === "image" || (shown && watched.has(item.id)));
  if (shown && videoDraft) media.push(videoDraft);
  const ink = items.filter((item): item is BoardInk => !isVisual(item));
  if (draft && !isVisual(draft)) {
    const index = ink.findIndex((entry) => entry.id === draft.id);
    if (index >= 0) ink[index] = draft;
    else ink.push(draft);
  }
  const editable = open && ready && !confirmClear && !clearing && !undoing && (tool === "view" || tool === "image");
  const displayedVideoOptions = editedVideo && videoEdit ? { ...videoOptions(editedVideo), ...videoEdit.patch } : undefined;

  return <>
    <div ref={layer} className="room-board" data-tool={tool} data-drop-active={dropActive || undefined} data-deposit-control hidden={!shown}
      onPointerDown={startStroke} onPointerMove={updateGesture} onPointerUp={finishGesture}
      onPointerCancel={finishGesture} onLostPointerCapture={finishGesture}
      onDragStart={(event) => { if (tool === "draw" || tool === "erase") event.preventDefault(); }}>
      {media.map((image) => {
        const visibleImage = draft && isVisual(draft) && draft.id === image.id ? draft : image;
        const box = displayedBox(visibleImage);
        const angle = visibleImage.angle ?? 0;
        const privatePreview = image.kind === "video-draft";
        const publishedVideo = image.kind === "video";
        const settingsAttached = publishedVideo && showVideoSettings && editedVideo?.id === image.id;
        const canTransform = settingsAttached || (editable && (!privatePreview || !uploadStatus));
        const editing = canTransform && (image.id === selected || settingsAttached);
        const description = image.kind === "image" ? "l’image" : "la vidéo";
        return <div key={image.id} ref={privatePreview ? previewVideo : settingsAttached ? settingsVideo : undefined}
          className="room-board-image" data-board-image data-selected={editing || undefined}
          data-board-video-draft={privatePreview || undefined}
          data-board-published-video={publishedVideo || undefined}
          data-aspect={Boolean(visibleImage.aspect || legacyVideoAspects[image.id]) || undefined}
          style={{ left: `${box.x / 10}%`, top: `${box.y / 10}%`, width: `${box.w / 10}%`, height: `${box.h / 10}%`, "--board-angle": `${angle}deg` } as CSSProperties}>
          {privatePreview ? <video className="room-board-video" src={image.src} muted playsInline preload="auto" aria-label="Aperçu vidéo privé"/>
            : image.kind === "video" ? <BoardVideoPlayer endpoint={boardMediaPath(code, image.id)} getToken={getToken} onFinished={() => finishVideo(image)}
              audio={videoAudio} sharedMuted={image.muted === true} loop={image.loop === true} playbackEpoch={image.playbackEpoch ?? 0}
              onAspect={image.aspect ? undefined : (aspect) => setLegacyVideoAspects((previous) => ({ ...previous, [image.id]: aspect }))}/>
              : <BoardRaster endpoint={endpoint} asset={image.mime === "image/gif" ? boardMediaPath(code, image.id) : undefined}
                id={image.id} getToken={getToken}/>}
          {publishedVideo && image.caption && <BoardVideoCaption text={image.caption} box={box} angle={angle}/>}
          {(canTransform || (publishedVideo && videoOptionsAvailable)) && <button type="button" className="room-board-grab"
            data-open-video={publishedVideo && !canTransform || undefined}
            aria-label={publishedVideo && !editable ? "Modifier les réglages de la vidéo" : `Sélectionner ou déplacer ${description}`}
            aria-expanded={publishedVideo ? settingsAttached : undefined}
            title={publishedVideo ? "Modifier les réglages de la vidéo" : undefined}
            onPointerDown={canTransform ? (event) => startImage(event, image, "move") : undefined}
            onClick={(event) => {
              if (!publishedVideo) setSelected(image.id);
              else if (!canTransform || event.detail === 0) openVideoSettings(image.id, event.detail === 0);
            }} onKeyDown={canTransform ? (event) => imageKeys(event, image, "move") : undefined}/>}
          {editing && <>
            <button type="button" className="room-board-handle room-board-remove" aria-label={privatePreview ? "Retirer l’aperçu privé" : `Supprimer ${description}`}
              title={privatePreview ? "Retirer l’aperçu privé" : `Supprimer ${description}`} onClick={() => {
                if (privatePreview) discardVideoDraft();
                else { setSelected(""); void save(image.id, "remove"); }
              }}><X size={14}/></button>
            <button type="button" className="room-board-handle room-board-rotate" aria-label={`Faire pivoter ${description}`} title="Fais glisser pour faire pivoter"
              onPointerDown={(event) => startImage(event, image, "rotate")} onKeyDown={(event) => imageKeys(event, image, "rotate")}><RotateCw size={13}/></button>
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
      {showPreviewControls && videoDraft && <div ref={previewControls} className="room-board-private-actions"
        role="group" aria-label="Aperçu privé de la vidéo" data-deposit-control
        onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("textarea, input")) event.stopPropagation();
        }}>
        <BoardVideoOptionFields value={videoDraft} onChange={(key, value) => updateVideoDraftOptions({ [key]: value })}/>
        <div className="room-board-actions">
          <button type="button" className="button secondary" title={keptVideo ? "Remplacer la vidéo gardée" : undefined}
            disabled={keptSaveStatus === "saving"} onClick={keepVideoDraft}>Garder pour le clic droit</button>
          <button type="button" className="button secondary" onClick={discardVideoDraft}>Annuler la préparation</button>
          <button type="button" className="button primary" disabled={confirmClear || clearing || undoing} onClick={sendVideoDraft}>Envoyer</button>
        </div>
        {keptFeedback && <span className={keptStorageIssue ? "room-board-kept-notice" : undefined} role="status">{keptFeedback}</span>}
      </div>}
      {showVideoSettings && displayedVideoOptions && videoEdit && <div ref={settingsControls}
        className="room-board-private-actions room-board-video-settings" role="group" aria-label="Réglages de la vidéo du calque"
        data-deposit-control onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("textarea, input")) event.stopPropagation();
        }}>
        <header className="room-board-video-settings-head">
          <strong>Réglages de la vidéo</strong>
          <button type="button" className="icon-btn" aria-label="Fermer les réglages de la vidéo" onClick={() => setVideoEdit(null)}><X size={15}/></button>
        </header>
        <BoardVideoOptionFields value={displayedVideoOptions} onChange={changeVideoOption} disabled={optionsBusy}/>
        <div className="room-board-actions">
          <button type="button" className="button primary" disabled={optionsBusy || !Object.keys(videoEdit.patch).length}
            onClick={() => void applyVideoOptions()}>{optionsBusy ? "Application…" : "Appliquer"}</button>
          {optionsApplied && <span role="status">Réglages appliqués</span>}
        </div>
      </div>}
      {dropActive && <div className="room-board-drop-hint" aria-hidden="true">Dépose le média ici</div>}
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
          <button type="button" className="icon-btn" aria-label="Déplacer ou redimensionner les médias" title="Déplacer ou redimensionner les médias"
            aria-pressed={tool === "image"} disabled={!shown || !ready || !media.length || confirmClear}
            onClick={() => setMode(tool === "image" ? "view" : "image")}><Move size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Ajouter une image au calque" title="Ajouter une image ou un GIF" disabled={!shown || !ready || Boolean(uploadStatus) || confirmClear}
            onClick={() => input.current?.click()}><ImagePlus size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Ajouter une vidéo temporaire" title="Ajouter une vidéo temporaire · 150 Mo max"
            disabled={!shown || !ready || Boolean(uploadStatus) || Boolean(videoDraft) || confirmClear}
            onClick={() => videoInput.current?.click()}><FileVideo size={16}/></button>
          <button type="button" className="icon-btn" aria-label="Annuler le dernier geste" title="Annuler · Ctrl+Z ou ⌘Z"
            aria-keyshortcuts="Control+Z Meta+Z" disabled={!ready || !shown || clearing || confirmClear || undoing}
            onClick={() => void undoBoard()}><Undo2 size={16}/></button>
          <button type="button" className="icon-btn clear-room-board" aria-label="Tout effacer du calque" title="Tout effacer"
            disabled={!ready || (!items.length && !draft && !videoDraft) || clearing || confirmClear || undoing}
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
        {(keptVideo || keptStorageIssue === "remove") && <div className="room-board-kept-video" role="group" aria-label="Vidéo gardée pour le clic droit">
          {keptVideo ? <>
            <span title={keptVideo.file.name}>Clic droit · {keptVideo.file.name}</span>
            <button type="button" className="icon-btn" title="Retirer la vidéo du clic droit" aria-label="Retirer la vidéo du clic droit"
              onClick={forgetKeptVideo}><X size={15}/></button>
          </> : <button type="button" className="button secondary" onClick={forgetKeptVideo}>Réessayer d’effacer la vidéo gardée</button>}
        </div>}
        {!showPreviewControls && keptFeedback && <span className={keptStorageIssue ? "room-board-kept-notice" : undefined} role="status">{keptFeedback}</span>}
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
