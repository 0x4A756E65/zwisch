import { useState } from "react";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { countByRating } from "./cache";

const C = {
  border: "#3b4261",
  borderActive: "#7dcfff",
  title: "#7aa2f7",
  text: "#c0caf5",
  muted: "#565f89",
  hint: "#7dcfff",
  ok: "#9ece6a",
  err: "#f7768e",
  warn: "#e0af68",
};

// Curated popular themes for the single-select preset list. Users can still
// type space-separated themes in the text input for multi-theme filters.
const THEME_PRESETS = [
  { name: "any", description: "no theme filter — full mix" },
  { name: "mate", description: "any forced mate" },
  { name: "mateIn1", description: "mate in one" },
  { name: "mateIn2", description: "mate in two" },
  { name: "mateIn3", description: "mate in three" },
  { name: "fork", description: "attack two pieces at once" },
  { name: "pin", description: "piece can't move without exposing a more valuable one" },
  { name: "skewer", description: "valuable piece in front of less valuable" },
  { name: "discoveredAttack", description: "moving one piece reveals an attack" },
  { name: "sacrifice", description: "give up material for advantage" },
  { name: "deflection", description: "force a piece off a key square" },
  { name: "attraction", description: "force a piece to a bad square" },
  { name: "clearance", description: "clear a square or line" },
  { name: "interference", description: "interpose a piece between attacker and target" },
  { name: "middlegame", description: "middlegame puzzles" },
  { name: "endgame", description: "endgame puzzles" },
  { name: "opening", description: "opening puzzles" },
  { name: "kingsideAttack", description: "attack on the kingside" },
  { name: "queensideAttack", description: "attack on the queenside" },
  { name: "backRankMate", description: "mate on the back rank" },
  { name: "smotheredMate", description: "mate by knight, king blocked by own pieces" },
  { name: "advancedPawn", description: "advanced pawn deep in enemy territory" },
  { name: "passedPawn", description: "pawn with no opposing pawns to stop it" },
  { name: "crushing", description: "+5 advantage or more" },
  { name: "advantage", description: "+2 to +5 advantage" },
];

export type SetupConfig = {
  ratingMin: number;
  ratingMax: number;
  themes: string[];
};

type Props = {
  initial: SetupConfig;
  onStart: (cfg: SetupConfig) => void;
  onCancel?: () => void; // shown when accessible from playing screen
  onQuit: () => void;
};

type Field = "min" | "max" | "themes" | "presets";

