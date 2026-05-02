// Copy text to the host clipboard via the OSC52 escape sequence.
// Works in many terminals (Kitty, iTerm2, WezTerm, Alacritty with patches,
// tmux with allow-passthrough, etc.). Silent fallback if the terminal ignores it.
export function copyToClipboard(text: string): void {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  // OSC 52 ; c ; <base64> BEL — 'c' selects the system clipboard.
  process.stdout.write(`\x1b]52;c;${b64}\x07`);
}
