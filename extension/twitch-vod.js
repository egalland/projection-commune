(() => {
  const salonOrigin = "https://projection-commune.emmanuel-galland117.chatgpt.site";
  const parameters = new URLSearchParams(location.search);
  const id = /^v([1-9]\d{0,19})$/i.exec(parameters.get("video") || "")?.[1];
  const rates = new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  if (!id || location.pathname !== "/" || parameters.has("channel") || window.parent === window ||
    !parameters.getAll("parent").includes(new URL(salonOrigin).hostname)) return;

  function currentVideo() {
    return [...document.querySelectorAll("video")]
      .filter((video) => video.readyState >= 1 && video.getClientRects().length && !video.closest("[hidden]"))
      .sort((a, b) => Number(a.paused) - Number(b.paused) ||
        b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  }

  window.addEventListener("message", (event) => {
    if (event.origin !== salonOrigin || event.source !== window.parent) return;
    const message = event.data;
    if (message?.type !== "projection-twitch-vod" || message.id !== id ||
      (message.action !== "state" && message.action !== "rate")) return;
    const video = currentVideo();
    if (!video) return;
    if (document.querySelector('[data-a-target="video-ad-label"], [data-a-target="video-ad-countdown"]')?.getClientRects().length) return;
    if (message.action === "rate") {
      if (!rates.has(message.rate)) return;
      try { video.playbackRate = message.rate; } catch { /* Report the rate the player kept. */ }
    }
    const rate = video.playbackRate;
    if (!rates.has(rate)) return;
    const position = video.currentTime;
    const sampledAt = Date.now();
    const ready = video.readyState;
    const sample = Number.isFinite(position) && position >= 0 && Number.isInteger(ready) && ready >= 1 && ready <= 4
      ? { position, sampledAt, playing: !video.paused && !video.ended, seeking: video.seeking, ready }
      : {};
    window.parent.postMessage({ type: "projection-twitch-vod-state", id, rate, ...sample }, salonOrigin);
  });
})();
