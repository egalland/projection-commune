// node --test tests/playlist-room.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";

// Use the real schema, migrations, Drizzle queries and JSON round trips.
const root = resolve(import.meta.dirname, "..");
const sql = new DatabaseSync(":memory:");
after(() => sql.close());
for (const file of readdirSync(join(root, "drizzle")).filter(f => f.endsWith(".sql")).sort()) {
  sql.exec(readFileSync(join(root, "drizzle", file), "utf8"));
}
const DB = {
  prepare(query) {
    const stmt = sql.prepare(query);
    return {
      bind: (...params) => ({
        raw: () => stmt.all(...params).map(Object.values),
        run: () => ({ results: stmt.all(...params) }),
      }),
    };
  },
  batch: statements => statements.map(stmt => stmt.run()),
};

const first = "11111111111", ten = "22222222222", two = "33333333333", other = "44444444444", one = "55555555555";
const channel = "Cinéma";
const metadata = {
  [first]: ["Zèbre", "Arte"],
  [ten]: ["Épisode 10", channel],
  [two]: ["Épisode 2", channel],
  [other]: ["Épisode 3", "Arte"],
  [one]: ["Épisode 1", channel],
};
function oEmbed(input) {
  const id = new URL(new URL(input).searchParams.get("url")).searchParams.get("v");
  if (!metadata[id]) return new Response(null, { status: 404 });
  const [title, author_name] = metadata[id];
  return Response.json({ title, author_name });
}

// Compile the worker's TS graph in memory with local bindings. No network or global mocks.
const cache = new Map();
function readModule(filename) {
  if (cache.has(filename)) return cache.get(filename);
  const exports = {};
  cache.set(filename, exports);
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const load = spec => {
    if (spec === "cloudflare:workers") return { env: { DB } };
    if (spec === "@/db") return readModule(join(root, "db/index.ts"));
    if (spec.startsWith("@/")) return readModule(join(root, spec.slice(2) + ".ts"));
    if (spec.startsWith(".")) return readModule(resolve(dirname(filename), spec + ".ts"));
    return createRequire(filename)(spec);
  };
  compileFunction(outputText, ["exports", "require", "fetch"], { filename })(exports, load, oEmbed);
  return exports;
}
const { getRoom, createRoom, updateRoom } = readModule(join(root, "lib/rooms.ts"));
const host = "a".repeat(32), addon = "b".repeat(32);
const defaults = { sort: "manual", query: "", channel: "", by: "", platform: "", source: "", status: "" };
const settings = (overrides = {}) => ({ action: "playlist-settings", settings: { ...defaults, ...overrides } });
const visible = snapshot => snapshot.playlistKeys.map(key => snapshot.state.playlist.find(clip => clip.key === key).id);

async function room(ids = [first, ten, two, other, one]) {
  const { code } = await createRoom(host, { name: "Hôte" });
  const send = (input, token = host) => updateRoom(code, token, input);
  await send({ action: "join", name: "Extension" }, addon);
  for (const id of ids) await send({ action: "playlist-add", url: id }, addon);
  return { send, read: (token = host) => getRoom(code, token), code };
}

test("les choix du salon survivent à la relecture depuis l’extension et aux nouveaux ajouts", async () => {
  const { send, read } = await room([first, ten, two, other]);
  const filter = settings({ sort: "title-asc", channel, query: "episode" });
  const saved = await send(filter);
  assert.deepEqual(saved.state.playlist.map(clip => clip.id), [two, other, ten, first]);
  assert.deepEqual(visible(saved), [two, ten]);
  assert.deepEqual((await read(addon)).state.playlistSettings, filter.settings);
  await send({ action: "playlist-add", url: one }, addon);
  assert.deepEqual(visible(await read()), [one, two, ten]);
  const changed = await send(settings({ sort: "channel-asc" }), addon);
  assert.deepEqual(changed.state.playlist.map(clip => clip.channel), ["Arte", "Arte", channel, channel, channel]);
  assert.deepEqual((await read()).playlistKeys, changed.playlistKeys);
});

test("l’hôte garde la main sur les réglages partagés quand le pilotage est restreint", async () => {
  const { send, read } = await room();
  await send({ action: "control", control: "host" });
  const before = await send(settings({ channel }));
  await assert.rejects(send(settings(), addon), { status: 403 });
  assert.deepEqual(visible(await read(addon)), [ten, two, one]);
  assert.equal((await read()).version, before.version);
});

