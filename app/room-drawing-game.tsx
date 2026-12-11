"use client";

import { Eraser, Paintbrush, RotateCcw, Timer, Trash2, Trophy, Undo2 } from "lucide-react";
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type PointerEvent, type RefObject,
} from "react";
import {
  drawingGameScale, drawingGameStrokePoints,
  type DrawingGame, type DrawingGameGuess, type DrawingGamePoint, type DrawingGameSnapshot, type DrawingGameStroke,
} from "@/lib/drawing-game";

type DrawAction = { roundId: string; canvasVersion: number } & (
  { action: "stroke" } & DrawingGameStroke | { action: "undo" | "clear" }
);
type GameControl = { action: "open" | "join" | "leave" | "start" | "stop" | "replay" }
  | { action: "choose"; round: number; roundId: string; choice: number };
type GameAction = DrawAction | GameControl | { action: "guess"; roundId: string; text: string };
type LiveGame = { code: string; snapshot: DrawingGameSnapshot; offset: number };

export function useRoomDrawingGame({ code, getToken, onError }: {
  code?: string;
  getToken: () => string;
  onError: (message: string) => void;
}) {
  const [live, setLive] = useState<LiveGame>();
  const [busy, setBusy] = useState(false);
  const latest = useRef<LiveGame | undefined>(undefined);
  const room = useRef(code);
  const control = useRef(false);

  useLayoutEffect(() => { room.current = code; }, [code]);

  const accept = useCallback((roomCode: string, snapshot: DrawingGameSnapshot, started: number) => {
    if (room.current !== roomCode) return;
    const previous = latest.current;
    if (previous?.code === roomCode && snapshot.revision < previous.snapshot.revision) return;
    const result = { code: roomCode, snapshot, offset: snapshot.now - (started + Date.now()) / 2 };
    latest.current = result;
    setLive(result);
  }, []);

  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    let timer: number | undefined;
    let pending = false;
    const refresh = async () => {
      if (pending || controller.signal.aborted) return;
      pending = true;
      const current = latest.current?.code === code ? latest.current.snapshot : null;
      const query = current ? "?since=" + current.revision : "";
      const started = Date.now();
      try {
        const response = await fetch("/api/rooms/" + code + "/drawing-game" + query, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
          headers: { "X-Projection-Session": getToken() },
        });
        if (response.ok && response.status !== 204) {
          const next = await response.json() as DrawingGameSnapshot;
          if (!controller.signal.aborted) accept(code, next, started);
        }
      } catch {
        // The next poll can recover the same room and canvas.
      } finally {
        pending = false;
        if (!controller.signal.aborted) {
          const phase = latest.current?.code === code ? latest.current.snapshot.game?.phase : undefined;
          const delay = document.hidden ? 1700 : phase === "drawing" ? 140 : phase ? 400 : 1000;
          timer = window.setTimeout(refresh, delay);
        }
      }
    };
    const wake = () => {
      if (document.hidden || pending) return;
      window.clearTimeout(timer);
      void refresh();
    };
    document.addEventListener("visibilitychange", wake);
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [accept, code, getToken]);

  const send = useCallback(async (input: GameAction): Promise<DrawingGameSnapshot | null> => {
    if (!code || room.current !== code) return null;
    const started = Date.now();
    try {
      const response = await fetch("/api/rooms/" + code + "/drawing-game", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Projection-Session": getToken() },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(6500),
      });
      if (!response.ok) {
        const body = await response.json<{ error?: unknown }>().catch(() => null);
        throw new Error(typeof body?.error === "string" ? body.error : "Trait commun n’a pas reçu cette action.");
      }
      const reply = await response.json() as DrawingGameSnapshot;
      accept(code, reply, started);
      return room.current === code ? reply : null;
    } catch (error) {
      if (input.action !== "stroke" && room.current === code) {
        onError(error instanceof Error ? error.message : "Trait commun n’a pas reçu cette action.");
      }
      return null;
    }
  }, [accept, code, getToken, onError]);

  const changeGame = useCallback(async (input: GameControl) => {
    if (!code || control.current) return;
    control.current = true;
    setBusy(true);
    try {
      await send(input);
    } finally {
      control.current = false;
      setBusy(false);
    }
  }, [code, send]);

  const current = live?.code === code ? live : undefined;
  const game = current?.snapshot.game ?? null;
  const roundId = game?.roundId ?? "";
  const write = useCallback(async (input: DrawAction) => Boolean(await send(input)), [send]);
  const guess = useCallback(async (text: string): Promise<DrawingGameGuess> => {
    if (!roundId) return "ignored";
    const reply = await send({ action: "guess", roundId, text });
    return reply?.guess ?? "ignored";
  }, [roundId, send]);
  function choose(choice: number) {
    if (game?.phase !== "choosing" || !game.isArtist || !game.wordChoices?.[choice]) return;
    return changeGame({ action: "choose", round: game.round, roundId, choice });
  }
  return {
    game, active: Boolean(game), busy, offset: current?.offset ?? 0, roundId,
    isDrawing: game?.phase === "drawing" && game.isArtist,
    canGuess: game?.phase === "drawing" && game.isPlayer && !game.isArtist && !game.solved,
    toggle: () => changeGame({ action: latest.current?.code === code && latest.current?.snapshot.game ? "stop" : "open" }),
    join: () => changeGame({ action: "join" }), leave: () => changeGame({ action: "leave" }),
    start: () => changeGame({ action: "start" }),
    replay: () => changeGame({ action: "replay" }), choose, write, guess,
  };
}

