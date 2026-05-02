import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, renameSync } from "fs";
import { dirname } from "path";
import { homedir } from "os";

const LEGACY_CACHE_PATH = `${homedir()}/.cache/tui-chess-puzzles/puzzles.db`;
const DEFAULT_CACHE_PATH = `${homedir()}/.cache/zwisch/puzzles.db`;

export const CACHE_PATH =
  process.env.ZWISCH_CACHE ?? process.env.CHESS_PUZZLE_CACHE ?? DEFAULT_CACHE_PATH;

let db: Database | null = null;

export function getDb(): Database {
  if (db) return db;
  const dir = dirname(CACHE_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  // Migrate the legacy cache from the old project name (one-time, best-effort).
  if (
    CACHE_PATH === DEFAULT_CACHE_PATH &&
    !existsSync(CACHE_PATH) &&
    existsSync(LEGACY_CACHE_PATH)
  ) {
    try {
      renameSync(LEGACY_CACHE_PATH, CACHE_PATH);
      // Best-effort: also move the WAL/SHM sidecars so we don't lose pending writes.
      for (const suffix of ["-wal", "-shm"]) {
        const src = LEGACY_CACHE_PATH + suffix;
        const dst = CACHE_PATH + suffix;
        if (existsSync(src)) renameSync(src, dst);
      }
    } catch {
      /* ignore migration errors — fresh cache will be seeded as needed */
    }
  }
  const d = new Database(CACHE_PATH);
  d.exec("PRAGMA journal_mode = WAL;");
  d.exec(`
    CREATE TABLE IF NOT EXISTS puzzles (
      id         TEXT PRIMARY KEY,
      fen        TEXT NOT NULL,
      moves      TEXT NOT NULL,
      rating     INTEGER NOT NULL,
      themes     TEXT NOT NULL,
      game_url   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rating ON puzzles(rating);
  `);
  // FTS5 virtual table for fast theme lookups. Self-contained (not external-
  // content) — FTS5 stores its own copy. Triggers keep it in sync with puzzles.
  try {
    d.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS puzzles_themes USING fts5(
        themes, tokenize='unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS puzzles_ai AFTER INSERT ON puzzles BEGIN
        INSERT INTO puzzles_themes(rowid, themes) VALUES (new.rowid, new.themes);
      END;
      CREATE TRIGGER IF NOT EXISTS puzzles_ad AFTER DELETE ON puzzles BEGIN
        DELETE FROM puzzles_themes WHERE rowid = old.rowid;
      END;
      CREATE TRIGGER IF NOT EXISTS puzzles_au AFTER UPDATE ON puzzles BEGIN
        DELETE FROM puzzles_themes WHERE rowid = old.rowid;
        INSERT INTO puzzles_themes(rowid, themes) VALUES (new.rowid, new.themes);
      END;
    `);
    // Backfill if FTS index is missing or stale (e.g., upgrading from older
    // schema where FTS didn't exist or was external-content).
    const row = d
      .query(
        `SELECT (SELECT COUNT(*) FROM puzzles) AS p,
                (SELECT COUNT(*) FROM puzzles_themes WHERE puzzles_themes MATCH 'mate') AS f`,
      )
      .get() as { p: number; f: number };
    if (row.p > 0 && row.f === 0) {
      d.exec(`DELETE FROM puzzles_themes`);
      d.exec(
        `INSERT INTO puzzles_themes(rowid, themes) SELECT rowid, themes FROM puzzles`,
      );
    }
  } catch {
    // FTS5 not available — buildThemeWhere will fall back to LIKE.
  }
  db = d;
  return d;
}

// Raw row matching the lichess CSV structure (FEN is pre-setup, moves[0]
// is the opponent setup move).
export type CachedRow = {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  themes: string[];
  gameUrl?: string;
};

function buildThemeWhere(themes: string[] | undefined): { sql: string; params: string[] } {
  if (!themes || themes.length === 0) return { sql: "", params: [] };
  // Use FTS5 MATCH for fast theme lookup. We OR-join the requested themes.
  const matchExpr = themes.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
  return {
    sql: ` AND rowid IN (SELECT rowid FROM puzzles_themes WHERE puzzles_themes MATCH ?)`,
    params: [matchExpr],
  };
}

export function findRandomByRating(
  min: number,
  max: number,
  themes?: string[],
): CachedRow | null {
  const where = buildThemeWhere(themes);
  const row = getDb()
    .query(
      `SELECT id, fen, moves, rating, themes, game_url
       FROM puzzles WHERE rating BETWEEN ? AND ?${where.sql}
       ORDER BY RANDOM() LIMIT 1`,
    )
    .get(min, max, ...where.params) as
    | {
        id: string;
        fen: string;
        moves: string;
        rating: number;
        themes: string;
        game_url: string | null;
      }
    | null;
  if (!row) return null;
  return {
    id: row.id,
    fen: row.fen,
    moves: row.moves.split(" "),
    rating: row.rating,
    themes: row.themes.split(" ").filter(Boolean),
    gameUrl: row.game_url ?? undefined,
  };
}

export function countByRating(
  min: number,
  max: number,
  themes?: string[],
): number {
  const where = buildThemeWhere(themes);
  const r = getDb()
    .query(`SELECT COUNT(*) AS c FROM puzzles WHERE rating BETWEEN ? AND ?${where.sql}`)
    .get(min, max, ...where.params) as { c: number };
  return r.c;
}

export function totalCount(): number {
  const r = getDb()
    .query(`SELECT COUNT(*) AS c FROM puzzles`)
    .get() as { c: number };
  return r.c;
}

export type RawInsert = {
  id: string;
  fen: string;
  moves: string;
  rating: number;
  themes: string;
  gameUrl?: string;
};

export function insertMany(rows: RawInsert[]) {
  if (rows.length === 0) return;
  const stmt = getDb().prepare(
    `INSERT OR IGNORE INTO puzzles (id, fen, moves, rating, themes, game_url)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const tx = getDb().transaction((items: RawInsert[]) => {
    for (const r of items) {
      stmt.run(r.id, r.fen, r.moves, r.rating, r.themes, r.gameUrl ?? null);
    }
  });
  tx(rows);
}
