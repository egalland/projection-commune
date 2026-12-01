"use client";

import {
  ArrowUpToLine, AudioLines, Check, ChevronRight, Clapperboard, Clock3, Copy, Crown, ExternalLink, Film,
  Headphones, Link2, ListMusic, LockKeyhole, LogIn, LogOut, MessageCircle, Pause, Play, Plus,
  RotateCw, Send, Settings2, SkipForward, ThumbsUp, Trash2, Users, X, TvMinimalPlay,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { playbackRateLabel, playlistLink, positionAt, reactions, timecode, videoLink, type Clip, type Snapshot } from "@/lib/projection";
import { Player, PlaylistPreview, type PlayerHandle, type PlayerReading } from "./player";
import { RoomEffectButton, RoomSignalSettings, RoomSurface, RoomVideoEffectTarget } from "./room-surface";
import type { ActiveRoom } from "@/lib/room-signals";

const example = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
const savedNameKey = "projection-name";
const codePattern = /^[a-f0-9]{12}$/;
type SettingsSection = "room" | "history" | "reactions";
type DialogName = "create" | "join" | "invite" | "playlist" | "rooms" | "settings";

function getToken() {
  const existing = sessionStorage.getItem("projection-session");
  if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
  const token = crypto.randomUUID().replace(/-/g, "");
  sessionStorage.setItem("projection-session", token);
  return token;
}

class RoomError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request(code: string, input?: Record<string, unknown>, keepalive = false) {
  const start = Date.now();
  const response = await fetch(`/api/rooms${code ? `/${code}` : ""}`, {
    method: input ? "POST" : "GET",
    headers: { "X-Projection-Session": getToken(), ...(input ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
    keepalive,
    body: input ? JSON.stringify(input) : undefined,
  });
  const result: unknown = await response.json().catch(() => ({}));
  const detail = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "";
  if (!response.ok) throw new RoomError(response.status, detail || "La connexion au salon a échoué.");
  const snapshot = result as Snapshot;
  const end = Date.now();
  return { snapshot, offset: snapshot.now - (start + end) / 2, roundTrip: end - start };
}

function Thumb({ clip }: { clip: Clip }) {
  return <div className="thumb"><Play size={18}/><img alt="" src={`https://i.ytimg.com/vi/${clip.id}/mqdefault.jpg`} loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }}/></div>;
}

export default function Page() {
  const [room, setRoom] = useState<Snapshot | null>(null);
  const live = useRef<Snapshot | null>(null);
  const activeCode = useRef("");
  const offset = useRef(0);
  const timing = useRef({ latency: Infinity, at: 0 });
  const [online, setOnline] = useState(true);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [pendingCode, setPendingCode] = useState("");
  const [name, setName] = useState("");
  const [roomTitle, setRoomTitle] = useState("");
  const [url, setUrl] = useState("");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("room");
  const [chat, setChat] = useState("");
  const [mark, setMark] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [playerError, setPlayerError] = useState("");
  const [reading, setReading] = useState<PlayerReading | null>(null);
  const duration = reading?.duration ?? 0;
  const [clock, setClock] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubRef = useRef<number | null>(null);
  const scrubbing = useRef(false);
  const keyboardSeek = useRef<number>(0);
  const [playlist, setPlaylist] = useState("");
  const [playlistURL, setPlaylistURL] = useState("");
  const [playlistIds, setPlaylistIds] = useState<string[] | null>(null);
  const [directory, setDirectory] = useState<ActiveRoom[] | null>(null);
  const [listNewRoom, setListNewRoom] = useState(true);
  const queuedPlayback = useRef(Promise.resolve(true));
  const [copied, setCopied] = useState(false);
  const player = useRef<PlayerHandle>(null);

  const modal = useRef<HTMLDialogElement>(null);
  const chatList = useRef<HTMLDivElement>(null);
  const chatFollows = useRef(true);
  const sessionAction = useRef(false);
  const ended = useRef("");
  const joinNotice = useRef(false);

  const state = room?.state;
  const current = state?.current;
  const queue = state?.queue ?? [];
  const history = state?.history ?? [];
  const messages = state?.messages ?? [];
  const canControl = room?.canControl ?? false;
  const playing = state?.playback.playing ?? false;
  const shareUrl = room && typeof window !== "undefined" ? `${location.origin}/?salon=${room.code}` : "";

  function accept(result: Awaited<ReturnType<typeof request>>) {
    const next = result.snapshot;
    if (activeCode.current !== next.code) return;
    if (live.current && (next.version < live.current.version || (next.version === live.current.version && next.now < live.current.now))) return;
    const now = Date.now();
    if (result.roundTrip <= timing.current.latency + 15 || now - timing.current.at > 12000) {
      timing.current = { latency: result.roundTrip, at: now };
      offset.current = result.offset;
    }
    live.current = next;
    setRoom(next);
    setOnline(true);
  }

  function enter(result: Awaited<ReturnType<typeof request>>) {
    const code = result.snapshot.code;
    const previous = activeCode.current;
    activeCode.current = code;
    if (previous && previous !== code) void request(previous, { action: "leave" }, true).catch(() => {});
    live.current = null;
    timing.current = { latency: Infinity, at: 0 };
    window.history.replaceState(null, "", `/?salon=${code}`);
    setPendingCode(code);
    accept(result);
    setDialog(null);
  }

  useEffect(() => {
    setName(localStorage.getItem(savedNameKey) || "");
    const params = new URLSearchParams(location.search);
    const code = params.get("salon") || "";
    if (!codePattern.test(code)) return;
    setPendingCode(code);
    const bestName = localStorage.getItem(savedNameKey);
    if (!bestName) {
      setDialog("join");
      return;
    }
    let active = true;
    request(code).then((result) => {
      if (active) enter(result);
    }).catch(() => {
      if (active) setDialog("join");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const element = modal.current;
    if (!element) return;
    const needsModal = dialog !== "settings";
    if (element.open && (!dialog || element.matches(":modal") !== needsModal)) element.close();
    if (dialog && !element.open) {
      if (needsModal) element.showModal();
      else element.show();
    }
  }, [dialog]);

  useEffect(() => {
    if (!room?.code) return;
    const code = room.code;
    let active = true;
    let fetching = false;
    let heartbeat = 0;
    function tick() {
      if (fetching || !active) return;
      fetching = true;
      const presence = !document.hidden && Date.now() - heartbeat > 7500;
      request(code, presence ? { action: "presence" } : undefined).then((result) => {
        if (!active) return;
        if (presence) heartbeat = Date.now();
        accept(result);
      }).catch(() => {
        if (active) setOnline(false);
      }).finally(() => { fetching = false; });
    }
    tick();
    let timer: number;
    function schedule() {
      window.clearInterval(timer);
      if (!document.hidden) tick();
      timer = window.setInterval(tick, document.hidden ? 2100 : 650);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [room?.code]);

  useEffect(() => {
    setReading(null);
    setBlocked(false);
    setPlayerError("");
    setScrub(null);
    scrubRef.current = null;
    scrubbing.current = false;
    window.clearTimeout(keyboardSeek.current);
    ended.current = "";
  }, [current?.key]);

  useEffect(() => {
    function tick() {
      const playback = live.current?.state.playback;
      if (playback) setClock(positionAt(playback, Date.now() + offset.current));
    }
    tick();
    const timer = window.setInterval(tick, 300);
    return () => window.clearInterval(timer);
  }, [state?.playback]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3800);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    chatFollows.current = true;
  }, [room?.code]);

  useEffect(() => {
    const list = chatList.current;
    if (list && chatFollows.current) list.scrollTop = list.scrollHeight;
  }, [messages.at(-1)?.id, room?.code]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 2300);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  useEffect(() => {
    if (dialog !== "rooms") return;
    let active = true;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/rooms", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const data: ActiveRoom[] = await response.json();
        if (active) {
          setDirectory(data);
          setDialogError("");
        }
      } catch {
        if (active) setDialogError("La liste des salons est momentanément indisponible.");
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 8000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [dialog]);

  function openDialog(next: DialogName) {
    setDialogError("");
    if (next === "rooms") setDirectory(null);
    if (next === "settings") setSettingsSection("room");
    if (next === "playlist") {
      setPlaylistURL(playlistLink(url) ? url : "");
      setPlaylist("");
      setPlaylistIds(null);
    }
    setDialog(next);
  }

  async function submitRoom(event: FormEvent) {
    event.preventDefault();
    if (sessionAction.current) return;
    if (dialog === "join" && !codePattern.test(pendingCode)) {
      setDialogError("Entre un code de 12 caractères ou un lien d’invitation.");
      return;
    }
    sessionAction.current = true;
    setBusy(true);
    setDialogError("");
    let entered = false;
    try {
      const result = dialog === "create"
        ? await request("", { title: roomTitle, name, listed: listNewRoom })
        : await request(pendingCode, { action: "join", name });
      localStorage.setItem(savedNameKey, name.trim());
      enter(result);
      entered = true;
      if (playlistLink(url) && joinNotice.current) openDialog("playlist");
      else if (videoLink(url) && joinNotice.current) {
        const added = await request(result.snapshot.code, { action: "add", url });
        accept(added);
        setUrl("");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Le salon est indisponible.";
      if (entered) setNotice(message);
      else setDialogError(message);
    } finally {
      joinNotice.current = false;
      setBusy(false);
      sessionAction.current = false;
    }
  }

  async function send(input: Record<string, unknown>) {
    const code = activeCode.current;
    if (!code) return false;
    try {
      accept(await request(code, input));
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "L’action a échoué.");
      return false;
    }
  }

  async function addVideo(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    if (playlistLink(url)) {
      if (!room) {
        joinNotice.current = true;
        openDialog("create");
      } else openDialog("playlist");
      return;
    }
    if (!videoLink(url)) {
      setNotice("Colle un lien vers une vidéo YouTube.");
      return;
    }
    if (!room) {
      joinNotice.current = true;
      openDialog("create");
      return;
    }
    setAdding(true);
    if (await send({ action: "add", url })) {
      setUrl("");
    }
    setAdding(false);
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!chat.trim() || sending) return;
    setSending(true);
    if (await send({ action: "message", body: chat, mark })) {
      setChat("");
      setMark(false);
    }
    setSending(false);
  }

  function sendPlayback(input: Record<string, unknown>, code: string) {
    queuedPlayback.current = queuedPlayback.current.then(() =>
      activeCode.current === code ? send(input) : false,
    );
  }

  function updatePlayback(position?: number, playing?: boolean) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    if (!currentRoom?.canControl || !clip) return;
    player.current?.command({ position, playing });
    sendPlayback({ action: "playback", key: clip.key, position, playing }, currentRoom.code);
  }

  function nativePlayback(input: { position: number; playing?: boolean }, base: number) {
    const currentRoom = live.current;
    if (!currentRoom?.canControl || !currentRoom.state.current) return;
    sendPlayback({ action: "playback", key: currentRoom.state.current.key, base, ...input }, currentRoom.code);
  }

  function changeRate(rate: number, base?: number) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    if (!currentRoom?.canControl || !clip || !currentRoom.state.rates.includes(rate)) return;
    if (base === undefined) player.current?.command({ rate });
    sendPlayback({ action: "rate", key: clip.key, rate, base }, currentRoom.code);
  }

  function commitSeek(position: number) {
    window.clearTimeout(keyboardSeek.current);
    updatePlayback(position);
    setScrub(null);
    scrubRef.current = null;
  }

  async function importPlaylist() {
    if (!playlistIds?.length || busy) return;
    const count = Math.min(playlistIds.length, 50 - queue.length + Number(!current && canControl));
    if (!count) {
      setDialogError("La file contient déjà 50 vidéos.");
      return;
    }
    setBusy(true);
    setDialogError("");
    const ok = await send({ action: "playlist", ids: playlistIds.slice(0, count) });
    setBusy(false);
    if (ok) {
      setDialog(null);
      if (playlistLink(url)) setUrl("");
      setNotice(count === 1 ? "1 vidéo importée" : `${count} vidéos importées`);
    } else setDialogError("Impossible d’ajouter la playlist. Réessaie.");
  }

  function onEnded(length: number) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    const playback = currentRoom?.state.playback;
    if (!currentRoom?.canControl || !clip || !playback?.playing) return;
    const signature = `${clip.key}-${playback.changed}`;
    if (ended.current === signature) return;
    ended.current = signature;
    void send({ action: "end", key: clip.key, changed: playback.changed, duration: length }).then((ok) => { if (!ok) ended.current = ""; });
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
    } catch {
      const input = modal.current?.querySelector<HTMLInputElement>("#share-url");
      input?.focus();
      input?.select();
      setNotice("Sélectionne le lien pour le copier.");
    }
  }

  function leave() {
    const code = activeCode.current;
    activeCode.current = "";
    live.current = null;
    setRoom(null);
    setPendingCode("");
    setDialog(null);
    window.history.replaceState(null, "", "/");
    if (code) void request(code, { action: "leave" }, true).catch(() => {});
  }

  function adjustClock(by: number) {
    updatePlayback(Math.min(duration || 43200, Math.max(0, clock + by)));
  }

  const shownClock = Math.min(duration || 43200, scrub ?? clock);

  return (
    <RoomSurface key={room?.code || "home"} code={room?.code} modalOpen={Boolean(dialog)} getToken={getToken} onError={setNotice}>
      <header className="topbar" data-signal-zone="header">
        <div className="nav shell">
          <a className="brand" href="/" onClick={(event) => { if (room) { event.preventDefault(); setNotice("Utilise Quitter pour revenir à l’accueil."); } }}>
            <span className="brand-glyph"><Play size={20} fill="currentColor"/></span><span>Projection<span className="brand-accent">.</span><small>commune</small></span>
          </a>
          <div className="nav-actions">
            <button type="button" className="button secondary rooms-nav" onClick={() => openDialog("rooms")}><Users size={17}/> Salons</button>
            <button type="button" className="button secondary settings-button" aria-label="Réglages" title="Réglages"
              aria-expanded={dialog === "settings"} onClick={() => dialog === "settings" ? setDialog(null) : openDialog("settings")}><Settings2 size={18}/><span>Réglages</span></button>
            {room ? <>
              <span className="connection"><i className={online ? "online" : "offline"}/>{online ? "En ligne" : "Reconnexion…"}</span>
              <button type="button" className="button secondary quit" onClick={leave}><LogOut size={17}/><span>Quitter</span></button>
              <button type="button" className="button primary" onClick={() => openDialog("invite")}><Link2 size={17}/> Inviter</button>
            </> : <>
              <button type="button" className="button secondary join-top" onClick={() => { joinNotice.current = false; openDialog("join"); }}><LogIn size={17}/> Rejoindre</button>
              <button type="button" className="button primary" onClick={() => { joinNotice.current = false; openDialog("create"); }}><Plus size={18}/> Créer un salon</button>
            </>}
          </div>
        </div>
      </header>

      <main className="room-view">
        <section className="room-heading" data-signal-zone="heading">
          <div>
            <h1>{state?.title ?? "On lance quoi ?"}</h1>
            {room && <p className="people"><Users size={17}/> {room.people.length} {room.people.length === 1 ? "personne" : "personnes"} <span className="divider">·</span> {room.people.map((person, index) => <span className="person" key={index}>{person.host && <Crown size={13} aria-label="Hôte"/>}{person.name}{person.me ? " (toi)" : ""}</span>)}</p>}
          </div>
          <div className="heading-actions">
            {room && <RoomEffectButton/>}
            <span className="source-tag"><TvMinimalPlay size={20}/> YouTube</span>
          </div>
        </section>

        <div className="layout">
          <div className="main-column">
            <section className="player-card" aria-label="Lecteur du salon">
              <div className="stage-slot"><div className="stage" data-signal-zone="stage">
                {current ? <>
                  <Player ref={player} clip={current} playback={state!.playback} offset={offset.current} canControl={canControl}
                    onReading={setReading} onEnded={onEnded} onBlocked={setBlocked} onError={setPlayerError}
                    onNativePlayback={nativePlayback} onNativeRate={changeRate}
                    onVideoInfo={(key, rates, title) => { void send({ action: "video-info", key, rates, title, ratesReady: true }); }}/>
                  {blocked && playing && !playerError && <button className="button primary enable" onClick={() => player.current?.command({ playing: true })}><Play size={18}/> Activer le lecteur</button>}
                  {playerError && <div className="player-error" role="status"><Film size={26}/><b>Lecture intégrée indisponible</b><span>{playerError}</span><a href={`https://www.youtube.com/watch?v=${current.id}`} target="_blank" rel="noreferrer">Ouvrir sur YouTube <ExternalLink size={15}/></a></div>}
                </> : <div className="empty-stage">
                  <div className="stage-grid" aria-hidden="true"/>
                  <div className="rings" aria-hidden="true"><div/><div/><div/><div/></div>
                  <span className="stage-corner"><i/> {room ? "En attente" : "Prêt à projeter"}</span>
                  <div className="stage-content">
                    <div className="stage-icon" aria-hidden="true"><Play size={38} fill="currentColor"/></div>
                    <strong>{room ? "À toi de lancer la séance" : "Le même écran. Où que tu sois."}</strong>
                    <span>{room ? "Ajoute une vidéo YouTube pour commencer." : "Crée un salon et invite tes amis."}</span>
                  </div>
                </div>}
                {current && <RoomVideoEffectTarget/>}
              </div></div>

              <div className="player-tools" data-signal-zone="player">
                <button className="icon-btn play-control" type="button" title={playing ? "Mettre en pause" : "Lancer la lecture"} aria-label={playing ? "Mettre en pause" : "Lancer la lecture"} disabled={!current || !canControl || Boolean(playerError)} onClick={() => updatePlayback(playing ? undefined : (duration && clock >= duration - 0.6 ? 0 : undefined), !playing)}>{playing ? <Pause size={21} fill="currentColor"/> : <Play size={20} fill="currentColor"/>}</button>
                <button className="icon-btn skip-ten" type="button" title="Reculer de 10 secondes" aria-label="Reculer de 10 secondes" disabled={!current || !canControl} onClick={() => adjustClock(-10)}><RotateCw size={17}/> <small>10</small></button>
                <button className="icon-btn next-control" type="button" title="Vidéo suivante" aria-label="Vidéo suivante" disabled={!queue.length || !canControl} onClick={() => void send({ action: "next", key: current?.key })}><SkipForward size={20}/></button>
                <div className="timeline">
                  <span>{timecode(shownClock)}</span>
                  <input aria-label="Position de lecture" aria-valuetext={timecode(shownClock)} type="range" min="0" max={duration || 1} step=".1" value={shownClock} disabled={!current || !duration || !canControl}
                    style={{ "--progress": `${duration ? shownClock / duration * 100 : 0}%` } as React.CSSProperties}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      scrubRef.current = value;
                      setScrub(value);
                      if (!scrubbing.current) {
                        window.clearTimeout(keyboardSeek.current);
                        keyboardSeek.current = window.setTimeout(() => commitSeek(value), 180);
                      }
                    }}
                    onPointerDown={(event) => { scrubbing.current = true; event.currentTarget.setPointerCapture(event.pointerId); }}
                    onPointerUp={(event) => {
                      scrubbing.current = false;
                      if (scrubRef.current !== null) commitSeek(Number(event.currentTarget.value));
                    }}
                    onPointerCancel={() => { scrubbing.current = false; scrubRef.current = null; setScrub(null); }}
                    onBlur={() => { if (scrubRef.current !== null && !scrubbing.current) commitSeek(scrubRef.current); }}/>
                  <span>{timecode(duration)}</span>
                </div>
                <button className="icon-btn sync-button" type="button" title={reading ? `Resynchroniser · lecteur ${reading.time.toFixed(2)} s · écart ${reading.drift.toFixed(2)} s · vitesse ${playbackRateLabel(reading.rate)}` : "Resynchroniser"} aria-label="Resynchroniser mon lecteur" disabled={!current || Boolean(playerError)} onClick={() => {
                  const active = live.current?.state.playback;
                  if (active) player.current?.command({ position: positionAt(active, Date.now() + offset.current), playing: active.playing, rate: active.rate });
                }}><RotateCw size={17}/></button>
              </div>
              {current && <div className="player-details" data-signal-zone="details">
                <label className="rate-control"><span>Vitesse du salon</span>
                  <select aria-label="Vitesse du salon" value={state?.playback.rate || 1} disabled={!canControl || Boolean(playerError) || !state?.rates || state.rates.length < 2}
                    onChange={(event) => changeRate(Number(event.target.value))}>
                    {(state?.rates ?? [1]).map((rate) => <option key={rate} value={rate}>{playbackRateLabel(rate)}</option>)}
                  </select>
                </label>
                <RoomEffectButton video/>
                {reading && <span className="sync-status" data-player-time={reading.time.toFixed(3)} data-player-rate={reading.rate} data-player-mode={reading.mode} data-player-offset={reading.drift.toFixed(3)}
                  title={`Temps réel du lecteur ${reading.time.toFixed(2)} s. Écart ${reading.drift.toFixed(2)} s.`}>
                  {!online ? "Reconnexion…" : reading.mode === 3 ? "Chargement…" : blocked && playing ? "Lecteur à activer" : Math.abs(reading.drift) < 0.8 ? "Synchronisé" : "Synchronisation…"}
                </span>}
              </div>}
            </section>

            <form data-signal-zone="video" className="add-video" onSubmit={addVideo}>
              <label className="sr-only" htmlFor="video-url">Lien YouTube</label>
              <div className="add-row">
                <input id="video-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Lien YouTube" maxLength={1024} required/>
                <button type="submit" className="button primary" disabled={adding}><Plus size={18}/> {adding ? "Ajout…" : "Ajouter"}</button>
                {room ? <button type="button" className="button secondary link-action" title="Importer une playlist" aria-label="Importer une playlist" onClick={() => openDialog("playlist")}><ListMusic size={17}/> <span>Playlist</span></button>
                  : <button type="button" className="button secondary link-action" title="Essayer une vidéo d’exemple" aria-label="Essayer une vidéo d’exemple" onClick={() => { setUrl(example); document.getElementById("video-url")?.focus(); }}><ChevronRight size={17}/> <span>Exemple</span></button>}
              </div>
            </form>
          </div>

          <aside className="side" aria-label="Discussion et playlist">
            <section className="panel-card chat-card" data-signal-zone="chat" aria-labelledby="discussion-heading">
              <header className="rail-heading">
                <div><MessageCircle size={18}/><h2 id="discussion-heading">Discussion</h2></div>
                {room && <span className="rail-status">{room.people.length} en ligne</span>}
              </header>
              <div className="panel-content">
                {messages.length ? <div ref={chatList} className="message-list" role="log" aria-label="Messages du salon"
                  onScroll={(event) => {
                    const list = event.currentTarget;
                    chatFollows.current = list.scrollHeight - list.clientHeight - list.scrollTop < 36;
                  }}>
                  {messages.map((entry) => <div className="message" key={entry.id}>
                    <span className="avatar">{entry.author.slice(0, 1).toUpperCase()}</span>
                    <div><b>{entry.author}</b><p>{entry.body}</p>
                      {entry.mark && <button type="button" className="timestamp" disabled={!canControl || current?.key !== entry.mark.key}
                        onClick={() => updatePlayback(entry.mark?.position)}><Clock3 size={13}/> {timecode(entry.mark.position)}</button>}
                    </div>
                  </div>)}
                </div> : <div className="panel-empty"><div className="empty-icon"><MessageCircle size={25}/></div><b>Aucun message pour le moment</b></div>}
                {room ? <form className="message-form" onSubmit={sendMessage}>
                  <div>
                    <input aria-label="Message" value={chat} onChange={(event) => setChat(event.target.value)} placeholder="Écris un message…" maxLength={400} required/>
                    {current && <button type="button" className="icon-btn mark-button" aria-pressed={mark} title="Joindre la position de la vidéo" aria-label="Joindre la position de la vidéo" onClick={() => setMark(!mark)}><Clock3 size={17}/></button>}
                    <button type="submit" className="button primary" disabled={sending || !chat.trim()} title="Envoyer" aria-label="Envoyer"><Send size={17}/></button>
                  </div>
                </form> : <button className="button secondary panel-call" onClick={() => openDialog("create")}><Plus size={18}/> Créer un salon</button>}
              </div>
            </section>
            <section className="panel-card playlist-card" data-signal-zone="queue" aria-labelledby="playlist-heading">
              <header className="rail-heading">
                <div><ListMusic size={19}/><h2 id="playlist-heading">Playlist</h2><span className="rail-count">{queue.length}</span></div>
                <button type="button" className="icon-btn" title="Ajouter une vidéo" aria-label="Ajouter une vidéo"
                  onClick={() => document.getElementById("video-url")?.focus()}><Plus size={19}/></button>
              </header>
              <div className="panel-content">
                {queue.length ? <ol className="clip-list">{queue.map((clip, index) => <li className="queue-clip" key={clip.key}>
                  <Thumb clip={clip}/><div className="clip-copy"><b>{clip.title}</b><small>{clip.by}</small></div>
                  <div className="clip-actions">
                    <button className="icon-btn" aria-pressed={room?.voted.includes(clip.key)} title="Voter pour cette vidéo" onClick={() => void send({ action: "vote", key: clip.key })}><ThumbsUp size={15}/><span>{clip.votes.length}</span></button>
                    {canControl && <><button className="icon-btn" title="Lire maintenant" aria-label="Lire maintenant" onClick={() => void send({ action: "take", key: clip.key })}><Play size={15}/></button><button className="icon-btn" title="Placer en tête" aria-label="Placer en tête" disabled={index === 0} onClick={() => void send({ action: "move", key: clip.key })}><ArrowUpToLine size={15}/></button><button className="icon-btn" title="Retirer de la file" aria-label="Retirer de la file" onClick={() => void send({ action: "remove", key: clip.key })}><Trash2 size={15}/></button></>}
                  </div>
                </li>)}</ol> : <div className="panel-empty"><div className="empty-icon"><ListMusic size={25}/></div><b>Aucune vidéo en attente</b></div>}
              </div>
            </section>
          </aside>
        </div>
      </main>

      {notice && <div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Fermer" onClick={() => setNotice("")}><X size={17}/></button></div>}

      <dialog ref={modal} aria-labelledby="dialog-heading"
        className={dialog === "playlist" ? "dialog playlist-dialog" : dialog === "settings" ? "dialog settings-dialog" : "dialog"}
        onCancel={(event) => { if (busy) event.preventDefault(); else { setDialog(null); joinNotice.current = false; } }}
        onKeyDown={(event) => { if (dialog === "settings" && event.key === "Escape" && !event.defaultPrevented) setDialog(null); }}
        onClick={(event) => { if (event.target === event.currentTarget && !busy && dialog !== "settings") { setDialog(null); joinNotice.current = false; } }}>
        {dialog && <div className="dialog-inner">
          <button type="button" className="icon-btn close-dialog" aria-label="Fermer" disabled={busy} onClick={() => { setDialog(null); joinNotice.current = false; }}><X size={20}/></button>
          <div className="empty-icon">{dialog === "invite" ? <Link2 size={24}/> : dialog === "join" ? <LogIn size={24}/> : dialog === "playlist" ? <ListMusic size={24}/> : dialog === "rooms" ? <Users size={24}/> : dialog === "settings" ? <Settings2 size={24}/> : <Clapperboard size={24}/>}</div>
          <h2 id="dialog-heading">{dialog === "invite" ? "Inviter au salon" : dialog === "join" ? "Rejoindre un salon" : dialog === "playlist" ? "Importer une playlist" : dialog === "rooms" ? "Salons actifs" : dialog === "settings" ? "Réglages" : "Créer un salon"}</h2>
          {dialog === "invite" ? <>
            <p>Partage ce lien avec les personnes qui ont accès au site.</p>
            <label htmlFor="share-url">Lien d’invitation</label>
            <div className="add-row"><input id="share-url" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()}/><button type="button" className="button primary" onClick={copyInvite}>{copied ? <Check size={18}/> : <Copy size={18}/>} {copied ? "Copié" : "Copier"}</button></div>
            <p className="invite-code">Code du salon <b>{room?.code}</b></p>
          </> : dialog === "rooms" ? <>
            {!directory && !dialogError && <p role="status">Chargement des salons…</p>}
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            {directory?.length === 0 && <p>Aucun salon actif dans la liste.</p>}
            {directory && directory.length > 0 && <ul className="directory-list">
              {directory.map((entry) => <li key={entry.code}>
                <div><b>{entry.title}</b><small>{entry.viewers === 0 ? "Personne en ligne" : `${entry.viewers} en ligne`}</small></div>
                <button className="button secondary" type="button" disabled={entry.code === room?.code}
                  aria-label={`Rejoindre ${entry.title}`} onClick={() => { setPendingCode(entry.code); openDialog("join"); }}>
                  {entry.code === room?.code ? "Ton salon" : "Rejoindre"}</button>
              </li>)}
            </ul>}
            <button className="button secondary directory-invite" type="button" onClick={() => { setPendingCode(""); openDialog("join"); }}><Link2 size={16}/> Rejoindre par invitation</button>
          </> : dialog === "playlist" ? <>
            <form onSubmit={(event) => {
              event.preventDefault();
              const id = playlistLink(playlistURL);
              setDialogError(id ? "" : "Colle un lien vers une playlist YouTube.");
              if (id && id !== playlist) { setPlaylistIds(null); setPlaylist(id); }
            }}>
              <label>Lien de la playlist<div className="add-row"><input required value={playlistURL}
                onChange={(event) => { setPlaylistURL(event.target.value); setPlaylist(""); setPlaylistIds(null); setDialogError(""); }}
                placeholder="Colle le lien de la playlist" maxLength={1024}/><button type="submit" className="button secondary">Charger</button></div></label>
            </form>
            {playlist && <PlaylistPreview key={playlist} id={playlist} onLoad={setPlaylistIds} onError={setDialogError}/>}
            {playlist && !playlistIds && !dialogError && <p role="status">Lecture de la playlist…</p>}
            {playlistIds && <p role="status">{playlistIds.length} {playlistIds.length === 1 ? "vidéo trouvée" : "vidéos trouvées"}. {Math.min(playlistIds.length, 50 - queue.length + Number(!current && canControl))} peuvent être ajoutées.</p>}
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            <button type="button" className="button primary" disabled={!playlistIds?.length || busy} onClick={() => void importPlaylist()}>{busy ? "Import…" : "Ajouter à la file"}</button>
          </> : dialog === "settings" ? <>
            <div className="tabs settings-tabs" aria-label="Sections des réglages">
              <button type="button" aria-pressed={settingsSection === "room"} onClick={() => setSettingsSection("room")}>Salon</button>
              <button type="button" aria-pressed={settingsSection === "history"} onClick={() => setSettingsSection("history")}>Historique</button>
              {room && <button type="button" aria-pressed={settingsSection === "reactions"} onClick={() => setSettingsSection("reactions")}>Réactions</button>}
            </div>
              {settingsSection === "room" && <div className="settings-section settings-panel">
                <div className="settings-card" data-signal-zone="settings">
                  <div className="settings-icon">{room ? <LockKeyhole size={21}/> : <Headphones size={22}/>}</div>
                  <div>
                    <b>{room ? "Commandes du salon" : "Une séance à plusieurs"}</b>
                    {room?.host ? <label className="setting-select"><span className="sr-only">Qui peut contrôler la lecture</span><select value={state?.control} onChange={(event) => void send({ action: "control", control: event.target.value })}><option value="all">Tout le monde peut piloter</option><option value="host">L’hôte pilote la lecture</option></select></label>
                      : <p>{room ? (state?.control === "host" ? "L’hôte pilote la lecture." : "Tout le monde peut piloter.") : "Invite tes amis avec le lien du salon."}</p>}
                    {room?.host && <label className="listing-choice"><input type="checkbox" checked={room.listed}
                      onChange={(event) => void send({ action: "listing", listed: event.target.checked })}/> Visible dans la liste des salons</label>}
                  </div>
                </div>
                {room && <RoomSignalSettings/>}
                {room && <div className="panel-participants people" aria-label="Participants">
                  <Users size={17} aria-hidden="true"/>
                  {room.people.map((person, index) => <span className="person" key={index}>{person.host && <Crown size={13} aria-label="Hôte"/>}{person.name}{person.me ? " (toi)" : ""}</span>)}
                </div>}
              </div>}
              {settingsSection === "history" && <div className="settings-section">
                <div className="panel-heading"><h2>Historique</h2><span>{history.length}</span></div>
                {history.length ? <ol className="clip-list">{history.map((clip) => <li className="queue-clip" key={clip.key}>
                  <Thumb clip={clip}/><div className="clip-copy"><b>{clip.title}</b><small>{clip.by}</small></div>
                  <button className="icon-btn" title="Remettre cette vidéo dans la file" aria-label="Remettre cette vidéo dans la file" onClick={() => void send({ action: "add", url: `https://youtu.be/${clip.id}?t=${clip.start}` })}><Plus size={16}/></button>
                </li>)}</ol> : <div className="panel-empty"><div className="empty-icon"><Clock3 size={25}/></div><b>La séance commence</b><p>Retrouve ici les vidéos déjà passées.</p></div>}
              </div>}
              {settingsSection === "reactions" && <div className="settings-section reaction-panel" data-signal-zone="reactions">
                {current ? <>
                  <div className="now-text"><h2>{current.title}</h2><p>Ajoutée par {current.by}</p></div>
                  <div className="reaction-box" aria-label="Réactions">
                    {reactions.map((emoji) => <button type="button" key={emoji} title={`Réagir ${emoji}`} className="emoji" onClick={() => void send({ action: "reaction", emoji })}>{emoji}</button>)}
                  </div>
                  {!!state?.reactions.length && <div className="recent-reactions" aria-live="polite">{state.reactions.slice(-4).map((reaction) => <span key={reaction.id}>{reaction.emoji} {reaction.author}</span>)}</div>}
                </> : <div className="panel-empty"><div className="empty-icon"><AudioLines size={25}/></div><b>Aucune vidéo en cours</b></div>}
              </div>}
          </> : <form onSubmit={submitRoom}>
            {dialog === "join" && <label>Lien ou code du salon<input required value={pendingCode} onChange={(event) => { const value = event.target.value.trim(); try { setPendingCode(new URL(value).searchParams.get("salon") || value); } catch { setPendingCode(value.toLowerCase()); } }} placeholder="Colle le lien d’invitation" maxLength={250}/></label>}
            {dialog === "create" && <label>Nom du salon<input value={roomTitle} maxLength={60} onChange={(event) => setRoomTitle(event.target.value)} placeholder="Mon salon"/></label>}
            {dialog === "create" && <label className="listing-choice"><input type="checkbox" checked={listNewRoom} onChange={(event) => setListNewRoom(event.target.checked)}/> Afficher dans la liste des salons</label>}
            <label>Ton pseudo<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ton prénom ou ton pseudo" maxLength={28} required/></label>
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            <button type="submit" className="button primary" disabled={busy}>{busy ? "Connexion…" : dialog === "join" ? "Entrer dans le salon" : "Créer le salon"}</button>
          </form>}
        </div>}
      </dialog>
    </RoomSurface>
  );
}
