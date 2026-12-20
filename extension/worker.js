import { extensionSite as site, isReleaseVersion, refreshUpdate, updateReceiptKey, watchUpdates } from "./update-check.js";

watchUpdates();

const storageKey = "projection-room";
const codePattern = /^[a-f0-9]{12}$/;
const videoPattern = /^[A-Za-z0-9_-]{11}$/;
const clipPattern = /^[A-Za-z0-9_-]{1,80}$/;
const youtubeOrigins = ["https://www.youtube.com", "https://m.youtube.com"];
const streamLabels = { prime: "Prime Video", netflix: "Netflix", disney: "Disney+" };
let streamPresence = { code: "", at: 0 };
let assistantBusy = false;

async function useAssistant(install) {
  if (assistantBusy) throw new Error("Une opération est déjà en cours.");
  assistantBusy = true;
  let reloading = false;
  try {
    if ((await chrome.runtime.getPlatformInfo()).os !== "win") throw new Error("L’assistant nécessite Windows.");
    if (!await chrome.permissions.contains({ permissions: ["nativeMessaging"] })) {
      throw new Error("La communication avec l’assistant n’est pas autorisée.");
    }
    // The popup requests a single operation. Only our API supplies the target
    // version. Never pass a browser message, URL, path or room data to Windows.
    const version = install ? await refreshUpdate() : null;
    if (install && !version) return { current: true, version: chrome.runtime.getManifest().version };
    if (install && !isReleaseVersion(version)) throw new Error("Cette version nécessite une installation manuelle.");
    const request = install ? { action: "update", version } : { action: "status" };
    const host = "fr.lacommune.maj_" + chrome.runtime.id;
    let response;
    try {
      response = await chrome.runtime.sendNativeMessage(host, request);
    } catch {
      throw new Error("Assistant Windows inaccessible. Active-le avec Activer.cmd ou utilise le ZIP manuel.");
    }
    if (response?.ok !== true) {
      const error = typeof response?.error === "string" && response.error.trim().slice(0, 240);
      throw new Error(error || "L’assistant Windows n’a pas pu terminer l’opération.");
    }
    if (!isReleaseVersion(response.version) || install && response.version !== version) {
      throw new Error("L’assistant n’a pas confirmé la version attendue. Vérifie le dossier de l’extension.");
    }
    if (install) {
      await chrome.storage.local.set({ [updateReceiptKey]: version }).catch(() => {});
      // The worker outlives the popup. Allow the response to leave before reload.
      reloading = true;
      setTimeout(() => {
        assistantBusy = false;
        chrome.runtime.reload();
      }, 450);
    }
    return { version: response.version };
  } finally {
    if (!reloading) assistantBusy = false;
  }
}

function streamProvider(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    if (url.hostname === "primevideo.com" || url.hostname === "www.primevideo.com") return "prime";
    if (url.hostname === "netflix.com" || url.hostname === "www.netflix.com") return "netflix";
    if (url.hostname === "disneyplus.com" || url.hostname === "www.disneyplus.com") return "disney";
  } catch { /* Unsupported URL. */ }
  return null;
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

function twitchPage(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !["twitch.tv", "www.twitch.tv", "m.twitch.tv"].includes(url.hostname)) return;
    return url;
  } catch { /* Unsupported URL. */ }
}

