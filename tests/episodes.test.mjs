// Run from the checkout with node --test tests/episodes.test.mjs.
// Each tab runs the real content script in a separate VM. No browser, accounts or network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Script } from "node:vm";

const script = new Script(readFileSync(process.env.LC_SCRIPT || "extension/prime.js", "utf8"), { filename: "prime.js" });
const services = {
  prime: ["https://www.primevideo.com/detail/", "0ABCDEF1234567890123456789", "0ZZZZZZ1234567890123456789"],
  netflix: ["https://www.netflix.com/watch/", "81000001", "81000002"],
  disney: ["https://www.disneyplus.com/play/", "7385c608-6572-4c79-8f36-553a1ac474eb", "04245826-b58f-4b68-aeda-b0350d93d43e"],
};

class Element extends EventTarget {
  dataset = {};
  attrs = new Map();
  children = [];
  isConnected = true;
  constructor(name) { super(); this.tagName = name.toUpperCase(); }
  append(...items) { for (const item of items) { item.parentElement = this; this.children.push(item); } }
  remove() { this.parentElement = null; }
  get innerText() { return this.textContent ?? ""; }
  getElementById() { return null; }
  setAttribute(name, value) { this.attrs.set(name, value); }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  removeAttribute(name) { this.attrs.delete(name); }
  toggleAttribute(name, value) { if (value) this.setAttribute(name, ""); else this.removeAttribute(name); }
  contains(child) { return child === this || this.children.some(c => c.contains(child)); }
  closest(selector) {
    if (this.tagName === "BUTTON" && /\bbutton\b/.test(selector)) return this;
    if (selector.includes("dv-web-player") || selector.includes(".watch-video,") || selector.includes("video-player")) return this.shell ?? null;
    return null;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll() { return []; }
  getClientRects() { return [this.getBoundingClientRect()]; }
  getBoundingClientRect() { return { width: 900, height: 500 }; }
  fire(type, target = this) {
    const event = new Event(type);
    Object.defineProperty(event, "target", { value: target });
    this.dispatchEvent(event);
  }
}

class Video extends Element {
  assignments = [];
  get currentTime() { return this.assignments.at(-1); }
  set currentTime(value) { this.assignments.push(value); }
  constructor(id, prime) {
    super("video");
    this.shell = new Element("div");
    this.shell.append(this);
    this.currentSrc = "blob:" + id;
    if (prime) this.setAttribute("data-title-id", id);
    this.readyState = 4;
    this.currentTime = 0;
    this.duration = 3000;
    this.playbackRate = 1;
    this.paused = true;
  }
  async play() { if (this.paused) { this.paused = false; this.fire("play"); } }
  pause() { if (!this.paused) { this.paused = true; this.fire("pause"); } }
  seek(time) { this.currentTime = time; this.fire("seeking"); this.fire("seeked"); }
}

function salon(provider, mode = "direct") {
  const [base, firstId, secondId] = services[provider];
  const url = id => base + id + (provider === "prime" ? "?autoplay=1" : "");
  const first = { key: "key-1", id: firstId, url: url(firstId), title: "Épisode 1" };
  const room = {
    code: "abcdef123456", version: 1, title: "Essai", current: first, entries: [first],
    playback: { position: 2200, playing: false, rate: 1, changed: 10000 },
  };
  const log = [];
  const timers = new Map();
  let now = 10000, serial = 0;
  async function tick(ms) {
    const until = now + ms;
    for (let i = 0; i < 500; ++i) {
      await setImmediate();
      const task = Array.from(timers.values()).sort((a, b) => a.at - b.at)[0];
      if (!task || task.at > until) { now = until; return; }
      timers.delete(task.id);
      now = task.at;
      task.fn();
    }
    assert.fail("Timer loop");
  }
  function request(tab, msg) {
    log.push({ tab, ...msg });
    if (msg.action === "prime-episode" && msg.manual && msg.key === room.current.key) {
      room.current = { key: "key-manual", id: "manual", manual: true, url: "https://www.primevideo.com/",
        title: msg.title, previousKey: msg.key };
      room.entries.push(room.current);
      room.playback = { position: msg.position, playing: msg.playing, rate: 1, changed: now };
      room.version++;
    }
    if (msg.action === provider + "-episode" && msg.key === room.current.key && msg.url === url(secondId)) {
      room.current = { key: "key-2", id: secondId, url: msg.url, title: msg.title, previousKey: msg.key };
      room.entries.push(room.current);
      room.playback = { position: msg.position ?? 0, playing: msg.playing ?? false, rate: 1, changed: now };
      room.version++;
    }
    if (msg.action === provider + "-control" && msg.key === room.current.key && msg.base === room.playback.changed) {
      for (const prop of ["position", "playing"]) if (msg[prop] !== undefined) room.playback[prop] = msg[prop];
      room.playback.changed = now;
      room.version++;
    }
    return { ok: true, room: structuredClone({ ...room, now }) };
  }
  const stores = new Map();
  function open(tab, pageUrl = first.url) {
    const catalogue = pageUrl === "catalogue";
    const pageId = pageUrl === url(secondId) ? secondId : firstId;
    const document = new Element("document");
    const body = new Element("body");
    const video = new Video(pageId, provider === "prime" && mode === "direct");
    const next = new Element("button");
    next.setAttribute("aria-label", "Épisode suivant");
    next.textContent = "Épisode suivant";
    next.shell = video.shell;
    video.shell.append(next);
    if (!catalogue) body.append(video.shell);
    Object.assign(document, { body, title: pageId === firstId ? "Épisode 1" : "Épisode 2", hidden: false, referrer: "", createElement: name => new Element(name),
      querySelectorAll: selector => selector === "video" && !catalogue ? [video] : [] });
    const subtitle = new Element("span");
    const ad = new Element("div");
    ad.isConnected = false;
    video.shell.querySelectorAll = selector => selector.includes("atvwebplayersdk-ad-timer") ? [ad] : [];
    if (mode === "season" && !catalogue) {
      pageUrl = base + "0SEASON1234567890123456789";
      document.title = "Prime Video : Série de test";
      subtitle.className = "atvwebplayersdk-subtitle-text";
      subtitle.textContent = "Saison 1, Ép. " + (pageId === firstId ? 1 : 2);
      video.shell.append(subtitle);
      const payload = new Element("script");
      payload.id = "dv-web-page-hydration-data";
      const self = Object.fromEntries([firstId, secondId].map((compactGTI, i) =>
        [compactGTI, { titleType: "episode", sequenceNumber: i + 1, compactGTI }]));
      payload.textContent = JSON.stringify({ init: { preparations: { body: { btf: { state: { self } } } } } });
      document.getElementById = id => id === payload.id ? payload : null;
      video.shell.querySelectorAll = selector => selector.includes("." + subtitle.className) ? [subtitle] : [];
      document.querySelectorAll = selector => selector === "video" ? [video] :
        selector.includes("#" + payload.id) ? [payload] : video.shell.querySelectorAll(selector);
    }
    const navigation = [];
    const path = new URL(catalogue ? new URL(first.url).origin : pageUrl);
    // Navigating unloads the old document and its timers. The test opens a fresh VM on the target.
    const navigate = value => { navigation.push(new URL(value, path).href); video.isConnected = false; };
    const location = {
      get href() { return path.href; }, set href(value) { navigate(value); },
      get origin() { return path.origin; }, get hostname() { return path.hostname; }, get pathname() { return path.pathname; },
      get search() { return path.search; }, assign: navigate, replace: navigate,
    };
    const storage = stores.get(tab) ?? new Map();
    stores.set(tab, storage);
    const window = new Element("window");
    const chrome = { storage: { onChanged: { addListener() {} } },
      runtime: { id: "local", onMessage: { addListener() {} }, sendMessage: async msg => request(tab, msg) } };
    Object.assign(window, {
      document, location, chrome, Element, HTMLElement: Element, HTMLMediaElement: Video, HTMLVideoElement: Video,
      window, URL, AbortController, console, performance: { now: () => now }, Date: class extends Date { static now() { return now; } },
      sessionStorage: { setItem: (k,v) => storage.set(k,v), getItem: k => storage.get(k) ?? null, removeItem: k => storage.delete(k) },
      setTimeout(fn, delay = 0) { const id = ++serial; timers.set(id, { id, fn: () => !navigation.length && fn(), at: now + delay }); return id; },
      clearTimeout: id => timers.delete(id),
    });
    script.runInNewContext(window);
    function advance() {
      document.fire("click", next);
      if (mode === "season") subtitle.textContent = "Saison 1, Ép. 2";
      else if (mode === "direct") {
        if (provider === "prime") video.setAttribute("data-title-id", secondId);
        else path.href = url(secondId);
        document.title = "Épisode 2";
      }
      video.currentSrc = "blob:" + secondId;
      video.assignments.length = 0;
      video.currentTime = 0;
      video.duration = 3200;
      video.fire("loadstart");
      video.fire("loadedmetadata");
    }
    const buttons = elem => [elem, ...elem.children.flatMap(buttons)];
    function click(label) {
      const button = buttons(body).find(el => el.tagName === "BUTTON" && el.textContent === label && !el.hidden && !el.disabled);
      assert.ok(button, "bouton disponible · " + label);
      button.fire("click");
    }
    return { video, navigation, advance, subtitle, click, ad };
  }
  return { room, log, tick, open, target: url(secondId) };
}

test("prime — un déplacement classique reste partagé et ne change pas d’épisode", async () => {
  const { room, log, tick, open } = salon("prime");
  const a = open("A"), b = open("B");
  await tick(1600);
  a.video.seek(1850);
  await tick(2000);
  assert.equal(b.video.currentTime, 1850);
  b.video.seek(8);
  await tick(2000);
  assert.equal(a.video.currentTime, 8);
  assert.equal(room.current.key, "key-1");
  assert.equal(log.filter(m => m.action.endsWith("-episode")).length, 0);
});

test("prime — sans identifiant distinct, le lecteur ne réapplique pas le temps de l’épisode 1", async () => {
  const { log, tick, open } = salon("prime", "unknown");
  const a = open("A");
  await tick(1600);
  assert.equal(a.video.currentTime, 2200);
  log.length = 0;
  a.advance();
  await tick(3800);
  assert.ok(a.video.assignments.every(time => time < 10), "les 2 200 secondes de l’épisode 1 ne doivent pas être appliquées à l’épisode 2");
  assert.equal(log.filter(m => m.action === "prime-info" && m.key === "key-1").length, 0);
  a.video.seek(21);
  await tick(1800);
  assert.equal(log.filter(m => m.action === "prime-control" && m.key === "key-1").length, 0);
});

test("prime — le passage manuel exige une confirmation de B avant de recaler la vidéo", async () => {
  const { room, tick, open } = salon("prime", "unknown");
  const a = open("A"), b = open("B");
  await tick(1600);
  a.advance();
  await tick(3200);
  a.video.seek(18);
  a.click("Partager cet épisode");
  await tick(2000);
  assert.equal(room.current.manual, true);
  assert.deepEqual(b.navigation, []);
  assert.equal(b.video.currentTime, 2200);
  b.advance();
  await tick(2000);
  assert.equal(b.video.currentTime, 0);
  b.click("Je regarde cet épisode");
  await tick(1600);
  assert.equal(b.video.currentTime, 18);
  b.video.seek(54);
  await tick(2000);
  assert.equal(a.video.currentTime, 54);
});

test("prime — la saison ne remplace pas l’épisode lorsque les commandes se masquent", async () => {
  const { room, tick, open, target } = salon("prime", "season");
  const a = open("A"), b = open("B");
  await tick(1600);
  a.advance();
  a.subtitle.textContent = "";
  b.video.isConnected = false;
  await tick(2800);
  assert.equal(room.current.url, target);
  b.video.isConnected = true;
  await tick(3000);
  assert.deepEqual(b.navigation, [target]);
  a.video.seek(11);
  await tick(800);
  assert.equal(room.playback.position, 11);
});

test("prime — sélectionner un épisode depuis une fiche de saison sans imposer sa position à un autre épisode", async () => {
  const { room, tick, open, target } = salon("prime", "season");
  room.current.id = "0SEASON1234567890123456789";
  room.current.url = services.prime[0] + room.current.id;
  const a = open("A", target), b = open("B");
  await tick(1800);
  assert.equal(a.video.currentTime, 0);
  assert.equal(b.video.currentTime, 0);
  a.video.seek(9);
  a.click("Partager cet épisode");
  await tick(1800);
  assert.equal(room.current.url, target);
  assert.equal(room.playback.position, 9);
  assert.equal(b.video.currentTime, 0);
  b.subtitle.textContent = "";
  b.video.currentSrc = "blob:new";
  await tick(1800);
  b.click("Je regarde cet épisode");
  await tick(1800);
  assert.equal(b.video.currentTime, 9);
});

test("prime — aucune commande pendant une publicité, puis reprise après remplacement de la source", async () => {
  const { room, log, tick, open } = salon("prime");
  const a = open("A");
  await tick(1600);
  a.ad.isConnected = true;
  a.video.currentSrc = "blob:ad";
  a.video.seek(2);
  await tick(1800);
  assert.equal(a.video.currentTime, 2);
  assert.equal(room.playback.position, 2200);
  a.ad.isConnected = false;
  a.video.currentSrc = "blob:resume";
  await tick(1800);
  assert.equal(a.video.currentTime, 2200);
  assert.equal(log.filter(m => m.action.endsWith("-episode")).length, 0);
});

for (const [provider, mode] of [["prime", "season"], ["prime", "direct"], ["netflix", "direct"], ["disney", "direct"]]) {
  test(provider + (mode === "season" ? " avec URL de saison inchangée" : "") + " — changer d’épisode avant de reprendre la synchronisation", async () => {
    const { room, log, tick, open, target } = salon(provider, mode);
    const a = open("A"), b = open("B"), catalogue = open("catalogue", "catalogue");
    await tick(1600);
    assert.equal(a.video.currentTime, 2200, "A reçoit la position de l’épisode 1");
    assert.equal(b.video.currentTime, 2200, "B reçoit la position de l’épisode 1");
    a.advance();
    await tick(5000);
    assert.equal(room.current.url, target, "le salon a basculé sur l’épisode 2");
    assert.ok(a.video.assignments.every(time => time < 10), "aucun recalage transitoire sur l’ancien minutage");
    assert.ok(room.playback.position < 10, "aucune reprise du minutage de l’épisode 1");
    assert.deepEqual(b.navigation, [target], "B a suivi une seule fois");
    assert.deepEqual(a.navigation, [], "A ne revient pas au début de la série");
    assert.deepEqual(catalogue.navigation, [], "le catalogue n’est pas redirigé");
    assert.equal(b.video.currentTime, 2200, "aucun minutage de l’épisode 2 envoyé au lecteur de l’épisode 1");
    const follower = open("B", b.navigation[0]);
    await tick(2000);
    a.video.seek(48);
    await tick(2600);
    assert.equal(room.playback.position, 48, "les commandes concernent maintenant l’épisode 2");
    assert.ok(Math.abs(follower.video.currentTime - 48) < 3, "B reçoit la nouvelle position sur l’épisode 2");
    follower.video.seek(129);
    await tick(2000);
    assert.ok(Math.abs(a.video.currentTime - 129) < 3, "la commande de B est transmise à A");
    assert.deepEqual(follower.navigation, [], "pas de redirection en boucle");
    assert.equal(log.filter(m => m.action.endsWith("-episode")).length, 1, "aucun changement inverse");
    assert.deepEqual(log.filter(m => m.action.endsWith("-control")).map(m => [m.tab, m.key]), [["A", "key-2"], ["B", "key-2"]]);
  });
}