export function SetupScreen({ initial, onStart, onCancel, onQuit }: Props) {
  const { width: termW, height: termH } = useTerminalDimensions();
  const [minStr, setMinStr] = useState(String(initial.ratingMin));
  const [maxStr, setMaxStr] = useState(String(initial.ratingMax));
  const [themesStr, setThemesStr] = useState(initial.themes.join(" "));
  const [field, setField] = useState<Field>("min");

  // Responsive sizing — fit everything to the terminal without scrolling.
  const panelWidth = Math.max(36, Math.min(76, termW - 4));
  const headerStyle: "block" | "tiny" | "plain" =
    termH >= 30 && termW >= 60
      ? "block"
      : termH >= 22 && termW >= 36
      ? "tiny"
      : "plain";
  const showSubtitle = termH >= 18;
  const showPresets = termH >= 16;
  const ratingHorizontal = panelWidth >= 56;
  // Select height — adapt to remaining vertical space; floor at 4, cap at 10.
  const selectHeight = Math.max(4, Math.min(10, termH - 18));

  const parseConfig = (): SetupConfig | null => {
    const min = parseInt(minStr, 10);
    const max = parseInt(maxStr, 10);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    const themes = themesStr
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    return { ratingMin: lo, ratingMax: hi, themes };
  };

  const cfg = parseConfig();
  const matchCount = cfg
    ? countByRating(cfg.ratingMin, cfg.ratingMax, cfg.themes)
    : 0;

  useKeyboard((key) => {
    if (key.ctrl && key.name === "c") return onQuit();
    if (key.name === "escape") {
      if (onCancel) return onCancel();
      return onQuit();
    }

    if (key.name === "tab") {
      const order: Field[] = ["min", "max", "themes", "presets"];
      const i = order.indexOf(field);
      const next = key.shift
        ? order[(i - 1 + order.length) % order.length]!
        : order[(i + 1) % order.length]!;
      setField(next);
      return;
    }

    // While in presets, the <select> handles up/down/enter via its own focus.
    // Outside of presets, return submits.
    if (field !== "presets" && key.name === "return" && cfg) {
      onStart(cfg);
    }
  });

  return (
    <box
      style={{
        flexGrow: 1,
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: showSubtitle ? 1 : 0,
        padding: 1,
      }}
    >
      {/* Header — scales with available space */}
      {headerStyle === "block" ? (
        <ascii-font text="ZWISCH" font="block" color={C.title} />
      ) : headerStyle === "tiny" ? (
        <ascii-font text="ZWISCH" font="tiny" color={C.title} />
      ) : (
        <text fg={C.title}>♞ ZWISCH</text>
      )}
      {showSubtitle ? (
        <text fg={C.muted}>the in-between move · terminal chess puzzles</text>
      ) : null}

      {/* Rating row */}
      <box
        title=" rating range "
        titleAlignment="left"
        style={{
          width: panelWidth,
          border: true,
          borderColor: C.border,
          paddingLeft: 1,
          paddingRight: 1,
          flexDirection: ratingHorizontal ? "row" : "column",
          gap: ratingHorizontal ? 2 : 0,
        }}
      >
        <box
          style={{ flexDirection: "column", width: ratingHorizontal ? 18 : undefined }}
        >
          <text fg={field === "min" ? C.borderActive : C.muted}>min</text>
          <box
            style={{
              border: true,
              borderColor: field === "min" ? C.borderActive : C.border,
              height: 3,
            }}
          >
            <input
              value={minStr}
              onInput={setMinStr}
              focused={field === "min"}
              placeholder="1200"
            />
          </box>
        </box>
        <box
          style={{ flexDirection: "column", width: ratingHorizontal ? 18 : undefined }}
        >
          <text fg={field === "max" ? C.borderActive : C.muted}>max</text>
          <box
            style={{
              border: true,
              borderColor: field === "max" ? C.borderActive : C.border,
              height: 3,
            }}
          >
            <input
              value={maxStr}
              onInput={setMaxStr}
              focused={field === "max"}
              placeholder="1800"
            />
          </box>
        </box>
        {ratingHorizontal ? (
          <box
            style={{
              flexDirection: "column",
              flexGrow: 1,
              justifyContent: "center",
            }}
          >
            <text fg={C.muted}>matching in cache</text>
            <text fg={matchCount === 0 ? C.err : C.ok}>
              {matchCount.toLocaleString()}
            </text>
          </box>
        ) : (
          <text fg={matchCount === 0 ? C.err : C.muted}>
            <span fg={C.muted}>matching: </span>
            <span fg={matchCount === 0 ? C.err : C.ok}>{matchCount.toLocaleString()}</span>
          </text>
        )}
      </box>

      {/* Themes input — wrapped in a padded inner box so the placeholder
          breathes a bit instead of hugging the border. */}
      <box
        title=" themes (or pick one below) "
        titleAlignment="left"
        style={{
          width: panelWidth,
          border: true,
          borderColor: field === "themes" ? C.borderActive : C.border,
          height: 3,
          paddingLeft: 1,
          paddingRight: 1,
        }}
      >
        <input
          value={themesStr}
          onInput={setThemesStr}
          focused={field === "themes"}
          placeholder="blank = any · or e.g. mate fork endgame"
        />
      </box>

      {/* Theme preset — single-select dropdown */}
      {showPresets ? (
        <box
          title={
            field === "presets"
              ? " preset · ↑↓ navigate · ⏎ pick "
              : " theme preset "
          }
          titleAlignment="left"
          style={{
            width: panelWidth,
            border: true,
            borderColor: field === "presets" ? C.borderActive : C.border,
            paddingLeft: 1,
            paddingRight: 1,
          }}
        >
          <select
            options={THEME_PRESETS}
            focused={field === "presets"}
            height={selectHeight}
            showDescription
            showScrollIndicator
            backgroundColor="transparent"
            selectedBackgroundColor="#283048"
            selectedTextColor={C.borderActive}
            descriptionColor={C.muted}
            onSelect={(_idx, opt) => {
              if (!opt) return;
              setThemesStr(opt.name === "any" ? "" : opt.name);
            }}
          />
        </box>
      ) : null}

      {/* Footer — single line that adapts */}
      <text>
        <span fg={C.hint}>tab</span>
        <span fg={C.muted}> field · </span>
        <span fg={C.hint}>⏎</span>
        <span fg={C.muted}> {field === "presets" ? "pick preset" : "start"} · </span>
        <span fg={C.hint}>esc</span>
        <span fg={C.muted}> {onCancel ? "back" : "quit"} · </span>
        <span fg={C.hint}>^C</span>
        <span fg={C.muted}> quit</span>
      </text>
    </box>
  );
}
