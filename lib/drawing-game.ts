export const drawingGameRounds = 10;
export const drawingGameChoiceMs = 15_000;
export const drawingGameRoundMs = 60_000;
export const drawingGameRevealMs = 6_000;
export const drawingGameScale = 1000;
export const drawingGameStrokePoints = 128;

export type DrawingGamePoint = [number, number];
export type DrawingGameStroke = {
  id: string;
  seq: number;
  color: string;
  width: number;
  points: DrawingGamePoint[];
  erase?: boolean;
};

export type DrawingGameGuess = "correct" | "close" | "wrong" | "ignored";
export type DrawingGame = {
  phase: "waiting" | "choosing" | "drawing" | "reveal" | "finished";
  started: boolean;
  isPlayer: boolean;
  activePlayers: number;
  round: number;
  rounds: typeof drawingGameRounds;
  roundId: string;
  canvasVersion: number;
  artistName: string;
  isArtist: boolean;
  solved: boolean;
  word?: string;
  wordChoices?: string[];
  letters: string[];
  endsAt: number | null;
  scores: { name: string; points: number; isYou?: boolean }[];
  strokes: DrawingGameStroke[];
};

export type DrawingGameSnapshot = {
  now: number;
  revision: number;
  game: DrawingGame | null;
  guess?: DrawingGameGuess;
};