function twitchVod(value) {
  const url = twitchPage(value);
  const match = url && /^\/videos\/([1-9]\d{0,19})\/?$/i.exec(url.pathname);
  if (match) return { id: match[1], url: url.href };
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

function playlistView(snapshot, connection, popup = true) {
  const { current, queue, playlistSettings } = snapshot.state;
  const playlist = snapshot.state.playlist ?? (current ? [current, ...queue] : queue);
  const room = {
    code: snapshot.code, version: snapshot.version, title: snapshot.state.title, name: connection.name,
    url: `${site}/?salon=${snapshot.code}`,
    canEdit: snapshot.canControl, currentKey: current?.key,
    watchedYoutubeIds: Array.isArray(snapshot.state.watchedYoutubeIds)
      ? snapshot.state.watchedYoutubeIds.filter((id) => typeof id === "string" && videoPattern.test(id)) : [],
  };
  // The checkmarks on YouTube indicate membership, including clips hidden by filters.
  if (!popup) return {
    ...room,
    entries: playlist.map(({ id, file, direct, prime, netflix, disney, twitch }) =>
      ({ id, youtube: !file && !direct && !prime && !netflix && !disney && !twitch })),
  };
  const byKey = new Map(playlist.map((clip) => [clip.key, clip]));
  const selection = Array.isArray(snapshot.playlistKeys)
    ? snapshot.playlistKeys.map((key) => byKey.get(key)).filter(Boolean)
    : playlist;
  const options = (field) => [...new Set(playlist.map((clip) => clip[field]).filter(Boolean))];
  return {
    ...room,
    playlistSettings, total: playlist.length, channels: options("channel"), authors: options("by"),
    nextKey: snapshot.nextPlaylistKey,
    outsideSelection: current && !selection.some((clip) => clip.key === current.key) ? current.title : "",
    entries: selection.map(({ key, title, id, source, file, direct, prime, netflix, disney, twitch, channel, by, played }) => ({
      key, title, id, channel, by, played, youtube: !file && !direct && !prime && !netflix && !disney && !twitch,
      provider: twitch ? "twitch" : netflix ? "netflix" : disney ? "disney" : prime ? "prime" : undefined,
      source: source ?? "salon",
    })),
  };
}

function streamView(snapshot, provider) {
  const { current, playback, title, playlist, streamSession } = snapshot.state;
  const entry = (clip) => ({ key: clip.key, id: clip.id, title: clip.title, url: clip[provider].url,
    manual: clip[provider].manual });
  return {
    code: snapshot.code, title, version: snapshot.version, now: snapshot.now, playback,
    current: current?.[provider] ? { ...entry(current), ...streamSession } : null,
    entries: playlist.filter((clip) => clip[provider]).map(entry),
  };
}

function twitchView(snapshot) {
  return {
    code: snapshot.code,
    ids: snapshot.state.playlist.filter((clip) => clip.twitch?.kind === "video").map((clip) => clip.id),
  };
}

async function addToPlaylist(connection, id, metadata, popup) {
  if (!videoPattern.test(id ?? "")) throw new Error("Ouvre une vidéo YouTube pour l’ajouter.");
  const room = await withRoom(connection, {
    action: "playlist-add", url: id, title: metadata?.title, channel: metadata?.channel,
  });
  return playlistView(room, connection, popup);
}

async function handleMessage(message, sender) {
  const action = message?.action;
  const [, provider, streamAction] = typeof action === "string" ? /^(prime|netflix|disney)-(status|add|control|info|episode)$/.exec(action) ?? [] : [];
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  const fromYoutube = youtubeOrigins.includes(sender.origin) ||
    (typeof sender.url === "string" && youtubeOrigins.some((origin) => sender.url.startsWith(origin + "/")));
  const fromStream = provider && streamProvider(sender.url) === provider && (sender.frameId === 0 || sender.frameId === undefined);
  const fromTwitch = ["twitch-status", "twitch-add"].includes(action) && (sender.frameId === 0 || sender.frameId === undefined)
    && twitchPage(sender.url);
  if (!fromPopup && !(fromYoutube && ["status", "set-video"].includes(action)) && !fromStream && !fromTwitch) {
    throw new Error("Commande de l’extension invalide.");
  }
  if (fromPopup && action === "check-update") return refreshUpdate();
  if (fromPopup && (action === "install-update" || action === "assistant-status")) {
    if (sender.frameId > 0 || Object.keys(message).length !== 1) throw new Error("Commande de mise à jour invalide.");
    return useAssistant(action === "install-update");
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
  if (action === "status") return connection ? playlistView(await withRoom(connection), connection, fromPopup) : null;
  if (action === "twitch-status") return connection ? twitchView(await withRoom(connection)) : null;
  if (streamAction === "status") {
    if (!connection) return null;
    let snapshot = await withRoom(connection);
    if (message.active === true && snapshot.state.current?.[provider] && message.key === snapshot.state.current.key &&
      (streamPresence.code !== connection.code || Date.now() - streamPresence.at >= 8000)) {
      streamPresence = { code: connection.code, at: Date.now() };
      snapshot = await withRoom(connection, { action: "presence" });
    }
    return streamView(snapshot, provider);
  }
  if (!connection) throw new Error("Ouvre l’extension et associe-la à un salon.");
  if (action === "twitch-add" && fromTwitch) {
    if (message.code && message.code !== connection.code) throw new Error("Le salon associé a changé. Réessaie.");
    // The sender's document URL can still describe Twitch's original SPA route.
    const vod = twitchVod(message.url);
    if (!vod || message.id !== vod.id) throw new Error("Ouvre la rediffusion Twitch pour l’ajouter.");
    return twitchView(await withRoom(connection, { action, url: vod.url, title: message.title, channel: message.channel }));
  }
  if (provider) {
    if (message.code && message.code !== connection.code) throw new Error("Le salon associé a changé. Réessaie.");
    if (streamAction === "add") {
      if (streamProvider(message.url) !== provider) throw new Error(`Ouvre le titre sur ${streamLabels[provider]} pour l’ajouter.`);
      return streamView(await withRoom(connection, { action, url: message.url, title: message.title }), provider);
    }
    if (!clipPattern.test(message.key ?? "")) throw new Error(`Sélectionne le titre ${streamLabels[provider]} dans le salon.`);
    if (streamAction === "episode") {
      const manual = provider === "prime" && message.manual === true;
      if (!fromStream || message.code !== connection.code || (!manual && streamProvider(message.url) !== provider)) {
        throw new Error("Épisode ou salon invalide.");
      }
      return streamView(await withRoom(connection, { action, key: message.key, started: message.started,
        url: manual ? undefined : message.url, title: message.title, manual,
        position: message.position, playing: message.playing }), provider);
    }
    if (streamAction === "control") {
      return streamView(await withRoom(connection, { action: `${provider}-playback`, key: message.key,
        base: message.base, position: message.position, playing: message.playing }), provider);
    }
    if (streamAction === "info") {
      return streamView(await withRoom(connection, { action, key: message.key, started: message.started,
        duration: message.duration, title: message.title }), provider);
    }
  }
  if (action === "set-video" && videoPattern.test(message.video ?? "") && typeof message.present === "boolean") {
    if (message.code && message.code !== connection.code) throw new Error("Le salon associé a changé. Réessaie.");
    return message.present ? addToPlaylist(connection, message.video, message, false)
      : playlistView(await withRoom(connection, { action: "playlist-remove", video: message.video }), connection, false);
  }
  if (action === "add-current") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const youtube = videoFromUrl(tab?.url);
    if (youtube) {
      const page = tab.id === undefined ? null : await chrome.tabs.sendMessage(tab.id, { action: "youtube-page" }).catch(() => null);
      return addToPlaylist(connection, youtube, page?.id === youtube ? page : null, true);
    }
    const activeProvider = streamProvider(tab?.url);
    if (!activeProvider) {
      const page = tab?.id === undefined ? null : await chrome.tabs.sendMessage(tab.id, { action: "twitch-page" }).catch(() => null);
      const vod = twitchVod(tab?.url ?? page?.url);
      if (!vod) throw new Error("Ouvre une vidéo YouTube, Prime Video, Netflix ou Disney+, ou une rediffusion Twitch.");
      const room = await withRoom(connection, { action: "twitch-add", url: vod.url,
        title: page?.id === vod.id ? page.title : undefined, channel: page?.id === vod.id ? page.channel : undefined });
      return playlistView(room, connection);
    }
    const page = await chrome.tabs.sendMessage(tab.id, { action: `${activeProvider}-page` }).catch(() => null);
    const room = await withRoom(connection, { action: `${activeProvider}-add`, url: page?.url || tab.url, title: page?.title || tab.title });
    return playlistView(room, connection);
  }
  if (fromPopup && action === "playlist-settings") {
    if (message.code !== connection.code) throw new Error("Le salon associé a changé. Réessaie.");
    const room = await withRoom(connection, { action, settings: message.settings, baseSettings: message.baseSettings });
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
    (error) => respond({ ok: false, status: error.status, error: error.message || "Impossible de joindre La commune." }),
  );
  return true;
});
