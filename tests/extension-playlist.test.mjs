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
function send(url, message = { action: "status" }) {
  return new Promise(resolve => receive(message, { id: "test", url }, resolve));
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
