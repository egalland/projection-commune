import type { EffectKind } from "@/lib/room-signals";

export const effectVisuals: Record<EffectKind, { size: number; reach: number; duration: number }> = {
  spark: { size: 31, reach: 94, duration: 1480 },
  hearts: { size: 34, reach: 88, duration: 1600 },
  confetti: { size: 29, reach: 105, duration: 1580 },
  stars: { size: 36, reach: 99, duration: 1640 },
  lightning: { size: 40, reach: 116, duration: 1280 },
  snow: { size: 30, reach: 77, duration: 1830 },
  fire: { size: 36, reach: 95, duration: 1660 },
  bubbles: { size: 35, reach: 85, duration: 1770 },
  petals: { size: 33, reach: 83, duration: 1800 },
  rings: { size: 40, reach: 95, duration: 1690 },
  notes: { size: 34, reach: 91, duration: 1710 },
  fireworks: { size: 39, reach: 121, duration: 1780 },
};

export function effectParticle(kind: EffectKind, particle: number, layer: number) {
  const { reach } = effectVisuals[kind];
  const angle = particle * (Math.PI * (3 - Math.sqrt(5))) + layer * .63;
  const distance = reach * (.72 + (particle % 7) * .12) + layer * 10;
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
}

export function effectParticles(kind: EffectKind) {
  if (kind === "fireworks" || kind === "confetti") return 24;
  if (kind === "rings" || kind === "lightning") return 10;
  return 17;
}

export const trailSegments = 8;
export const trailDuration = 1450;
export const cursorFollowDuration = 165;

export function trailSegment(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3 || distance > 300) return null;
  const length = Math.min(112, distance);
  return {
    x: to.x - dx * length / distance,
    y: to.y - dy * length / distance,
    angle: Math.atan2(dy, dx),
    length,
  };
}
