import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { App } from "./app";

function parseArgs(argv: string[]): { min: number; max: number; cacheSize: number } {
  let min = 1200;
  let max = 1800;
  let cacheSize = 100_000;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--min" || arg === "-m") && argv[i + 1]) {
      min = parseInt(argv[++i]!, 10);
    } else if ((arg === "--max" || arg === "-M") && argv[i + 1]) {
      max = parseInt(argv[++i]!, 10);
    } else if (arg === "--range" && argv[i + 1]) {
      const [lo, hi] = argv[++i]!.split("-").map((s) => parseInt(s, 10));
      if (Number.isFinite(lo)) min = lo!;
      if (Number.isFinite(hi)) max = hi!;
    } else if (arg === "--cache-size" && argv[i + 1]) {
      cacheSize = parseInt(argv[++i]!, 10);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        `Usage: bun run src/index.tsx [--range LO-HI] [--cache-size N]
  --range LO-HI    rating range (default 1200-1800)
  --cache-size N   max puzzles to seed on first launch (default 100000, ≈20MB)
                   use 0 for unlimited (≈1GB, ~6M puzzles)`,
      );
      process.exit(0);
    }
  }
  if (min > max) [min, max] = [max, min];
  return { min, max, cacheSize };
}

const { min, max, cacheSize } = parseArgs(process.argv.slice(2));

const renderer = await createCliRenderer({ exitOnCtrlC: true });
createRoot(renderer).render(
  <App ratingMin={min} ratingMax={max} cacheSize={cacheSize} />,
);
