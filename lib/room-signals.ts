export const signalZones = ["heading", "stage", "player", "video", "queue", "settings"] as const;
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
export const cursorLifetime = 1750;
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
