import { Chess, type Square } from "chess.js";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

const BORDER_FG = "#3b4261";
const LABEL_FG = "#565f89";
const WHITE_FG = "#e2e8f0";
const BLACK_FG = "#7aa2f7";
const EMPTY_FG = "#414868";
const HIGHLIGHT_FG = "#e0af68";

export type BoardDensity = "wide" | "compact" | "micro";

type BoardProps = {
  fen: string;
  flipped?: boolean;
  highlight?: { from: Square; to: Square } | null;
  density?: BoardDensity;
};

const TL = "┌", TR = "┐", BL = "└", BR = "┘";
const T = "┬", B = "┴", L = "├", R = "┤", X = "┼";
const H = "───", V = "│";

export function Board({
  fen,
  flipped = false,
  highlight = null,
  density = "wide",
}: BoardProps) {
  const chess = new Chess(fen);
  const board = chess.board();

  const ranks = flipped ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const files = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  if (density === "wide") return wideBoard(board, ranks, files, highlight);
  if (density === "compact") return compactBoard(board, ranks, files, highlight);
  return microBoard(board, ranks, files, highlight);
}

type Row = ReturnType<typeof Chess.prototype.board>[number];

function pieceChar(piece: Row[number]): string {
  return piece ? piece.type.toUpperCase() : "·";
}

function pieceFg(
  piece: Row[number],
  square: Square,
  highlight: { from: Square; to: Square } | null,
): string {
  if (highlight && (highlight.from === square || highlight.to === square))
    return HIGHLIGHT_FG;
  if (!piece) return EMPTY_FG;
  return piece.color === "w" ? WHITE_FG : BLACK_FG;
}

// Full grid with inter-row borders. ~36 wide × 19 tall.
function wideBoard(
  board: Row[],
  ranks: number[],
  files: number[],
  highlight: { from: Square; to: Square } | null,
) {
  const topBorder = `   ${TL}${[...Array(7)].map(() => `${H}${T}`).join("")}${H}${TR}`;
  const midBorder = `   ${L}${[...Array(7)].map(() => `${H}${X}`).join("")}${H}${R}`;
  const botBorder = `   ${BL}${[...Array(7)].map(() => `${H}${B}`).join("")}${H}${BR}`;

  return (
    <box style={{ flexDirection: "column" }}>
      <text fg={BORDER_FG}>{topBorder}</text>
      {ranks.map((rankIdx, i) => {
        const rankNumber = rankIdx + 1;
        const rowFromTop = 7 - rankIdx;
        return (
          <box key={`r-${rankIdx}`} style={{ flexDirection: "column" }}>
            <text>
              <span fg={LABEL_FG}>{` ${rankNumber} `}</span>
              <span fg={BORDER_FG}>{V}</span>
              {files.map((fileIdx, j) => {
                const piece = board[rowFromTop]?.[fileIdx] ?? null;
                const sq = `${FILES[fileIdx]}${rankNumber}` as Square;
                return (
                  <span key={`s-${j}`}>
                    <span fg={pieceFg(piece, sq, highlight)}>{` ${pieceChar(piece)} `}</span>
                    <span fg={BORDER_FG}>{V}</span>
                  </span>
                );
              })}
            </text>
            {i < ranks.length - 1 ? (
              <text fg={BORDER_FG}>{midBorder}</text>
            ) : null}
          </box>
        );
      })}
      <text fg={BORDER_FG}>{botBorder}</text>
      <text fg={LABEL_FG}>
        {"     " + files.map((f) => FILES[f]).join("   ")}
      </text>
    </box>
  );
}

// Letters spaced out, no grid lines. ~21 wide × 10 tall.
function compactBoard(
  board: Row[],
  ranks: number[],
  files: number[],
  highlight: { from: Square; to: Square } | null,
) {
  return (
    <box style={{ flexDirection: "column" }}>
      {ranks.map((rankIdx) => {
        const rankNumber = rankIdx + 1;
        const rowFromTop = 7 - rankIdx;
        return (
          <text key={`r-${rankIdx}`}>
            <span fg={LABEL_FG}>{` ${rankNumber}  `}</span>
            {files.map((fileIdx, j) => {
              const piece = board[rowFromTop]?.[fileIdx] ?? null;
              const sq = `${FILES[fileIdx]}${rankNumber}` as Square;
              return (
                <span key={`s-${j}`}>
                  <span fg={pieceFg(piece, sq, highlight)}>{pieceChar(piece)}</span>
                  <span fg={LABEL_FG}>{j < files.length - 1 ? " " : ""}</span>
                </span>
              );
            })}
          </text>
        );
      })}
      <text fg={LABEL_FG}>{"    " + files.map((f) => FILES[f]).join(" ")}</text>
    </box>
  );
}

// Single char per square, tightest possible. ~11 wide × 9 tall.
function microBoard(
  board: Row[],
  ranks: number[],
  files: number[],
  highlight: { from: Square; to: Square } | null,
) {
  return (
    <box style={{ flexDirection: "column" }}>
      {ranks.map((rankIdx) => {
        const rankNumber = rankIdx + 1;
        const rowFromTop = 7 - rankIdx;
        return (
          <text key={`r-${rankIdx}`}>
            <span fg={LABEL_FG}>{`${rankNumber} `}</span>
            {files.map((fileIdx, j) => {
              const piece = board[rowFromTop]?.[fileIdx] ?? null;
              const sq = `${FILES[fileIdx]}${rankNumber}` as Square;
              return (
                <span key={`s-${j}`} fg={pieceFg(piece, sq, highlight)}>
                  {pieceChar(piece)}
                </span>
              );
            })}
          </text>
        );
      })}
      <text fg={LABEL_FG}>{"  " + files.map((f) => FILES[f]).join("")}</text>
    </box>
  );
}