const inks = [
  ["Ivoire", "#fff5db"], ["Charbon", "#151822"], ["Citron", "#e7ff82"], ["Mandarine", "#ffae6f"],
  ["Framboise", "#ff83a3"], ["Lagune", "#70d9eb"], ["Perce-neige", "#8d9dff"], ["Lilas", "#c89dff"],
] as const;
const widths = [[5, "Fin"], [12, "Moyen"], [24, "Épais"]] as const;
const sendInterval = 85;

function paintStroke(context: CanvasRenderingContext2D, width: number, height: number, stroke: DrawingGameStroke) {
  const first = stroke.points[0];
  if (!first) return;
  const lineWidth = Math.max(1, stroke.width / drawingGameScale * Math.min(width, height));
  context.beginPath();
  context.moveTo(first[0] / drawingGameScale * width, first[1] / drawingGameScale * height);
  if (stroke.points.length === 1) context.lineTo(first[0] / drawingGameScale * width + .01, first[1] / drawingGameScale * height);
  for (const [x, y] of stroke.points.slice(1)) context.lineTo(x / drawingGameScale * width, y / drawingGameScale * height);
  context.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
  if (!stroke.erase) {
    context.lineWidth = lineWidth + 1.6;
    context.strokeStyle = stroke.color === inks[1][1] ? "#fff5dba0" : "#121423b0";
    context.stroke();
  }
  context.lineWidth = lineWidth;
  context.strokeStyle = stroke.erase ? "#000" : stroke.color;
  context.stroke();
}

type StrokeGesture = { pointer: number; stroke: DrawingGameStroke };
type ToolCommand = "undo" | "clear";