test("filtrer laisse la lecture intacte et le lecteur suit la sélection sans boucle", async () => {
  const { send, read } = await room();
  const playing = await send({ action: "take", key: (await read()).playlistKeys[0] });
  const sorted = await send(settings({ sort: "title-asc", channel }));
  assert.deepEqual(sorted.state.playback, playing.state.playback);
  assert.equal(sorted.state.current.id, first);
  assert.equal(sorted.nextPlaylistKey, sorted.playlistKeys[0]);
  const next = await send({ action: "next", key: playing.state.current.key });
  assert.equal(next.state.current.id, one);
  const end = { action: "end", key: next.state.current.key, changed: next.state.playback.changed };
  const advanced = await send(end);
  assert.equal(advanced.state.current.id, two);
  assert.equal((await send(end, addon)).version, advanced.version);
  const removed = await send({ action: "playlist-remove", video: two }, addon);
  assert.equal(removed.state.current.id, ten);
  assert.equal(removed.state.playback.playing, true);
  const last = await send({ action: "end", key: removed.state.current.key, changed: removed.state.playback.changed });
  assert.equal(last.state.current.id, ten);
  assert.equal(last.state.playback.playing, false);
  assert.deepEqual(visible(last), [one, ten]);
});

test("un déplacement échange les titres visibles et conserve les titres masqués", async () => {
  const { send, read } = await room();
  const sorted = await send(settings({ sort: "title-asc", channel }));
  const moved = await send({ action: "reorder", key: sorted.playlistKeys[2], direction: -1 }, addon);
  assert.equal(moved.state.playlistSettings.sort, "manual");
  assert.deepEqual(visible(await read()), [one, ten, two]);
  const reset = await send(settings());
  assert.deepEqual(visible(reset).sort(), [first, ten, two, other, one].sort());
  assert.deepEqual(visible(reset).filter(id => id !== first && id !== other), [one, ten, two]);
});

test("aucun résultat ne déclenche la lecture d’un titre masqué", async () => {
  const { send, read } = await room();
  const playing = await send({ action: "take", key: (await read()).playlistKeys[0] });
  const empty = await send(settings({ query: "absent" }));
  assert.deepEqual(visible(empty), []);
  assert.equal(empty.nextPlaylistKey, null);
  const ended = await send({ action: "end", key: playing.state.current.key, changed: playing.state.playback.changed });
  assert.equal(ended.state.playback.playing, false);
  assert.equal(ended.state.current.id, first);
  assert.deepEqual(visible(await send(settings())), [first, ten, two, other, one]);
});

test("le tri des votes et le tri chronologique restent indépendants de l’ordre manuel", async () => {
  const { send, read } = await room([first, ten, two]);
  const key = (await read()).playlistKeys[1];
  await send({ action: "reorder", key, direction: -1 });
  assert.deepEqual(visible(await read()), [ten, first, two]);
  assert.deepEqual(visible(await send(settings({ sort: "newest" }))), [two, ten, first]);
  assert.deepEqual(visible(await send(settings({ sort: "oldest" }))), [first, ten, two]);
  const votes = await send(settings({ sort: "votes" }));
  const voted = await send({ action: "vote", key: votes.playlistKeys[2] }, addon);
  assert.deepEqual(visible(voted), [two, ten, first]);
  assert.deepEqual(voted.state.playlist[0].votes, [""]);
  assert.deepEqual(visible(await send(settings())), [ten, first, two]);
});

test("l’import et l’enrichissement des anciennes vidéos prennent effet dans le filtre partagé", async () => {
  const { send, read, code } = await room([first]);
  // Simulate a saved room from before channel data was collected.
  const stored = JSON.parse(sql.prepare("SELECT state FROM rooms WHERE code = ?").get(code).state);
  delete stored.playlistSettings;
  for (const clip of [...stored.playlist, ...stored.queue]) {
    delete clip.channel;
    delete clip.addedOrder;
  }
  sql.prepare("UPDATE rooms SET state = ? WHERE code = ?").run(JSON.stringify(stored), code);
  await send({ action: "playlist", ids: [two, other, ten] });
  await send(settings({ sort: "title-desc", channel: "Arte" }));
  await send({ action: "playlist-titles", ids: [first, two, other, ten] });
  const result = await read(addon);
  assert.deepEqual(visible(result), [first, other]);
  assert.equal(result.state.current.channel, channel);
  assert.deepEqual(visible(await send(settings({ source: "youtube-playlist", by: "Hôte", query: "episoDe ciNema", platform: "youtube" }))), [two, ten]);
  assert.deepEqual(visible(await send(settings({ source: "extension", by: "Extension" }))), [first]);
  assert.deepEqual(visible(await send(settings({ platform: "twitch" }))), []);
});

