const site = "https://projection-commune.emmanuel-galland117.chatgpt.site";
const installed = chrome.runtime.getManifest().version;
const label = document.getElementById("extension-version");
const check = document.getElementById("check-update");
const status = document.getElementById("update-status");
const available = document.getElementById("update-available");
const download = document.getElementById("download-update");

label.textContent = `Version ${installed}`;

function isNewer(latest, current) {
  const availableParts = latest.split(".").map(Number);
  const installedParts = current.split(".").map(Number);
  for (let index = 0; index < 4; index++) {
    const difference = (availableParts[index] ?? 0) - (installedParts[index] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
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
    const response = await fetch(`${site}/api/extension/version`, {
      cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error();
    const { version } = await response.json();
    if (typeof version !== "string" || !/^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(version)) throw new Error();
    const newer = isNewer(version, installed);
    available.hidden = !newer;
    if (newer) {
      download.href = `${site}/extension-projection-commune.zip?v=${version}`;
      announce(`Version ${version} disponible.`);
    } else announce(manual ? "Ton extension est à jour." : "");
  } catch {
    if (manual) announce("Vérification indisponible. Réessaie dans un instant.");
  } finally { check.disabled = false; }
}

check.addEventListener("click", () => void checkUpdate(true));
document.getElementById("reload-extension").addEventListener("click", () => chrome.runtime.reload());
void checkUpdate();