function DrawingCanvas({ game, write }: { game: DrawingGame; write: (action: DrawAction) => Promise<boolean> }) {
  const artist = game.phase === "drawing" && game.isArtist;
  const canvas = useRef<HTMLCanvasElement>(null);
  const alive = useRef(true);
  const gesture = useRef<StrokeGesture | null>(null);
  const pending = useRef(new Map<string, DrawingGameStroke>());
  const timer = useRef<number | undefined>(undefined);
  const inFlight = useRef(false);
  const command = useRef<ToolCommand | null>(null);
  const [local, setLocal] = useState<DrawingGameStroke[]>([]);
  const [color, setColor] = useState<string>(inks[0][1]);
  const [width, setWidth] = useState<number>(widths[1][0]);
  const [erase, setErase] = useState(false);
  const [toolBusy, setToolBusy] = useState(false);
  const { roundId, canvasVersion } = game;

  useEffect(() => {
    alive.current = true;
    const queue = pending.current;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      queue.clear();
    };
  }, []);

  const flush = useCallback(function drain() {
    timer.current = undefined;
    if (inFlight.current || !alive.current) return;
    const next = pending.current.values().next().value as DrawingGameStroke | undefined;
    const tool = command.current;
    if (!next && !tool) return;
    inFlight.current = true;
    const action: DrawAction = next
      ? { action: "stroke", roundId, canvasVersion, ...next }
      : { action: tool!, roundId, canvasVersion };
    if (next) pending.current.delete(next.id);
    void (async () => {
      const accepted = await write(action);
      if (next && !accepted && alive.current && !pending.current.has(next.id)) await write(action);
      if (!alive.current) return;
      if (next) setLocal((previous) => previous.filter((part) => part.id !== next.id || part.seq > next.seq));
      else {
        command.current = null;
        setToolBusy(false);
      }
    })().finally(() => {
      inFlight.current = false;
      if (alive.current && (pending.current.size || command.current)) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(drain, command.current ? 0 : sendInterval);
      }
    });
  }, [canvasVersion, roundId, write]);

  function schedule(immediate = false) {
    if (inFlight.current) return;
    if (!immediate && timer.current !== undefined) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, immediate ? 0 : sendInterval);
  }

  function updateStroke(stroke: DrawingGameStroke) {
    pending.current.set(stroke.id, stroke);
    setLocal((previous) => {
      const index = previous.findIndex(({ id }) => id === stroke.id);
      if (index === -1) return [...previous, stroke];
      return previous.map((part, i) => i === index ? stroke : part);
    });
    schedule();
  }

  function point(event: PointerEvent<HTMLCanvasElement>): DrawingGamePoint {
    const rect = event.currentTarget.getBoundingClientRect();
    return [
      Math.round(Math.max(0, Math.min(drawingGameScale, (event.clientX - rect.left) / Math.max(1, rect.width) * drawingGameScale))),
      Math.round(Math.max(0, Math.min(drawingGameScale, (event.clientY - rect.top) / Math.max(1, rect.height) * drawingGameScale))),
    ];
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (!artist || command.current || event.button !== 0 || gesture.current) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke = { id: crypto.randomUUID(), seq: 1, color, width, erase, points: [point(event)] };
    gesture.current = { pointer: event.pointerId, stroke };
    updateStroke(stroke);
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    const next = point(event);
    const previous = active.stroke.points.at(-1)!;
    if (Math.hypot(previous[0] - next[0], previous[1] - next[1]) < 2) return;
    active.stroke = active.stroke.points.length >= drawingGameStrokePoints
      ? { ...active.stroke, id: crypto.randomUUID(), seq: 1, points: [previous, next] }
      : { ...active.stroke, seq: active.stroke.seq + 1, points: [...active.stroke.points, next] };
    updateStroke(active.stroke);
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (gesture.current?.pointer !== event.pointerId) return;
    if (event.type === "pointerup") move(event);
    gesture.current = null;
    schedule(true);
  }

  function edit(action: ToolCommand) {
    if (!artist || command.current || gesture.current) return;
    command.current = action;
    setToolBusy(true);
    schedule(true);
  }

  const strokes = useMemo(() => {
    const pending = new Map(local.map((stroke) => [stroke.id, stroke]));
    const merged = game.strokes.map((stroke) => {
      const candidate = pending.get(stroke.id);
      pending.delete(stroke.id);
      return candidate && candidate.seq > stroke.seq ? candidate : stroke;
    });
    return [...merged, ...pending.values()];
  }, [game.strokes, local]);

  const rendered = useRef(strokes);
  const paint = useCallback(() => {
    const element = canvas.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    if (!width || !height) return;
    const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    const pixelsWide = Math.round(width * pixelRatio);
    const pixelsHigh = Math.round(height * pixelRatio);
    if (element.width !== pixelsWide) element.width = pixelsWide;
    if (element.height !== pixelsHigh) element.height = pixelsHigh;
    const context = element.getContext("2d");
    if (!context) return;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.lineJoin = "round";
    context.lineCap = "round";
    for (const stroke of rendered.current) paintStroke(context, width, height, stroke);
    context.globalCompositeOperation = "source-over";
  }, []);

  useLayoutEffect(() => {
    rendered.current = strokes;
    paint();
  }, [paint, strokes]);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(paint);
    observer.observe(element);
    return () => observer.disconnect();
  }, [paint]);

  return <>
    <canvas ref={canvas} className="draw-game-canvas" data-artist={artist || undefined}
      tabIndex={artist ? 0 : undefined} aria-label="Surface de dessin" aria-hidden={!artist || undefined} data-deposit-control
      onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onContextMenu={(event) => {
        if (artist) { event.preventDefault(); event.stopPropagation(); }
      }}
      onKeyDown={(event) => {
        if (artist && (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
          event.preventDefault();
          event.stopPropagation();
          if (strokes.length) edit("undo");
        }
      }}/>
    {artist && <aside className="draw-game-tools" aria-label="Outils de Trait commun" data-deposit-control>
      <div className="draw-game-tool-row" role="group" aria-label="Outil de dessin">
        <button type="button" className="icon-btn" title="Pinceau" aria-label="Pinceau"
          aria-pressed={!erase} onClick={() => setErase(false)}><Paintbrush size={16}/></button>
        <button type="button" className="icon-btn" title="Gomme" aria-label="Gomme"
          aria-pressed={erase} onClick={() => setErase(true)}><Eraser size={16}/></button>
      </div>
      <div className="draw-game-palette" role="group" aria-label="Couleurs">
        {inks.map(([label, ink]) => <button key={ink} type="button" className="draw-game-ink"
          aria-label={label} title={label} aria-pressed={!erase && color === ink}
          style={{ backgroundColor: ink }} onClick={() => { setColor(ink); setErase(false); }}/>)}
      </div>
      <div className="draw-game-widths" role="group" aria-label="Épaisseur du trait">
        {widths.map(([size, label], index) => <button key={size} type="button" className="icon-btn"
          aria-label={label} title={label} aria-pressed={width === size} onClick={() => setWidth(size)}>
          <span style={{ width: 4 + index * 3, height: 4 + index * 3 }}/></button>)}
      </div>
      <div className="draw-game-tool-row">
        <button type="button" className="icon-btn" title="Annuler le trait" aria-label="Annuler le trait"
          disabled={toolBusy || !strokes.length} onClick={() => edit("undo")}><Undo2 size={16}/></button>
        <button type="button" className="icon-btn" title="Effacer le dessin" aria-label="Effacer le dessin"
          disabled={toolBusy || !strokes.length} onClick={() => edit("clear")}><Trash2 size={16}/></button>
      </div>
    </aside>}
  </>;
}

