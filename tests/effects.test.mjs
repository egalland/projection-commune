import assert from "node:assert/strict";
import { test } from "node:test";
import { localRoomWorker } from "./local-room-worker.mjs";

const objects = new Map();
const { sql, load } = localRoomWorker({ bucket: {
  put: (key, bytes, metadata) => objects.set(key, { ...metadata, body: bytes.slice() }),
  get: key => objects.get(key),
  delete: keys => [keys].flat().forEach(key => objects.delete(key)),
} });
const { createRoom, updateRoom } = load("lib/rooms.ts");
const { copiesInLayer, validEffectCopies, popupPosition } = load("lib/room-signals.ts");
const { getSignals, postSignal } = load("lib/signals-server.ts");
const { cleanEffectImages, downloadEffectImage, uploadEffectImage } = load("lib/effect-image-server.ts");
const { effectImageHeight, effectImageDimensions } = load("lib/effect-image.ts");
const host = "a".repeat(32), guest = "b".repeat(32), outsider = "c".repeat(32);
const point = { zone: "stage", x: .25, y: .49 };
const effect = { action: "effects", kinds: ["hearts"], copies: 100, point };
const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
const file = (body = gif, type = "image/gif", aspect = "1") => new Request("https://example.test/effect-image", {
  method: "PUT", headers: { "Content-Type": type, "X-Effect-Aspect": aspect }, body,
});
async function room() {
  const { code } = await createRoom(host, { name: "A" });
  await updateRoom(code, guest, { action: "join", name: "B" });
  return code;
}

test("les quantités de 1 à 100 restent exactes, même pour cinq motifs", () => {
  for (let n = 1; n <= 100; n++) {
    assert.ok(validEffectCopies(n));
    for (let k = 1; k <= Math.min(5, n); k++) {
      const counts = Array.from({ length: k }, (_, i) => copiesInLayer(n, k, i));
      assert.ok(counts.every(count => count >= 1));
      assert.equal(counts.reduce((sum, count) => sum + count), n);
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
    }
  }
});

test("le salon refuse les quantités invalides et conserve la compatibilité des anciens effets", async () => {
  const code = await room();
  for (const copies of [0, -1, 101, .5, null, "100", NaN]) {
    assert.equal((await postSignal(code, host, { ...effect, copies }, {})).status, 400);
  }
  assert.equal((await postSignal(code, host, { ...effect, copies: 1, kinds: ["spark", "hearts"] }, {})).status, 400);
  assert.equal((await postSignal(code, host, { action: "effect", point, kind: "stars" }, {})).status, 201);
  const old = (await getSignals(code, guest, false, true)).effects[0];
  assert.deepEqual(old.kinds, ["stars"]);
  assert.equal(old.copies, undefined);
  assert.equal((await postSignal(code, host, effect, {})).status, 201);
  const shared = (await getSignals(code, guest, false, true)).effects.find(e => e.kind === "hearts");
  assert.equal(shared.copies, 100);
  assert.deepEqual((await getSignals(code, guest, false, false)).effects, []);
});

test("un seul GIF partagé pour 100 copies, accès limité au salon et suppression après expiration", async () => {
  const code = await room();
  const other = await room();
  await assert.rejects(uploadEffectImage(code, outsider, file()), { status: 403 });
  const { id } = await uploadEffectImage(code, host, file());
  assert.equal(objects.size, 1);
  await assert.rejects(downloadEffectImage(code, guest, id), { status: 404 });
  const launch = { ...effect, image: id };
  assert.equal((await postSignal(other, host, launch, {})).status, 410);
  assert.equal((await postSignal(code, guest, launch, {})).status, 410);
  assert.equal((await postSignal(code, host, { ...launch, image: "data:image/gif;base64,abc" }, {})).status, 400);
  assert.equal((await postSignal(code, host, launch, {})).status, 201);
  const state = await getSignals(code, guest, false, true);
  assert.equal(state.effects.length, 1);
  assert.equal(state.effects[0].copies, 100);
  assert.equal(state.effects[0].image, id);
  const result = await downloadEffectImage(code, guest, id);
  assert.equal(result.headers.get("Content-Type"), "image/gif");
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), gif);
  await assert.rejects(downloadEffectImage(code, outsider, id), { status: 404 });
  await assert.rejects(downloadEffectImage(other, host, id), { status: 404 });
  sql.prepare("UPDATE room_effect_images SET expires_at = 0 WHERE id = ?").run(id);
  assert.equal((await postSignal(code, host, launch, {})).status, 410);
  await cleanEffectImages();
  assert.equal(objects.size, 0);
  assert.equal(sql.prepare("SELECT count(*) n FROM room_effect_images").get().n, 0);
});

test("les fichiers mal identifiés, démesurés ou au ratio incohérent sont refusés", async () => {
  const code = await room();
  assert.equal(effectImageHeight, 100);
  const huge = Buffer.from(gif);
  huge.writeUInt16LE(5000, 6);
  huge.writeUInt16LE(5000, 8);
  assert.equal(effectImageDimensions(huge, "image/gif"), null);
  for (const request of [file(huge), file(gif, "image/webp"), file(Buffer.from("<svg/>")), file(gif, "image/gif", "0")]) {
    await assert.rejects(uploadEffectImage(code, host, request), { status: 415 });
  }
});

test("la palette reste visible dans un coin d’écran et tient compte de sa hauteur", () => {
  assert.deepEqual(popupPosition(390, 750, 390, 760, 360, 529), { left: 22, top: 223 });
  assert.deepEqual(popupPosition(0, 0, 320, 420, 304, 404), { left: 8, top: 8 });
});
