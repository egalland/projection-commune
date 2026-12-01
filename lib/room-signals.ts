export const signalZones = ["page", "header", "footer", "heading", "stage", "player", "details", "reactions", "video", "queue", "settings", "preferences"] as const;
export type SignalZone = typeof signalZones[number];
export type SignalPoint = { zone: SignalZone; x: number; y: number };

export const roomEffects = {
  spark: { label: "Étincelles", icon: "✦" },
  hearts: { label: "Cœurs", icon: "♥" },
  confetti: { label: "Confettis", icon: "✺" },
} as const;
export type EffectKind = keyof typeof roomEffects;
export type RoomEffect = SignalPoint & { id: string; kind: EffectKind; at: number };
export type RoomCursor = SignalPoint & { id: string; name: string };
export type RoomSignals = { now: number; cursors: RoomCursor[]; effects: RoomEffect[] };
export type ActiveRoom = { code: string; title: string; viewers: number; activeAt: number };

export const directoryLifetime = 60 * 60 * 1000;
export const presenceWindow = 18000;
export const cursorLifetime = 4200;
export const effectLifetime = 2200;

export function isEffectKind(kind: unknown): kind is EffectKind {
  return typeof kind === "string" && Object.hasOwn(roomEffects, kind);
}

export function readPoint(value: unknown): SignalPoint | null {
  if (!value || typeof value !== "object") return null;
  const { zone, x, y } = value as Partial<SignalPoint>;
  if (!zone || !signalZones.includes(zone) || typeof x !== "number" || typeof y !== "number"
    || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  return { zone, x, y };
}

export function normalizePoint(zone: SignalZone, area: {left: number; top: number; width: number; height: number}, x: number, y: number) {
  return area.width > 0 && area.height > 0
    ? readPoint({ zone, x: (x - area.left) / area.width, y: (y - area.top) / area.height })
    : null;
}

export function popupPosition(x: number, y: number, width: number, height: number) {
  return { left: Math.max(8, Math.min(x, width - 190)), top: Math.max(8, Math.min(y, height - 181)) };
}
