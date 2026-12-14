(() => {
  const button = document.createElement("button");
  button.className = "projection-extension-add";
  const watchedLabel = "Déjà lancée dans ce salon";
  const watchBadge = makeWatchedBadge();
  const tileLinks = [
    "a#thumbnail[href]", "a.yt-lockup-view-model__content-image[href]", "a.ytLockupViewModelContentImage[href]",
    "a.shortsLockupViewModelHostEndpoint[href]", "a.reel-item-endpoint[href]", "a[href]:has(yt-thumbnail-view-model)",
  ].join(", ");
  const cardSelector = "ytd-rich-grid-media, yt-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer, yt-shorts-lockup-view-model, ytd-reel-item-renderer, ytd-rich-item-renderer";
  const mediaSelector = "ytd-thumbnail, yt-thumbnail-view-model, #thumbnail, #inline-player, ytd-moving-thumbnail-renderer";
  const titleLinks = "a#video-title-link[href], a#video-title[href], a.yt-lockup-metadata-view-model__title[href], a.yt-lockup-metadata-view-model__title-link[href], a.ytLockupMetadataViewModelTitle[href]";
  const previewSelector = "ytd-video-preview";
  const ownTileControls = ".projection-extension-thumbnail, .projection-extension-watched";
  const tiles = new Map();
  let activeTile;
  let preview;
  const resize = new ResizeObserver(scheduleMount);
  const previewChanges = new MutationObserver(updatePreview);
  let frame = 0;
  let toastTimer;
  let room;
  let roomEpoch = 0;
  let refreshing = false;
  const pending = new Set();
  let addedVideos = new Set();
  let watchedVideos = new Set();

  function acceptPlaylist(next) {
    if (room && next?.code === room.code && next.version < room.version) return;
    room = next;
    addedVideos = new Set(next?.entries.filter((entry) => entry.youtube).map((entry) => entry.id));
    watchedVideos = new Set(next?.watchedYoutubeIds);
    scheduleMount();
  }

  async function refreshPlaylist() {
    if (refreshing) return;
    refreshing = true;
    const epoch = roomEpoch;
    try {
      const reply = await chrome.runtime.sendMessage({ action: "status" });
      if (reply?.ok && epoch === roomEpoch) acceptPlaylist(reply.room);
    } catch { /* Retry when the tab gains focus or on the next poll. */ }
    finally {
      refreshing = false;
      if (epoch !== roomEpoch) void refreshPlaylist();
    }
  }

  function renderButton(control, video) {
    const checked = Boolean(video && addedVideos.has(video));
    const label = checked ? "Retirer de la playlist de La commune" : "Ajouter à la playlist de La commune";
    const icon = checked ? "✓" : "+";
    const text = control === button ? `${icon} La commune` : icon;
    if (control.textContent !== text) control.textContent = text;
    control.setAttribute("aria-pressed", String(checked));
    control.setAttribute("aria-label", label);
    control.title = label;
    control.disabled = Boolean(video && (pending.has(video) || (checked && room?.canEdit === false)));
    control.toggleAttribute("data-pending", Boolean(video && pending.has(video)));
  }

  function makeWatchedBadge(className = "") {
    const badge = document.createElement("span");
    badge.className = "projection-extension-watched";
    if (className) badge.classList.add(className);
    badge.textContent = watchedLabel;
    badge.hidden = true;
    return badge;
  }

  function renderWatchedBadge(badge, video, available = true) {
    badge.toggleAttribute("hidden", !(available && video && watchedVideos.has(video)));
  }

  function videoFromUrl(value) {
    try {
      const url = new URL(value, location.origin);
      if (!["https://www.youtube.com", "https://m.youtube.com"].includes(url.origin)) return null;
      const [, type, segment] = url.pathname.split("/");
      const candidate = type === "watch" ? url.searchParams.get("v") : ["shorts", "live"].includes(type) ? segment : null;
      return /^[A-Za-z0-9_-]{11}$/.test(candidate ?? "") ? candidate : null;
    } catch { return null; }
  }

  function notify(message, error = false) {
    let toast = document.querySelector(".projection-extension-status");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "projection-extension-status";
      toast.setAttribute("role", "status");
      document.body.append(toast);
    }
    toast.textContent = message;
    toast.toggleAttribute("data-error", error);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.remove(), 4800);
  }

  // These labels are fallbacks when YouTube's oEmbed response is incomplete.
  function videoLabels(video, control) {
    let title, channel;
    if (control === button && video === videoFromUrl(location.href)) {
      const watch = document.querySelector("ytd-watch-flexy:not([hidden])");
      if (watch?.getAttribute("video-id") && watch.getAttribute("video-id") !== video) return {};
      title = watch?.querySelector("ytd-watch-metadata h1");
      channel = watch?.querySelector("ytd-watch-metadata #owner #channel-name a");
    } else {
      const card = control.closest(cardSelector)
        ?? (activeTile && tileVideo(activeTile) === video ? activeTile.host : null);
      title = card?.querySelector(titleLinks);
      if (!title || videoFromUrl(title.href) !== video) return {};
      channel = [...card.querySelectorAll('#channel-name a, a[href^="/@"], a[href^="/channel/"]')]
        .find((link) => link.textContent?.trim());
    }
    return {
      title: title?.textContent?.trim().slice(0, 160),
      channel: channel?.textContent?.trim().slice(0, 120),
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.action !== "youtube-page" || sender.id !== chrome.runtime.id) return;
    const id = videoFromUrl(location.href);
    reply(id ? { id, ...videoLabels(id, button) } : null);
  });

  function installAddButton(control, resolveVideo) {
    control.type = "button";
    renderButton(control, resolveVideo());
    control.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const video = resolveVideo();
      if (!video || control.disabled || pending.has(video)) return;
      const present = !addedVideos.has(video);
      const epoch = roomEpoch;
      pending.add(video);
      renderButton(control, video);
      scheduleMount();
      if (typeof control.animate === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        control.animate([{ scale: "1" }, { scale: ".87" }, { scale: "1.14" }, { scale: "1" }], { duration: 280, easing: "ease-out" });
      }
      try {
        const reply = await chrome.runtime.sendMessage({
          action: "set-video", video, present, code: room?.code, ...(present ? videoLabels(video, control) : {}),
        });
        if (!reply?.ok) throw new Error(reply?.error || "Impossible de joindre La commune.");
        if (epoch === roomEpoch) {
          acceptPlaylist(reply.room);
          notify(present ? `Vidéo ajoutée à « ${reply.room.title} ».` : `Vidéo retirée de « ${reply.room.title} ».`);
        }
      } catch (error) {
        notify(error.message || "Impossible de modifier la playlist.", true);
      } finally {
        pending.delete(video);
        renderButton(control, resolveVideo());
        scheduleMount();
      }
    });
  }

  function mountVideoButton() {
    const video = videoFromUrl(location.href);
    if (!video) {
      button.remove();
      watchBadge.remove();
      return;
    }
    const actions = document.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata #actions #top-level-buttons-computed")
      ?? document.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata #actions");
    const parent = actions ?? document.body;
    button.classList.toggle("projection-extension-floating", !actions);
    watchBadge.classList.toggle("projection-extension-watched-floating", !actions);
    if (button.parentElement !== parent || watchBadge.parentElement !== parent) parent.append(button, watchBadge);
    renderButton(button, video);
    renderWatchedBadge(watchBadge, video);
  }

  function visibleBounds(element) {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return rect.width >= 42 && rect.height >= 30 && getComputedStyle(element).visibility !== "hidden" ? rect : null;
  }

  function positionTile(tile) {
    const { host, control, badge } = tile;
    const bounds = visibleBounds(host);
    const thumb = visibleBounds(tile.link)
      ?? Array.from(host.querySelectorAll(mediaSelector), visibleBounds).find(Boolean);
    if (thumb && bounds) {
      tile.offset = {
        left: thumb.left - bounds.left + host.scrollLeft - host.clientLeft + 6,
        top: thumb.top - bounds.top + host.scrollTop - host.clientTop + 6,
        width: thumb.width,
        height: thumb.height,
      };
    }
    const offset = tile.offset;
    const video = tileVideo(tile);
    control.hidden = !bounds || !offset || !video;
    renderButton(control, video);
    renderWatchedBadge(badge, video, Boolean(bounds && offset));
    if (offset) {
      control.style.left = `${offset.left}px`;
      control.style.top = `${offset.top}px`;
      badge.style.left = `${offset.left}px`;
      badge.style.top = `${offset.top + offset.height - 12}px`;
      badge.style.maxWidth = `${offset.width - 12}px`;
    }
  }

  function tileVideo({ host, link, card }) {
    return (link.isConnected && host.contains(link) && videoFromUrl(link.href))
      || (card && videoFromUrl(host.querySelector(titleLinks)?.href))
      || null;
  }

  function positionHost(host) {
    const position = getComputedStyle(host).position;
    if (!position || position === "static") host.classList.add("projection-extension-thumbnail-host");
  }

  function mountTiles() {
    const linksByHost = new Map();
    for (const link of document.querySelectorAll(tileLinks)) {
      if (!videoFromUrl(link.href) || !link.parentElement) continue;
      const card = link.closest(cardSelector);
      let host = card ?? link.parentElement;
      if (getComputedStyle(host).display === "contents" && host.parentElement) host = host.parentElement;
      if (!linksByHost.has(host)) linksByHost.set(host, { link, card });
    }

    for (const [host, tile] of tiles) {
      if (host.isConnected && tile.control.parentElement === host && tile.badge.parentElement === host
        && (linksByHost.has(host) || tileVideo(tile))) continue;
      resize.unobserve(host);
      resize.unobserve(tile.link);
      tile.control.remove();
      tile.badge.remove();
      host.classList.remove("projection-extension-thumbnail-host");
      tiles.delete(host);
      if (activeTile === tile) activeTile = undefined;
    }

    for (const [host, { link, card }] of linksByHost) {
      let tile = tiles.get(host);
      if (!tile) {
        positionHost(host);
        const control = document.createElement("button");
        control.className = "projection-extension-thumbnail";
        const badge = makeWatchedBadge("projection-extension-watched-tile");
        tile = { host, link, card, control, badge };
        installAddButton(control, () => tileVideo(tile));
        host.append(control, badge);
        tiles.set(host, tile);
        resize.observe(host);
        resize.observe(link);
      } else if (tile.link !== link) {
        resize.unobserve(tile.link);
        tile.link = link;
        resize.observe(link);
      }
    }
    for (const tile of tiles.values()) positionTile(tile);
  }

  function previewVideo(host) {
    const link = host.querySelector("a[href*='/watch?'], a[href^='/shorts/'], a[href^='/live/']");
    const id = videoFromUrl(link?.href);
    if (id) return id;
    const card = visibleBounds(activeTile?.host);
    const player = visibleBounds(host);
    // Detached previews may omit the watch link. Use the hovered card only if its thumbnail overlaps the player.
    if (!card || !player || !activeTile.offset) return null;
    const x = card.left + activeTile.offset.left;
    const y = card.top + activeTile.offset.top;
    if (x + 30 < player.left || x > player.right || y + 30 < player.top || y > player.bottom) return null;
    return tileVideo(activeTile);
  }

  function updatePreview() {
    const host = document.querySelector(previewSelector);
    if (preview && (preview.host !== host || preview.control.parentElement !== host || preview.badge.parentElement !== host)) {
      previewChanges.disconnect();
      resize.unobserve(preview.host);
      preview.control.remove();
      preview.badge.remove();
      preview = undefined;
    }
    if (!host) return;
    if (!preview) {
      positionHost(host);
      const control = document.createElement("button");
      control.className = "projection-extension-thumbnail projection-extension-preview";
      const badge = makeWatchedBadge("projection-extension-watched-preview");
      installAddButton(control, () => previewVideo(host));
      host.append(control, badge);
      preview = { host, control, badge };
      resize.observe(host);
      previewChanges.observe(host, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
    }
    const video = previewVideo(host);
    const visible = Boolean(visibleBounds(host));
    preview.control.hidden = !visible || !video;
    renderButton(preview.control, video);
    renderWatchedBadge(preview.badge, video, visible);
  }

  function mount() {
    frame = 0;
    mountVideoButton();
    mountTiles();
    updatePreview();
  }

  function scheduleMount() {
    if (!frame) frame = requestAnimationFrame(mount);
  }

  window.addEventListener("popstate", scheduleMount);
  window.addEventListener("resize", scheduleMount);
  document.addEventListener("pointerover", (event) => {
    const card = event.target instanceof Element && event.target.closest(cardSelector);
    const tile = card && tiles.get(card);
    if (tile !== activeTile && !(event.target instanceof Element && event.target.closest(previewSelector))) {
      activeTile = tile || undefined;
      updatePreview();
    }
  }, { passive: true });
  document.addEventListener("yt-navigate-finish", scheduleMount);
  new MutationObserver((changes) => {
    const toolbarMissing = videoFromUrl(location.href) && (!button.isConnected || button.parentElement === document.body);
    if (changes.some((change) => {
      const target = change.target;
      if (!(target instanceof Element) || target.closest(ownTileControls)) return false;
      if (change.type === "attributes") {
        return target.matches(tileLinks) || target.matches(titleLinks) || tiles.has(target) || Boolean(target.closest(previewSelector));
      }
      if (target.closest(previewSelector) && [...change.addedNodes, ...change.removedNodes]
        .some((node) => node instanceof Element && !node.matches(ownTileControls))) return true;
      return [...change.addedNodes, ...change.removedNodes].some((node) => node instanceof Element &&
        (node.matches(tileLinks) || node.querySelector(tileLinks) || node.matches(previewSelector) || node.querySelector(previewSelector)
          || node.matches(titleLinks) || node.querySelector(titleLinks)
          || (toolbarMissing && (node.id === "actions" || node.querySelector("#actions")))));
    })) scheduleMount();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "hidden"] });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["projection-room"]) return;
    roomEpoch++;
    acceptPlaylist(null);
    void refreshPlaylist();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void refreshPlaylist(); });
  window.addEventListener("focus", refreshPlaylist);
  window.setInterval(() => { if (!document.hidden) void refreshPlaylist(); }, 3500);
  installAddButton(button, () => videoFromUrl(location.href));
  void refreshPlaylist();
  scheduleMount();
})();
