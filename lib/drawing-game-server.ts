import { and, eq, gt, isNull, lte, or } from "drizzle-orm";
import { getDb } from "@/db";
import { drawingGames, members } from "@/db/schema";
import {
  drawingGameChoiceMs, drawingGameRevealMs, drawingGameRoundMs, drawingGameRounds, drawingGameScale, drawingGameStrokePoints,
  type DrawingGame, type DrawingGameGuess, type DrawingGameSnapshot, type DrawingGameStroke,
} from "./drawing-game";
import { presenceWindow } from "./room-signals";
import { RequestError } from "./rooms";

const words = [
  "abricot", "aigle", "ampoule", "arc-en-ciel", "arrosoir", "avion", "balançoire", "ballon", "bateau",
  "bougie", "bouilloire", "boussole", "bretzel", "cactus", "cadenas", "canard", "caravane", "cerf-volant",
  "champignon", "château", "chaussette", "cheminée", "coquillage", "couronne", "croissant", "désert", "drapeau",
  "écureuil", "éolienne", "escalier", "escargot", "étoile", "fantôme", "fenêtre", "feu de camp", "flamant rose",
  "fourchette", "fusée", "girafe", "guitare", "hérisson", "horloge", "igloo", "jumelles", "kangourou", "labyrinthe",
  "lampe", "lune", "maracas", "montagne", "moulin", "nénuphar", "nuage", "œuf", "parachute", "parapluie",
  "pastèque", "pêcheur", "phare", "piano", "pingouin", "plume", "pomme de pin", "pont", "poulpe", "pyramide",
  "raquette", "renard", "sac à dos", "sablier", "saxophone", "serpent", "soleil", "tasse", "tortue", "train",
  "trottinette", "trompette", "valise", "volcan", "xylophone", "zèbre",
];
const clientRefreshMs = 8_000;
const maxPlayers = 50;
const maxStrokes = 160;
const maxPoints = 4096;
const choiceCount = 3;
const drawingId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type Client = { token: string; name: string };
type Player = Client & { points: number };
type Round = {
  id: string;
  artist: string;
  wordIndex: number | null;
  wordChoices?: number[];
  hintIndex: number;
  hintShown: boolean;
  solved: string[];
  canvasVersion: number;
  strokes: DrawingGameStroke[];
  undone: string[];
};
type GameState = {
  phase: DrawingGame["phase"];
  started?: boolean;
  activePlayers?: number;
  round: number;
  turn: Round | null;
  endsAt: number | null;
  players: Player[];
  usedWords: number[];
  offeredWords?: number[];
};

async function gameClients(code: string, token: string, now: number) {
  if (!/^[a-f0-9]{12}$/.test(code)) throw new RequestError(404, "Ce salon est introuvable.");
  const db = getDb();
  const active = and(eq(members.code, code), gt(members.seenAt, now - presenceWindow));
  const cutoff = now - presenceWindow;
  const clients = await db.select({ token: members.token, name: members.name, seen: members.drawingSeenAt }).from(members)
    .where(and(active, or(eq(members.token, token), gt(members.drawingSeenAt, cutoff))));
  const own = clients.find((client) => client.token === token);
  if (!own) throw new RequestError(403, "Rejoins le salon pour jouer.");
  if (own.seen === null || own.seen <= now - clientRefreshMs) {
    await db.update(members).set({ drawingSeenAt: now }).where(and(active, eq(members.token, token),
      or(isNull(members.drawingSeenAt), lte(members.drawingSeenAt, now - clientRefreshMs))));
  }
  return clients.map(({ token, name }) => ({ token, name }));
}

function newGame(players: Player[] = []): GameState {
  return { phase: "waiting", started: false, activePlayers: players.length, round: 0, turn: null, endsAt: null,
    players: players.map((player) => ({ ...player, points: 0 })), usedWords: [] };
}

function randomIndex(length: number) {
  return crypto.getRandomValues(new Uint32Array(1))[0] % length;
}

function startRound(state: GameState, active: Set<string>, now: number) {
  const preceding = state.players.findIndex((player) => player.token === state.turn?.artist);
  const rotation = [...state.players.slice(preceding + 1), ...state.players.slice(0, preceding + 1)];
  const artist = rotation.find((player) => active.has(player.token))!;
  const excluded = new Set([...state.usedWords, ...(state.turn?.wordChoices ?? [])]);
  const eligible = words.map((_, index) => index).filter((index) => !excluded.has(index));
  const fresh = eligible.filter((index) => !state.offeredWords?.includes(index));
  const candidates = fresh.length >= choiceCount ? fresh : eligible;
  const wordChoices = Array.from({ length: choiceCount }, () => candidates.splice(randomIndex(candidates.length), 1)[0]);
  state.offeredWords = [...new Set([...(state.offeredWords ?? []), ...wordChoices])];
  state.turn = { id: crypto.randomUUID(), artist: artist.token, wordIndex: null, wordChoices, hintIndex: -1,
    hintShown: false, solved: [], canvasVersion: 0, strokes: [], undone: [] };
  state.round++;
  state.phase = "choosing";
  state.endsAt = now + drawingGameChoiceMs;
}

