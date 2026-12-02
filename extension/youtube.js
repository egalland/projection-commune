(() => {
  const button = document.createElement("button");
  button.className = "projection-extension-add";
  const tileLinks = [
    "a#thumbnail[href]", "a.yt-lockup-view-model__content-image[href]", "a.ytLockupViewModelContentImage[href]",
    "a.shortsLockupViewModelHostEndpoint[href]", "a.reel-item-endpoint[href]", "a[href]:has(yt-thumbnail-view-model)",
  ].join(", ");
  const tiles = new Map();
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const tile = tiles.get(target);
      if (tile) positionTile(target, tile);
    }
  });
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
    control.title = "Ajouter à Projection commune";
    control.setAttribute("aria-label", "Ajouter à Projection commune");
    control.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const video = resolveVideo();
      if (!video || control.disabled) return;
      control.disabled = true;
      control.textContent = loading;
      try {
        const reply = await chrome.runtime.sendMessage({ action: "add-from-youtube", video });
        if (!reply?.ok) throw new Error(reply?.error || "Impossible de joindre Projection commune.");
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

  function positionTile(link, { host, control }) {
    const thumb = link.getBoundingClientRect();
    const bounds = host.getBoundingClientRect();
    control.hidden = thumb.width < 42 || thumb.height < 30;
    control.style.left = `${thumb.left - bounds.left + host.scrollLeft - host.clientLeft + 6}px`;
    control.style.top = `${thumb.top - bounds.top + host.scrollTop - host.clientTop + 6}px`;
  }

  function mountTiles() {
    for (const [link, { host, control }] of tiles) {
      if (link.isConnected && host.contains(link) && control.parentElement === host && videoFromUrl(link.href)) continue;
      resize.unobserve(link);
      control.remove();
      if (!host.querySelector(":scope > .projection-extension-thumbnail")) host.classList.remove("projection-extension-thumbnail-host");
      tiles.delete(link);
    }
    for (const link of document.querySelectorAll(tileLinks)) {
      if (tiles.has(link) || !videoFromUrl(link.href) || !link.parentElement) continue;
      let host = link.parentElement;
      if (getComputedStyle(host).display === "contents" && host.parentElement) host = host.parentElement;
      const position = getComputedStyle(host).position;
      if (!position || position === "static") host.classList.add("projection-extension-thumbnail-host");
      const control = document.createElement("button");
      control.className = "projection-extension-thumbnail";
      installAddButton(control, () => videoFromUrl(link.href), "+", "…");
      host.append(control);
      const tile = { host, control };
      tiles.set(link, tile);
      resize.observe(link);
      positionTile(link, tile);
    }
  }

  function mount() {
    frame = 0;
    mountVideoButton();
    mountTiles();
  }

  function scheduleMount() {
    if (!frame) frame = requestAnimationFrame(mount);
  }

  window.addEventListener("popstate", scheduleMount);
  window.addEventListener("resize", () => { for (const [link, tile] of tiles) positionTile(link, tile); });
  document.addEventListener("yt-navigate-finish", scheduleMount);
  new MutationObserver((changes) => {
    const toolbarMissing = videoFromUrl(location.href) && (!button.isConnected || button.parentElement === document.body);
    if (changes.some((change) => change.type === "attributes"
      ? tiles.has(change.target) || change.target.matches(tileLinks)
      : [...change.addedNodes, ...change.removedNodes].some((node) => node instanceof Element &&
        (node.matches(tileLinks) || node.querySelector(tileLinks) || (toolbarMissing && (node.id === "actions" || node.querySelector("#actions"))))))) {
      scheduleMount();
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  installAddButton(button, () => videoFromUrl(location.href), "+ Projection commune", "Ajout…");
  scheduleMount();
})();
