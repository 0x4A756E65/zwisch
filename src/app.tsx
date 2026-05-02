import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { TextAttributes } from "@opentui/core";
import { Chess, type Square } from "chess.js";
import { Board, type BoardDensity } from "./board";
import { fetchPuzzleInRange, type Puzzle } from "./lichess";
import { totalCount } from "./cache";
import { seedFromLichess, type SeedProgress } from "./seed";
import { SetupScreen, type SetupConfig } from "./setup";
import { copyToClipboard } from "./clipboard";
import { HelpOverlay } from "./help";

type AttemptStatus = "playing" | "correct" | "wrong" | "skipped";

type Attempt = {
  puzzle: Puzzle;
  movesPlayed: string[];
  status: AttemptStatus;
  feedback: string;
  startedAt: number;
  elapsedMs: number | null;
  hintLevel: number; // 0 = none, 1 = piece, 2 = piece+from, 3 = full move
};

const C = {
  border: "#3b4261",
  borderActive: "#7dcfff",
  title: "#7aa2f7",
  titleActive: "#7dcfff",
  text: "#c0caf5",
  muted: "#565f89",
  ok: "#9ece6a",
  err: "#f7768e",
  warn: "#e0af68",
  accent: "#bb9af7",
  hint: "#7dcfff",
};

function fmtMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function startFen(puzzle: Puzzle): string {
  if (puzzle.fen) return puzzle.fen;
  const c = new Chess();
  c.loadPgn(puzzle.pgn);
  return c.fen();
}

function buildBoard(attempt: Attempt): Chess {
  const c = new Chess(startFen(attempt.puzzle));
  for (const uci of attempt.movesPlayed) {
    c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci.slice(4) : undefined,
    });
  }
  return c;
}

function uciOf(move: { from: string; to: string; promotion?: string }): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

// Convert a UCI move to SAN given a starting FEN. Returns the UCI on failure.
function uciToSan(fen: string, uci: string): string {
  try {
    const c = new Chess(fen);
    const m = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci.slice(4) : undefined,
    });
    return m?.san ?? uci;
  } catch {
    return uci;
  }
}

function lastMoveSquares(attempt: Attempt): { from: Square; to: Square } | null {
  const last = attempt.movesPlayed[attempt.movesPlayed.length - 1];
  if (!last) {
    if (attempt.puzzle.lastMove) {
      return {
        from: attempt.puzzle.lastMove.slice(0, 2) as Square,
        to: attempt.puzzle.lastMove.slice(2, 4) as Square,
      };
    }
    return null;
  }
  return { from: last.slice(0, 2) as Square, to: last.slice(2, 4) as Square };
}

// Format a last-move readout like "Bb6 → Bc7", with capture (×), check (+),
// mate (#), promotion (=Q) and castling shortcuts.
type LastMoveDisplay =
  | {
      kind: "normal";
      piece: string;
      from: Square;
      to: Square;
      sep: string; // → or ×
      suffix: string; // "", "+", "#"
      promotion: string; // "", "=Q", etc.
    }
  | { kind: "castle"; text: string };

function lastMoveDisplay(
  board: Chess,
  from: Square,
  to: Square,
  san: string | null,
): LastMoveDisplay {
  const checkSuffix = san?.endsWith("#") ? "#" : san?.endsWith("+") ? "+" : "";
  if (san === "O-O" || san === "O-O+" || san === "O-O#") {
    return { kind: "castle", text: "O-O" + checkSuffix };
  }
  if (san === "O-O-O" || san === "O-O-O+" || san === "O-O-O#") {
    return { kind: "castle", text: "O-O-O" + checkSuffix };
  }
  const isCapture = !!san?.includes("x");
  const promoMatch = san?.match(/=([QRBN])/);
  const promotion = promoMatch ? `=${promoMatch[1]}` : "";
  const p = board.get(to);
  const piece = !p || p.type === "p" ? "" : p.type.toUpperCase();
  return {
    kind: "normal",
    piece,
    from,
    to,
    sep: isCapture ? "×" : "→",
    suffix: checkSuffix,
    promotion,
  };
}

