export const extensionSite = "https://projection-commune.emmanuel-galland117.chatgpt.site";
export const updateStorageKey = "projection-extension-version";
export const updateReceiptKey = "projection-extension-installed";
const updateAlarm = "projection-extension-update";
const manifest = chrome.runtime.getManifest();
const installedParts = manifest.version.split(".").map(Number);
const versionPattern = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/;
let pendingCheck;

function versionParts(version) {
  if (typeof version !== "string" || !versionPattern.test(version)) return null;
  const parts = version.split(".").map(Number);
  return parts.some(Boolean) && parts.every((part) => part <= 65535) ? parts : null;
}

export function availableVersion(version) {
  const parts = versionParts(version);
  if (!parts) return null;
  for (let index = 0; index < 4; index++) {
    const difference = (parts[index] ?? 0) - (installedParts[index] ?? 0);
    if (difference) return difference > 0 ? version : null;
  }
  return null;
}

export function isReleaseVersion(version) {
  return versionParts(version)?.length === 3;
}

export async function savedAvailableVersion() {
  const values = await chrome.storage.local.get(updateStorageKey);
  return availableVersion(values[updateStorageKey]);
}

async function setUpdateBadge(version) {
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({ color: "#a43c00" }),
    chrome.action.setBadgeText({ text: version ? "!" : "" }),
    chrome.action.setTitle({
      title: version ? `La commune · Mise à jour ${version} disponible` : manifest.action.default_title,
    }),
  ]);
}

async function fetchUpdate() {
  const response = await fetch(`${extensionSite}/api/extension/version`, {
    cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("Vérification de la mise à jour indisponible.");
  const { version } = await response.json();
  if (!versionParts(version)) throw new Error("Version de l’extension invalide.");
  await chrome.storage.local.set({ [updateStorageKey]: version });
  return availableVersion(version);
}

export function refreshUpdate() {
  pendingCheck ??= fetchUpdate().then(async (version) => {
    await setUpdateBadge(version);
    return version;
  }, async (error) => {
    await setUpdateBadge(await savedAvailableVersion());
    throw error;
  }).finally(() => { pendingCheck = undefined; });
  return pendingCheck;
}

export function watchUpdates() {
  const check = () => { void refreshUpdate().catch(() => {}); };
  chrome.runtime.onInstalled.addListener(check);
  chrome.runtime.onStartup.addListener(check);
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === updateAlarm) check();
  });
  void chrome.alarms.get(updateAlarm).then((alarm) => {
    if (!alarm) return chrome.alarms.create(updateAlarm, { periodInMinutes: 60 });
  }).catch(() => {});
}
