import { createClaudeAdapter } from "./claude";
import { createCodexAdapter } from "./codex";
import { createOpenclawAdapter } from "./openclaw";
import { createOpencodeAdapter } from "./opencode";
import type { AgentAdapter, SessionSummary } from "./types";

export * from "./types";

// Every agent whose sessions the app can browse. Adding an agent means adding
// its adapter here; nothing outside lib/agents should need to change.
export function defaultAdapters(): AgentAdapter[] {
  return [
    createClaudeAdapter(),
    createCodexAdapter(),
    createOpencodeAdapter(),
    createOpenclawAdapter(),
  ];
}

export async function listAllSessions(
  adapters: AgentAdapter[] = defaultAdapters(),
): Promise<SessionSummary[]> {
  // One broken agent shouldn't hide every other agent's sessions.
  const results = await Promise.all(
    adapters.map((a) => a.listSessions().catch(() => [] as SessionSummary[])),
  );
  // Newest first; ties (e.g. files checked out together) break by id so the
  // order never depends on filesystem timing.
  return results
    .flat()
    .sort((a, b) => b.modifiedAt - a.modifiedAt || a.agent.localeCompare(b.agent) || a.id.localeCompare(b.id));
}
