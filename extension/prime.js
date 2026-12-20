(() => {
  const netflix = location.hostname === "netflix.com" || location.hostname === "www.netflix.com";
  const disney = location.hostname === "disneyplus.com" || location.hostname === "www.disneyplus.com";
  const prime = location.hostname === "primevideo.com" || location.hostname === "www.primevideo.com";
  if (!prime && !disney && !netflix) return;
  const provider = netflix ? "netflix" : disney ? "disney" : "prime";
  const service = netflix ? "Netflix" : disney ? "Disney+" : "Prime Video";
  const playerSelector = disney ? ".btm-media-player, .btm-media-client, .video-player, [data-testid='video-player'], #video-player"
    : netflix
    ? ".watch-video, [data-uia='video-canvas'], [data-uia='player']"
    : "[id^='dv-web-player'], .atvwebplayersdk-player-container, [data-testid='video-player']";
  const adSelector = disney
    ? "[data-testid*='ad-countdown'], [data-testid*='ad-timer'], [data-testid*='ad-badge'], .btm-ad-break, .ad-countdown"
    : netflix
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
  let catalogue;
  let clickedEpisode;
  let confirmedPrime;
  let watching;
  let transition;
  let publishing;
  let confirmedManual;
  let follow;
  let navigating = false;
  let adBreak = false;
  let offeredFor;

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
    const share = document.createElement("button");
    share.type = "button";
    share.hidden = true;
    share.textContent = "Partager cet épisode";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.hidden = true;
    confirm.textContent = "Je regarde cet épisode";
    body.append(status, share, confirm, add, roomTitle, resume);
    panel.dataset.compact = "";
    panel.append(toggle, body);
    return { toggle, body, roomTitle, share, confirm };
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
    if (netflix || disney) {
      if (/^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(path[0] ?? "")) path = path.slice(1);
      return !path.length || ["browse", "search", "latest", "my-list", "home", "watchlist"].includes(path[0]);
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

  function disneyTitle(value) {
    try {
      const url = new URL(value, location.origin);
      if (url.protocol !== "https:" || url.port || url.username || url.password
        || !["disneyplus.com", "www.disneyplus.com"].includes(url.hostname)) return null;
      const parts = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(play\/|video\/|browse\/entity-)([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/i.exec(url.pathname);
      if (!parts) return null;
      const id = parts[2].toLowerCase();
      const watch = parts[1].toLowerCase() !== "browse/entity-";
      return { id, watch, url: `https://www.disneyplus.com/${watch ? "play/" : "browse/entity-"}${id}` };
    } catch { return null; }
  }

  const parseTitle = netflix ? netflixTitle : disney ? disneyTitle : primeTitle;

  function rememberTitle(title) {
    try {
      if (sessionStorage.getItem(titleStorage) !== title.url) sessionStorage.setItem(titleStorage, title.url);
    } catch { /* Storage is optional. */ }
    return title;
  }

  // The season page can keep the same URL for the entire viewing session. Only
  // retain identifiers and public labels for its own episode list.
  function primeCatalogue() {
    const node = document.getElementById?.("dv-web-page-hydration-data");
    if (!node) return [];
    if (catalogue?.node === node && catalogue.path === location.pathname) return catalogue.items;
    const items = [];
    catalogue = { node, path: location.pathname, items };
    try {
      const body = JSON.parse(node.textContent).init.preparations.body;
      const state = body.btf.state;
      const page = body.atf?.state?.self?.[state.pageTitleId];
      const season = page?.titleType === "season" ? page.sequenceNumber : undefined;
      if (page?.titleType === "season") catalogue.seasonId = page.compactGTI;
      const keys = state.episodeList?.cardTitleIds ?? Object.keys(state.self);
      for (const key of keys) {
        const row = state.self[key];
        if (row?.titleType !== "episode" || !tokenPattern.test(row.compactGTI)) continue;
        const number = Number(row.sequenceNumber);
        const id = row.compactGTI.toUpperCase();
        const name = state.detail?.detail?.[key]?.title;
        if (Number.isInteger(number) && number > 0) items.push({
          ...primeTitle("/detail/" + id + "?autoplay=1"), number, season, key,
          aliases: Array.isArray(row.asins) ? row.asins : [], name: typeof name === "string" ? name : "",
        });
      }
    } catch { /* Prime can render a player without a catalogue. */ }
    return items;
  }

  function primeEpisode(id) {
    if (!id) return null;
    const item = primeCatalogue().find(row => row.id === id.toUpperCase() || row.key === id || row.aliases.includes(id));
    return item ?? (tokenPattern.test(id) ? primeTitle("/detail/" + id + "?autoplay=1") : null);
  }

  function isSeason(title) {
    if (!prime || !title || title.number || !primeCatalogue().length) return false;
    return catalogue.seasonId === title.id ||
      (!catalogue.seasonId && primeTitle(location.href)?.id === title.id && !primeEpisode(title.id)?.number);
  }

  function episodeLabel() {
    const shell = observedPlayer?.closest(playerSelector);
    if (!shell) return "";
    const selector = ".atvwebplayersdk-subtitle-text, .atvwebplayersdk-episode-info, [data-testid='episode-info'], [data-testid='episode-title']";
    return Array.from(shell.querySelectorAll(selector)).find(visible)?.textContent?.trim().slice(0, 160) ?? "";
  }

  function labelledEpisode() {
    const label = episodeLabel();
    const match = /(?:\b(?:saison|season|s)\s*([0-9]+)\s*[,.:–-]?\s*)?(?:[eé]pisode|[eé]p\.?|e)\s*([0-9]+)\b/i.exec(label);
    if (!match) return null;
    const candidates = primeCatalogue().filter(row => row.number === Number(match[2]) &&
      (!match[1] || !row.season || Number(row.season) === Number(match[1])));
    return candidates.length === 1 ? candidates[0] : null;
  }

  function sameMedia(binding) {
    return binding?.player === observedPlayer && binding?.src === observedPlayer?.currentSrc;
  }

  function playerTitle() {
    if (!observedPlayer?.isConnected || routePath !== location.pathname || inAdvertisement(observedPlayer)) return null;
    const labelled = labelledEpisode();
    if (labelled) return labelled;
    for (const media of [observedPlayer, observedPlayer.closest(playerSelector)]) {
      if (!media) continue;
      const id = media.getAttribute("data-episode-id") ?? media.getAttribute("data-title-id")
        ?? media.getAttribute("data-titleid") ?? primeTitle(media.getAttribute("data-title-url") ?? "")?.id;
      const item = primeEpisode(id);
      if (item && !(item.id === primeTitle(location.href)?.id && !item.number && primeCatalogue().length)) return item;
    }
    return null;
  }

  function pinPrime(title) {
    confirmedPrime = { title, player: observedPlayer, src: observedPlayer.currentSrc, path: location.pathname };
    return rememberTitle(title);
  }

  function currentTitle() {
    if (!prime) return parseTitle(location.href);
    const direct = primeTitle(location.href);
    const playbackRoute = /\/(?:watch|player)(?:\/|$)/i.test(location.pathname);
    if (!direct && !playbackRoute) {
      try { sessionStorage.removeItem(titleStorage); } catch { /* Storage is optional. */ }
      return null;
    }
    const mediaTitle = playerTitle();
    if (clickedEpisode && Date.now() - clickedEpisode.at > 45000) clickedEpisode = null;
    if (clickedEpisode && observedPlayer?.readyState >= 1 && !sameMedia(clickedEpisode)
        && !inAdvertisement(observedPlayer)) {
      const { title } = clickedEpisode;
      clickedEpisode = null;
      if (!mediaTitle && !isSeason(title)) return pinPrime(title);
    }
    if (mediaTitle) return pinPrime(mediaTitle);
    if (confirmedPrime?.path === location.pathname && sameMedia(confirmedPrime)) return confirmedPrime.title;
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
    if (disney) {
      const value = document.querySelector("[data-testid='player-title']")?.textContent ||
        document.querySelector("meta[property='og:title']")?.content || document.title;
      return value.replace(/^Disney\+\s*[:|–-]\s*|\s*[:|–-]\s*Disney\+\s*$/gi, "").trim().slice(0, 160);
    }
    if (netflix) {
      const value = document.querySelector("[data-uia='video-title']")?.textContent ||
        document.querySelector("meta[property='og:title']")?.content || document.title;
      return value.replace(/^Netflix\s*[:|–-]\s*|\s*[:|–-]\s*Netflix\s*$/gi, "").replace(/^Netflix$/i, "").trim().slice(0, 160);
    }
    const value = document.querySelector("meta[property='og:title']")?.content || document.querySelector("h1")?.textContent || document.title;
    const name = value.replace(/^Prime Video\s*[:–-]\s*/i, "").trim();
    const episode = confirmedPrime && sameMedia(confirmedPrime) ? confirmedPrime.title : null;
    const detail = episode?.number ? ["Ép. " + episode.number, episode.name].filter(Boolean).join(" · ") : episodeLabel();
    return [name, detail].filter(Boolean).join(" · ").slice(0, 160);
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
    if (confirmedManual?.key === room.current.key && sameMedia(confirmedManual) && confirmedManual.id === title.id) return true;
    if (room.current.manual) return false;
    const id = parseTitle(room.current.url)?.id ?? room.current.id;
    return title.id === (prime ? primeEpisode(id)?.id ?? id : id);
  }

  function matchesPlayer(title) {
    return !navigating && !transition && !follow && matches(title) && (prime || title.watch);
  }

  function render(title = currentTitle()) {
    const selected = parseTitle(room?.current?.url ?? "");
    const roomTitle = selected && (!matches(title) || !prime && selected.watch && !title?.watch) ? selected : null;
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
    const linked = matches(title) && !transition && !follow;
    const manual = !linked && !transition && (room?.current?.manual ||
      selected && isSeason(title) && !isSeason(selected));
    const chooseEpisode = prime && title?.number && isSeason(selected) && !linked;
    const canShare = room?.current && observedPlayer?.readyState >= 1 && !inAdvertisement(observedPlayer)
      && (prime || title?.watch);
    drawer.share.hidden = !canShare || Boolean(manual) || !transition && linked && !prime;
    drawer.share.disabled = Boolean(publishing);
    drawer.confirm.hidden = !canShare || !manual && !(transition && matches(title));
    drawer.confirm.disabled = Boolean(publishing);
    add.hidden = !title || Boolean(transition || manual);
    const savedClip = linked ? room.current : title && room?.entries?.find((entry) => entry.id === title.id);
    const canUseWatchLink = !prime && title?.watch && savedClip && parseTitle(savedClip.url)?.watch === false;
    const alreadyAdded = Boolean(savedClip);
    const addLabel = adding ? "Ajout…" : canUseWatchLink ? "Utiliser le lien de lecture" : alreadyAdded ? "Ajouté au salon" : "Ajouter au salon";
    if (add.textContent !== addLabel) add.textContent = addLabel;
    add.disabled = adding || (alreadyAdded && !canUseWatchLink);
    const canStart = Boolean(video && linked && session?.applied !== undefined && video.paused
      && !room.playback.playing && !inAdvertisement());
    const resumeLabel = session?.blocked ? "Lancer la lecture synchronisée" : "Démarrer ensemble";
    if (resume.textContent !== resumeLabel) resume.textContent = resumeLabel;
    resume.hidden = !linked || (!session?.blocked && !canStart);
    const otherTitle = room?.current && observedPlayer ? "Dans le salon · " + room.current.title : "";
    const label = notice || (!room ? "Associe l’extension à un salon."
      : inAdvertisement(observedPlayer) ? "Synchronisation après la publicité"
      : publishing ? "Changement d’épisode…"
      : transition ? "Suivi suspendu. Partage le nouvel épisode ou confirme celui du salon."
      : manual ? "Ouvre le même épisode puis confirme. " + room.current.title
      : chooseEpisode ? "Le salon contient la saison. Partage l’épisode " + title.number + " pour démarrer ensemble."
      : !linked ? otherTitle
      : session?.blocked ? "La lecture attend ton clic."
      : video?.readyState >= 1 ? "Lecture synchronisée" : `Ouvre le lecteur ${service}.`);
    if (status.textContent !== label) status.textContent = label;
    status.hidden = !label;
    panel.toggleAttribute("data-sync", Boolean(linked && video && !session?.blocked));
    panel.toggleAttribute("data-attention", Boolean(transition || manual || chooseEpisode || session?.blocked));
    if (canShare && (chooseEpisode || manual) && offeredFor !== room.current.key) {
      offeredFor = room.current.key;
      setDrawerOpen(true);
    }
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
    if (!result || room?.code !== result.code || room?.current?.key !== result.current?.key ||
        room?.current?.started !== result.current?.started) {
      const current = result?.current;
      const canFollow = current && watching && result.code === room?.code && current.previousKey === watching.key
        && !trailer && !publishing && (observedPlayer || watching.path === location.pathname);
      follow = canFollow ? { previousId: watching.id, current, until: Date.now() + 45000 } : null;
      watching = transition = confirmedManual = null;
      adBreak = false;
      detachPlayback();
    }
    room = result;
    timeSample = observedAt;
  }

  function detachPlayback() {
    clearTimeout(writeTimer);
    queued = null;
    attach(null);
  }

  function beginChange(intent = {}) {
    if (!watching || trailer || navigating || inAdvertisement(observedPlayer)) return;
    transition = { ...transition, ...intent, at: Date.now() };
    detachPlayback();
  }

  // Only an already synchronised player may follow the salon automatically.
  // No catalogue, unrelated film, advert or newly opened tab is redirected.
  function followRoom(title) {
    if (follow && Date.now() > follow.until) follow = null;
    if (!follow || !observedPlayer || inAdvertisement(observedPlayer)) return;
    const { current, previousId } = follow;
    follow = null;
    if (matches(title)) return;
    if (current.manual) {
      observedPlayer.pause();
      setDrawerOpen(true);
      return;
    }
    const target = parseTitle(current.url);
    if (!target || (!prime && !target.watch) || previousId !== title?.id && !isSeason(title)) return;
    navigating = true;
    observedPlayer.pause();
    const url = prime ? primeTitle("/detail/" + target.id + "?autoplay=1").url : target.url;
    try { location.assign(url); } catch { navigating = false; setDrawerOpen(true); }
  }

  function confirmPlayer(title) {
    if (!room?.current || !observedPlayer || !title) return;
    transition = follow = null;
    confirmedManual = { key: room.current.key, player: observedPlayer, src: observedPlayer.currentSrc, id: title.id };
    setDrawerOpen(false);
  }

  async function shareEpisode(title, userRequested = false) {
    const player = observedPlayer;
    const current = room?.current;
    if (publishing || !player || !title || !current || inAdvertisement(player) || navigating) return;
    const manual = prime && userRequested && (matches(title) || isSeason(title) || transition && title.id === watching?.id);
    if (!manual && (current.id === title.id || !prime && !title.watch)) return;
    const epoch = association;
    const key = current.key;
    const url = prime ? primeTitle("/detail/" + title.id + "?autoplay=1").url : title.url;
    const playing = !player.paused || (!userRequested && transition?.next && room.playback.playing);
    const position = userRequested && Number.isFinite(player.currentTime) ? player.currentTime : 0;
    publishing = { key };
    detachPlayback();
    try {
      const reply = await message("episode", { code: room.code, key, started: current.started,
        url: manual ? undefined : url, title: displayTitle(), manual: Boolean(manual), playing: Boolean(playing), position });
      if (epoch !== association) return;
      accept(reply);
      if (manual && room?.current?.manual && room.current.previousKey === key && observedPlayer === player) confirmPlayer(title);
      if (room?.current?.key === key) throw new Error("Épisode inchangé. Vérifie le titre du salon.");
    } catch (error) {
      if (epoch === association) {
        if (transition) transition.failed = true;
        notify(error.message);
        setDrawerOpen(true);
      }
    } finally {
      publishing = null;
      refresh();
    }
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
    video.addEventListener("loadedmetadata", reviewPlayer, options);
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
    if (publishing || !video || video.readyState < 1 || !matchesPlayer(currentTitle()) || !room?.playback || trailer) return;
    const { code, current, playback } = room;
    if (!session) session = { ad: false, lastAlign: 0 };
    const active = session;
    if (inAdvertisement()) { active.ad = adBreak = true; return; }
    if (active.ad) {
      active.ad = false;
      active.applied = undefined;
      active.seek = null;
      active.playing = null;
      active.localSeekUntil = 0;
    }
    if (queued || writing || active.localSeekUntil > performance.now() ||
      watching && !sameMedia(watching) && !adBreak) return;
    adBreak = false;
    const duration = video.duration;
    if (Number.isFinite(duration) && duration > 0 && active.duration !== duration) {
      active.duration = duration;
      void message("info", { key: current.key, code, started: current.started, duration, title: displayTitle() }).catch(() => {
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
    watching = { key: current.key, player: video, src: video.currentSrc, id: currentTitle().id,
      path: location.pathname, duration, position: video.currentTime };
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
    queued = { ...queued, ...change, code, key: current.key, started: current.started };
    clearTimeout(writeTimer);
    writeTimer = setTimeout(flushChange, 80);
  }

  async function flushChange() {
    if (writing || !queued) return;
    const change = queued;
    queued = null;
    if (room?.code !== change.code || room.current?.key !== change.key || room.current.started !== change.started
      || !matchesPlayer(currentTitle()) || trailer || inAdvertisement() || !sameMedia(watching)) return;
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
    if (!active || active.applied === undefined || !matchesPlayer(currentTitle()) || trailer || inAdvertisement() || active.ad || !sameMedia(watching)) return;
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

  function reviewChange(title) {
    if (!watching || !observedPlayer || !title || publishing || navigating || trailer || follow) return title;
    const player = observedPlayer;
    if (inAdvertisement(player)) {
      adBreak = true;
      if (session) session.ad = true;
      return title;
    }
    if (player.readyState < 1) return title;
    const changedMedia = !sameMedia(watching);
    const changedRoute = watching.path !== location.pathname;
    const changedId = title.id !== watching.id;
    const changedLength = Number.isFinite(player.duration) && Number.isFinite(watching.duration)
      && Math.abs(player.duration - watching.duration) > 2;
    const nearEnd = watching.duration > 0 && watching.position > watching.duration - 120;
    const restarted = player.currentTime < 15 && watching.position > 30;
    if (adBreak && !transition && (!changedId || isSeason(title))) {
      if (prime && changedId) return pinPrime(primeEpisode(watching.id));
      return title;
    }
    if (!transition && (changedId || changedMedia || changedLength && restarted)) {
      beginChange({ autoplay: nearEnd && restarted });
    }
    if (!transition || transition.failed) return title;
    const { next, autoplay, link } = transition;
    // Prime sometimes keeps both the season URL and the same HTMLVideoElement.
    // Require a media change before using the clicked link or catalogue order.
    const newSource = changedMedia || changedLength && restarted;
    if (prime && newSource && (!changedId || isSeason(title)) && (link || next || autoplay)) {
      const previous = primeEpisode(watching.id);
      const following = previous?.number && primeCatalogue().filter(row => row.number === previous.number + 1);
      const inferred = link ?? (following?.length === 1 ? following[0] : null);
      if (inferred && inferred.id !== watching.id) title = pinPrime(inferred);
    }
    const exact = title.id !== watching.id && (prime
      ? !isSeason(title) && (title.number || title.autoplay && (changedRoute || confirmedPrime?.title.id === title.id))
      : title.watch);
    if (exact && (newSource || restarted || changedRoute && player.currentTime < 15)
      && (prime && !changedRoute || next || autoplay || link || !prime && changedRoute)) {
      void shareEpisode(title);
    } else if (Date.now() - transition.at > 2200 && !transition.prompted) {
      transition.prompted = true;
      setDrawerOpen(true);
    }
    return title;
  }

  function reviewPlayer() {
    if (routePath !== location.pathname) {
      trailer = false;
      routePath = location.pathname;
      confirmedPrime = null;
      detachPlayback();
      setDrawerOpen(false, true);
    }
    const onPlayerPage = !prime ? parseTitle(location.href)?.watch
      : primeTitle(location.href) || /\/(?:watch|player)(?:\/|$)/i.test(location.pathname);
    if (!onPlayerPage || trailer) {
      watching = transition = follow = confirmedManual = null;
      adBreak = false;
      clickedEpisode = null;
    }
    const nextPlayer = onPlayerPage ? findVideo() : null;
    watchDrawerPlayer(nextPlayer);
    observedPlayer = nextPlayer;
    const title = reviewChange(currentTitle());
    followRoom(title);
    attach(!publishing && matchesPlayer(title) ? observedPlayer : null);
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
      const delay = video || transition ? 450 : currentTitle() ? 1300 : 2100;
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, association !== epoch ? 0 : document.hidden ? Math.max(1300, delay) : delay);
    }
  }

  function refresh() {
    clearTimeout(pollTimer);
    void poll();
  }

  drawer.share.addEventListener("click", () => void shareEpisode(currentTitle(), true));
  drawer.confirm.addEventListener("click", () => {
    if (publishing || inAdvertisement(observedPlayer)) return;
    confirmPlayer(currentTitle());
    watching = null;
    refresh();
  });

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
    const nextSelector = ".atvwebplayersdk-nexttitle-button, #atvwebplayersdk-next-episode-button, .atvwebplayersdk-nextupcard-button, #atvwebplayersdk-next-up-button, [data-uia='next-episode-seamless-button'], [data-testid='next-episode']";
    const action = event.target.closest("button, a, [role='button'], " + nextSelector);
    if (!action) return;
    const label = action.getAttribute("aria-label") || action.getAttribute("title") || action.textContent || "";
    const href = action.closest("a[href]")?.href;
    const target = href && parseTitle(href);
    const next = action.matches?.(nextSelector) || /(?:[eé]pisode\s+suivant|next\s+episode|play\s+next|prochain\s+[eé]pisode)/i.test(label);
    const row = prime && (target?.autoplay || /play|watch|resume|regarder|lecture|reprendre|lancer/i.test(label))
      && action.closest("[data-testid='episode-list-item']");
    const key = row && row.querySelector("input[id^='selector-amzn1.dv.gti.']")?.id?.slice("selector-".length);
    const link = prime && key ? primeEpisode(key) : target && (target.watch || target.autoplay || next) ? target : null;
    if (/\btrailer\b|bande[- ]annonce/i.test(label)) {
      trailer = true;
      watching = transition = confirmedPrime = null;
      detachPlayback();
    } else if (next || link && (row || action.closest(playerSelector) || !watching && prime && link.autoplay)) {
      trailer = false;
      if (watching && (!link || link.id !== watching.id)) beginChange({ next: Boolean(next), link });
      if (prime && link) {
        rememberTitle(link);
        if (!watching) clickedEpisode = { title: link, at: Date.now(), player: observedPlayer, src: observedPlayer?.currentSrc };
      }
    } else if (href && !action.closest(playerSelector)) {
      watching = transition = follow = null;
      detachPlayback();
    } else if (/(?:play|watch|resume|regarder|lecture|reprendre)/i.test(label) && !action.closest(playerSelector)) {
      trailer = false;
    }
    refresh();
  }, true);
  window.addEventListener("popstate", refresh);
  document.addEventListener("visibilitychange", refresh);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["projection-room"]) return;
    association++;
    clickedEpisode = null;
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
