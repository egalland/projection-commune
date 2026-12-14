(() => {
  const panel = document.createElement("aside");
  panel.className = "projection-twitch";
  panel.setAttribute("aria-label", "La commune");
  const add = document.createElement("button");
  add.type = "button";
  const status = document.createElement("span");
  status.className = "projection-twitch-status";
  status.setAttribute("role", "status");
  panel.append(add, status);

  let id;
  let room;
  let busy = false;
  let refreshing = false;
  let refreshAt = 0;
  let revision = 0;
  let notice = "";

  function videoId(path = location.pathname) {
    return /^\/videos\/([1-9]\d{0,19})\/?$/i.exec(path)?.[1];
  }

  function displayTitle() {
    const heading = document.querySelector('[data-a-target="video-title"], [data-test-selector="video-title"]');
    let value = heading?.textContent?.trim() || "";
    if (!value) {
      try {
        const url = new URL(document.querySelector('meta[property="og:url"]')?.content || location.href, location.href);
        if (videoId(url.pathname) === id) value = document.querySelector('meta[property="og:title"]')?.content || document.title;
      } catch { /* The title is optional. */ }
    }
    const clean = value.replace(/\s*[-–·|]\s*Twitch\s*$/i, "").trim();
    return clean.toLowerCase() === "twitch" ? "" : clean.slice(0, 160);
  }

  function displayChannel() {
    const name = document.querySelector('[data-a-target="channel-header-display-name"], [data-a-target="channel-name"] h1, .channel-info-content h1');
    return name?.textContent?.trim().slice(0, 120);
  }

  function draw() {
    const added = room?.ids.includes(id);
    add.disabled = busy || Boolean(added);
    add.textContent = busy ? "Ajout…" : added ? "✓ Ajoutée au salon" : "Ajouter au salon";
    status.textContent = notice || (room === null ? "Associe l’extension à un salon." : "");
    status.hidden = !status.textContent;
  }

  async function refresh() {
    if (!id || refreshing || busy || Date.now() < refreshAt) return;
    const version = revision;
    refreshing = true;
    refreshAt = Date.now() + 5000;
    try {
      const answer = await chrome.runtime.sendMessage({ action: "twitch-status" });
      if (answer?.ok && version === revision) {
        room = answer.room;
        draw();
      }
    } catch { /* The extension may be updating. */ }
    finally { refreshing = false; }
  }

  function reviewPage() {
    const next = videoId();
    if (id !== next) {
      id = next;
      revision++;
      room = undefined;
      busy = false;
      notice = "";
      refreshAt = 0;
      if (!id) panel.remove();
      else draw();
    }
    if (id) {
      if (!panel.isConnected) document.body?.append(panel);
      void refresh();
    }
  }

  add.addEventListener("click", async () => {
    if (!id || videoId() !== id || busy) return;
    const code = room?.code;
    const version = ++revision;
    busy = true;
    notice = "";
    draw();
    try {
      const answer = await chrome.runtime.sendMessage({
        action: "twitch-add", id, code, url: location.href, title: displayTitle(), channel: displayChannel(),
      });
      if (version !== revision) return;
      if (answer?.ok) room = answer.room;
      else notice = answer?.error || "Impossible d’ajouter la rediffusion.";
    } catch {
      if (version === revision) notice = "Actualise Twitch pour reconnecter l’extension.";
    } finally {
      if (version === revision) {
        busy = false;
        refreshAt = Date.now() + 1500;
        draw();
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.action !== "twitch-page" || sender.id !== chrome.runtime.id) return;
    reviewPage();
    reply(id ? { id, url: location.href, title: displayTitle(), channel: displayChannel() } : null);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["projection-room"]) return;
    revision++;
    busy = false;
    notice = "";
    room = undefined;
    refreshAt = 0;
    draw();
    reviewPage();
  });
  window.navigation?.addEventListener("currententrychange", reviewPage);
  window.addEventListener("popstate", reviewPage);
  setInterval(reviewPage, 750);
  reviewPage();
})();
