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
const selection = document.getElementById("selection");
const summary = document.getElementById("selection-summary");
const filters = document.getElementById("filters");
const fields = document.getElementById("filter-fields");
const conflict = document.getElementById("conflict");
const reset = document.getElementById("reset-filters");
const apply = document.getElementById("apply-filters");
const outside = document.getElementById("outside-selection");
const defaults = { sort: "manual", query: "", channel: "", by: "", source: "", platform: "", status: "" };
const filterNames = Object.keys(defaults);
const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
let currentRoom;
let baseSettings = defaults;
const sourceLabels = new Map([
  ["extension", "Extension"], ["salon", "Ajout dans le salon"], ["youtube-playlist", "Playlist YouTube"],
]);
const providerLabels = { prime: "Prime Video", netflix: "Netflix", disney: "Disney+", twitch: "Twitch" };
let connected = false;
let displayed = "";
let revision = 0;
let busy = false;
let refreshing = false;

async function command(message) {
  const answer = await chrome.runtime.sendMessage(message);
  if (!answer?.ok) {
    const error = new Error(answer?.error || "Impossible de joindre La commune.");
    error.status = answer?.status;
    throw error;
  }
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

function draftSettings() {
  return Object.fromEntries(filterNames.map((name) => [name, filters.elements.namedItem(name).value]));
}

function sameSettings(a, b) {
  return filterNames.every((name) => a[name] === b[name]);
}

function choices(name, values, selected) {
  const field = filters.elements.namedItem(name);
  // Keep the selected channel available even after its last clip has been removed.
  const next = [...new Set([...(values ?? []), selected].filter(Boolean))].sort(collator.compare);
  if (field.options.length === next.length + 1 && next.every((value, i) => field.options[i + 1].value === value)) return;
  field.replaceChildren(field.options[0], ...next.map((value) => new Option(value, value)));
}

function renderFilters(room, force = false) {
  const saved = { ...defaults, ...room.playlistSettings };
  const draft = draftSettings();
  const retain = !force && room.code === currentRoom?.code && room.canEdit
    && !sameSettings(draft, baseSettings) && !sameSettings(draft, saved);
  if (!retain) baseSettings = saved;
  currentRoom = room;
  const shown = retain ? draft : saved;
  choices("channel", room.channels, shown.channel);
  choices("by", room.authors, shown.by);
  for (const name of filterNames) {
    const field = filters.elements.namedItem(name);
    if (field.value !== shown[name]) field.value = shown[name];
  }
  const changed = !sameSettings(baseSettings, saved);
  conflict.hidden = !changed;
  document.getElementById("read-only").hidden = room.canEdit;
  fields.disabled = !room.canEdit;
  reset.hidden = apply.hidden = !room.canEdit;
  reset.disabled = apply.disabled = changed;
  const sort = [...filters.elements.namedItem("sort").options].find((item) => item.value === saved.sort);
  const count = room.entries.length;
  const total = room.total ?? count;
  const filtered = filterNames.some((name) => name !== "sort" && saved[name]);
  summary.textContent = `${sort?.text ?? "Ordre manuel"} · ${filtered ? `${count}/${total}` : total}`;
  summary.classList.toggle("active", !sameSettings(saved, defaults));
  outside.hidden = !room.outsideSelection;
  outside.textContent = room.outsideSelection ? `En cours hors sélection · ${room.outsideSelection}` : "";
  empty.hidden = count > 0;
  empty.textContent = filtered ? "Aucune vidéo ne correspond aux filtres." : "La playlist est vide.";
}

function render(room, action) {
  if (!room) return;
  const linked = action === "link" || room.code !== currentRoom?.code;
  const saved = action === "playlist-settings";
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
  const signature = JSON.stringify([room.code, room.version, room.canEdit, room.total, room.nextKey]);
  if (signature === displayed && !linked && !saved) return;
  displayed = signature;
  renderFilters(room, linked || saved);
  if (linked || saved) selection.open = false;
  const watchedVideos = new Set(room.watchedYoutubeIds);
  const rows = room.entries.map((clip, index) => {
    const row = document.createElement("li");
    const title = document.createElement("div");
    title.className = "clip-title";
    title.textContent = clip.title || clip.id;
    const detail = [clip.channel, clip.by && `par ${clip.by}`].filter(Boolean).join(" · ");
    if (detail) {
      const channel = document.createElement("small");
      channel.className = "clip-channel";
      channel.textContent = detail;
      title.append(channel);
    }
    const source = sourceLabels.get(clip.source);
    if (source) {
      const badge = document.createElement("span");
      badge.className = "clip-source";
      badge.dataset.source = clip.source;
      badge.textContent = source;
      if (!detail) title.append(document.createElement("br"));
      title.append(badge);
    }
    if (clip.provider) {
      const badge = document.createElement("span");
      badge.className = "clip-source";
      badge.dataset.source = clip.provider;
      badge.textContent = providerLabels[clip.provider];
      title.append(source ? " " : document.createElement("br"), badge);
    }
    if (clip.played || (clip.youtube && watchedVideos.has(clip.id))) {
      const badge = document.createElement("span");
      badge.className = "clip-source";
      badge.dataset.source = "watched";
      badge.textContent = "Déjà lancée dans ce salon";
      title.append(source ? " " : document.createElement("br"), badge);
    }
    if (clip.key === room.currentKey || clip.key === room.nextKey) {
      const current = clip.key === room.currentKey;
      const position = document.createElement("small");
      position.textContent = current ? "Vidéo en cours" : "À suivre";
      title.append(position);
      if (current) row.setAttribute("aria-current", "true");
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
  fields.disabled = true;
  showStatus("Mise à jour…");
  try {
    const room = await command(message);
    render(room, message.action);
    showStatus({
      link: "Salon associé.", "add-current": "Vidéo dans la playlist.", reorder: "Ordre manuel enregistré.",
      remove: "Vidéo retirée.", "playlist-settings": "Sélection enregistrée dans le salon.",
    }[message.action]);
  } catch (error) {
    showStatus(error.message, true);
    if (message.action === "playlist-settings" && error.status === 409) {
      const latest = await command({ action: "status" }).catch(() => null);
      if (latest) render(latest);
    }
  } finally {
    formSubmit.disabled = false;
    addCurrent.disabled = false;
    fields.disabled = !currentRoom?.canEdit;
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
function saveSettings(settings) {
  if (!currentRoom?.canEdit || !conflict.hidden) return;
  void run({ action: "playlist-settings", code: currentRoom.code, settings, baseSettings });
}
filters.addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettings(draftSettings());
});
reset.addEventListener("click", () => saveSettings(defaults));
document.getElementById("load-filters").addEventListener("click", () => {
  renderFilters(currentRoom, true);
  showStatus("");
});
settings.addEventListener("click", () => {
  toggleForm(form.hidden);
  if (!form.hidden) roomCode.focus();
});
addCurrent.addEventListener("click", () => void run({ action: "add-current" }));
window.addEventListener("focus", () => void refresh());
window.setInterval(refresh, 5000);
void refresh();