function beginDrawing(state: GameState, turn: Round, choice: number, now: number) {
  const wordIndex = turn.wordChoices?.[choice];
  if (wordIndex === undefined) throw new RequestError(409, "Ce choix n’est plus disponible.");
  const letters = Array.from(words[wordIndex]).flatMap((character, index) => /\p{L}/u.test(character) ? [index] : []);
  turn.wordIndex = wordIndex;
  turn.wordChoices = undefined;
  turn.hintIndex = letters[randomIndex(letters.length)];
  state.usedWords.push(wordIndex);
  state.phase = "drawing";
  state.endsAt = now + drawingGameRoundMs;
}

function reveal(state: GameState, now: number) {
  state.phase = "reveal";
  state.endsAt = now + drawingGameRevealMs;
}

function allGuessed(turn: Round, active: Set<string>) {
  return [...active].every((token) => token === turn.artist || turn.solved.includes(token));
}

function advance(state: GameState, clients: Client[], now: number) {
  const active = new Set<string>();
  let changed = false;
  for (const client of clients) {
    const player = state.players.find((player) => player.token === client.token);
    if (!player) continue;
    if (player.name !== client.name) {
      player.name = client.name;
      changed = true;
    }
    active.add(client.token);
  }
  if (state.activePlayers !== active.size) {
    state.activePlayers = active.size;
    changed = true;
  }
  if (state.phase === "choosing" && state.turn && state.endsAt !== null) {
    if (active.size < 2 || !active.has(state.turn.artist)) {
      state.phase = "waiting";
      state.round--;
      state.endsAt = null;
      changed = true;
    } else {
      if (now >= state.endsAt) {
        beginDrawing(state, state.turn, 0, now);
        changed = true;
      }
      return { active, changed };
    }
  }
  if (state.phase === "drawing" && state.turn && state.endsAt !== null) {
    if (now >= state.endsAt || active.size < 2 || !active.has(state.turn.artist) || allGuessed(state.turn, active)) {
      reveal(state, now);
      return { active, changed: true };
    }
    if (!state.turn.hintShown && now >= state.endsAt - drawingGameRoundMs / 2) {
      state.turn.hintShown = true;
      changed = true;
    }
    return { active, changed };
  }
  if (state.phase === "reveal" && state.endsAt !== null && now >= state.endsAt) {
    state.phase = state.round === drawingGameRounds ? "finished" : "waiting";
    state.endsAt = null;
    changed = true;
  }
  // Saved games from before the lobby already used the active roster to resume their rounds.
  if (state.phase === "waiting" && state.started !== false && active.size >= 2) {
    startRound(state, active, now);
    changed = true;
  }
  return { active, changed };
}

function normaliseGuess(value: string) {
  return value.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("œ", "oe").replaceAll("æ", "ae")
    .replace(/[^a-z0-9]/g, "");
}

function closeGuess(left: string, right: string) {
  if (right.length < 4 || Math.abs(left.length - right.length) > 1) return false;
  let index = 0;
  while (left[index] !== undefined && left[index] === right[index]) index++;
  const leftRest = left.slice(index);
  const rightRest = right.slice(index);
  if (left.length !== right.length) {
    return left.length > right.length ? leftRest.slice(1) === rightRest : rightRest.slice(1) === leftRest;
  }
  return leftRest.slice(1) === rightRest.slice(1)
    || (leftRest[0] === rightRest[1] && leftRest[1] === rightRest[0] && leftRest.slice(2) === rightRest.slice(2));
}

function applyChoice(input: Record<string, unknown>, state: GameState | null, token: string, now: number) {
  const { round, roundId, choice } = input;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 1 || round > drawingGameRounds
    || typeof roundId !== "string" || !drawingId.test(roundId)
    || typeof choice !== "number" || !Number.isInteger(choice) || choice < 0 || choice >= choiceCount) {
    throw new RequestError(400, "Choix du mot invalide.");
  }
  const turn = state?.turn;
  if (!turn || turn.id !== roundId || state.round !== round || state.phase === "waiting" || state.phase === "finished") {
    throw new RequestError(409, "Ce choix n’est plus disponible.");
  }
  if (turn.artist !== token) throw new RequestError(403, "Seul le dessinateur peut choisir le mot.");
  if (state.phase !== "choosing") return false;
  beginDrawing(state, turn, choice, now);
  return true;
}

