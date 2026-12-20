// node --test tests/extension-playlist.test.mjs
import assert from "node:assert/strict";
import { after, test } from "node:test";
import manifest from "../extension/manifest.json" with { type: "json" };

const code = "abcdef123456";
const connection = { code, name: "Moi", token: "a".repeat(32) };
const popup = "chrome-extension://test/popup.html";
const youtube = "https://www.youtube.com/";
const playlist = [
  { key: "a", id: "11111111111", title: "Test", by: "Moi", channel: "Arte" },
  { key: "b", id: "22222222222", title: "Épisode 10", by: "Toi", channel: "Cinéma" },
  { key: "c", id: "33333333333", title: "Épisode 2", by: "Toi", channel: "Cinéma" },
  { key: "d", id: "123", twitch: { kind: "video" } },
  { key: "e", id: "456", prime: { url: "https://www.primevideo.com/detail/456" } },
];
const settings = { sort: "title-asc", query: "", channel: "Cinéma", by: "", platform: "", source: "", status: "" };
const snapshot = {
  code, version: 3, canControl: true, playlistKeys: ["c", "b"], nextPlaylistKey: "c",
  state: { title: "Salon", playlist, current: playlist[0], playlistSettings: settings },
};

let receive;
const listener = { addListener() {} };
globalThis.chrome = {
  runtime: {
    id: "test", getManifest: () => manifest, getURL: (file) => "chrome-extension://test/" + file,
    onInstalled: listener, onStartup: listener, onMessage: { addListener(fn) { receive = fn; } },
  },
  alarms: { onAlarm: listener, get: async () => ({}) },
  storage: { local: { get: async () => ({ "projection-room": connection }) } },
};
const originalFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.chrome;
});
let response = snapshot;
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push(init.body ? JSON.parse(init.body) : null);
  return response instanceof Response ? response : Response.json(response);
};
await import("../extension/worker.js");
function send(url, message = { action: "status" }, frameId = 0) {
  return new Promise(resolve => receive(message, { id: "test", url, frameId }, resolve));
}

test("le panneau suit les clés du salon, même quand la sélection est vide", async () => {
  const { room } = await send(popup);
  assert.deepEqual(room.entries.map(c => c.key), ["c", "b"]);
  assert.deepEqual(room.channels, ["Arte", "Cinéma"]);
  assert.deepEqual(room.authors, ["Moi", "Toi"]);
  assert.equal(room.outsideSelection, "Test");
  assert.equal(room.nextKey, "c");
  assert.equal(room.total, 5);
  assert.deepEqual(room.playlistSettings, settings);
  response = { ...snapshot, playlistKeys: [], canControl: false };
  const empty = await send(popup);
  assert.deepEqual(empty.room.entries, []);
  assert.equal(empty.room.canEdit, false);
  response = { ...snapshot, playlistKeys: undefined };
  assert.equal((await send(popup)).room.entries.length, 5);
  response = snapshot;
});

test("les sites vidéo gardent les coches pour les titres filtrés", async () => {
  const { room } = await send(youtube);
  assert.deepEqual(room.entries.filter(c => c.youtube).map(c => c.id), playlist.slice(0, 3).map(c => c.id));
  assert.equal(room.playlistSettings, undefined);
  const twitch = await send("https://www.twitch.tv/videos/123", { action: "twitch-status" });
  assert.deepEqual(twitch.room.ids, ["123"]);
  const prime = await send(playlist[4].prime.url, { action: "prime-status" });
  assert.deepEqual(prime.room.entries.map(c => c.key), ["e"]);
});

test("seul le panneau peut modifier la sélection du salon associé et détecter un conflit", async () => {
  const body = { action: "playlist-settings", baseSettings: settings, settings: { ...settings, sort: "votes" } };
  const before = calls.length;
  assert.equal((await send(youtube, { ...body, code })).ok, false);
  assert.equal((await send(popup, { ...body, code: "000000000000" })).ok, false);
  assert.equal(calls.length, before);
  response = Response.json({ error: "Conflit" }, { status: 409 });
  const conflict = await send(popup, { ...body, code });
  assert.equal(conflict.status, 409);
  assert.deepEqual(calls.at(-1), body);
  response = snapshot;
});

test("l’ajout YouTube transmet le titre et la chaîne disponibles en secours", async () => {
  const { id, title, channel } = playlist[0];
  const reply = await send(youtube, { action: "set-video", present: true, video: id, code, title, channel });
  assert.equal(reply.ok, true);
  assert.deepEqual(calls.at(-1), { action: "playlist-add", url: id, title, channel });
  assert.equal(reply.room.entries.some(c => c.id === id), true);
});

