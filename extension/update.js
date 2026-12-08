import { availableVersion, extensionSite, savedAvailableVersion, updateStorageKey } from "./update-check.js";

const installed = chrome.runtime.getManifest().version;
const label = document.getElementById("extension-version");
const check = document.getElementById("check-update");
const status = document.getElementById("update-status");
const available = document.getElementById("update-available");
const notice = document.getElementById("update-notice");
const versionLabel = document.getElementById("available-version");
const download = document.getElementById("download-update");
let receivedUpdate = false;

label.textContent = `Version ${installed}`;

function renderUpdate(version) {
  available.hidden = !version;
  notice.hidden = !version;
  if (version) {
    const url = `${extensionSite}/extension-projection-commune.zip?v=${version}`;
    versionLabel.textContent = `Version ${version} disponible`;
    notice.title = `Télécharger la mise à jour ${version}`;
    notice.setAttribute("aria-label", notice.title);
    notice.href = url;
    download.href = url;
  } else {
    notice.removeAttribute("href");
    download.removeAttribute("href");
  }
}

function announce(text) {
  status.hidden = !text;
  status.textContent = text;
}

async function checkUpdate(manual = false) {
  if (check.disabled) return;
  check.disabled = true;
  if (manual) announce("Vérification…");
  try {
    const response = await chrome.runtime.sendMessage({ action: "check-update" });
    if (!response?.ok) throw new Error();
    const version = response.room;
    renderUpdate(version);
    announce(!manual ? "" : version ? `Version ${version} disponible.` : "Ton extension est à jour.");
  } catch {
    if (manual) announce("Vérification indisponible. Réessaie dans un instant.");
  } finally { check.disabled = false; }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && updateStorageKey in changes) {
    receivedUpdate = true;
    renderUpdate(availableVersion(changes[updateStorageKey].newValue));
  }
});
check.addEventListener("click", () => void checkUpdate(true));
document.getElementById("reload-extension").addEventListener("click", () => chrome.runtime.reload());
void savedAvailableVersion().then((version) => {
  if (!receivedUpdate) renderUpdate(version);
}).catch(() => {}).finally(() => checkUpdate());