function applyGuess(input: Record<string, unknown>, state: GameState | null, active: Set<string>, token: string, now: number): {
  result: DrawingGameGuess; changed: boolean;
} {
  const turn = state?.turn;
  if (!state || !turn || turn.wordIndex === null || state.phase !== "drawing" || input.roundId !== turn.id || !active.has(token)
    || typeof input.text !== "string" || input.text.length > 400) return { result: "ignored", changed: false };
  const guess = normaliseGuess(input.text);
  const answer = normaliseGuess(words[turn.wordIndex]);
  if (guess !== answer) return { result: closeGuess(guess, answer) ? "close" : "wrong", changed: false };
  if (turn.artist === token || turn.solved.includes(token)) return { result: "correct", changed: false };
  const player = state.players.find((player) => player.token === token)!;
  const artist = state.players.find((player) => player.token === turn.artist)!;
  player.points += 50 + Math.ceil(50 * ((state.endsAt ?? now) - now) / drawingGameRoundMs);
  artist.points += 25;
  turn.solved.push(token);
  if (allGuessed(turn, active)) reveal(state, now);
  return { result: "correct", changed: true };
}

function readStroke(input: Record<string, unknown>): DrawingGameStroke {
  const { id, seq, color, width, points, erase } = input;
  if (typeof id !== "string" || !drawingId.test(id) || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0
    || typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color) || typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 64
    || !Array.isArray(points) || !points.length || points.length > drawingGameStrokePoints
    || !points.every((point) => Array.isArray(point) && point.length === 2
      && point.every((coordinate) => Number.isInteger(coordinate) && coordinate >= 0 && coordinate <= drawingGameScale))
    || (erase !== undefined && typeof erase !== "boolean")) throw new RequestError(400, "Trait invalide.");
  return { id, seq, color, width, points, ...(erase ? { erase } : {}) };
}

function applyInk(action: string, input: Record<string, unknown>, state: GameState | null, token: string) {
  const turn = state?.turn;
  if (!turn || state.phase !== "drawing" || input.roundId !== turn.id || (input.canvasVersion ?? 0) !== turn.canvasVersion) {
    throw new RequestError(409, "Ce dessin a changé.");
  }
  if (turn.artist !== token) throw new RequestError(403, "Seul le dessinateur peut tracer pendant cette manche.");
  if (action === "clear") {
    turn.strokes = [];
    turn.undone = [];
    turn.canvasVersion++;
    return true;
  }
  if (action === "undo") {
    const last = turn.strokes.pop();
    if (!last) return false;
    turn.undone.push(last.id);
    return true;
  }
  const stroke = readStroke(input);
  if (turn.undone.includes(stroke.id)) return false;
  const index = turn.strokes.findIndex((item) => item.id === stroke.id);
  const previous = turn.strokes[index];
  if (previous && previous.seq >= stroke.seq) return false;
  if (!previous && turn.strokes.length + turn.undone.length >= maxStrokes) {
    throw new RequestError(409, "Le dessin est plein.");
  }
  const count = turn.strokes.reduce((total, item) => total + item.points.length, 0) - (previous?.points.length ?? 0);
  if (count + stroke.points.length > maxPoints) throw new RequestError(409, "Le dessin est plein.");
  if (index < 0) turn.strokes.push(stroke);
  else turn.strokes[index] = stroke;
  return true;
}

function snapshot(raw: GameState | null, revision: number, now: number, token: string, guess?: DrawingGameGuess): DrawingGameSnapshot {
  let game: DrawingGame | null = null;
  if (raw) {
    const choosing = raw.phase === "choosing";
    const turn = choosing || raw.phase === "drawing" || raw.phase === "reveal" ? raw.turn : null;
    const isPlayer = raw.players.some((player) => player.token === token);
    const isArtist = isPlayer && turn?.artist === token;
    const word = !choosing && turn?.wordIndex != null ? words[turn.wordIndex] : undefined;
    const letters = word === undefined ? [] : Array.from(word, (letter, index) =>
      raw.phase === "reveal" || !/\p{L}/u.test(letter) || turn?.hintShown && turn.hintIndex === index ? letter : "_");
    game = {
      phase: raw.phase, started: raw.started !== false, isPlayer, activePlayers: raw.activePlayers ?? 0,
      round: raw.round, rounds: drawingGameRounds, roundId: turn?.id ?? "", canvasVersion: turn?.canvasVersion ?? 0,
      artistName: raw.players.find((player) => player.token === turn?.artist)?.name ?? "", isArtist,
      solved: turn?.solved.includes(token) ?? false, word: isArtist || raw.phase === "reveal" ? word : undefined,
      wordChoices: choosing && isArtist ? turn?.wordChoices?.map((index) => words[index]) : undefined,
      letters, endsAt: raw.endsAt,
      scores: raw.players.slice().sort((left, right) => right.points - left.points)
        .map((player) => ({ name: player.name, points: player.points, isYou: player.token === token })),
      strokes: turn?.strokes ?? [],
    };
  }
  return { now, revision, game, guess };
}