const primeUrl = "https://www.primevideo.com/detail/0PEP5AXHPGRPE7VB0LKEI406UY?autoplay=1";
const disneyUrl = "https://www.disneyplus.com/play/5bfa1910-80b3-4ef5-a213-74b922caebbb";
const netflixUrl = "https://www.netflix.com/watch/81234568";

test("les trois lecteurs transmettent le changement d’épisode et reçoivent la nouvelle session", async t => {
  t.after(() => { response = snapshot; });
  for (const [provider, url] of Object.entries({ prime: primeUrl, netflix: netflixUrl, disney: disneyUrl })) {
    const body = { action: provider + "-episode", key: "old", started: 100, url, title: "Épisode 2",
      playing: true, position: 1.5, manual: false };
    const current = { key: "next", id: new URL(url).pathname.split("/").at(-1), title: body.title, [provider]: { url } };
    const streamSession = { previousKey: "old", started: 200 };
    response = { ...snapshot, playlistKeys: ["next"], state: { ...snapshot.state, current, streamSession, playlist: [current] } };
    const result = await send(url, { ...body, code, ignored: "local" });
    assert.equal(result.ok, true);
    assert.deepEqual(calls.at(-1), body);
    assert.equal(result.room.current.key, "next");
    assert.equal(result.room.current.previousKey, "old");
    assert.equal(result.room.current.started, 200);
    assert.equal(result.room.current.url, url);
    const info = { action: provider + "-info", key: "next", started: 200, duration: 2900 };
    await send(url, { ...info, code });
    assert.deepEqual(calls.at(-1), info);
    await send(url, { action: provider + "-control", key: "next", code, position: 50, playing: false, base: 220 });
    assert.deepEqual(calls.at(-1), { action: provider + "-playback", key: "next", position: 50, playing: false, base: 220 });
    const panel = await send(popup);
    assert.equal(panel.room.entries[0].provider, provider);
    assert.equal((await send(youtube)).room.entries[0].youtube, false);
  }
});

test("une confirmation Prime manuelle ne propage pas l’ancienne adresse", async t => {
  t.after(() => { response = snapshot; });
  const current = { key: "next", id: "manual-next", prime: { manual: true, url: "https://www.primevideo.com/" } };
  response = { ...snapshot, state: { ...snapshot.state, current, playlist: [current],
    streamSession: { previousKey: "e", started: 200 } } };
  const body = { action: "prime-episode", key: "e", started: 100, title: "Épisode 2", manual: true, position: 0, playing: false };
  const reply = await send(primeUrl, { ...body, url: primeUrl, code });
  assert.equal(reply.ok, true);
  assert.deepEqual(calls.at(-1), body);
  assert.equal(reply.room.current.manual, true);
  assert.equal(reply.room.current.previousKey, "e");
  assert.equal(reply.room.current.started, 200);
});

test("un changement d’épisode exige la bonne plateforme, le salon associé et le cadre principal", async () => {
  const body = { action: "disney-episode", key: "old", code, started: 100, url: disneyUrl };
  const before = calls.length;
  for (const sender of [popup, netflixUrl, youtube, "https://disneyplus.com.example.org", "http://www.disneyplus.com"]) {
    assert.equal((await send(sender, body)).ok, false);
  }
  for (const patch of [{ url: primeUrl }, { url: "https://disneyplus.com.example.org" }, { key: "" },
    { code: "000000000000" }, { code: undefined }, { manual: true, url: undefined }]) {
    assert.equal((await send(disneyUrl, { ...body, ...patch })).ok, false);
  }
  assert.equal((await send(disneyUrl, body, 1)).ok, false);
  assert.equal(calls.length, before);
});

