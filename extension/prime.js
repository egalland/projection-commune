(() => {
  const netflix = location.hostname === "netflix.com" || location.hostname === "www.netflix.com";
  const provider = netflix ? "netflix" : "prime";
  const service = netflix ? "Netflix" : "Prime Video";
  const playerSelector = netflix
    ? ".watch-video, [data-uia='video-canvas'], [data-uia='player']"
    : "#dv-web-player, #dv-web-player-container, .atvwebplayersdk-player-container, [data-testid='video-player']";
  const adSelector = netflix
    ? ".watch-video--ad, [data-uia='ads-player'], [data-uia*='ad-countdown'], [data-uia*='ad-timer'], [data-uia*='ad-badge'], [data-uia*='ad-break']"
    : ".atvwebplayersdk-ad-timer, .atvwebplayersdk-ad-indicator, [data-testid*='ad-countdown'], [data-testid*='ad-timer'], [data-testid*='ad-badge']";
  const previewSelector = "[data-testid*='trailer'], [data-testid*='preview'], [class*='trailer-player'], [class*='preview-player']";
  const titleStorage = "projection-prime-last-title";
  const tokenPattern = /^(?:[A-Z0-9]{10}|[A-Z0-9]{20,40})$/i;
  const panel = document.createElement("aside");
  panel.className = "projection-prime";
  panel.setAttribute("aria-label", `La commune sur ${service}`);
  const add = document.createElement("button");
  add.type = "button";
  add.textContent = "Ajouter au salon";
  const resume = document.createElement("button");
  resume.type = "button";
  resume.textContent = "Lancer la lecture synchronisée";
  resume.hidden = true;
  const status = document.createElement("span");
  status.className = "projection-prime-status";
  status.setAttribute("role", "status");
  const drawer = createDrawer();

  let room;
  let timeSample = 0;
  let observedPlayer;
  let chosenEpisode;
  let video;
  let videoEvents;
  let session;
  let polling = false;
  let pollTimer;
  let association = 0;
  let writeTimer;
  let queued;
  let writing = false;
  let adding = false;
  let notice = "";
  let noticeTimer;
  let trailer = false;
  let routePath = location.pathname;
  let drawerPlayerEvents;
  let drawerTitleId;

  function createDrawer() {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "projection-prime-toggle";
    toggle.textContent = "LC";
    toggle.setAttribute("aria-label", "Ouvrir le volet La commune");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", "projection-prime-actions");

    const body = document.createElement("div");
    body.className = "projection-prime-drawer";
    body.id = "projection-prime-actions";
    body.hidden = true;

    const roomTitle = document.createElement("a");
    roomTitle.textContent = "Ouvrir le titre du salon";
    roomTitle.hidden = true;
    body.append(status, add, roomTitle, resume);
    panel.dataset.compact = "";
    panel.append(toggle, body);
    return { toggle, body, roomTitle };
  }

  function setDrawerOpen(open, restoreFocus = false) {
    if (drawer.body.hidden === !open) return;
    const focusWasInside = drawer.body.contains(document.activeElement);
    drawer.body.hidden = !open;
    drawer.toggle.setAttribute("aria-expanded", String(open));
    drawer.toggle.setAttribute("aria-label", open ? "Fermer le volet La commune" : "Ouvrir le volet La commune");
    if (!open && restoreFocus && focusWasInside) drawer.toggle.focus({ preventScroll: true });
  }

  function cataloguePage() {
    let path = location.pathname.split("/").filter(Boolean);
    if (netflix) {
      if (/^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(path[0] ?? "")) path = path.slice(1);
      return !path.length || ["browse", "search", "latest", "my-list"].includes(path[0]);
    }
    if (path[0] === "-" && /^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(path[1] ?? "")) path = path.slice(2);
    if (path[0] === "region" && /^(?:na|eu|fe)$/.test(path[1] ?? "")) path = path.slice(2);
    return !path.length || ["storefront", "home"].includes(path[0]) || path.slice(0, 3).join("/") === "gp/video/storefront";
  }

  function watchDrawerPlayer(player) {
    if (player === observedPlayer) return;
    drawerPlayerEvents?.abort();
    if (!player) return;
    setDrawerOpen(false, true);
    drawerPlayerEvents = new AbortController();
    const options = { signal: drawerPlayerEvents.signal };
    for (const event of ["play", "loadstart"]) player.addEventListener(event, () => setDrawerOpen(false, true), options);
  }

  function primeTitle(value) {
    try {
      const url = new URL(value, location.origin);
      if (url.protocol !== "https:" || url.port || url.username || url.password
        || !["primevideo.com", "www.primevideo.com"].includes(url.hostname)) return null;
      let path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      if (path[0] === "-" && /^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(path[1] ?? "")) path = path.slice(2);
      if (path[0] === "region" && /^(?:na|eu|fe)$/.test(path[1] ?? "")) path = path.slice(2);
      if (path.slice(0, 3).join("/") === "gp/video/detail") path = path.slice(3);
      else if (path[0] === "detail") path = path.slice(1);
      else return null;
      const part = tokenPattern.test(path[1] ?? "") ? path[1] : path[0];
      if (!tokenPattern.test(part ?? "")) return null;
      const id = part.toUpperCase();
      const autoplay = url.searchParams.get("autoplay") === "1";
      return { id, url: `https://www.primevideo.com/detail/${id}${autoplay ? "?autoplay=1" : ""}`, autoplay };
    } catch { return null; }
  }

  function netflixTitle(value) {
    try {
      const url = new URL(value, location.origin);
      if (url.protocol !== "https:" || url.port || url.username || url.password
        || !["netflix.com", "www.netflix.com"].includes(url.hostname)) return null;
      const match = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(watch|title)\/([0-9]{6,12})\/?$/i.exec(url.pathname);
      if (!match) return null;
      const route = match[1].toLowerCase();
      const id = match[2];
      return { id, url: `https://www.netflix.com/${route}/${id}`, watch: route === "watch" };
    } catch { return null; }
  }

  const parseTitle = netflix ? netflixTitle : primeTitle;

  function rememberTitle(title) {
    try { sessionStorage.setItem(titleStorage, title.url); } catch { /* Storage is optional. */ }
    return title;
  }

  function playerTitle() {
    if (!observedPlayer?.isConnected || routePath !== location.pathname || inAdvertisement(observedPlayer)) return null;
    for (const media of [observedPlayer, observedPlayer.closest(playerSelector)]) {
      if (!media) continue;
      const url = primeTitle(media.getAttribute("data-title-url") ?? "");
      if (url) return url;
      const id = media.getAttribute("data-title-id") ?? media.getAttribute("data-titleid");
      if (tokenPattern.test(id ?? "")) return primeTitle(`/detail/${id}?autoplay=1`);
    }
    return null;
  }

  function currentTitle() {
    if (netflix) return netflixTitle(location.href);
    const direct = primeTitle(location.href);
    const playbackRoute = /\/(?:watch|player)(?:\/|$)/i.test(location.pathname);
    if (!direct && !playbackRoute) {
      try { sessionStorage.removeItem(titleStorage); } catch { /* Storage is optional. */ }
      return null;
    }
    const mediaTitle = playerTitle();
    if (mediaTitle) return rememberTitle(mediaTitle.id === direct?.id && direct.autoplay ? direct : mediaTitle);
    if (chosenEpisode && observedPlayer && chosenEpisode.path === location.pathname) {
      if (inAdvertisement(observedPlayer)) return chosenEpisode.title;
      const { currentSrc, readyState } = observedPlayer;
      if (chosenEpisode.confirmed) {
        if (chosenEpisode.video === observedPlayer && chosenEpisode.src === currentSrc) return rememberTitle(chosenEpisode.title);
        if (readyState >= 1) chosenEpisode = null;
      } else if (readyState >= 1 && Date.now() - chosenEpisode.at < 45000
        && (chosenEpisode.video !== observedPlayer || chosenEpisode.src !== currentSrc)) {
        chosenEpisode = { ...chosenEpisode, video: observedPlayer, src: currentSrc, confirmed: true };
        return rememberTitle(chosenEpisode.title);
      }
    }
    if (direct) return rememberTitle(direct);
    const canonical = primeTitle(document.querySelector("link[rel='canonical']")?.href ?? "");
    if (canonical?.autoplay) return rememberTitle(canonical);
    // Prime sometimes opens the player on a URL that does not repeat the title identifier.
    try {
      const remembered = primeTitle(sessionStorage.getItem(titleStorage) ?? "");
      if (remembered?.autoplay) return remembered;
    } catch { /* Continue with navigation metadata. */ }
    return primeTitle(document.referrer) ?? canonical;
  }

  function displayTitle() {
    if (netflix) {
      const value = document.querySelector("[data-uia='video-title']")?.textContent ||
        document.querySelector("meta[property='og:title']")?.content || document.title;
      return value.replace(/^Netflix\s*[:|–-]\s*|\s*[:|–-]\s*Netflix\s*$/gi, "").replace(/^Netflix$/i, "").trim().slice(0, 160);
    }
    const value = document.querySelector("meta[property='og:title']")?.content || document.querySelector("h1")?.textContent || document.title;
    return value.replace(/^Prime Video\s*[:–-]\s*/i, "").trim().slice(0, 160);
  }

  function visible(element) {
    return element.isConnected && !element.closest("[hidden]") && Boolean(element.getClientRects().length)
      && (element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true);
  }

  function findVideo() {
    if (trailer) return null;
    const candidates = Array.from(document.querySelectorAll("video"));
    let best;
    let bestScore = 0;
    for (const candidate of candidates) {
      if (!visible(candidate) || candidate.loop || candidate.closest(previewSelector)) continue;
      const shell = candidate.closest(playerSelector);
      const { width, height } = candidate.getBoundingClientRect();
      if (!shell && (width < 240 || height < 120 || candidate.muted)) continue;
      const score = width * height + (shell ? 10_000_000 : 0) + (candidate.readyState >= 1 ? 1_000_000 : 0)
        + (!candidate.paused && !candidate.muted ? 500_000 : 0);
      if (score > bestScore) { best = candidate; bestScore = score; }
    }
    return best;
  }

  function inAdvertisement(media = video) {
    if (!media) return false;
    const container = media.closest(playerSelector) || document;
    return Boolean(media.closest(adSelector)) || Array.from(container.querySelectorAll(adSelector)).some(visible);
  }

  function matches(title) {
    if (!title || !room?.current) return false;
    return title.id === (parseTitle(room.current.url)?.id ?? room.current.id?.toUpperCase());
  }

  function matchesPlayer(title) {
    return matches(title) && (!netflix || title.watch);
  }

  function render(title = currentTitle()) {
    const selected = parseTitle(room?.current?.url ?? "");
    const roomTitle = selected && (selected.id !== title?.id || netflix && selected.watch && !title?.watch) ? selected : null;
    if (title?.id !== drawerTitleId) {
      drawerTitleId = title?.id;
      setDrawerOpen(false, true);
    }
    if (!title && !(roomTitle && cataloguePage())) {
      panel.remove();
      setDrawerOpen(false);
      return;
    }
    const fullscreen = document.fullscreenElement;
    const mount = fullscreen instanceof HTMLElement && !(fullscreen instanceof HTMLMediaElement)
      && observedPlayer && fullscreen.contains(observedPlayer) ? fullscreen : document.body;
    if (mount && panel.parentElement !== mount) mount.append(panel);
    panel.toggleAttribute("data-player", Boolean(observedPlayer));
    drawer.roomTitle.hidden = !roomTitle;
    if (roomTitle) {
      if (drawer.roomTitle.href !== roomTitle.url) drawer.roomTitle.href = roomTitle.url;
    } else drawer.roomTitle.removeAttribute("href");
    add.hidden = !title;
    const linked = matches(title);
    const savedClip = linked ? room.current : title && room?.entries?.find((entry) => entry.id === title.id);
    const canUseWatchLink = netflix && title?.watch && savedClip && netflixTitle(savedClip.url)?.watch === false;
    const alreadyAdded = Boolean(savedClip);
    const addLabel = adding ? "Ajout…" : canUseWatchLink ? "Utiliser le lien de lecture" : alreadyAdded ? "Ajouté au salon" : "Ajouter au salon";
    if (add.textContent !== addLabel) add.textContent = addLabel;
    add.disabled = adding || (alreadyAdded && !canUseWatchLink);
    const canStart = Boolean(video && linked && session?.applied !== undefined && video.paused
      && !room.playback.playing && !inAdvertisement());
    const resumeLabel = session?.blocked ? "Lancer la lecture synchronisée" : "Démarrer ensemble";
    if (resume.textContent !== resumeLabel) resume.textContent = resumeLabel;
    resume.hidden = !linked || (!session?.blocked && !canStart);
    const otherTitle = netflix && title?.watch
      ? alreadyAdded ? "Sélectionne cet épisode dans la playlist du salon." : "Ajoute ce film ou cet épisode pour le sélectionner dans le salon."
      : !roomTitle && observedPlayer && room?.current ? "Ouvre le film ou l’épisode sélectionné dans le salon." : "";
    const label = notice || (!room ? "Associe l’extension à un salon."
      : !linked ? otherTitle
      : inAdvertisement() ? "Synchronisation après la publicité"
      : session?.blocked ? "La lecture attend ton clic."
      : video?.readyState >= 1 ? "Lecture synchronisée" : `Ouvre le lecteur ${service}.`);
    if (status.textContent !== label) status.textContent = label;
    status.hidden = !label;
    panel.toggleAttribute("data-sync", Boolean(linked && video && !session?.blocked));
  }

  function notify(message) {
    notice = message;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice = ""; render(); }, 4200);
    render();
  }

  async function message(action, data = {}) {
    const sentAt = performance.now();
    const answer = await chrome.runtime.sendMessage({ action: `${provider}-${action}`, ...data });
    if (!answer?.ok) throw new Error(answer?.error || "Impossible de joindre La commune.");
    return { result: answer.room ?? null, observedAt: (sentAt + performance.now()) / 2 };
  }

  function accept({ result, observedAt }) {
    if (room && result?.code === room.code && result.version < room.version) return;
    if (!result || room?.code !== result.code || room?.current?.key !== result.current?.key) {
      queued = null;
      session = null;
    }
    room = result;
    timeSample = observedAt;
  }

  function attach(next) {
    if (video === next) return;
    videoEvents?.abort();
    video = next;
    session = null;
    if (!video) return;
    videoEvents = new AbortController();
    const options = { signal: videoEvents.signal };
    for (const event of ["play", "pause", "seeking", "seeked", "ended"]) video.addEventListener(event, handleMedia, options);
    video.addEventListener("loadedmetadata", synchronize, options);
  }

  function playerPosition(playback) {
    const elapsed = playback.playing ? Math.max(0, (room.now + performance.now() - timeSample - playback.changed) / 1000) : 0;
    const target = Math.max(0, playback.position + elapsed * (playback.rate || 1));
    return Math.min(Number.isFinite(video.duration) ? video.duration : target, target);
  }

  function playRemote(active) {
    const expected = { value: true, until: performance.now() + 1800 };
    active.playing = expected;
    void video.play().then(() => { if (session === active) { active.blocked = false; render(); } })
      .catch((error) => {
        if (session !== active || active.playing !== expected) return;
        active.playing = null;
        if (error?.name === "NotAllowedError") active.blocked = true;
        render();
      });
  }

  function synchronize() {
    if (!video || video.readyState < 1 || !matchesPlayer(currentTitle()) || !room?.playback || trailer) return;
    const { code, current, playback } = room;
    if (!session) session = { ad: false, lastAlign: 0 };
    const active = session;
    if (inAdvertisement()) { active.ad = true; return; }
    if (active.ad) {
      active.ad = false;
      active.applied = undefined;
      active.seek = null;
      active.playing = null;
      active.localSeekUntil = 0;
    }
    if (queued || writing || active.localSeekUntil > performance.now()) return;
    const duration = video.duration;
    if (Number.isFinite(duration) && duration > 0 && active.duration !== duration) {
      active.duration = duration;
      void message("info", { key: current.key, code, duration, title: displayTitle() }).catch(() => {
        if (session === active) active.duration = undefined;
      });
    }
    const now = performance.now();
    const target = playerPosition(playback);
    const changed = active.applied !== playback.changed;
    const tolerance = changed || !playback.playing ? .3 : 1.8;
    if (Math.abs(video.currentTime - target) > tolerance && (changed || now - active.lastAlign > 1300)) {
      active.seek = { target, until: now + 2500 };
      active.lastAlign = now;
      video.currentTime = target;
    }
    active.applied = playback.changed;
    if (Number.isFinite(playback.rate) && playback.rate > 0 && Math.abs(video.playbackRate - playback.rate) > .005) {
      try { video.playbackRate = playback.rate; } catch { /* The player may limit available speeds. */ }
    }
    const shouldPlay = playback.playing && (!Number.isFinite(duration) || target < duration - .04);
    if (shouldPlay && video.paused && !active.blocked && !(active.playing?.value === true && active.playing.until > now)) {
      playRemote(active);
    } else if (!shouldPlay && (!video.paused || active.playing?.value === true)) {
      active.playing = { value: false, until: now + 1800 };
      video.pause();
    }
    if (!shouldPlay) active.blocked = false;
  }

  function queueChange(change) {
    const { code, current } = room;
    queued = { ...queued, ...change, code, key: current.key };
    clearTimeout(writeTimer);
    writeTimer = setTimeout(flushChange, 80);
  }

  async function flushChange() {
    if (writing || !queued) return;
    const change = queued;
    queued = null;
    if (room?.code !== change.code || room.current?.key !== change.key || !matchesPlayer(currentTitle()) || trailer || inAdvertisement()) return;
    writing = true;
    const epoch = association;
    try {
      const result = await message("control", { ...change, base: room.playback.changed });
      if (epoch === association) accept(result);
    } catch (error) {
      if (epoch === association) notify(error.message);
    } finally {
      writing = false;
      if (queued) void flushChange();
      else { synchronize(); render(); }
    }
  }

  function handleMedia(event) {
    const active = session;
    if (!active || active.applied === undefined || !matchesPlayer(currentTitle()) || trailer || inAdvertisement() || active.ad) return;
    const now = performance.now();
    if (event.type === "seeking" || event.type === "seeked") {
      const expected = active.seek && active.seek.until > now && Math.abs(video.currentTime - active.seek.target) < .75;
      if (!expected && event.type === "seeking") active.localSeekUntil = now + 2500;
      if (event.type === "seeked") {
        active.seek = null;
        active.localSeekUntil = 0;
        if (!expected && Number.isFinite(video.currentTime)) queueChange({ position: video.currentTime });
      }
      return;
    }
    if (event.type === "ended") {
      queueChange({ playing: false, position: video.currentTime });
      return;
    }
    if (event.type === "pause" && (video.ended || video.seeking)) return;
    const playing = event.type === "play";
    const expected = active.playing?.value === playing && active.playing.until > now;
    if (expected) { active.playing = null; return; }
    if (active.blocked && playing && room.playback.playing) {
      active.blocked = false;
      return;
    }
    queueChange({ playing });
  }

  function reviewPlayer() {
    if (routePath !== location.pathname) {
      trailer = false;
      routePath = location.pathname;
      attach(null);
      setDrawerOpen(false, true);
    }
    const onPlayerPage = netflix ? netflixTitle(location.href)?.watch
      : primeTitle(location.href) || /\/(?:watch|player)(?:\/|$)/i.test(location.pathname);
    const nextPlayer = onPlayerPage ? findVideo() : null;
    watchDrawerPlayer(nextPlayer);
    observedPlayer = nextPlayer;
    const title = currentTitle();
    attach(matchesPlayer(title) ? observedPlayer : null);
    synchronize();
    render(title);
    return title;
  }

  async function poll() {
    if (polling) return;
    polling = true;
    const epoch = association;
    try {
      const title = reviewPlayer();
      if (title || cataloguePage()) {
        const reply = await message("status", { active: Boolean(video && matchesPlayer(title)), key: room?.current?.key });
        if (epoch === association) {
          accept(reply);
          reviewPlayer();
        }
      }
    } catch { /* The next heartbeat can restore a temporary connection failure. */ }
    finally {
      polling = false;
      const delay = video ? 450 : currentTitle() ? 1300 : 2100;
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, association !== epoch ? 0 : document.hidden ? Math.max(1300, delay) : delay);
    }
  }

  function refresh() {
    clearTimeout(pollTimer);
    void poll();
  }

  add.addEventListener("click", async () => {
    const title = currentTitle();
    if (!title || adding) return;
    adding = true;
    render(title);
    const epoch = association;
    try {
      const result = await message("add", { url: title.url, title: displayTitle(), code: room?.code });
      if (epoch === association) { accept(result); notify("Lien ajouté au salon."); }
    } catch (error) {
      if (epoch === association) notify(error.message);
    } finally { adding = false; refresh(); }
  });
  resume.addEventListener("click", () => {
    if (!video || !session || !matchesPlayer(currentTitle()) || trailer || inAdvertisement()) return;
    if (session.blocked) playRemote(session);
    else void video.play().catch(() => notify(`Utilise le bouton Lecture de ${service}.`));
  });
  drawer.toggle.addEventListener("click", () => setDrawerOpen(drawer.body.hidden));
  document.addEventListener("fullscreenchange", () => {
    setDrawerOpen(false, true);
    reviewPlayer();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || drawer.body.hidden) return;
    const focused = panel.contains(document.activeElement);
    setDrawerOpen(false, true);
    if (focused) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || panel.contains(event.target)) return;
    setDrawerOpen(false);
    const action = event.target.closest("button, a, [role='button']");
    if (!action) return;
    if (netflix) {
      if (action.closest("a[href]")) refresh();
      return;
    }
    const label = action.getAttribute("aria-label") || action.getAttribute("title") || action.textContent || "";
    if (/\btrailer\b|bande[- ]annonce/i.test(label)) {
      trailer = true;
      chosenEpisode = null;
      attach(null);
    } else {
      const link = primeTitle(action.closest("a[href]")?.href ?? "");
      if (link?.autoplay) {
        trailer = false;
        chosenEpisode = { title: link, path: location.pathname, at: Date.now(), video: observedPlayer, src: observedPlayer?.currentSrc };
        rememberTitle(link);
      } else if (/(?:play|watch|resume|regarder|lecture|reprendre)/i.test(label) && !action.closest(playerSelector)) {
        trailer = false;
        chosenEpisode = null;
      }
    }
    refresh();
  }, true);
  window.addEventListener("popstate", refresh);
  document.addEventListener("visibilitychange", refresh);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["projection-room"]) return;
    association++;
    accept({ result: null, observedAt: 0 });
    attach(null);
    refresh();
  });
  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (request?.action !== `${provider}-page` || sender.id !== chrome.runtime.id) return;
    const title = currentTitle();
    respond(title ? { url: title.url, title: displayTitle() } : null);
  });
  void poll();
})();
