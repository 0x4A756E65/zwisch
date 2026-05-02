# zwisch

> _zwischenzug_ — German for "the in-between move." A surprise move played
> between an expected exchange that changes the calculation entirely.

A terminal chess-puzzle trainer. Pulls from the Lichess puzzle database (4M+
puzzles), caches locally in SQLite, plays entirely in the terminal.

```
   ┌───┬───┬───┬───┬───┬───┬───┬───┐
 8 │ r │   │ b │ q │ k │ b │   │ r │
   ├───┼───┼───┼───┼───┼───┼───┼───┤
 7 │ p │ p │ p │ p │ · │ p │ p │ p │
   ...
```

Built with [OpenTUI](https://opentui.com), [chess.js](https://github.com/jhlywa/chess.js),
[Bun](https://bun.sh), and [`bun:sqlite`](https://bun.sh/docs/api/sqlite).

## Install & run

```bash
bun install
bun dev
```

On first launch the app downloads ~100 000 puzzles from Lichess (~20 MB on disk)
into `~/.cache/zwisch/puzzles.db`. After that it runs offline forever.

## CLI options

```
bun dev [--range LO-HI] [--cache-size N]
  --range LO-HI    starting rating range (default 1200-1800)
  --cache-size N   max puzzles to seed on first launch
                     100000  default (~20 MB)
                     500000  more variety (~100 MB)
                          0  unlimited (~6M puzzles, ~1 GB)
```

You can change the rating range and theme any time from inside the app
(press <kbd>Ctrl+G</kbd>).

## Controls

While solving:

| key             | what it does                                     |
| --------------- | ------------------------------------------------ |
| _SAN_ + ↵       | submit a move, e.g. `Nf3`, `bxc3`, `O-O`, `e8=Q` |
| <kbd>h</kbd>    | hint (3 levels: piece → from-square → full move)  |
| <kbd>?</kbd>    | help overlay                                     |
| <kbd>Ctrl+G</kbd> | open setup (rating range, themes)              |
| <kbd>Ctrl+C</kbd> | quit                                           |

After a result (correct/wrong/skipped):

| key                       | what                       |
| ------------------------- | -------------------------- |
| <kbd>n</kbd> / <kbd>↵</kbd> | next puzzle              |
| <kbd>p</kbd> / <kbd>←</kbd> | previous (browse history) |
| <kbd>→</kbd>              | next (browse history)      |
| <kbd>r</kbd>              | retry                      |
| <kbd>s</kbd>              | skip & reveal solution     |
| <kbd>y</kbd>              | yank current FEN to clipboard (OSC52) |
| <kbd>q</kbd> / <kbd>Esc</kbd> | quit                   |

Strict notation: typing `Qxe8#` when the actual move is `Qxe8+` counts as
wrong. Omitting the `+`/`#` suffix entirely is fine.

## Setup screen

Big block "ZWISCH" header (neovim-dashboard style), with:

- **Rating range** — min/max with live "matching puzzles in cache" counter
- **Themes** — free-text input or a single-select dropdown of curated presets
  (`mate`, `fork`, `pin`, `endgame`, `sacrifice`, `crushing`, …)
- <kbd>Ctrl+G</kbd> from the puzzle UI returns here; <kbd>Esc</kbd> resumes
  the current session

## Manual seeding

```bash
bun run seed                    # seed everything (~1 GB)
bun run seed --limit 50000      # seed up to 50 000 puzzles
bun run seed --min 1200 --max 1800  # only certain rating range
```

The cache lives at `~/.cache/zwisch/puzzles.db` (override with
`ZWISCH_CACHE=/path/to/file`).

## Architecture

- `src/index.tsx` — entry, CLI args, render root
- `src/app.tsx` — top-level React component (mode state machine: seed → setup → playing)
- `src/setup.tsx` — first-run / settings screen
- `src/board.tsx` — chess board, three responsive densities (wide/compact/micro)
- `src/help.tsx` — modal help overlay
- `src/lichess.ts` — fetcher (cache first, API fallback)
- `src/cache.ts` — SQLite + FTS5 themes index
- `src/seed.ts` — streams the Lichess CSV (zstd) and populates the cache
- `src/clipboard.ts` — OSC52 system clipboard

## License

MIT
