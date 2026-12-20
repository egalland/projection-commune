import { availableVersion, extensionSite, savedAvailableVersion, updateReceiptKey, updateStorageKey } from "./update-check.js";

const installed = chrome.runtime.getManifest().version;
const label = document.getElementById("extension-version");
const check = document.getElementById("check-update");
const status = document.getElementById("update-status");
const available = document.getElementById("update-available");
const notice = document.getElementById("update-notice");
const versionLabel = document.getElementById("available-version");
const download = document.getElementById("download-update");
const install = document.getElementById("install-update");
const assistant = document.getElementById("assistant-windows");
const assistantHelp = document.getElementById("assistant-instructions");
const testAssistant = document.getElementById("check-assistant");
const reload = document.getElementById("reload-extension");
let windows = false;
let assisting = false;
let checking = false;
let receivedUpdate = false;

label.textContent = `Version ${installed}`;
document.getElementById("download-assistant").href = `${extensionSite}/assistant-la-commune-windows.zip`;

function renderUpdate(version) {
  available.hidden = !version;
  notice.hidden = !version;
  if (version) {
    const url = `${extensionSite}/extension-projection-commune.zip?v=${version}`;
    versionLabel.textContent = `Version ${version} disponible`;
    notice.title = windows ? `Mettre à jour vers la version ${version}` : `Télécharger la mise à jour ${version}`;
    notice.setAttribute("aria-label", notice.title);
    notice.href = url;
    download.href = url;
  } else {
    notice.removeAttribute("href");
    download.removeAttribute("href");
  }
}

function announce(text, error = false) {
  status.hidden = !text;
  status.toggleAttribute("data-error", error);
  status.textContent = text;
}

function updateButtons() {
  check.disabled = checking || assisting;
  install.disabled = testAssistant.disabled = reload.disabled = assisting;
  notice.setAttribute("aria-disabled", String(assisting));
}

async function checkUpdate(manual = false) {
  if (check.disabled) return;
  checking = true;
  updateButtons();
  if (manual) announce("Vérification…");
  try {
    const response = await chrome.runtime.sendMessage({ action: "check-update" });
    if (!response?.ok) throw new Error();
    const version = response.room;
    renderUpdate(version);
    if (manual && !assisting) announce(version ? `Version ${version} disponible.` : "Ton extension est à jour.");
  } catch {
    if (manual && !assisting) announce("Vérification indisponible. Réessaie dans un instant.", true);
  } finally {
    checking = false;
    updateButtons();
  }
}

async function runAssistant(apply) {
  if (!windows || assisting || apply && available.hidden) return;
  assisting = true;
  updateButtons();
  let reloading = false;
  try {
    // The optional permission prompt must run within the original click gesture.
    const granted = await chrome.permissions.request({ permissions: ["nativeMessaging"] });
    if (!granted) throw new Error("Autorisation refusée. La mise à jour manuelle par ZIP reste disponible.");
    announce(apply ? "Mise à jour en cours…" : "Connexion à l’assistant…");
    status.scrollIntoView({ block: "nearest" });
    const result = await chrome.runtime.sendMessage({ action: apply ? "install-update" : "assistant-status" });
    if (!result?.ok) throw new Error(result?.error || "Impossible de joindre l’assistant Windows.");
    const { version, current } = result.room;
    if (!apply) {
      assistantHelp.hidden = true;
      announce(version === installed ? "Assistant Windows prêt." : `Version ${version} sur le disque. Recharge l’extension.`);
    } else if (current) {
      renderUpdate(null);
      announce("Ton extension est à jour.");
    } else {
      reloading = true;
      announce(`Version ${version} installée. Rechargement…`);
    }
  } catch (error) {
    assistantHelp.hidden = false;
    announce(error.message || "Mise à jour impossible. Utilise le ZIP manuel.", true);
    status.scrollIntoView({ block: "start" });
  } finally {
    assisting = reloading;
    updateButtons();
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && updateStorageKey in changes) {
    receivedUpdate = true;
    renderUpdate(availableVersion(changes[updateStorageKey].newValue));
  }
});
check.addEventListener("click", () => void checkUpdate(true));
reload.addEventListener("click", () => chrome.runtime.reload());
install.addEventListener("click", () => void runAssistant(true));
testAssistant.addEventListener("click", () => void runAssistant(false));
notice.addEventListener("click", (event) => {
  if (!windows) return;
  event.preventDefault();
  void runAssistant(true);
});

async function initialize() {
  const platform = await chrome.runtime.getPlatformInfo().catch(() => null);
  windows = platform?.os === "win";
  install.hidden = assistant.hidden = !windows;
  const version = await savedAvailableVersion();
  if (!receivedUpdate) renderUpdate(version);
  const receipt = (await chrome.storage.local.get(updateReceiptKey))[updateReceiptKey];
  if (receipt === installed && !assisting) {
    announce(`Version ${installed} installée. Actualise les onglets vidéo et le salon.`);
    await chrome.storage.local.remove(updateReceiptKey);
  }
}
void initialize().catch(() => {}).finally(() => checkUpdate());
