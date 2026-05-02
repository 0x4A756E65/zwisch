import { Chess } from "chess.js";
import {
  countByRating,
  findRandomByRating,
  insertMany,
  type CachedRow,
} from "./cache";

export type Puzzle = {
  id: string;
  rating: number;
  themes: string[];
  solution: string[];
  fen: string;
  pgn: string;
  initialPly: number;
  lastMove?: string;
  gameId: string;
  whitePlayer: string;
  blackPlayer: string;
  // Pre-computed SAN of the opponent's setup move (when no PGN is available).
  setupSan?: string;
};

type LichessPuzzleResponse = {
  game: {
    id: string;
    pgn: string;
    players: Array<{ name: string; color: "white" | "black"; rating?: number }>;
  };
  puzzle: {
    id: string;
    rating: number;
    themes: string[];
    solution: string[];
    fen?: string;
    initialPly: number;
    lastMove?: string;
  };
};

const DIFFICULTIES = ["easiest", "easier", "normal", "harder", "hardest"] as const;
type Difficulty = (typeof DIFFICULTIES)[number];

const DIFFICULTY_OFFSETS: Record<Difficulty, number> = {
  easiest: -300,
  easier: -150,
  normal: 0,
  harder: 150,
  hardest: 300,
};
const BASELINE_RATING = 1500;

function pickDifficulty(min: number, max: number): Difficulty {
  const target = (min + max) / 2 - BASELINE_RATING;
  let best: Difficulty = "normal";
  let bestDist = Infinity;
  for (const d of DIFFICULTIES) {
    const dist = Math.abs(DIFFICULTY_OFFSETS[d] - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

// Convert a CSV/cache row to a normalized Puzzle.
// CSV format: FEN is *pre-setup*, moves[0] is the opponent's setup move,
// moves[1..] is the player's solution.
function fromCachedRow(row: CachedRow): Puzzle {
  const ch = new Chess(row.fen);
  const setupUci = row.moves[0]!;
  const m = ch.move({
    from: setupUci.slice(0, 2),
    to: setupUci.slice(2, 4),
    promotion: setupUci.length > 4 ? setupUci.slice(4) : undefined,
  });
  return {
    id: row.id,
    rating: row.rating,
    themes: row.themes,
    solution: row.moves.slice(1),
    fen: ch.fen(),
    pgn: "",
    initialPly: 0,
    lastMove: setupUci,
    gameId: extractGameId(row.gameUrl),
    whitePlayer: "?",
    blackPlayer: "?",
    setupSan: m?.san,
  };
}

function extractGameId(url?: string): string {
  if (!url) return "";
  // Format: https://lichess.org/<gameId>/<color>#<ply>
  const match = url.match(/lichess\.org\/([a-zA-Z0-9]+)/);
  return match?.[1] ?? "";
}

async function fetchOne(difficulty: Difficulty): Promise<Puzzle> {
  const url = `https://lichess.org/api/puzzle/next?angle=mix&difficulty=${difficulty}`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`lichess ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as LichessPuzzleResponse;
  return normalizeApi(data);
}

function normalizeApi(data: LichessPuzzleResponse): Puzzle {
  const white = data.game.players.find((p) => p.color === "white")?.name ?? "?";
  const black = data.game.players.find((p) => p.color === "black")?.name ?? "?";
  return {
    id: data.puzzle.id,
    rating: data.puzzle.rating,
    themes: data.puzzle.themes,
    solution: data.puzzle.solution,
    fen: data.puzzle.fen ?? "",
    pgn: data.game.pgn,
    initialPly: data.puzzle.initialPly,
    lastMove: data.puzzle.lastMove,
    gameId: data.game.id,
    whitePlayer: white,
    blackPlayer: black,
  };
}

// Convert an API-fetched puzzle back into the CSV format we cache
// (pre-setup FEN + moves array starting with the setup).
function apiToCacheRow(p: Puzzle): {
  id: string;
  fen: string;
  moves: string;
  rating: number;
  themes: string;
  gameUrl?: string;
} | null {
  if (!p.lastMove || !p.pgn) return null;
  // We need the PRE-setup FEN — derive it from the PGN by replaying all but
  // the final move.
  try {
    const c = new Chess();
    c.loadPgn(p.pgn);
    c.undo();
    return {
      id: p.id,
      fen: c.fen(),
      moves: [p.lastMove, ...p.solution].join(" "),
      rating: p.rating,
      themes: p.themes.join(" "),
      gameUrl: `https://lichess.org/${p.gameId}`,
    };
  } catch {
    return null;
  }
}

export async function fetchPuzzleInRange(
  min: number,
  max: number,
  themes?: string[],
  maxAttempts = 12,
): Promise<Puzzle> {
  // Cache first.
  if (countByRating(min, max, themes) > 0) {
    const row = findRandomByRating(min, max, themes);
    if (row) return fromCachedRow(row);
  }

  // Fall back to API. Themes can't be pushed down to the API endpoint we use,
  // so we filter client-side.
  const difficulty = pickDifficulty(min, max);
  let lastPuzzle: Puzzle | null = null;
  for (let i = 0; i < maxAttempts; i++) {
    const puzzle = await fetchOne(difficulty);
    lastPuzzle = puzzle;
    const row = apiToCacheRow(puzzle);
    if (row) {
      try {
        insertMany([row]);
      } catch {
        /* ignore cache write errors */
      }
    }
    const inRating = puzzle.rating >= min && puzzle.rating <= max;
    const themeOk =
      !themes || themes.length === 0 || themes.some((t) => puzzle.themes.includes(t));
    if (inRating && themeOk) return puzzle;
  }
  if (!lastPuzzle) throw new Error("no puzzle fetched");
  return lastPuzzle;
}
