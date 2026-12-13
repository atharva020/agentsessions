// One color per agent everywhere it appears (charts, lists, badges), in the
// validated slot order from globals.css. Agents without a slot share Other.
export const AGENT_COLOR: Record<string, string> = {
  claude: "var(--viz-agent-1)",
  codex: "var(--viz-agent-2)",
  opencode: "var(--viz-agent-3)",
  openclaw: "var(--viz-agent-4)",
};
export const OTHER_COLOR = "var(--viz-other)";

export function agentColor(id: string): string {
  return AGENT_COLOR[id] ?? OTHER_COLOR;
}