test("les vidéos lancées sortent de la sélection non lancée sans décaler la lecture", async () => {
  const { send, read } = await room([one, two, ten]);
  await send(settings({ status: "unplayed" }));
  const playing = await send({ action: "next" });
  assert.equal(playing.state.current.id, one);
  assert.deepEqual(visible(await read(addon)), [two, ten]);
  const next = await send({ action: "end", key: playing.state.current.key, changed: playing.state.playback.changed });
  assert.equal(next.state.current.id, two);
  assert.deepEqual(visible(await send(settings({ status: "played" }))), [one, two]);
});

test("l’ajout concurrent d’une vidéo depuis l’extension ne remplace pas le tri du salon", async () => {
  const { send, read } = await room([first, ten, two]);
  const filter = settings({ sort: "title-asc", channel });
  await Promise.all([
    send({ action: "playlist-add", url: one }, addon),
    send(filter),
  ]);
  const result = await read(addon);
  assert.deepEqual(result.state.playlistSettings, filter.settings);
  assert.deepEqual(visible(result), [one, two, ten]);
  assert.equal(result.state.playlist.length, 4);
  const duplicate = await send({ action: "playlist-add", url: first }, addon);
  assert.equal(duplicate.state.playlist.length, 4);
});

test("une modification concurrente ou des filtres invalides ne remplacent pas la sélection", async () => {
  const { send, read } = await room();
  const snapshot = await read();
  const prior = snapshot.state.playlistSettings;
  const saved = await send({ ...settings({ channel }), baseSettings: prior }, addon);
  await assert.rejects(send({ ...settings({ sort: "newest" }), baseSettings: prior }), { status: 409 });
  await assert.rejects(send({ action: "take", key: snapshot.playlistKeys[0] }), { status: 409 });
  for (const invalid of [{ sort: "constructor" }, { platform: "unknown" }, { query: "x".repeat(101) }, { status: true }]) {
    await assert.rejects(send(settings(invalid)), { status: 400 });
  }
  assert.equal((await read()).version, saved.version);
});

test("l’extension peut fournir la chaîne quand YouTube est indisponible", async () => {
  const { send, read } = await room([]);
  const url = "00000000000";
  await send({ action: "playlist-add", url, title: "Tournage", channel }, addon);
  await send(settings({ channel, query: "tournage" }));
  assert.deepEqual(visible(await read()), [url]);
});

test("démarrer au milieu des non lancées poursuit le tri puis s’arrête sans revenir au début", async () => {
  const { send, read } = await room([ten, other, two, one]);
  const selection = await send(settings({ sort: "title-asc", status: "unplayed", channel }));
  assert.deepEqual(visible(selection), [one, two, ten]);
  const [, middle, last] = selection.playlistKeys;
  const playing = await send({ action: "take", key: middle });
  assert.deepEqual(visible(playing), [one, ten]);
  assert.equal(playing.nextPlaylistKey, last);
  assert.equal((await read(addon)).nextPlaylistKey, last);
  const advanced = await send({ action: "end", key: middle, changed: playing.state.playback.changed });
  assert.equal(advanced.state.current.key, last);
  assert.deepEqual(visible(advanced), [one]);
  assert.equal(advanced.nextPlaylistKey, null);
  const stopped = await send({ action: "end", key: last, changed: advanced.state.playback.changed });
  assert.equal(stopped.state.current.key, last);
  assert.equal(stopped.state.playback.playing, false);
  assert.equal(stopped.nextPlaylistKey, null);
  assert.deepEqual(visible(await read(addon)), [one]);
});

test("réordonner les non lancées choisit bien la première vidéo du nouvel ordre", async () => {
  const { send } = await room([ten, two, one]);
  const list = await send(settings({ sort: "title-asc", status: "unplayed" }));
  const playing = await send({ action: "take", key: list.playlistKeys[1] });
  const result = await send({ action: "reorder", key: playing.playlistKeys[1], direction: -1 });
  assert.deepEqual(visible(result), [ten, one]);
  assert.equal(result.nextPlaylistKey, result.playlistKeys[0]);
  assert.equal((await send({ action: "next", key: playing.state.current.key })).state.current.id, ten);
});

test("les filtres de provenance, plateforme et pseudo se combinent avec la recherche", async () => {
  const { send } = await room([ten, first]);
  await send({ action: "add", url: two });
  await send({ action: "twitch-add", url: "https://www.twitch.tv/videos/123456789", title: "Épisode 12", channel }, addon);
  const common = { query: "cinema episode", source: "extension", by: "Extension" };
  assert.deepEqual(visible(await send(settings({ ...common, platform: "youtube" }))), [ten]);
  assert.deepEqual(visible(await send(settings({ ...common, platform: "twitch" }))), ["123456789"]);
  assert.deepEqual(visible(await send(settings({ ...common, source: "salon" }))), []);
  assert.deepEqual(visible(await send(settings({ ...common, source: "salon", by: "Hôte" }))), [two]);
});

