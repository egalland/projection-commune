"use client";

import {
  ArrowUpToLine, AudioLines, Check, ChevronRight, Clapperboard, Clock3, Copy, Crown, ExternalLink, Film,
  Headphones, Link2, ListMusic, LockKeyhole, LogIn, LogOut, Maximize, MessageCircle, Pause, Play, Plus,
  Radio, RotateCw, Send, SkipForward, ThumbsUp, Trash2, Users, Volume2, VolumeX, X, TvMinimalPlay,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { positionAt, reactions, timecode, videoLink, type Clip, type Snapshot } from "@/lib/projection";
import { Player, type PlayerHandle } from "./player";

const example = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
const savedNameKey = "projection-name";
const codePattern = /^[a-f0-9]{12}$/;
type Panel = "queue" | "chat" | "history";
type DialogName = "create" | "join" | "invite";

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
  return { snapshot, offset: snapshot.now - (start + Date.now()) / 2 };
}

function Thumb({ clip }: { clip: Clip }) {
  return <div className="thumb"><Play size={18}/><img alt="" src={`https://i.ytimg.com/vi/${clip.id}/mqdefault.jpg`} loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }}/></div>;
}

export default function Page() {
  const [room, setRoom] = useState<Snapshot | null>(null);
  const live = useRef<Snapshot | null>(null);
  const activeCode = useRef("");
  const offset = useRef(0);
  const [online, setOnline] = useState(true);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [pendingCode, setPendingCode] = useState("");
  const [name, setName] = useState("");
  const [roomTitle, setRoomTitle] = useState("");
  const [url, setUrl] = useState("");
  const [panel, setPanel] = useState<Panel>("queue");
  const [chat, setChat] = useState("");
  const [mark, setMark] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [playerError, setPlayerError] = useState("");
  const [duration, setDuration] = useState(0);
  const [clock, setClock] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [volume, setVolume] = useState(70);
  const [copied, setCopied] = useState(false);
  const player = useRef<PlayerHandle>(null);
  const stage = useRef<HTMLElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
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
    offset.current = result.offset;
    live.current = next;
    setRoom(next);
    setOnline(true);
  }

  function enter(result: Awaited<ReturnType<typeof request>>) {
    const code = result.snapshot.code;
    activeCode.current = code;
    live.current = null;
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
    if (dialog && !modal.current?.open) modal.current?.showModal();
    if (!dialog && modal.current?.open) modal.current.close();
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
      const presence = Date.now() - heartbeat > 7500;
      request(code, presence ? { action: "presence" } : undefined).then((result) => {
        if (!active) return;
        if (presence) heartbeat = Date.now();
        accept(result);
      }).catch(() => {
        if (active) setOnline(false);
      }).finally(() => { fetching = false; });
    }
    tick();
    const timer = window.setInterval(tick, 1600);
    document.addEventListener("visibilitychange", tick);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [room?.code]);

  useEffect(() => {
    setDuration(0);
    setBlocked(false);
    setPlayerError("");
    setScrub(null);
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
    if (panel === "chat") chatEnd.current?.scrollIntoView({ block: "nearest" });
  }, [messages.at(-1)?.id, panel]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 2300);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  function openDialog(next: DialogName) {
    setDialogError("");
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
    try {
      const result = dialog === "create"
        ? await request("", { title: roomTitle, name })
        : await request(pendingCode, { action: "join", name });
      localStorage.setItem(savedNameKey, name.trim());
      enter(result);
      if (videoLink(url) && joinNotice.current) {
        const added = await request(result.snapshot.code, { action: "add", url });
        accept(added);
        setUrl("");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Le salon est indisponible.";
      if (activeCode.current) setNotice(message);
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
      setPanel("queue");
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

  function updatePlayback(position?: number, playOverride?: boolean) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    if (!currentRoom?.canControl || !clip) return;
    const nextPlaying = playOverride ?? currentRoom.state.playback.playing;
    player.current?.sync(position, nextPlaying);
    void send({ action: "playback", key: clip.key, position, playing: nextPlaying });
  }

  function onEnded(length: number) {
    const currentRoom = live.current;
    const clip = currentRoom?.state.current;
    const playback = currentRoom?.state.playback;
    if (!currentRoom?.canControl || !clip || !playback?.playing) return;
    const signature = `${clip.key}-${playback.changed}`;
    if (ended.current === signature) return;
    ended.current = signature;
    void send({ action: "end", key: clip.key, changed: playback.changed, duration: length });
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
    setPanel("queue");
    setDialog(null);
    window.history.replaceState(null, "", "/");
    if (code) void request(code, { action: "leave" }, true).catch(() => {});
  }

  function adjustClock(by: number) {
    updatePlayback(Math.min(duration || 43200, Math.max(0, clock + by)));
  }

  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else if (stage.current?.requestFullscreen) void stage.current.requestFullscreen().catch(() => setNotice("Plein écran indisponible sur ce navigateur."));
    else setNotice("Plein écran indisponible sur ce navigateur.");
  }

  const shownClock = Math.min(duration || 43200, scrub ?? clock);

  return (
    <div className="site">
      <header className="topbar">
        <div className="nav shell">
          <a className="brand" href="/" onClick={(event) => { if (room) { event.preventDefault(); setNotice("Utilise Quitter pour revenir à l’accueil."); } }}>
            <span className="brand-glyph"><Play size={20} fill="currentColor"/></span><span>Projection<span className="brand-accent">.</span><small>commune</small></span>
          </a>
          <div className="nav-actions">
            {room ? <>
              <span className="connection"><i className={online ? "online" : "offline"}/>{online ? "En ligne" : "Reconnexion…"}</span>
              <button type="button" className="button secondary quit" onClick={leave}><LogOut size={17}/><span>Quitter</span></button>
              <button type="button" className="button primary" onClick={() => openDialog("invite")}><Link2 size={17}/> Inviter</button>
            </> : <>
              <button type="button" className="button secondary" onClick={() => { joinNotice.current = false; openDialog("join"); }}><LogIn size={17}/> Rejoindre</button>
              <button type="button" className="button primary" onClick={() => { joinNotice.current = false; openDialog("create"); }}><Plus size={18}/> Créer un salon</button>
            </>}
          </div>
        </div>
      </header>

      <main className="shell">
        <section className="room-heading">
          <div>
            <div className="eyebrow"><Radio size={16}/> <span>{room ? "SALON DE PROJECTION" : "REGARDER ENSEMBLE"}</span></div>
            <h1>{state?.title ?? "On lance quoi ?"}</h1>
            {!room && <p>Un lien YouTube, des amis, une lecture synchronisée.</p>}
            {room && <p className="people"><Users size={17}/> {room.people.length} {room.people.length === 1 ? "personne" : "personnes"} <span className="divider">·</span> {room.people.map((person, index) => <span className="person" key={index}>{person.host && <Crown size={13} aria-label="Hôte"/>}{person.name}{person.me ? " (toi)" : ""}</span>)}</p>}
          </div>
          <span className="source-tag"><TvMinimalPlay size={20}/> YouTube</span>
        </section>

        <div className="layout">
          <div className="main-column">
            <section ref={stage} className="player-card" aria-label="Lecteur du salon">
              <div className="stage">
                {current ? <>
                  <Player key={current.key} ref={player} id={current.id} playback={state!.playback} offset={offset.current} volume={volume}
                    onDuration={(value) => { if (value > 0) setDuration(value); }} onEnded={onEnded} onBlocked={setBlocked} onError={setPlayerError}/>
                  {blocked && !playerError && <button className="button primary enable" onClick={() => player.current?.sync(undefined, true)}><Play size={18}/> Activer le lecteur</button>}
                  {playerError && <div className="player-error" role="status"><Film size={26}/><b>Lecture intégrée indisponible</b><span>{playerError}</span><a href={`https://www.youtube.com/watch?v=${current.id}`} target="_blank" rel="noreferrer">Ouvrir sur YouTube <ExternalLink size={15}/></a></div>}
                </> : <div className="empty-stage">
                  <div className="stage-grid"/>
                  <div className="rings"><div/><div/><div/><div/></div>
                  <span className="stage-corner"><i/> {room ? "EN ATTENTE" : "PRÊT À PROJETER"}</span>
                  <div className="stage-content">
                    <div className="stage-icon"><Play size={38} fill="currentColor"/></div>
                    <strong>{room ? "À toi de lancer la séance" : "Le même écran. Où que tu sois."}</strong>
                    <span>{room ? "Ajoute une vidéo YouTube pour commencer." : "Crée un salon et invite tes amis."}</span>
                  </div>
                </div>}
              </div>

              <div className="player-tools">
                <button className="icon-btn play-control" type="button" title={playing ? "Mettre en pause" : "Lancer la lecture"} aria-label={playing ? "Mettre en pause" : "Lancer la lecture"} disabled={!current || !canControl || Boolean(playerError)} onClick={() => updatePlayback(playing ? undefined : (duration && clock >= duration - 0.6 ? 0 : undefined), !playing)}>{playing ? <Pause size={21} fill="currentColor"/> : <Play size={20} fill="currentColor"/>}</button>
                <button className="icon-btn skip-ten" type="button" title="Reculer de 10 secondes" aria-label="Reculer de 10 secondes" disabled={!current || !canControl} onClick={() => adjustClock(-10)}><RotateCw size={17}/> <small>10</small></button>
                <button className="icon-btn next-control" type="button" title="Vidéo suivante" aria-label="Vidéo suivante" disabled={!queue.length || !canControl} onClick={() => void send({ action: "next", key: current?.key })}><SkipForward size={20}/></button>
                <div className="timeline">
                  <span>{timecode(shownClock)}</span>
                  <input aria-label="Position de lecture" type="range" min="0" max={duration || 1} step=".25" value={shownClock} disabled={!current || !duration || !canControl}
                    style={{ "--progress": `${duration ? shownClock / duration * 100 : 0}%` } as React.CSSProperties}
                    onChange={(event) => setScrub(Number(event.target.value))}
                    onPointerUp={(event) => { updatePlayback(Number(event.currentTarget.value)); setScrub(null); }}
                    onPointerCancel={() => setScrub(null)}
                    onKeyUp={(event) => { if (scrub !== null && ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) { updatePlayback(scrub); setScrub(null); } }}/>
                  <span>{timecode(duration)}</span>
                </div>
                <button className="icon-btn" type="button" title={volume ? "Couper le son" : "Rétablir le son"} aria-label={volume ? "Couper le son" : "Rétablir le son"} onClick={() => setVolume(volume ? 0 : 70)} disabled={!current}>{volume ? <Volume2 size={19}/> : <VolumeX size={19}/>}</button>
                <button className="icon-btn expand" type="button" title="Plein écran" aria-label="Plein écran" onClick={fullscreen} disabled={!current}><Maximize size={18}/></button>
              </div>
            </section>

            {current && <section className="now-playing">
              <div className="now-text"><span className="eyebrow"><AudioLines size={17}/> À L’ÉCRAN</span><h2>{current.title}</h2><p>Ajoutée par {current.by}</p></div>
              <div className="reaction-box" aria-label="Réactions">
                {reactions.map((emoji) => <button type="button" key={emoji} title={`Réagir ${emoji}`} className="emoji" onClick={() => void send({ action: "reaction", emoji })}>{emoji}</button>)}
              </div>
              {!!state?.reactions.length && <div className="recent-reactions" aria-live="polite">{state.reactions.slice(-4).map((reaction) => <span key={reaction.id}>{reaction.emoji} {reaction.author}</span>)}</div>}
            </section>}

            <form className="add-video" onSubmit={addVideo}>
              <label htmlFor="video-url"><Link2 size={18}/> Ajouter une vidéo</label>
              <div className="add-row"><input id="video-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Colle un lien YouTube" maxLength={1024} required/><button type="submit" className="button primary" disabled={adding}><Plus size={18}/> {adding ? "Ajout…" : "Ajouter"}</button></div>
              {!room && <button type="button" className="text-button" onClick={() => { setUrl(example); document.getElementById("video-url")?.focus(); }}>Essayer avec une vidéo d’exemple <ChevronRight size={15}/></button>}
            </form>
          </div>

          <aside className="side">
            <div className="panel-card">
              <div className="tabs" aria-label="Contenu du salon">
                <button type="button" aria-pressed={panel === "queue"} onClick={() => setPanel("queue")}><ListMusic size={19}/> File {queue.length > 0 && <span className="chip">{queue.length}</span>}</button>
                <button type="button" aria-pressed={panel === "chat"} onClick={() => setPanel("chat")}><MessageCircle size={18}/> Chat</button>
                <button type="button" aria-pressed={panel === "history"} title="Historique" aria-label="Historique" onClick={() => setPanel("history")}><Clock3 size={18}/></button>
              </div>

              {panel === "queue" && <div className="panel-content">
                <div className="panel-heading"><h2>À suivre</h2><span>{queue.length} {queue.length === 1 ? "vidéo" : "vidéos"}</span></div>
                {queue.length ? <ol className="clip-list">{queue.map((clip, index) => <li className="queue-clip" key={clip.key}>
                  <Thumb clip={clip}/><div className="clip-copy"><b>{clip.title}</b><small>{clip.by}</small></div>
                  <div className="clip-actions">
                    <button className="icon-btn" aria-pressed={room?.voted.includes(clip.key)} title="Voter pour cette vidéo" onClick={() => void send({ action: "vote", key: clip.key })}><ThumbsUp size={15}/><span>{clip.votes.length}</span></button>
                    {canControl && <><button className="icon-btn" title="Lire maintenant" aria-label="Lire maintenant" onClick={() => void send({ action: "take", key: clip.key })}><Play size={15}/></button><button className="icon-btn" title="Placer en tête" aria-label="Placer en tête" disabled={index === 0} onClick={() => void send({ action: "move", key: clip.key })}><ArrowUpToLine size={15}/></button><button className="icon-btn" title="Retirer de la file" aria-label="Retirer de la file" onClick={() => void send({ action: "remove", key: clip.key })}><Trash2 size={15}/></button></>}
                  </div>
                </li>)}</ol> : <div className="panel-empty"><div className="empty-icon"><ListMusic size={25}/></div><b>La file est vide</b><p>Les prochaines vidéos apparaîtront ici.</p></div>}
                <button type="button" className="button secondary panel-call" onClick={() => document.getElementById("video-url")?.focus()}><Plus size={18}/> Ajouter un lien</button>
              </div>}

              {panel === "history" && <div className="panel-content">
                <div className="panel-heading"><h2>Historique</h2><span>{history.length}</span></div>
                {history.length ? <ol className="clip-list">{history.map((clip) => <li className="queue-clip" key={clip.key}>
                  <Thumb clip={clip}/><div className="clip-copy"><b>{clip.title}</b><small>{clip.by}</small></div>
                  <button className="icon-btn" title="Remettre cette vidéo dans la file" aria-label="Remettre cette vidéo dans la file" onClick={() => void send({ action: "add", url: `https://youtu.be/${clip.id}?t=${clip.start}` })}><Plus size={16}/></button>
                </li>)}</ol> : <div className="panel-empty"><div className="empty-icon"><Clock3 size={25}/></div><b>La séance commence</b><p>Retrouve ici les vidéos déjà passées.</p></div>}
              </div>}

              {panel === "chat" && <div className="panel-content">
                <div className="panel-heading"><h2>Discussion</h2><span>{room ? `${room.people.length} en ligne` : ""}</span></div>
                {messages.length ? <div className="message-list" aria-live="polite">
                  {messages.map((entry) => <div className="message" key={entry.id}>
                    <span className="avatar">{entry.author.slice(0, 1).toUpperCase()}</span>
                    <div><b>{entry.author}</b><p>{entry.body}</p>
                      {entry.mark && <button type="button" className="timestamp" disabled={!canControl || current?.key !== entry.mark.key}
                        onClick={() => updatePlayback(entry.mark?.position)}><Clock3 size={13}/> {timecode(entry.mark.position)}</button>}
                    </div>
                  </div>)}
                  <div ref={chatEnd}/>
                </div> : <div className="panel-empty"><div className="empty-icon"><MessageCircle size={25}/></div><b>Le chat est calme</b><p>Discute pendant la projection.</p></div>}
                {room ? <form className="message-form" onSubmit={sendMessage}>
                  <div><input aria-label="Message" value={chat} onChange={(event) => setChat(event.target.value)} placeholder="Écris un message…" maxLength={400} required/>
                  <button type="submit" className="button primary" disabled={sending || !chat.trim()} title="Envoyer" aria-label="Envoyer"><Send size={17}/></button></div>
                  {current && <label><input type="checkbox" checked={mark} onChange={(event) => setMark(event.target.checked)}/> Joindre le moment de la vidéo</label>}
                </form> : <button className="button secondary panel-call" onClick={() => openDialog("create")}><Plus size={18}/> Créer un salon</button>}
              </div>}
            </div>

            <div className="settings-card">
              <div className="settings-icon">{room ? <LockKeyhole size={21}/> : <Headphones size={22}/>}</div>
              <div>
                <b>{room ? "Commandes du salon" : "Une séance à plusieurs"}</b>
                {room && room.host ? <label className="setting-select"><span className="sr-only">Qui peut contrôler la lecture</span><select value={state?.control} onChange={(event) => void send({ action: "control", control: event.target.value })}><option value="all">Tout le monde peut piloter</option><option value="host">L’hôte pilote la lecture</option></select></label>
                  : <p>{room ? (state?.control === "host" ? "L’hôte pilote la lecture." : "Tout le monde peut piloter.") : "Invite tes amis avec le lien du salon."}</p>}
              </div>
            </div>
          </aside>
        </div>
      </main>

      <footer className="shell footer"><span><Clapperboard size={17}/> Projection commune</span><span>Lecteur officiel YouTube</span></footer>
      {notice && <div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Fermer" onClick={() => setNotice("")}><X size={17}/></button></div>}

      <dialog ref={modal} className="dialog" onCancel={(event) => { if (busy) event.preventDefault(); else { setDialog(null); joinNotice.current = false; } }} onClick={(event) => { if (event.target === event.currentTarget && !busy) { setDialog(null); joinNotice.current = false; } }}>
        {dialog && <div className="dialog-inner">
          <button type="button" className="icon-btn close-dialog" aria-label="Fermer" disabled={busy} onClick={() => { setDialog(null); joinNotice.current = false; }}><X size={20}/></button>
          <div className="empty-icon">{dialog === "invite" ? <Link2 size={24}/> : dialog === "join" ? <LogIn size={24}/> : <Clapperboard size={24}/>}</div>
          <h2>{dialog === "invite" ? "Inviter au salon" : dialog === "join" ? "Rejoindre un salon" : "Créer un salon"}</h2>
          {dialog === "invite" ? <>
            <p>Partage ce lien avec les personnes qui ont accès au site.</p>
            <label htmlFor="share-url">Lien d’invitation</label>
            <div className="add-row"><input id="share-url" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()}/><button type="button" className="button primary" onClick={copyInvite}>{copied ? <Check size={18}/> : <Copy size={18}/>} {copied ? "Copié" : "Copier"}</button></div>
            <p className="invite-code">Code du salon <b>{room?.code}</b></p>
          </> : <form onSubmit={submitRoom}>
            {dialog === "join" && <label>Lien ou code du salon<input required value={pendingCode} onChange={(event) => { const value = event.target.value.trim(); try { setPendingCode(new URL(value).searchParams.get("salon") || value); } catch { setPendingCode(value.toLowerCase()); } }} placeholder="Colle le lien d’invitation" maxLength={250}/></label>}
            {dialog === "create" && <label>Nom du salon<input value={roomTitle} maxLength={60} onChange={(event) => setRoomTitle(event.target.value)} placeholder="Mon salon"/></label>}
            <label>Ton pseudo<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ton prénom ou ton pseudo" maxLength={28} required/></label>
            {dialogError && <p role="alert" className="dialog-error">{dialogError}</p>}
            <button type="submit" className="button primary" disabled={busy}>{busy ? "Connexion…" : dialog === "join" ? "Entrer dans le salon" : "Créer le salon"}</button>
          </form>}
        </div>}
      </dialog>
    </div>
  );
}
