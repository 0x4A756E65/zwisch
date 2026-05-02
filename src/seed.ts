import { Decompress } from "fzstd";
import { CACHE_PATH, insertMany, totalCount, type RawInsert } from "./cache";

const URL = "https://database.lichess.org/lichess_db_puzzle.csv.zst";
const BATCH_SIZE = 5000;

export type SeedProgress = {
  bytesDownloaded: number;
  bytesTotal: number; // 0 when unknown
  scanned: number;
  inserted: number;
  done: boolean;
};

export type SeedOptions = {
  minRating?: number;
  maxRating?: number;
  limit?: number;
  signal?: AbortSignal;
  onProgress?: (p: SeedProgress) => void;
};

export async function seedFromLichess(opts: SeedOptions = {}): Promise<SeedProgress> {
  const minRating = opts.minRating ?? 0;
  const maxRating = opts.maxRating ?? 4000;
  const limit = opts.limit ?? Infinity;
  const onProgress = opts.onProgress;

  const res = await fetch(URL, { signal: opts.signal });
  if (!res.ok || !res.body) throw new Error(`fetch failed: ${res.status}`);
  const totalBytes = Number(res.headers.get("content-length") ?? 0);

  const state: SeedProgress = {
    bytesDownloaded: 0,
    bytesTotal: totalBytes,
    scanned: 0,
    inserted: 0,
    done: false,
  };

  let buffer = "";
  let header = false;
  let batch: RawInsert[] = [];
  let stopped = false;
  const decoder = new TextDecoder();

  const flush = () => {
    if (batch.length) {
      insertMany(batch);
      state.inserted += batch.length;
      batch = [];
    }
  };

  const processLine = (line: string) => {
    if (!header) {
      header = true;
      return;
    }
    if (stopped) return;
    state.scanned++;
    const cols = line.split(",");
    if (cols.length < 9) return;
    const id = cols[0]!;
    const fen = cols[1]!;
    const moves = cols[2]!;
    const rating = parseInt(cols[3]!, 10);
    const themes = cols[7] ?? "";
    const gameUrl = cols[8] ?? "";
    if (!Number.isFinite(rating)) return;
    if (rating < minRating || rating > maxRating) return;
    if (!moves.includes(" ")) return;
    batch.push({ id, fen, moves, rating, themes, gameUrl });
    if (batch.length >= BATCH_SIZE) flush();
    if (state.inserted + batch.length >= limit) {
      flush();
      stopped = true;
    }
  };

  const decomp = new Decompress((chunk) => {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const raw = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (line.length > 0) processLine(line);
    }
  });

  const reader = res.body.getReader();
  let lastReport = Date.now();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (stopped || opts.signal?.aborted) {
      reader.cancel().catch(() => {});
      break;
    }
    state.bytesDownloaded += value.length;
    decomp.push(value, false);
    if (onProgress && Date.now() - lastReport > 200) {
      onProgress({ ...state });
      lastReport = Date.now();
    }
  }
  if (!stopped) decomp.push(new Uint8Array(0), true);
  const tail = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
  if (tail.length > 0) processLine(tail);
  flush();
  state.done = true;
  if (onProgress) onProgress({ ...state });
  return state;
}

// CLI entrypoint — when run directly, parse args and emit a text progress bar.
if (import.meta.main) {
  const args = process.argv.slice(2);
  let minRating = 0;
  let maxRating = 4000;
  let limit = Infinity;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--min" && args[i + 1]) minRating = parseInt(args[++i]!, 10);
    else if (a === "--max" && args[i + 1]) maxRating = parseInt(args[++i]!, 10);
    else if (a === "--limit" && args[i + 1]) limit = parseInt(args[++i]!, 10);
    else if (a === "--help" || a === "-h") {
      console.log(`Usage: bun run src/seed.ts [--min N] [--max N] [--limit N]
  --min N      only keep puzzles with rating >= N (default 0)
  --max N      only keep puzzles with rating <= N (default 4000)
  --limit N    stop after inserting N puzzles
Cache file: ${CACHE_PATH}`);
      process.exit(0);
    }
  }
  console.log(`cache: ${CACHE_PATH}`);
  console.log(`existing puzzles: ${totalCount()}`);
  console.log(`filter: rating ${minRating}-${maxRating}, limit ${limit === Infinity ? "∞" : limit}`);

  await seedFromLichess({
    minRating,
    maxRating,
    limit,
    onProgress: (p) => {
      const pct = p.bytesTotal ? ((p.bytesDownloaded * 100) / p.bytesTotal).toFixed(1) : "?";
      process.stdout.write(
        `\r  ↓ ${(p.bytesDownloaded / 1e6).toFixed(1)}MB / ${(p.bytesTotal / 1e6).toFixed(1)}MB (${pct}%) · scanned ${p.scanned} · inserted ${p.inserted}    `,
      );
    },
  });
  console.log(`\ndone — total in cache: ${totalCount()}`);
}
