const C = {
  border: "#3b4261",
  borderActive: "#7dcfff",
  title: "#7aa2f7",
  text: "#c0caf5",
  muted: "#565f89",
  hint: "#7dcfff",
  warn: "#e0af68",
};

const SECTIONS: { title: string; rows: [string, string][] }[] = [
  {
    title: "moves",
    rows: [
      ["type SAN", "e.g. Nf3, bxc3, O-O, e8=Q"],
      ["⏎ enter", "submit your move"],
      ["h", "hint (3 levels: piece → square → full move)"],
      ["s", "skip current puzzle, reveal solution"],
      ["r", "retry current puzzle"],
    ],
  },
  {
    title: "navigation",
    rows: [
      ["n / ⏎", "next puzzle (after a result)"],
      ["p", "previous puzzle"],
      ["← →", "browse session history"],
      ["^G", "open setup (rating range, themes)"],
    ],
  },
  {
    title: "utility",
    rows: [
      ["y", "yank (copy) current FEN to clipboard"],
      ["?", "toggle this help"],
      ["q / esc", "quit (when not typing a move)"],
      ["^C", "quit anytime"],
    ],
  },
];

type Props = { onClose: () => void };

export function HelpOverlay({ onClose }: Props) {
  return (
    <box
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <box
        title=" help · keybindings "
        titleAlignment="left"
        style={{
          border: true,
          borderColor: C.borderActive,
          backgroundColor: "#1a1b26",
          paddingLeft: 2,
          paddingRight: 2,
          paddingTop: 1,
          paddingBottom: 1,
          flexDirection: "column",
          gap: 1,
          minWidth: 60,
        }}
      >
        {SECTIONS.map((s) => (
          <box key={s.title} style={{ flexDirection: "column" }}>
            <text fg={C.title}>{s.title}</text>
            {s.rows.map(([k, label], i) => (
              <text key={`${s.title}-${i}`}>
                <span fg={C.hint}>{k.padEnd(12, " ")}</span>
                <span fg={C.muted}>{label}</span>
              </text>
            ))}
          </box>
        ))}
        <text fg={C.muted}>press ? or esc to close</text>
      </box>
    </box>
  );
}