test("aucun ajout hors sélection n’occupe le lecteur vide", async () => {
  const { send, read } = await room([]);
  await send(settings({ sort: "title-asc", channel }));
  const hidden = await send({ action: "add", url: first });
  assert.equal(hidden.state.current, null);
  const added = await send({ action: "playlist", ids: [two, other, ten, one] });
  assert.equal(added.state.current, null);
  await send({ action: "playlist-titles", ids: [two, other, ten, one] });
  const hydrated = await read(addon);
  assert.deepEqual(visible(hydrated), [one, two, ten]);
  assert.equal(hydrated.nextPlaylistKey, hydrated.playlistKeys[0]);
  assert.equal((await send({ action: "next" })).state.current.id, one);
});

const prime1 = "https://www.primevideo.com/detail/0TAPPIZDTWUZORUA92KX2Q54V2?autoplay=1";
const prime2 = "https://www.primevideo.com/detail/0PEP5AXHPGRPE7VB0LKEI406UY?autoplay=1";

function episode({ state }, action, fields) {
  return { action, key: state.current.key, started: state.streamSession.started, ...fields };
}

test("Prime Video passe à l’épisode déjà en file une seule fois et isole les commandes de l’ancien lecteur", async () => {
  const { send, read } = await room([]);
  const initial = await send({ action: "prime-add", url: prime1, title: "Épisode 1" });
  const key = initial.state.current.key;
  await send({ action: "prime-playback", key, position: 2200, playing: true }, addon);
  const queued = await send({ action: "add", url: prime2, title: "Épisode 2" });
  const target = queued.state.queue[0];
  const before = await send({ action: "vote", key: target.key }, addon);
  const change = episode(before, "prime-episode", { url: prime2 + "&ref=next", position: 2, playing: true });
  const [a, b] = await Promise.all([send(change), send(change, addon)]);
  assert.equal(a.version, before.version + 1);
  assert.equal(b.version, a.version);
  const current = await read(addon);
  assert.equal(current.state.current.key, target.key);
  assert.equal(current.state.current.by, target.by);
  assert.equal(current.state.current.prime.url, prime2);
  assert.deepEqual(current.voted, [target.key]);
  assert.deepEqual(current.playlistKeys, [key, target.key]);
  assert.equal(current.state.queue.length, 0);
  assert.equal(current.state.history[0].key, key);
  assert.equal(current.state.streamSession.previousKey, key);
  assert.equal(current.state.playback.position, 2);
  assert.equal(current.state.playback.playing, true);
  for (const late of [
    { action: "prime-playback", key, position: 2201, playing: false },
    { action: "prime-info", key, duration: 3600 },
    { action: "end", key, changed: before.state.playback.changed },
    episode(current, "prime-episode", { url: prime2, position: 0 }),
  ]) assert.equal((await send(late)).version, current.version);
  const seek = await send({ action: "prime-playback", key: target.key, position: 90, playing: false }, addon);
  assert.equal(seek.state.playback.position, 90);
  assert.equal(seek.state.playback.playing, false);
  const back = await send(episode(seek, "prime-episode", { url: prime1 }));
  assert.equal(back.state.current.key, key);
  assert.ok(back.state.streamSession.started > change.started);
  assert.equal((await send(change, addon)).version, back.version);
  const oldSeek = { action: "prime-playback", key, base: before.state.playback.changed, position: 2300 };
  assert.equal((await send(oldSeek, addon)).version, back.version);
  const oldInfo = { action: "prime-info", key, started: change.started, duration: 3600 };
  assert.equal((await send(oldInfo, addon)).version, back.version);
  assert.equal((await read()).state.playback.position, 0);
});