function RoundClock({ endsAt, offset }: { endsAt: number; offset: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((endsAt - (now + offset)) / 1000));
  return <span className="draw-game-clock" aria-label={"Temps restant · " + seconds + " secondes"} data-urgent={seconds <= 10 || undefined}>
    <Timer size={15} aria-hidden="true"/><time dateTime={"PT" + seconds + "S"}>{seconds}s</time></span>;
}

type DrawingGameController = ReturnType<typeof useRoomDrawingGame>;

export function RoomDrawingGame({ game: controller, stageRef }: {
  game: DrawingGameController;
  stageRef: RefObject<HTMLDivElement | null>;
}) {
  const layer = useRef<HTMLElement>(null);
  const game = controller.game;
  const active = Boolean(game);

  useLayoutEffect(() => {
    const overlay = layer.current;
    const slot = stageRef.current;
    if (!overlay || !slot || !active) return;
    const stage = slot.querySelector<HTMLElement>(".stage") ?? slot;
    const host = overlay.closest(".screen-app");
    const position = () => {
      const rect = stage.getBoundingClientRect();
      const bounds = rect.width > 0 && rect.height > 0 ? rect : slot.getBoundingClientRect();
      const origin = host?.getBoundingClientRect();
      overlay.style.left = (bounds.left - (origin?.left ?? 0)) + "px";
      overlay.style.top = (bounds.top - (origin?.top ?? 0)) + "px";
      overlay.style.width = bounds.width + "px";
      overlay.style.height = bounds.height + "px";
      overlay.style.setProperty("--drawing-overlay-top", bounds.top + "px");
      overlay.style.visibility = bounds.width && bounds.height ? "visible" : "hidden";
    };
    const resize = new ResizeObserver(position);
    resize.observe(slot);
    if (stage !== slot) resize.observe(stage);
    if (host) resize.observe(host);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    document.addEventListener("fullscreenchange", position);
    position();
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("fullscreenchange", position);
    };
  }, [active, stageRef]);

  if (!game) return null;
  const choosing = game.phase === "choosing";
  const drawing = game.phase === "drawing";
  const finished = game.phase === "finished";
  const lobby = game.phase === "waiting" && !game.started;
  const showCanvas = drawing || game.phase === "reveal";
  const letters = game.word ? Array.from(game.word) : game.letters;
  const myPoints = game.scores.find((score) => score.isYou)?.points;
  const scores = game.scores;
  const leaders = finished ? scores.filter((score) => score.points === scores[0]?.points) : [];

  return <section ref={layer} className="room-drawing-game" aria-label="Trait commun">
    {showCanvas && <div className="draw-game-drawing">
      <DrawingCanvas key={game.roundId + "/" + game.canvasVersion + "/" + controller.isDrawing}
        game={game} write={controller.write}/>
    </div>}
    <div className="draw-game-ui">
      <header className="draw-game-head">
        <div className="draw-game-meta">
          <b>Trait commun</b>
          {game.round > 0 && <span>Manche {game.round} / {game.rounds}</span>}
          {myPoints !== undefined && game.round > 0 && !finished && <span className="draw-game-points">{myPoints} pts</span>}
          {game.endsAt !== null && <RoundClock key={game.endsAt} endsAt={game.endsAt} offset={controller.offset}/>}
        </div>
        {!finished && <div className="draw-game-standings" data-deposit-control>
          <b>Classement</b>
          {scores.length ? <ol aria-label={lobby ? "Classement avant la partie" : "Classement en direct"} tabIndex={scores.length > 2 ? 0 : undefined}>
            {scores.map(({ name, points, isYou }, index) => <li key={name + "/" + index} data-you={isYou || undefined}>
              <span className="draw-game-rank" aria-hidden="true">{index + 1}.</span>
              <span className="draw-game-player" title={name}>{name}</span>
              <strong>{points} pts</strong>
            </li>)}
          </ol> : <span>Aucun joueur inscrit</span>}
        </div>}
        {lobby && <div className="draw-game-lobby" data-deposit-control>
          <span role="status">{game.activePlayers < 2 ? `${game.activePlayers} / 2 joueurs prêts` : `${game.activePlayers} joueurs prêts`}</span>
          {game.isPlayer ? <div className="draw-game-lobby-actions">
            <button type="button" className="button primary"
              disabled={controller.busy || game.activePlayers < 2} onClick={() => void controller.start()}>Commencer la partie</button>
            <button type="button" className="button secondary"
              disabled={controller.busy} onClick={() => void controller.leave()}>Se désinscrire</button>
          </div> : <button type="button" className="button primary"
            disabled={controller.busy} onClick={() => void controller.join()}>Rejoindre</button>}
        </div>}
        {choosing && <div className="draw-game-prompt">
          <strong role="status">{game.isArtist ? "Choisis le mot à dessiner" : (game.artistName || "Le joueur") + " choisit le mot"}</strong>
          {game.isArtist && game.wordChoices && <div className="draw-game-choices"
            role="group" aria-label="Choisir le mot" aria-busy={controller.busy} data-deposit-control>
            {game.wordChoices.map((word, index) => <button key={word} type="button" className="draw-game-choice"
              disabled={controller.busy} onClick={() => void controller.choose(index)}>{word}</button>)}
          </div>}
        </div>}
        {showCanvas && <>
          <div className="draw-game-letters" aria-label={game.word ?? "Mot à trouver · " + letters.join(" ")}
            data-answer={Boolean(game.word) || undefined}>
            {letters.map((letter, index) => <span key={index} aria-hidden="true"
              className={letter === " " ? "draw-game-space" : undefined}>{letter === "_" ? " " : letter}</span>)}
          </div>
          <span className="draw-game-role" role="status">{game.phase === "reveal" ? "Mot de la manche"
            : game.isArtist ? "À toi de dessiner"
            : game.solved ? "Tu as trouvé !"
            : !game.isPlayer ? (game.artistName || "Le joueur") + " dessine · spectateur"
            : (game.artistName || "Le joueur") + " dessine · réponds dans le chat"}</span>
        </>}
        {game.phase === "waiting" && !lobby && <span className="draw-game-role" role="status">En attente de deux joueurs inscrits</span>}
        {!lobby && !finished && !game.isPlayer && <button type="button" className="button primary draw-game-join" data-deposit-control
          disabled={controller.busy} onClick={() => void controller.join()}>Rejoindre</button>}
      </header>
      {finished && <div className="draw-game-results" data-deposit-control>
        <div className="draw-game-result-heading"><Trophy size={22} aria-hidden="true"/>
          <strong>{leaders.length > 1 ? "À égalité" : leaders[0]?.name ? leaders[0].name + " remporte la partie" : "Partie terminée"}</strong></div>
        <ol aria-label="Classement final">
          {scores.map(({ name, points, isYou }, index) => <li key={name + "/" + index} data-you={isYou || undefined}>
            <span>{name}{isYou ? " · toi" : ""}</span><b>{points} pts</b></li>)}
        </ol>
        {game.isPlayer && <button type="button" className="button primary"
          disabled={controller.busy} onClick={() => void controller.replay()}><RotateCcw size={16}/> Rejouer</button>}
      </div>}
    </div>
  </section>;
}
