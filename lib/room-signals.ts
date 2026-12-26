import { cursorImageId, maxCursorSize, minCursorSize } from "./cursor-png";

export const signalZones = ["page", "header", "footer", "heading", "stage", "player", "details", "reactions", "video", "queue", "settings", "preferences"] as const;
export type SignalZone = typeof signalZones[number];
export type SignalPoint = { zone: SignalZone; x: number; y: number };

export const roomEffects = {
  spark: { label: "Étincelles", icon: "✦", color: "#e8cfff" },
  hearts: { label: "Cœurs", icon: "♥", color: "#ff91b9" },
  confetti: { label: "Confettis", icon: "✺", color: "#ffce7a" },
  stars: { label: "Étoiles", icon: "★", color: "#ffe18b" },
  lightning: { label: "Éclairs", icon: "ϟ", color: "#f8f18e" },
  snow: { label: "Flocons", icon: "❄", color: "#d0f6ff" },
  fire: { label: "Braises", icon: "✹", color: "#ff905a" },
  bubbles: { label: "Bulles", icon: "○", color: "#a9efff" },
  petals: { label: "Pétales", icon: "❀", color: "#ffc4e5" },
  rings: { label: "Ondes", icon: "◎", color: "#83fbe5" },
  notes: { label: "Notes", icon: "♫", color: "#cdb6ff" },
  fireworks: { label: "Feu d’artifice", icon: "✷", color: "#ffa97e" },
  meteors: { label: "Météores", icon: "☄︎", color: "#ff976e" },
  aurora: { label: "Aurore boréale", icon: "∿", color: "#96ffc3" },
  prism: { label: "Prisme", icon: "◇", color: "#b4c8ff" },
  butterflies: { label: "Papillons", icon: "🦋", color: "#eac0ff" },
  vortex: { label: "Vortex", icon: "꩜", color: "#c992ff" },
  supernova: { label: "Supernova", icon: "✴", color: "#fff2af" },
} as const;
export type EffectKind = keyof typeof roomEffects;
export type RoomEffect = SignalPoint & {
  id: string; kind: EffectKind; kinds?: EffectKind[]; at: number; copies?: number; spread?: number; image?: string;
};

export const cursorSkins = {
  mint: { label: "Flèche menthe", color: "#6cfed9" },
  comet: { label: "Comète bleue", color: "#83daff" },
  diamond: { label: "Diamant rose", color: "#ffa4e2" },
  bolt: { label: "Éclair doré", color: "#ffe46f" },
  flower: { label: "Fleur lilas", color: "#cfadff" },
  rocket: { label: "Fusée corail", color: "#ffab89" },
} as const;
export const cursorAnimations = {
  none: "Sans animation",
  trail: "Traînée",
  aura: "Aura",
  spark: "Étincelles",
  orbit: "Orbite",
  ripple: "Ondes",
  echo: "Échos",
  radar: "Radar",
  firefly: "Lucioles",
  prism: "Halo prismatique",
  comet: "Sillage de comète",
  pixels: "Pixels",
} as const;
export type CursorSkin = keyof typeof cursorSkins;
export type CursorAnimation = keyof typeof cursorAnimations;
export type CursorAppearance = { skin: CursorSkin; animation: CursorAnimation; image?: string; size?: number };
export const defaultAppearance: CursorAppearance = { skin: "mint", animation: "none" };

export type RoomCursor = SignalPoint & { id: string; name: string } & Partial<CursorAppearance>;
export type RoomSignals = { now: number; cursors: RoomCursor[]; effects: RoomEffect[] };
export type ActiveRoom = { code: string; title: string; viewers: number; activeAt: number };

export function legacyRoomSignals(signals: RoomSignals, version: string | null): RoomSignals {
  const effects: Partial<Record<EffectKind, EffectKind>> = version === "2" ? {} : {
    meteors: "fire", aurora: "rings", prism: "confetti", butterflies: "petals", vortex: "rings", supernova: "fireworks",
  };
  const animations: Partial<Record<CursorAnimation, CursorAnimation>> = {
    ...(version === "2" ? {} : { orbit: "spark", ripple: "aura", echo: "trail" } as const),
    radar: "aura", firefly: "spark", prism: "aura", comet: "trail", pixels: "spark",
  };
  return {
    ...signals,
    cursors: signals.cursors.map((cursor) => ({
      ...cursor, animation: cursor.animation ? animations[cursor.animation] ?? cursor.animation : undefined,
    })),
    effects: signals.effects.map((effect) => ({
      ...effect, kind: effects[effect.kind] ?? effect.kind,
      kinds: [...new Set((effect.kinds ?? [effect.kind]).map((kind) => effects[kind] ?? kind))],
    })),
  };
}

export const directoryLifetime = 60 * 60 * 1000;
export const presenceWindow = 18000;
export const cursorLifetime = 4200;
export const effectLifetime = 2200;
export const effectsPerDrop = 5;
export const activeEffectDrops = 10;
export const maxEffectCopies = 500;
export const defaultEffectCopies = 17;
export const minEffectSpread = 10;
export const defaultEffectSpread = 100;
export const maxEffectSpread = 300;

export function validEffectSpread(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minEffectSpread && value <= maxEffectSpread;
}

export function validEffectCopies(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxEffectCopies;
}

// Divide one budget between the selected animations, including any remainder.
export function copiesInLayer(copies: number, layers: number, slot: number) {
  return Math.floor(copies / layers) + (slot < copies % layers ? 1 : 0);
}

export function isEffectKind(kind: unknown): kind is EffectKind {
  return typeof kind === "string" && Object.hasOwn(roomEffects, kind);
}

export function effectSelection(value: unknown): EffectKind[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > effectsPerDrop || !value.every(isEffectKind)
    || new Set(value).size !== value.length) return null;
  return value;
}

export function readAppearance(value: unknown): CursorAppearance | null {
  if (!value || typeof value !== "object") return null;
  const { skin, animation, image, size } = value as Partial<CursorAppearance>;
  if (typeof skin !== "string" || !Object.hasOwn(cursorSkins, skin)
    || typeof animation !== "string" || !Object.hasOwn(cursorAnimations, animation)) return null;
  if (image !== undefined && (typeof image !== "string" || !cursorImageId.test(image))) return null;
  if (size !== undefined && (!Number.isInteger(size) || size < minCursorSize || size > maxCursorSize)) return null;
  return { skin, animation, image, size };
}

export function decodeEffectKinds(serialized: string | null, kind: EffectKind) {
  try {
    return serialized ? effectSelection(JSON.parse(serialized)) ?? [kind] : [kind];
  } catch {
    return [kind];
  }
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

export function popupPosition(x: number, y: number, width: number, height: number, menuWidth: number, menuHeight: number) {
  return { left: Math.max(8, Math.min(x, width - menuWidth - 8)), top: Math.max(8, Math.min(y, height - menuHeight - 8)) };
}