// Get SAN of the last move (opponent setup or last-played reply).
function lastMoveSan(attempt: Attempt): string | null {
  if (attempt.movesPlayed.length > 0) {
    const c = new Chess(startFen(attempt.puzzle));
    let lastSan: string | null = null;
    for (const uci of attempt.movesPlayed) {
      const m = c.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci.slice(4) : undefined,
      });
      if (m) lastSan = m.san;
    }
    return lastSan;
  }
  if (attempt.puzzle.setupSan) return attempt.puzzle.setupSan;
  if (attempt.puzzle.lastMove && attempt.puzzle.pgn) {
    try {
      const c = new Chess();
      c.loadPgn(attempt.puzzle.pgn);
      const hist = c.history();
      return hist[hist.length - 1] ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

// Convert UCI solution to a list of SAN strings for display.
function solutionSan(puzzle: Puzzle): { san: string[]; startFullmove: number; startTurn: "w" | "b" } {
  const c = new Chess(startFen(puzzle));
  const san: string[] = [];
  for (const uci of puzzle.solution) {
    const m = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci.slice(4) : undefined,
    });
    if (m) san.push(m.san);
  }
  const start = new Chess(startFen(puzzle));
  return {
    san,
    startFullmove: Number(start.fen().split(" ")[5]),
    startTurn: start.turn(),
  };
}

// Compute the last N moves actually played up to current position.
// Uses PGN if available (full game history); otherwise just the puzzle's
// setup move + any moves played in the puzzle.
function recentHistory(
  attempt: Attempt,
  n = 4,
): { san: string; moveNum: number; turn: "w" | "b" }[] {
  const c = new Chess();
  let plyOffset = 0;

  if (attempt.puzzle.pgn) {
    try {
      c.loadPgn(attempt.puzzle.pgn);
    } catch {
      // fall through
    }
  } else {
    // Cached puzzle: derive starting position from FEN with setup applied,
    // then prepend the setup move into the history we'll show.
    const startCh = new Chess(startFen(attempt.puzzle));
    const fenParts = startCh.fen().split(" ");
    const fullmove = Number(fenParts[5]);
    const turn = fenParts[1];
    // Ply at the post-setup position (i.e. moves already played up to here).
    plyOffset = (fullmove - 1) * 2 + (turn === "b" ? 1 : 0);
    if (attempt.puzzle.setupSan) {
      // We can't replay setup_san on chess.js without the pre-setup FEN,
      // but we want to display it. Inject it as a virtual prior history entry.
      // We'll handle this below by combining histories.
    }
    // Initialize chess.js at the post-setup position so we can replay puzzle moves.
    c.load(startFen(attempt.puzzle));
  }

  for (const uci of attempt.movesPlayed) {
    try {
      c.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci.slice(4) : undefined,
      });
    } catch {
      break;
    }
  }

  let hist: { san: string; ply: number }[];
  if (attempt.puzzle.pgn) {
    hist = c.history().map((san, i) => ({ san, ply: i + 1 }));
  } else {
    // Synthesize history: setup move (if known) at plyOffset, then puzzle moves.
    const playedSans = c.history();
    const entries: { san: string; ply: number }[] = [];
    if (attempt.puzzle.setupSan) {
      entries.push({ san: attempt.puzzle.setupSan, ply: plyOffset });
    }
    for (let i = 0; i < playedSans.length; i++) {
      entries.push({ san: playedSans[i]!, ply: plyOffset + 1 + i });
    }
    hist = entries;
  }

  const startIdx = Math.max(0, hist.length - n);
  return hist.slice(startIdx).map(({ san, ply }) => ({
    san,
    moveNum: Math.ceil(ply / 2),
    turn: ply % 2 === 1 ? "w" : "b",
  }));
}

function formatMovePairs(
  moves: { san: string; moveNum: number; turn: "w" | "b" }[],
): string {
  let out = "";
  let lastShown = -1;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    if (m.turn === "w") {
      out += `${m.moveNum}.${m.san} `;
    } else {
      out += i === 0 || lastShown !== m.moveNum ? `${m.moveNum}...${m.san} ` : `${m.san} `;
    }
    lastShown = m.moveNum;
  }
  return out.trim();
}

