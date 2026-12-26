import { and, desc, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { effectImages, effects, members, rooms } from "@/db/schema";
import { effectImageId } from "./effect-image";
import { activeEffectDrops, cursorLifetime, decodeEffectKinds, defaultAppearance, effectLifetime, effectSelection,
  presenceWindow, readAppearance, readPoint, type RoomSignals, validEffectCopies, validEffectSpread } from "./room-signals";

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
      skin: members.cursorSkin, animation: members.cursorAnimation, image: members.cursorImage, size: members.cursorSize,
    }).from(members).where(and(eq(members.code, code), ne(members.token, token), eq(members.cursorShared, true),
      gt(members.cursorAt, now - cursorLifetime), gt(members.seenAt, now - presenceWindow),
    )).limit(50) : [],
    showEffects ? db.select({
      id: effects.id, kind: effects.kind, kinds: effects.kinds, at: effects.at, zone: effects.zone, x: effects.x, y: effects.y,
      copies: effects.copies, spread: effects.spread, image: effects.image,
    }).from(effects).where(and(eq(effects.code, code), gt(effects.at, now - effectLifetime)))
      .orderBy(desc(effects.at)).limit(activeEffectDrops) : [],
  ]);
  return {
    now,
    cursors: cursors.flatMap(({ id, name, zone, x, y, skin, animation, image, size }) => id && zone && x !== null && y !== null
      ? [{ id, name, zone, x: x / 10000, y: y / 10000, ...(readAppearance({ skin, animation, image: image ?? undefined, size: size ?? undefined }) ?? defaultAppearance) }] : []),
    effects: recentEffects.map(({ kinds, kind, x, y, copies, spread, image, ...effect }) =>
      ({ ...effect, kind, kinds: decodeEffectKinds(kinds, kind), x: x / 10000, y: y / 10000,
        copies: copies ?? undefined, spread: spread ?? undefined, image: image ?? undefined })),
  } satisfies RoomSignals;
}

export async function postSignal(code: string, token: string, input: Record<string, unknown>, headers: HeadersInit) {
  const db = getDb();
  const now = Date.now();
  const active = member(code, token, now);
  const bad = () => Response.json({ error: "Événement invalide." }, { status: 400, headers });
  const denied = () => Response.json({ error: "Rejoins le salon pour continuer." }, { status: 403, headers });
  const empty = () => new Response(null, { status: 204, headers });

  if (input.action === "effect" || input.action === "effects") {
    const point = readPoint(input.point);
    const kinds = effectSelection(input.action === "effects" ? input.kinds : [input.kind]);
    const { copies, spread, image } = input;
    if (!point || !kinds || (copies !== undefined && (!validEffectCopies(copies) || copies < kinds.length))) return bad();
    if (spread !== undefined && !validEffectSpread(spread)) return bad();
    if (image !== undefined && (typeof image !== "string" || !effectImageId.test(image) || kinds.length !== 1 || copies === undefined)) return bad();
    const own = await db.select({ token: members.token }).from(members).where(active).get();
    if (!own) return denied();
    if (image) {
      const available = await db.select({ id: effectImages.id }).from(effectImages).where(and(
        eq(effectImages.id, image), eq(effectImages.code, code), eq(effectImages.owner, token),
        gt(effectImages.expiresAt, now + effectLifetime),
      )).get();
      if (!available) return Response.json({ error: "L’image de cet effet a expiré." }, { status: 410, headers });
    }
    const id = crypto.randomUUID();
    const cutoff = now - effectLifetime;
    const inserted = await db.run(sql`INSERT INTO ${effects} ("id", "code", "at", "kind", "kinds", "zone", "x", "y", "copies", "spread", "image")
      SELECT ${id}, ${code}, ${now}, ${kinds[0]}, ${JSON.stringify(kinds)}, ${point.zone},
        ${Math.round(point.x * 10000)}, ${Math.round(point.y * 10000)}, ${copies ?? null}, ${spread ?? null}, ${image ?? null}
      WHERE (SELECT COUNT(*) FROM ${effects} WHERE "code" = ${code} AND "at" > ${cutoff}) < ${activeEffectDrops}`);
    if (!inserted.meta.changes) return Response.json({ error: "Il y a déjà beaucoup d’effets à l’écran. Réessaie dans un instant." }, { status: 429, headers });
    await db.batch([
      db.delete(effects).where(and(eq(effects.code, code), lt(effects.at, cutoff))),
      db.update(rooms).set({ activeAt: sql`max(coalesce(${rooms.activeAt}, 0), ${now})` }).where(eq(rooms.code, code)),
    ]);
    return Response.json({ id, kind: kinds[0], kinds, copies, spread, image, at: now, ...point }, { status: 201, headers });
  }

  const sequence = input.seq;
  if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1) return bad();
  const newSequence = or(isNull(members.cursorSeq), lt(members.cursorSeq, sequence));
  const appearance = readAppearance(input.appearance);
  if (input.appearance !== undefined && !appearance) return bad();
  const style = appearance ? {
    cursorSkin: appearance.skin, cursorAnimation: appearance.animation,
    cursorImage: appearance.image ?? null, cursorSize: appearance.size ?? null,
  } : {};
  if (input.action === "sharing" && typeof input.enabled === "boolean") {
    const updated = await db.update(members).set({
      cursorSeq: sequence, cursorShared: input.enabled, cursorAt: null, cursorZone: null, ...style,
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
    cursorSeq: sequence, ...style,
    cursorX: point ? Math.round(point.x * 10000) : null,
    cursorY: point ? Math.round(point.y * 10000) : null,
    cursorZone: point?.zone ?? null,
    cursorAt: point ? now : null,
  }).where(and(active, newSequence, eq(members.cursorShared, true)));
  return empty();
}
