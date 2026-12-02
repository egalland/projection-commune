(() => {
  const button = document.createElement("button");
  button.className = "projection-extension-add";
  const tileLinks = [
    "a#thumbnail[href]", "a.yt-lockup-view-model__content-image[href]", "a.ytLockupViewModelContentImage[href]",
    "a.shortsLockupViewModelHostEndpoint[href]", "a.reel-item-endpoint[href]", "a[href]:has(yt-thumbnail-view-model)",
  ].join(", ");
  const cardSelector = "ytd-rich-grid-media, yt-lockup-view-model, ytd-video-renderer, ytd-compact-video-renderer, yt-shorts-lockup-view-model, ytd-reel-item-renderer, ytd-rich-item-renderer";
  const mediaSelector = "ytd-thumbnail, yt-thumbnail-view-model, #thumbnail, #inline-player, ytd-moving-thumbnail-renderer";
  const titleLinks = "a#video-title-link[href], a#video-title[href], a.yt-lockup-metadata-view-model__title[href], a.yt-lockup-metadata-view-model__title-link[href], a.ytLockupMetadataViewModelTitle[href]";
  const previewSelector = "ytd-video-preview";
  const tiles = new Map();
  let activeTile;
  let preview;
  const resize = new ResizeObserver(scheduleMount);
  const previewChanges = new MutationObserver(updatePreview);
  let frame = 0;
  let toastTimer;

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

  function installAddButton(control, resolveVideo, label, loading) {
    control.type = "button";
    control.textContent = label;
    control.title = "Ajouter à La commune";
    control.setAttribute("aria-label", "Ajouter à La commune");
    control.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const video = resolveVideo();
      if (!video || control.disabled) return;
      control.disabled = true;
      control.textContent = loading;
      try {
        const reply = await chrome.runtime.sendMessage({ action: "add-from-youtube", video });
        if (!reply?.ok) throw new Error(reply?.error || "Impossible de joindre La commune.");
        notify(`Vidéo dans la playlist de « ${reply.room.title} ».`);
      } catch (error) {
        notify(error.message || "Impossible d’ajouter cette vidéo.", true);
      } finally {
        control.disabled = false;
        control.textContent = label;
      }
    });
  }

  function mountVideoButton() {
    if (!videoFromUrl(location.href)) {
      button.remove();
      return;
    }
    const actions = document.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata #actions #top-level-buttons-computed")
      ?? document.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata #actions");
    const parent = actions ?? document.body;
    button.classList.toggle("projection-extension-floating", !actions);
    if (button.parentElement !== parent) parent.append(button);
  }

  function visibleBounds(element) {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return rect.width >= 42 && rect.height >= 30 && getComputedStyle(element).visibility !== "hidden" ? rect : null;
  }

  function positionTile(tile) {
    const { host, control } = tile;
    const bounds = visibleBounds(host);
    const thumb = visibleBounds(tile.link)
      ?? Array.from(host.querySelectorAll(mediaSelector), visibleBounds).find(Boolean);
    if (thumb && bounds) {
      tile.offset = {
        left: thumb.left - bounds.left + host.scrollLeft - host.clientLeft + 6,
        top: thumb.top - bounds.top + host.scrollTop - host.clientTop + 6,
      };
    }
    const offset = tile.offset;
    control.hidden = !bounds || !offset || !tileVideo(tile);
    if (offset) {
      control.style.left = `${offset.left}px`;
      control.style.top = `${offset.top}px`;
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
      if (host.isConnected && tile.control.parentElement === host && (linksByHost.has(host) || tileVideo(tile))) continue;
      resize.unobserve(host);
      resize.unobserve(tile.link);
      tile.control.remove();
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
        tile = { host, link, card, control };
        installAddButton(control, () => tileVideo(tile), "+", "…");
        host.append(control);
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
    if (preview && (preview.host !== host || preview.control.parentElement !== host)) {
      previewChanges.disconnect();
      resize.unobserve(preview.host);
      preview.control.remove();
      preview = undefined;
    }
    if (!host) return;
    if (!preview) {
      positionHost(host);
      const control = document.createElement("button");
      control.className = "projection-extension-thumbnail projection-extension-preview";
      installAddButton(control, () => previewVideo(host), "+", "…");
      host.append(control);
      preview = { host, control };
      resize.observe(host);
      previewChanges.observe(host, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
    }
    preview.control.hidden = !visibleBounds(host) || !previewVideo(host);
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
      if (!(target instanceof Element) || target.closest(".projection-extension-thumbnail")) return false;
      if (change.type === "attributes") {
        return target.matches(tileLinks) || target.matches(titleLinks) || tiles.has(target) || Boolean(target.closest(previewSelector));
      }
      if (target.closest(previewSelector) && [...change.addedNodes, ...change.removedNodes]
        .some((node) => node instanceof Element && !node.classList.contains("projection-extension-thumbnail"))) return true;
      return [...change.addedNodes, ...change.removedNodes].some((node) => node instanceof Element &&
        (node.matches(tileLinks) || node.querySelector(tileLinks) || node.matches(previewSelector) || node.querySelector(previewSelector)
          || node.matches(titleLinks) || node.querySelector(titleLinks)
          || (toolbarMissing && (node.id === "actions" || node.querySelector("#actions")))));
    })) scheduleMount();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "hidden"] });
  installAddButton(button, () => videoFromUrl(location.href), "+ La commune", "Ajout…");
  scheduleMount();
})();
