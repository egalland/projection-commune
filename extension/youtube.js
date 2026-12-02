(() => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "projection-extension-add";
  button.textContent = "+ Projection commune";
  button.title = "Ajouter cette vidéo à la playlist du salon";
  let busy = false;
  let frame = 0;
  let toastTimer;
  let mountedVideo = null;

  function currentVideo() {
    const [, type, segment] = location.pathname.split("/");
    const candidate = type === "watch" ? new URLSearchParams(location.search).get("v")
      : ["shorts", "live"].includes(type) ? segment : null;
    return /^[A-Za-z0-9_-]{11}$/.test(candidate ?? "") ? candidate : null;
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

  button.addEventListener("click", async (event) => {
    event.stopPropagation();
    const video = currentVideo();
    if (!video || busy) return;
    busy = true;
    button.disabled = true;
    button.textContent = "Ajout…";
    try {
      const reply = await chrome.runtime.sendMessage({ action: "add-from-youtube", video });
      if (!reply?.ok) throw new Error(reply?.error || "Impossible de joindre Projection commune.");
      notify(`Vidéo dans la playlist de « ${reply.room.title} ».`);
    } catch (error) {
      notify(error.message || "Impossible d’ajouter cette vidéo.", true);
    } finally {
      busy = false;
      button.disabled = false;
      button.textContent = "+ Projection commune";
    }
  });

  function mount() {
    frame = 0;
    mountedVideo = currentVideo();
    if (!mountedVideo) {
      button.remove();
      return;
    }
    const actions = document.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata #actions #top-level-buttons-computed")
      ?? document.querySelector("ytd-watch-flexy:not([hidden]) ytd-watch-metadata #actions");
    const parent = actions ?? document.body;
    button.classList.toggle("projection-extension-floating", !actions);
    if (button.parentElement !== parent) parent.append(button);
  }

  function scheduleMount() {
    if (!frame) frame = requestAnimationFrame(mount);
  }

  window.addEventListener("popstate", scheduleMount);
  document.addEventListener("yt-navigate-finish", scheduleMount);
  new MutationObserver(() => {
    if (currentVideo() !== mountedVideo || (mountedVideo && (!button.isConnected || button.parentElement === document.body))) {
      scheduleMount();
    }
  }).observe(document.body, { childList: true, subtree: true });
  scheduleMount();
})();