export async function roomDrawingGame(code: string, token: string, input?: Record<string, unknown>) {
  const clients = await gameClients(code, token, Date.now());
  const own = clients.find((client) => client.token === token)!;
  const db = getDb();
  let action = input?.action ?? "read";
  if (typeof action !== "string" || !["read", "open", "join", "leave", "start", "stop", "toggle", "replay", "choose", "guess", "stroke", "undo", "clear"].includes(action)
    || (input && action === "read")) throw new RequestError(400, "Action de jeu inconnue.");
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await db.select().from(drawingGames).where(eq(drawingGames.code, code)).get();
    const now = Date.now();
    const previousRevision = row?.revision ?? 0;
    let state: GameState | null = row?.state ? JSON.parse(row.state) : null;
    if (action === "toggle") action = state ? "stop" : "open";
    let changed = false;
    if (state?.started === undefined && state?.phase === "waiting" && !state.round && !state.turn) {
      state = newGame();
      changed = true;
    }
    if (action === "stop" && state) {
      state = null;
      changed = true;
    } else if ((action === "open" || action === "start") && !state) {
      state = newGame();
      action = "open";
      changed = true;
    }
    if (action === "join") {
      if (!state || state.phase === "finished") throw new RequestError(409, "La prochaine partie n’est pas encore ouverte.");
      if (!state.players.some((player) => player.token === token)) {
        if (state.players.length >= maxPlayers) throw new RequestError(409, "La partie est complète.");
        state.players.push({ ...own, points: 0 });
        changed = true;
      }
    } else if (action === "leave" && state?.started === false) {
      const roster = state.players.filter((player) => player.token !== token);
      changed ||= roster.length !== state.players.length;
      state.players = roster;
    }
    const stage = state ? advance(state, clients, now) : { active: new Set<string>(), changed: false };
    changed ||= stage.changed;
    if (action === "start" && state?.started === false) {
      if (!stage.active.has(token)) throw new RequestError(403, "Rejoins la partie avant de la lancer.");
      if (stage.active.size < 2) throw new RequestError(409, "Il faut au moins deux joueurs inscrits pour commencer.");
      state.started = true;
      startRound(state, stage.active, now);
      changed = true;
    } else if (action === "replay" && state?.phase === "finished") {
      if (!stage.active.has(token)) throw new RequestError(403, "Seul un joueur de cette partie peut relancer.");
      state = newGame(state.players.filter((player) => stage.active.has(player.token)));
      if (stage.active.size >= 2) {
        state.started = true;
        startRound(state, stage.active, now);
      }
      changed = true;
    }
    if (action === "choose" && input) changed = applyChoice(input, state, token, now) || changed;
    let guess: DrawingGameGuess | undefined;
    if (action === "guess" && input) {
      const applied = applyGuess(input, state, stage.active, token, now);
      guess = applied.result;
      changed ||= applied.changed;
    }
    if ((action === "stroke" || action === "undo" || action === "clear") && input) {
      changed = applyInk(action, input, state, token) || changed;
    }
    if (!changed) return snapshot(state, previousRevision, now, token, guess);
    const revision = previousRevision + 1;
    const serialised = state ? JSON.stringify(state) : null;
    const written = row
      ? await db.update(drawingGames).set({ revision, state: serialised })
        .where(and(eq(drawingGames.code, code), eq(drawingGames.revision, previousRevision))).returning({ revision: drawingGames.revision }).get()
      : await db.insert(drawingGames).values({ code, revision, state: serialised }).onConflictDoNothing()
        .returning({ revision: drawingGames.revision }).get();
    if (written) return snapshot(state, revision, now, token, guess);
  }
  throw new RequestError(409, "Plusieurs actions ont eu lieu en même temps. Réessaie.");
}
