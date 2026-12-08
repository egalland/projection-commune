const form = document.getElementById("connection");
const roomCode = document.getElementById("room-code");
const nickname = document.getElementById("nickname");
const roomName = document.getElementById("room-name");
const settings = document.getElementById("settings");
const tools = document.getElementById("playlist-tools");
const list = document.getElementById("playlist");
const empty = document.getElementById("empty");
const status = document.getElementById("status");
const openRoom = document.getElementById("open-room");
const addCurrent = document.getElementById("add-current");
const sourceLabels = new Map([
  ["extension", "Extension"], ["salon", "Ajout dans le salon"], ["youtube-playlist", "Playlist YouTube"],
]);
const providerLabels = { prime: "Prime Video", netflix: "Netflix", twitch: "Twitch" };
let connected = false;
let displayed = "";
let revision = 0;
let busy = false;
let refreshing = false;

async function command(message) {
  const answer = await chrome.runtime.sendMessage(message);
  if (!answer?.ok) throw new Error(answer?.error || "Impossible de joindre La commune.");
  return answer.room;
}

function showStatus(message = "", error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function toggleForm(visible) {
  form.hidden = !visible;
  settings.setAttribute("aria-expanded", String(visible));
}

function rowButton(text, label, disabled, message) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.disabled = disabled;
  button.addEventListener("click", () => void run(message));
  return button;
}

function render(room, linked = false) {
  if (!room) return;
  if (!connected || linked) {
    roomCode.value = room.code;
    nickname.value = room.name;
    toggleForm(false);
  }
  connected = true;
  settings.hidden = false;
  tools.hidden = false;
  roomName.textContent = `${room.title} · ${room.code}`;
  openRoom.href = room.url;
  const signature = JSON.stringify([room.code, room.version, room.canEdit]);
  if (signature === displayed) return;
  displayed = signature;
  empty.hidden = room.entries.length > 0;
  const watchedVideos = new Set(room.watchedYoutubeIds);
  const rows = room.entries.map((clip, index) => {
    const row = document.createElement("li");
    const title = document.createElement("div");
    title.className = "clip-title";
    title.textContent = clip.title || clip.id;
    const source = sourceLabels.get(clip.source);
    if (source) {
      const badge = document.createElement("span");
      badge.className = "clip-source";
      badge.dataset.source = clip.source;
      badge.textContent = source;
      title.append(document.createElement("br"), badge);
    }
    if (clip.provider) {
      const badge = document.createElement("span");
      badge.className = "clip-source";
      badge.dataset.source = clip.provider;
      badge.textContent = providerLabels[clip.provider];
      title.append(source ? " " : document.createElement("br"), badge);
    }
    if (clip.youtube && watchedVideos.has(clip.id)) {
      const badge = document.createElement("span");
      badge.className = "clip-source";
      badge.dataset.source = "watched";
      badge.textContent = "Déjà lancée dans ce salon";
      title.append(source ? " " : document.createElement("br"), badge);
    }
    if (clip.key === room.currentKey) {
      const current = document.createElement("small");
      current.textContent = "Vidéo en cours";
      title.append(current);
      row.setAttribute("aria-current", "true");
    }
    row.append(title);
    if (room.canEdit) {
      const actions = document.createElement("div");
      actions.className = "row-actions";
      actions.append(
        rowButton("↑", `Monter ${clip.title}`, index === 0, { action: "reorder", key: clip.key, direction: -1 }),
        rowButton("↓", `Descendre ${clip.title}`, index === room.entries.length - 1, { action: "reorder", key: clip.key, direction: 1 }),
        rowButton("×", `Retirer ${clip.title}`, false, { action: "remove", key: clip.key }),
      );
      row.append(actions);
    }
    return row;
  });
  list.replaceChildren(...rows);
}

async function run(message) {
  if (busy) return;
  busy = true;
  revision++;
  const formSubmit = form.querySelector('button[type="submit"]');
  formSubmit.disabled = true;
  addCurrent.disabled = true;
  showStatus("Mise à jour…");
  try {
    const room = await command(message);
    render(room, message.action === "link");
    showStatus({ link: "Salon associé.", "add-current": "Vidéo dans la playlist.", reorder: "Ordre enregistré.", remove: "Vidéo retirée." }[message.action]);
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    formSubmit.disabled = false;
    addCurrent.disabled = false;
    busy = false;
  }
}

async function refresh() {
  if (busy || refreshing) return;
  refreshing = true;
  const started = revision;
  try {
    const room = await command({ action: "status" });
    if (started === revision && !busy) render(room);
  } catch (error) {
    if (started === revision && !busy) showStatus(error.message, true);
  } finally { refreshing = false; }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void run({ action: "link", room: roomCode.value, name: nickname.value });
});
settings.addEventListener("click", () => {
  toggleForm(form.hidden);
  if (!form.hidden) roomCode.focus();
});
addCurrent.addEventListener("click", () => void run({ action: "add-current" }));
window.addEventListener("focus", () => void refresh());
window.setInterval(refresh, 5000);
void refresh();
