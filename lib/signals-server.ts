import { and, desc, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { effects, members, rooms } from "@/db/schema";
import { cursorLifetime, effectLifetime, isEffectKind, presenceWindow, readPoint, type RoomSignals } from "./room-signals";

function member(code: string, token: string, now: number) {
  return and(eq(members.code, code), eq(members.token, token), gt(members.seenAt, now - presenceWindow));
}

export async function getSignals(code: string, token: string, showCursors: boolean, showEffects: boolean) {
  const db = getDb();
  const now = Date.now();
  const own = await db.select({ token: members.token }).from(members).where(member(code, token, now)).get();
  if (!own) return null;
  const [cursors, recentEffects] = await Promise.all([
    showCursors ? db.select({
      id: members.cursorId, name: members.name, zone: members.cursorZone, x: members.cursorX, y: members.cursorY,
    }).from(members).where(and(eq(members.code, code), ne(members.token, token), eq(members.cursorShared, true),
      gt(members.cursorAt, now - cursorLifetime), gt(members.seenAt, now - presenceWindow),
    )).limit(50) : [],
    showEffects ? db.select({
      id: effects.id, kind: effects.kind, at: effects.at, zone: effects.zone, x: effects.x, y: effects.y,
    }).from(effects).where(and(eq(effects.code, code), gt(effects.at, now - effectLifetime)))
      .orderBy(desc(effects.at)).limit(24) : [],
  ]);
  return {
    now,
    cursors: cursors.flatMap(({ id, name, zone, x, y }) => id && zone && x !== null && y !== null
      ? [{ id, name, zone, x: x / 10000, y: y / 10000 }] : []),
    effects: recentEffects.map((effect) => ({ ...effect, x: effect.x / 10000, y: effect.y / 10000 })),
  } satisfies RoomSignals;
}

export async function postSignal(code: string, token: string, input: Record<string, unknown>, headers: HeadersInit) {
  const db = getDb();
  const now = Date.now();
  const active = member(code, token, now);
  const bad = () => Response.json({ error: "Événement invalide." }, { status: 400, headers });
  const denied = () => Response.json({ error: "Rejoins le salon pour continuer." }, { status: 403, headers });
  const empty = () => new Response(null, { status: 204, headers });

  if (input.action === "effect") {
    const point = readPoint(input.point);
    if (!point || !isEffectKind(input.kind)) return bad();
    const own = await db.select({ token: members.token }).from(members).where(active).get();
    if (!own) return denied();
    const effect = { id: crypto.randomUUID(), code, at: now, kind: input.kind, zone: point.zone,
      x: Math.round(point.x * 10000), y: Math.round(point.y * 10000) };
    await db.batch([
      db.delete(effects).where(and(eq(effects.code, code), lt(effects.at, now - effectLifetime))),
      db.insert(effects).values(effect),
      db.update(rooms).set({ activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` }).where(eq(rooms.code, code)),
    ]);
    return Response.json({ id: effect.id, kind: effect.kind, at: now, ...point }, { status: 201, headers });
  }

  const sequence = input.seq;
  if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1) return bad();
  const newSequence = or(isNull(members.cursorSeq), lt(members.cursorSeq, sequence));
  if (input.action === "sharing" && typeof input.enabled === "boolean") {
    const updated = await db.update(members).set({
      cursorSeq: sequence, cursorShared: input.enabled, cursorAt: null, cursorZone: null,
      cursorId: sql`coalesce(${members.cursorId}, ${crypto.randomUUID()})`,
    }).where(and(active, newSequence)).returning({ token: members.token }).get();
    if (updated) return empty();
    const own = await db.select({ token: members.token }).from(members).where(active).get();
    return own ? empty() : denied();
  }
  if (input.action !== "pointer") return bad();
  const point = readPoint(input.point);
  if (!point && input.point !== null) return bad();
  await db.update(members).set({
    cursorSeq: sequence,
    cursorX: point ? Math.round(point.x * 10000) : null,
    cursorY: point ? Math.round(point.y * 10000) : null,
    cursorZone: point?.zone ?? null,
    cursorAt: point ? now : null,
  }).where(and(active, newSequence, eq(members.cursorShared, true)));
  return empty();
}