const update = { action: "install-update" };
const probe = { action: "assistant-status" };
const host = "fr.lacommune.maj_test";
const release = "1.11.0";
function mockAssistant(t) {
  const env = {
    os: "win", permission: true, release, disk: manifest.version, reloads: 0,
    native: [], checks: [], saved: {},
  };
  const savedFetch = globalThis.fetch;
  const savedChrome = globalThis.chrome;
  t.after(() => {
    globalThis.fetch = savedFetch;
    globalThis.chrome = savedChrome;
  });
  globalThis.fetch = async (url, init) => {
    env.checks.push({ url, init });
    return Response.json({ version: env.release, url: "https://example.invalid/ignore.zip" });
  };
  globalThis.chrome = {
    ...savedChrome,
    runtime: {
      ...savedChrome.runtime,
      getPlatformInfo: async () => ({ os: env.os }),
      sendNativeMessage: async (name, message) => {
        env.native.push({ name, message });
        if (env.reply) return env.reply();
        return { ok: true, version: message.action === "status" ? env.disk : env.release };
      },
      reload() { env.reloads++; },
    },
    permissions: { contains: async query => env.permission && query.permissions[0] === "nativeMessaging" },
    storage: { local: { get: async () => env.saved, set: async obj => Object.assign(env.saved, obj) } },
    action: { setBadgeBackgroundColor: async () => {}, setBadgeText: async () => {}, setTitle: async () => {} },
  };
  return env;
}

test("l’assistant exige le panneau, Windows et l’autorisation facultative sans accepter de paramètres externes", async t => {
  const env = mockAssistant(t);
  assert.ok(manifest.optional_permissions.includes("nativeMessaging"));
  assert.ok(!manifest.permissions.includes("nativeMessaging"));
  for (const message of [probe, update]) {
    for (const sender of [primeUrl, netflixUrl, disneyUrl, youtube, popup + "?video=true"]) {
      assert.equal((await send(sender, message)).ok, false);
    }
    assert.equal((await send(popup, message, 1)).ok, false);
    for (const patch of [{ version: "9.0.0" }, { url: "https://example.invalid/" }, { path: "C:\\autre" }]) {
      assert.equal((await send(popup, { ...message, ...patch })).ok, false);
    }
    env.os = "linux";
    assert.equal((await send(popup, message)).ok, false);
    env.os = "win";
    env.permission = false;
    assert.equal((await send(popup, message)).ok, false);
    env.permission = true;
  }
  assert.deepEqual(env.native, []);
  assert.deepEqual(env.checks, []);
  assert.equal(env.reloads, 0);
});

test("la vérification distante ne lance rien et le test de l’assistant ne modifie aucun fichier", async t => {
  const env = mockAssistant(t);
  assert.equal((await send(popup, { action: "check-update" })).room, release);
  assert.deepEqual(env.native, []);
  assert.deepEqual(await send(popup, probe), { ok: true, room: { version: manifest.version } });
  assert.deepEqual(env.native, [{ name: host, message: { action: "status" } }]);
  assert.equal(env.checks.length, 1);
  assert.equal(env.reloads, 0);
});

test("le worker revérifie la publication et ne lance pas l’installation sur une version égale, antérieure ou invalide", async t => {
  const env = mockAssistant(t);
  env.saved["projection-extension-version"] = release;
  for (const version of [manifest.version, "1.9.9", "2.0.0.1", "3.0.0-beta", "2.65536.0", "2.01.0"]) {
    env.release = version;
    const reply = await send(popup, update);
    if ([manifest.version, "1.9.9"].includes(version)) assert.equal(reply.room.current, true);
    else assert.equal(reply.ok, false);
  }
  assert.deepEqual(env.native, []);
  assert.equal(env.checks.length, 6);
  assert.equal(env.reloads, 0);
});

test("une absence, une erreur ou une version non confirmée de l’assistant laissent l’extension active", async t => {
  const env = mockAssistant(t);
  for (const reply of [
    () => { throw new Error("Host not found"); },
    () => ({ ok: false, error: "Archive invalide" }),
    () => ({ ok: true, version: "1.9.0" }),
    () => ({ ok: true, version: "unexpected" }),
  ]) {
    env.reply = reply;
    assert.equal((await send(popup, update)).ok, false);
  }
  assert.equal(env.saved["projection-extension-installed"], undefined);
  assert.equal(env.reloads, 0);
});

test("un seul envoi de la version officielle puis rechargement depuis le worker après confirmation", async t => {
  const env = mockAssistant(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [first, duplicate] = await Promise.all([send(popup, update), send(popup, update)]);
  assert.deepEqual(first, { ok: true, room: { version: release } });
  assert.equal(duplicate.ok, false);
  assert.equal(env.checks.length, 1);
  assert.equal(env.checks[0].url, "https://projection-commune.emmanuel-galland117.chatgpt.site/api/extension/version");
  assert.equal(env.checks[0].init.redirect, "error");
  assert.deepEqual(env.native, [{ name: host, message: { action: "update", version: release } }]);
  assert.equal(env.saved["projection-extension-installed"], release);
  assert.equal(env.reloads, 0);
  t.mock.timers.tick(1000);
  assert.equal(env.reloads, 1);
});