test("Prime Video crée une seule entrée manuelle sans réutiliser le lien de l’épisode précédent", async () => {
  const { send, read } = await room([]);
  const start = await send({ action: "prime-add", url: prime1 });
  const change = episode(start, "prime-episode", { manual: true, title: "Épisode 2", position: 5, playing: true });
  await Promise.all([send(change), send(change, addon)]);
  const current = await read();
  assert.equal(current.state.playlist.length, 2);
  assert.equal(current.state.current.title, "Épisode 2");
  assert.notEqual(current.state.current.id, start.state.current.id);
  assert.equal(current.state.current.prime.url, "https://www.primevideo.com/");
  assert.equal(current.state.current.prime.manual, true);
  assert.equal(current.state.playback.position, 5);
  const key = current.state.current.key;
  const info = await send({ action: "prime-info", key, duration: 3000 }, addon);
  assert.equal(info.state.current.prime.manual, true);
  assert.equal(info.state.current.prime.duration, 3000);
  const known = await send(episode(info, "prime-episode", { url: prime2 }));
  assert.equal(known.state.current.prime.url, prime2);
  assert.equal(known.state.streamSession.previousKey, key);
  assert.ok(!known.state.current.prime.manual);
});

test("Netflix sélectionne le lien de lecture, refuse une fiche et ignore les commandes d’une autre plateforme", async () => {
  const { send, read } = await room([]);
  const start = await send({ action: "netflix-add", url: "https://www.netflix.com/watch/81234567" });
  const details = episode(start, "netflix-episode", { url: "https://www.netflix.com/title/81234568" });
  await assert.rejects(send(details), { status: 400 });
  const wrongService = episode(start, "prime-episode", { url: prime2 });
  assert.equal((await send(wrongService)).version, start.version);
  const change = { ...details, url: "https://www.netflix.com/fr/watch/81234568?trackId=test", playing: true };
  const next = await send(change, addon);
  assert.equal(next.state.current.netflix.url, "https://www.netflix.com/watch/81234568");
  assert.equal(next.state.playlist.length, 2);
  assert.equal(next.state.streamSession.previousKey, start.state.current.key);
  assert.equal((await read()).state.playback.playing, true);
});

test("Disney+ remplace une fiche par le lien de lecture, suit le changement d’épisode et conserve les filtres", async () => {
  const { send, read } = await room([one]);
  const origin = "https://www.disneyplus.com";
  const id = "5bfa1910-80b3-4ef5-a213-74b922caebbb";
  const nextId = "5bfa1910-80b3-4ef5-a213-74b922caebbc";
  const details = await send({ action: "add", url: origin + "/fr-fr/browse/entity-" + id + "?ref=test" });
  assert.equal(details.state.current.disney.url, origin + "/browse/entity-" + id);
  const play = await send({ action: "disney-add", url: origin + "/play/" + id + "#lang" }, addon);
  const key = details.state.current.key;
  assert.equal(play.state.current.key, key);
  assert.equal(play.state.current.disney.url, origin + "/play/" + id);
  assert.equal(play.state.playlist.length, 2);
  await send(settings({ platform: "disney" }));
  assert.deepEqual(visible(await read(addon)), [id]);
  const info = await send({ action: "disney-info", key, duration: 1500, title: "Épisode 1" }, addon);
  assert.equal(info.state.current.title, "Épisode 1");
  const playing = await send({ action: "disney-playback", key, position: 680, playing: true }, addon);
  assert.equal(playing.state.playback.position, 680);
  const change = episode(playing, "disney-episode", { playing: false, position: 0 });
  await assert.rejects(send({ ...change, url: origin + "/browse/entity-" + nextId }), { status: 400 });
  const next = await send({ ...change, url: origin + "/fr/video/" + nextId.toUpperCase() + "?lang=fr" }, addon);
  assert.equal(next.state.current.disney.url, origin + "/play/" + nextId);
  assert.equal(next.state.streamSession.previousKey, key);
  assert.equal(next.state.playback.position, 0);
  assert.equal(next.state.playback.playing, false);
  assert.deepEqual(visible(next), [id, nextId]);
  assert.deepEqual(next.state.watchedYoutubeIds, []);
  assert.deepEqual(visible(await send(settings({ platform: "youtube" }))), [one]);
});

test("Disney+ refuse les domaines, protocoles et liens de lecture invalides sans modifier le salon", async () => {
  const { send, read } = await room([]);
  const path = "/play/5bfa1910-80b3-4ef5-a213-74b922caebbb";
  const start = await send({ action: "disney-add", url: "https://disneyplus.com" + path });
  const change = episode(start, "disney-episode", {});
  for (const url of [
    "https://disneyplus.com.example.org" + path, "http://www.disneyplus.com" + path,
    "https://user@disneyplus.com" + path, "https://disneyplus.com:444" + path,
    "https://www.disneyplus.com/play/invalid", "https://www.disneyplus.com" + path + "/extra", prime1,
  ]) await assert.rejects(send({ ...change, url }), { status: 400 });
  await assert.rejects(send({ ...change, manual: true }), { status: 400 });
  assert.equal((await read()).version, start.version);
});