type Props = { ratingMin: number; ratingMax: number; cacheSize: number };

type Mode = "seed" | "setup" | "playing";

export function App({ ratingMin, ratingMax, cacheSize }: Props) {
  const renderer = useRenderer();
  const { width: termW, height: termH } = useTerminalDimensions();
  const [session, setSession] = useState<Attempt[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isFetching, setIsFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [, setTick] = useState(0);
  const fetchingRef = useRef(false);
  const sessionStartRef = useRef<number>(Date.now());

  // App mode + active config (rating range + themes).
  const [config, setConfig] = useState<SetupConfig>({
    ratingMin,
    ratingMax,
    themes: [],
  });
  const [mode, setMode] = useState<Mode>(
    totalCount() === 0 ? "seed" : "setup",
  );

  const [seedProgress, setSeedProgress] = useState<SeedProgress | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const seedStartedRef = useRef(false);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (mode !== "seed" || seedStartedRef.current) return;
    seedStartedRef.current = true;
    seedFromLichess({
      limit: cacheSize > 0 ? cacheSize : undefined,
      onProgress: (p) => setSeedProgress(p),
    })
      .then(() => setMode("setup"))
      .catch((err) => {
        setSeedError(err instanceof Error ? err.message : String(err));
        setMode("setup");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const current = session[currentIdx];
  const isAtLatest = currentIdx === session.length - 1;
  const isPlaying = current?.status === "playing" && isAtLatest;

  async function loadNext() {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    setIsFetching(true);
    setFetchError(null);
    try {
      const puzzle = await fetchPuzzleInRange(
        config.ratingMin,
        config.ratingMax,
        config.themes.length > 0 ? config.themes : undefined,
      );
      const attempt: Attempt = {
        puzzle,
        movesPlayed: [],
        status: "playing",
        feedback: "Your move.",
        startedAt: Date.now(),
        elapsedMs: null,
        hintLevel: 0,
      };
      setSession((prev) => {
        const next = [...prev, attempt];
        setCurrentIdx(next.length - 1);
        return next;
      });
      setInput("");
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsFetching(false);
      fetchingRef.current = false;
    }
  }

  // (loadNext is triggered explicitly when transitioning out of setup)

  function updateCurrent(patch: Partial<Attempt>) {
    setSession((prev) => {
      const next = [...prev];
      const cur = next[currentIdx];
      if (!cur) return prev;
      const merged: Attempt = { ...cur, ...patch };
      if (
        cur.status === "playing" &&
        merged.status !== "playing" &&
        merged.elapsedMs === null
      ) {
        merged.elapsedMs = Date.now() - cur.startedAt;
      }
      if (cur.status !== "playing" && merged.status === "playing") {
        merged.startedAt = Date.now();
        merged.elapsedMs = null;
      }
      next[currentIdx] = merged;
      return next;
    });
  }

  function applyMoveAttempt(typed: string) {
    if (!current || current.status !== "playing") return;
    const trimmed = typed.trim();
    if (!trimmed) return;
    const board = buildBoard(current);
    let result;
    try {
      result = board.move(trimmed, { strict: false });
    } catch {
      result = null;
    }
    if (!result) {
      updateCurrent({ feedback: `illegal: "${trimmed}"` });
      setInput("");
      return;
    }
    const playerUci = uciOf(result);
    const expected = current.puzzle.solution[current.movesPlayed.length];
    if (playerUci !== expected) {
      const expectedSan = expected ? uciToSan(buildBoard(current).fen(), expected) : "";
      updateCurrent({
        status: "wrong",
        feedback: `wrong — expected ${expectedSan || expected}`,
      });
      setInput("");
      return;
    }
    // Right move, but check whether the user's check/mate annotation was
    // accurate. If they typed +/# we hold them to it. Omitting the suffix
    // is fine.
    const typedSuffix = (trimmed.match(/[+#]$/) ?? [""])[0];
    const actualSuffix = (result.san.match(/[+#]$/) ?? [""])[0];
    if (typedSuffix && typedSuffix !== actualSuffix) {
      updateCurrent({
        status: "wrong",
        feedback: `wrong notation — you typed ${trimmed}, was ${result.san}`,
      });
      setInput("");
      return;
    }
    const movesPlayed = [...current.movesPlayed, playerUci];
    const opponentUci = current.puzzle.solution[movesPlayed.length];
    if (opponentUci) movesPlayed.push(opponentUci);
    const solved = movesPlayed.length >= current.puzzle.solution.length;
    updateCurrent({
      movesPlayed,
      status: solved ? "correct" : "playing",
      feedback: solved ? "solved!" : "correct — your move",
    });
    setInput("");
  }

  function skipCurrent() {
    if (!current || current.status !== "playing") return;
    updateCurrent({
      status: "skipped",
      feedback: "skipped — solution revealed",
    });
    setInput("");
  }

  function retryCurrent() {
    if (!current) return;
    updateCurrent({
      movesPlayed: [],
      status: "playing",
      feedback: "retrying — your move",
      hintLevel: 0,
    });
    setInput("");
  }

  function showHint() {
    if (!current || current.status !== "playing") return;
    const expected = current.puzzle.solution[current.movesPlayed.length];
    if (!expected) return;
    const fen = buildBoard(current).fen();
    const ch = new Chess(fen);
    let move;
    try {
      move = ch.move({
        from: expected.slice(0, 2),
        to: expected.slice(2, 4),
        promotion: expected.length > 4 ? expected.slice(4) : undefined,
      });
    } catch {
      return;
    }
    if (!move) return;
    const next = Math.min(3, current.hintLevel + 1);
    const pieceName = pieceFullName(move.piece);
    let msg: string;
    if (next === 1) msg = `hint: move your ${pieceName}`;
    else if (next === 2) msg = `hint: move your ${pieceName} from ${move.from}`;
    else msg = `hint: ${move.san}`;
    updateCurrent({ feedback: msg, hintLevel: next });
  }

  function yankFen() {
    if (!current) return;
    const fen = buildBoard(current).fen();
    copyToClipboard(fen);
    updateCurrent({ feedback: `copied FEN to clipboard` });
  }

  function goPrev() {
    if (currentIdx > 0) setCurrentIdx(currentIdx - 1);
  }

  function goNext() {
    if (currentIdx < session.length - 1) setCurrentIdx(currentIdx + 1);
    else if (current && current.status !== "playing") loadNext();
  }

  useKeyboard((key) => {
    if (key.ctrl && key.name === "c") {
      renderer.destroy();
      process.exit(0);
    }
    if (mode !== "playing") return;

    // Help is modal — only accept ? / esc when shown.
    if (showHelp) {
      if (
        key.name === "escape" ||
        (key.shift && key.name === "/") ||
        key.sequence === "?"
      ) {
        setShowHelp(false);
      }
      return;
    }
    if (key.sequence === "?" || (key.shift && key.name === "/")) {
      setShowHelp(true);
      return;
    }

    if (key.ctrl && key.name === "g") {
      setMode("setup");
      return;
    }
    if (isFetching) return;
    if (!current) return;

    // Yank FEN to clipboard works any time.
    if (key.name === "y" && !key.ctrl && !isPlaying) {
      yankFen();
      return;
    }

    // Hint while playing.
    if (key.name === "h" && isPlaying) {
      // Only intercept if input is empty (don't interfere with typing moves
      // that contain h, like "h4").
      if (input.length === 0) {
        showHint();
        return;
      }
    }

    if (!isPlaying && (key.name === "q" || key.name === "escape")) {
      renderer.destroy();
      process.exit(0);
      return;
    }

    if (key.name === "left") return goPrev();
    if (key.name === "right") return goNext();

    if (!isPlaying) {
      if (key.name === "n" || key.name === "return") return goNext();
      if (key.name === "p") return goPrev();
      if (key.name === "r") return retryCurrent();
      if (key.name === "s") return skipCurrent();
      if (key.name === "y") {
        yankFen();
        return;
      }
    }
  });

  // ---- Memoized chess.js work — must run unconditionally (hooks rule). ----

  const board = useMemo(
    () => (current ? buildBoard(current) : null),
    [current?.puzzle.id, current?.movesPlayed],
  );
  const fen = useMemo(() => board?.fen() ?? "", [board]);
  const playerColor = useMemo(
    () => (current ? new Chess(startFen(current.puzzle)).turn() : "w"),
    [current?.puzzle.id],
  );
  const flipped = playerColor === "b";
  const highlight = useMemo(
    () => (current ? lastMoveSquares(current) : null),
    [current?.puzzle.id, current?.movesPlayed],
  );
  const lastSan = useMemo(
    () => (current ? lastMoveSan(current) : null),
    [current?.puzzle.id, current?.movesPlayed],
  );
  // Show all moves played within the puzzle (plus setup), up to a generous cap.
  const history = useMemo(
    () => (current ? recentHistory(current, 12) : []),
    [current?.puzzle.id, current?.movesPlayed],
  );
  const historyText = useMemo(() => formatMovePairs(history), [history]);
  const showSolution =
    !!current && current.status !== "playing" && current.status !== "correct";
  const sol = useMemo(
    () => (showSolution && current ? solutionSan(current.puzzle) : null),
    [current?.puzzle.id, showSolution],
  );
  const solutionText = useMemo(
    () =>
      sol && current
        ? formatMovePairs(
            sol.san.map((san, i) => {
              const ply = current.puzzle.initialPly + 1 + i;
              return {
                san,
                moveNum: Math.ceil(ply / 2),
                turn: ply % 2 === 1 ? ("w" as const) : ("b" as const),
              };
            }),
          )
        : "",
    [sol, current?.puzzle.initialPly],
  );

  // ---- Render ----

  if (mode === "seed") {
    const p = seedProgress;
    // Progress is by puzzle count (we stop once limit is hit), not bytes.
    const target = cacheSize > 0 ? cacheSize : 0;
    const pct =
      target > 0 && p
        ? Math.min(100, (p.inserted * 100) / target)
        : p && p.bytesTotal > 0
        ? (p.bytesDownloaded * 100) / p.bytesTotal
        : 0;
    const barWidth = 40;
    const filled = Math.max(0, Math.min(barWidth, Math.round((pct * barWidth) / 100)));
    const bar = "█".repeat(filled) + "░".repeat(barWidth - filled);
    return (
      <box
        style={{
          flexGrow: 1,
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          gap: 1,
        }}
      >
        <text fg={C.title}>♞ zwisch · first-time setup</text>
        <text fg={C.muted}>
          {target > 0
            ? `seeding ${target.toLocaleString()} puzzles from lichess (one-time)`
            : "seeding all lichess puzzles (~1GB, one-time)"}
        </text>
        <text fg={C.text}>
          <span fg={C.borderActive}>{bar}</span>
          {`  ${pct.toFixed(1)}%`}
        </text>
        <text fg={C.muted}>
          {p
            ? `inserted ${p.inserted.toLocaleString()}${target > 0 ? ` / ${target.toLocaleString()}` : ""} · scanned ${p.scanned.toLocaleString()}`
            : "connecting…"}
        </text>
        <text fg={C.muted}>Ctrl+C to quit</text>
      </box>
    );
  }

  if (mode === "setup") {
    const hasSession = session.length > 0;
    return (
      <SetupScreen
        initial={config}
        onStart={(cfg) => {
          const changed =
            cfg.ratingMin !== config.ratingMin ||
            cfg.ratingMax !== config.ratingMax ||
            cfg.themes.join(",") !== config.themes.join(",");
          setConfig(cfg);
          setMode("playing");
          // Load a new puzzle when settings changed, OR if we don't have one yet.
          if (changed || !hasSession) {
            // Defer to next tick so config state is applied before fetch.
            queueMicrotask(() => loadNext());
          }
        }}
        onCancel={hasSession ? () => setMode("playing") : undefined}
        onQuit={() => {
          renderer.destroy();
          process.exit(0);
        }}
      />
    );
  }

  if (isFetching && session.length === 0) {
    return (
      <box style={{ flexGrow: 1, justifyContent: "center", alignItems: "center" }}>
        <text fg={C.muted}>fetching puzzle…</text>
      </box>
    );
  }

  if (fetchError && session.length === 0) {
    return (
      <box style={{ flexGrow: 1, justifyContent: "center", alignItems: "center" }}>
        <text fg={C.err}>fetch failed: {fetchError}</text>
        <text fg={C.muted}>Ctrl+C to quit</text>
      </box>
    );
  }

  if (!current || !board) return <box />;
  const puzzleElapsedMs = current.elapsedMs ?? Date.now() - current.startedAt;
  const sessionElapsedMs = Date.now() - sessionStartRef.current;
  const correctCount = session.filter((a) => a.status === "correct").length;
  const wrongCount = session.filter((a) => a.status === "wrong").length;
  const skippedCount = session.filter((a) => a.status === "skipped").length;

  const statusFg =
    current.status === "correct"
      ? C.ok
      : current.status === "wrong"
      ? C.err
      : current.status === "skipped"
      ? C.warn
      : C.text;

  const inputBorder = isPlaying ? C.borderActive : C.border;

  // Pick board density + whether to show the side tab based on terminal size.
  // Wide board needs 19 vertical rows; with header/info/line/input/status it
  // needs ~30 rows total. Be conservative so the wide board never clips.
  const showSideTab = termW >= 95;
  const widthForBoard = termW - (showSideTab ? 32 : 0);
  const density: BoardDensity =
    widthForBoard >= 42 && termH >= 30
      ? "wide"
      : widthForBoard >= 22 && termH >= 18
      ? "compact"
      : "micro";

  return (
    <box style={{ flexGrow: 1, flexDirection: "column" }}>
      {/* Top strip — small zwisch on the left, meta on the right */}
      <box
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingLeft: 1,
          paddingRight: 1,
        }}
      >
        <text fg={C.title} attributes={TextAttributes.BOLD}>♞ zwisch</text>
        <text fg={C.muted}>
          range {config.ratingMin}-{config.ratingMax}
          {config.themes.length > 0 ? ` · ${config.themes.join(",")}` : ""} · puzzle{" "}
          {currentIdx + 1} of {session.length}
        </text>
      </box>

      {/* Main area: board front-and-center, session as narrow side tab */}
      <box style={{ flexDirection: "row", flexGrow: 1 }}>
        {/* MAIN: board (centered), then info + line below */}
        <box style={{ flexDirection: "column", flexGrow: 1 }}>
          <Panel title="board" grow>
            <box
              style={{
                flexGrow: 1,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Board
                fen={fen}
                flipped={flipped}
                highlight={highlight}
                density={density}
              />
            </box>
          </Panel>

          <Panel title="info">
            <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <text fg={statusFg}>
                {statusSymbol(current.status)} {current.feedback}
                <span fg={C.muted}>{"  · playing "}</span>
                <span fg={playerColor === "w" ? "#ffffff" : "#7aa2f7"}>
                  {playerColor === "w" ? "white" : "black"}
                </span>
              </text>
              <text>
                {current.puzzle.gameId ? (
                  <a
                    href={`https://lichess.org/${current.puzzle.gameId}`}
                    fg={C.hint}
                  >
                    {current.puzzle.id}
                  </a>
                ) : (
                  <span fg={C.muted}>{current.puzzle.id}</span>
                )}
                <span fg={C.muted}> · {current.puzzle.rating}</span>
              </text>
            </box>
          </Panel>

          <Panel title="history">
            <text fg={C.text}>{historyText || "(no moves yet)"}</text>
            {solutionText ? (
              <text>
                <span fg={C.muted}>solution: </span>
                <span fg={C.warn}>{solutionText}</span>
              </text>
            ) : null}
          </Panel>
        </box>

        {/* SIDE TAB: narrow session list (hidden on small terminals) */}
        {showSideTab ? (
          <box style={{ flexDirection: "column", width: 30 }}>
          <Panel title="session" grow>
            {session.length === 0 ? (
              <text fg={C.muted}>(empty)</text>
            ) : (
              session.map((a, i) => {
                const isCur = i === currentIdx;
                const elapsed =
                  a.elapsedMs ?? (i === currentIdx ? Date.now() - a.startedAt : 0);
                const sym = statusSymbol(a.status);
                const symColor =
                  a.status === "correct"
                    ? C.ok
                    : a.status === "wrong"
                    ? C.err
                    : a.status === "skipped"
                    ? C.warn
                    : C.hint;
                const rowFg = isCur ? C.text : C.muted;
                return (
                  <box key={`s-${i}`} style={{ flexDirection: "row" }}>
                    <text fg={isCur ? C.borderActive : C.muted}>
                      {isCur ? "▸ " : "  "}
                    </text>
                    <text fg={symColor}>{sym} </text>
                    <text fg={rowFg}>
                      {String(i + 1).padStart(2, " ")}.{" "}
                    </text>
                    <text fg={rowFg}>{String(a.puzzle.rating).padStart(4, " ")} </text>
                    <text fg={C.muted}>{fmtMs(elapsed).padStart(5, " ")}</text>
                  </box>
                );
              })
            )}
          </Panel>
        </box>
        ) : null}
      </box>

      {/* Input panel */}
      <box
        style={{
          border: true,
          borderColor: inputBorder,
          height: 3,
        }}
        title={isPlaying ? " move " : " move (locked) "}
        titleAlignment="left"
      >
        <input
          placeholder={isPlaying ? "› type SAN (Nf3, bxc3, O-O, e8=Q)…" : "—"}
          value={input}
          onInput={setInput}
          onSubmit={() => applyMoveAttempt(input)}
          focused={isPlaying}
        />
      </box>

      {/* Bottom status bar — single line, lazygit-style */}
      <box
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          paddingLeft: 1,
          paddingRight: 1,
        }}
      >
        <box style={{ flexDirection: "row" }}>
          {(isPlaying
            ? [
                ["⏎", "submit"],
                ["h", "hint"],
                ["?", "help"],
                ["^G", "setup"],
                ["^C", "quit"],
              ]
            : [
                ["n/⏎", "next"],
                ["←→", "browse"],
                ["r", "retry"],
                ["s", "skip"],
                ["y", "copy fen"],
                ["?", "help"],
                ["^G", "setup"],
                ["q", "quit"],
              ]
          ).map(([k, label], i) => (
            <box key={`kh-${i}`} style={{ flexDirection: "row" }}>
              {i > 0 ? <text fg={C.muted}>{"  "}</text> : null}
              <text fg={C.hint}>{k}</text>
              <text fg={C.muted}> {label}</text>
            </box>
          ))}
        </box>
        <box style={{ flexDirection: "row" }}>
          <text fg={C.muted}>⏱ </text>
          <text fg={C.text}>{fmtMs(puzzleElapsedMs)}</text>
          <text fg={C.muted}> / {fmtMs(sessionElapsedMs)}    </text>
          <text fg={C.ok}>✓{correctCount} </text>
          <text fg={C.err}>✗{wrongCount} </text>
          <text fg={C.warn}>⤳{skippedCount}</text>
        </box>
      </box>

      {showHelp ? <HelpOverlay onClose={() => setShowHelp(false)} /> : null}
    </box>
  );
}

function Panel({
  title,
  children,
  minWidth,
  grow,
}: {
  title: string;
  children: ReactNode;
  minWidth?: number;
  grow?: boolean;
}) {
  return (
    <box
      style={{
        border: true,
        borderColor: C.border,
        paddingLeft: 1,
        paddingRight: 1,
        flexDirection: "column",
        ...(minWidth ? { minWidth } : {}),
        ...(grow ? { flexGrow: 1 } : {}),
      }}
      title={` ${title} `}
      titleAlignment="left"
    >
      {children}
    </box>
  );
}

function pieceFullName(p: string): string {
  switch (p) {
    case "p":
      return "pawn";
    case "n":
      return "knight";
    case "b":
      return "bishop";
    case "r":
      return "rook";
    case "q":
      return "queen";
    case "k":
      return "king";
    default:
      return p;
  }
}

function statusSymbol(s: AttemptStatus): string {
  switch (s) {
    case "correct":
      return "✓";
    case "wrong":
      return "✗";
    case "skipped":
      return "⤳";
    case "playing":
      return "▸";
  }
}

