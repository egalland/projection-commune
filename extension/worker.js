const site = "https://projection-commune.emmanuel-galland117.chatgpt.site";
const storageKey = "projection-room";
const codePattern = /^[a-f0-9]{12}$/;
const videoPattern = /^[A-Za-z0-9_-]{11}$/;
const clipPattern = /^[A-Za-z0-9_-]{1,80}$/;
const youtubeOrigins = ["https://www.youtube.com", "https://m.youtube.com"];
const primeActions = ["prime-status", "prime-add", "prime-control", "prime-info"];
let primePresence = { code: "", at: 0 };

function isPrimePage(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port &&
      (url.hostname === "primevideo.com" || url.hostname.endsWith(".primevideo.com"));
  } catch { return false; }
}

function roomCode(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (codePattern.test(input.toLowerCase())) return input.toLowerCase();
  try {
    const url = new URL(input);
    const code = url.searchParams.get("salon")?.toLowerCase();
    if (url.origin === site && codePattern.test(code ?? "")) return code;
  } catch { /* The field also accepts the room code by itself. */ }
  throw new Error("Colle le lien du salon ou son code à 12 caractères.");
}

function videoFromUrl(value) {
  try {
    const url = new URL(value);
    if (!youtubeOrigins.includes(url.origin)) return null;
    const [, type, segment] = url.pathname.split("/");
    const id = type === "watch" ? url.searchParams.get("v") : ["shorts", "live"].includes(type) ? segment : null;
    return videoPattern.test(id ?? "") ? id : null;
  } catch { return null; }
}

class RoomRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(connection, body) {
  const res = await fetch(`${site}/api/rooms/${connection.code}`, {
    method: body ? "POST" : "GET",
    headers: { "X-Projection-Session": connection.token, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
  });
  const reply = await res.json().catch(() => null);
  if (!res.ok) throw new RoomRequestError(res.status, reply?.error || "Le salon est momentanément inaccessible.");
  if (!reply?.state || reply.code !== connection.code) throw new Error("Réponse du salon invalide.");
  return reply;
}

async function withRoom(connection, body) {
  try {
    return await request(connection, body);
  } catch (error) {
    if (error.status !== 403 || error.message !== "Rejoins le salon pour continuer.") throw error;
    const joined = await request(connection, { action: "join", name: connection.name });
    return body ? request(connection, body) : joined;
  }
}

function playlistView(snapshot, connection) {
  const { current, queue } = snapshot.state;
  const playlist = snapshot.state.playlist ?? (current ? [current, ...queue] : queue);
  return {
    code: snapshot.code, version: snapshot.version, title: snapshot.state.title, name: connection.name,
    url: `${site}/?salon=${snapshot.code}`,
    canEdit: snapshot.canControl, currentKey: current?.key,
    entries: playlist.map(({ key, title, id, source, file, direct, prime }) => ({
      key, title, id, youtube: !file && !direct && !prime, prime: prime?.url,
      source: source ?? (file || direct || prime ? "salon" : undefined),
    })),
  };
}

function primeView(snapshot) {
  const { current, playback, title, playlist } = snapshot.state;
  return {
    code: snapshot.code, title, version: snapshot.version, now: snapshot.now, playback,
    current: current?.prime ? { key: current.key, id: current.id, url: current.prime.url } : null,
    entries: playlist.filter((clip) => clip.prime).map(({ key, id, title, prime }) => ({ key, id, title, url: prime.url })),
  };
}

async function addToPlaylist(connection, id) {
  if (!videoPattern.test(id ?? "")) throw new Error("Ouvre une vidéo YouTube pour l’ajouter.");
  const room = await withRoom(connection, { action: "playlist-add", url: id });
  return playlistView(room, connection);
}

async function handleMessage(message, sender) {
  const action = message?.action;
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  const fromYoutube = youtubeOrigins.includes(sender.origin) ||
    (typeof sender.url === "string" && youtubeOrigins.some((origin) => sender.url.startsWith(origin + "/")));
  const fromPrime = isPrimePage(sender.url) && (sender.frameId === 0 || sender.frameId === undefined);
  if (!fromPopup && !(fromYoutube && ["status", "set-video"].includes(action)) && !(fromPrime && primeActions.includes(action))) {
    throw new Error("Commande de l’extension invalide.");
  }
  const { [storageKey]: stored } = await chrome.storage.local.get(storageKey);
  const connection = codePattern.test(stored?.code ?? "") && /^[a-f0-9]{32}$/.test(stored?.token ?? "") ? stored : null;
  if (action === "link") {
    const next = {
      code: roomCode(message.room),
      name: (typeof message.name === "string" ? message.name.trim().slice(0, 28) : "") || "Extension La commune",
      token: connection?.token ?? crypto.randomUUID().replaceAll("-", ""),
    };
    const room = await request(next, { action: "join", name: next.name });
    await chrome.storage.local.set({ [storageKey]: next });
    if (connection && connection.code !== next.code) {
      await request(connection, { action: "leave" }).catch(() => {});
    }
    return playlistView(room, next);
  }
  if (action === "status") return connection ? playlistView(await withRoom(connection), connection) : null;
  if (action === "prime-status") {
    if (!connection) return null;
    let snapshot = await withRoom(connection);
    if (message.active === true && snapshot.state.current?.prime && message.key === snapshot.state.current.key &&
      (primePresence.code !== connection.code || Date.now() - primePresence.at >= 8000)) {
      primePresence = { code: connection.code, at: Date.now() };
      snapshot = await withRoom(connection, { action: "presence" });
    }
    return primeView(snapshot);
  }
  if (!connection) throw new Error("Ouvre l’extension et associe-la à un salon.");
  if (primeActions.includes(action)) {
    if (message.code && message.code !== connection.code) throw new Error("Le salon associé a changé. Réessaie.");
    if (action === "prime-add") {
      if (!isPrimePage(message.url)) throw new Error("Ouvre la fiche Prime Video du titre pour l’ajouter.");
      return primeView(await withRoom(connection, { action, url: message.url, title: message.title }));
    }
    if (!clipPattern.test(message.key ?? "")) throw new Error("Sélectionne le titre Prime Video dans le salon.");
    if (action === "prime-control") {
      return primeView(await withRoom(connection, { action: "prime-playback", key: message.key,
        base: message.base, position: message.position, playing: message.playing }));
    }
    if (action === "prime-info") {
      return primeView(await withRoom(connection, { action, key: message.key, duration: message.duration, title: message.title }));
    }
  }
  if (action === "set-video" && videoPattern.test(message.video ?? "") && typeof message.present === "boolean") {
    if (message.code && message.code !== connection.code) throw new Error("Le salon associé a changé. Réessaie.");
    return message.present ? addToPlaylist(connection, message.video)
      : playlistView(await withRoom(connection, { action: "playlist-remove", video: message.video }), connection);
  }
  if (action === "add-current") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const youtube = videoFromUrl(tab?.url);
    if (youtube) return addToPlaylist(connection, youtube);
    if (!isPrimePage(tab?.url)) throw new Error("Ouvre une vidéo YouTube ou une fiche Prime Video.");
    const page = await chrome.tabs.sendMessage(tab.id, { action: "prime-page" }).catch(() => null);
    const room = await withRoom(connection, { action: "prime-add", url: page?.url || tab.url, title: page?.title || tab.title });
    return playlistView(room, connection);
  }
  if ((action === "remove" || action === "reorder") && clipPattern.test(message.key ?? "")) {
    if (action === "reorder" && message.direction !== -1 && message.direction !== 1) throw new Error("Déplacement invalide.");
    return playlistView(await withRoom(connection, { action, key: message.key, direction: message.direction }), connection);
  }
  throw new Error("Commande de l’extension invalide.");
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  void handleMessage(message, sender).then(
    (room) => respond({ ok: true, room }),
    (error) => respond({ ok: false, error: error.message || "Impossible de joindre La commune." }),
  );
  return true;
});
