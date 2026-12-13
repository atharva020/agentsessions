// Native resume commands for each agent's own CLI. Client-safe (no node
// imports) so session cards can build them in the browser. Resuming a Claude
// Code session on another model goes through lib/models.ts buildCommand.
import type { SessionSummary } from "./types";

type ResumeTarget = Pick<SessionSummary, "agent" | "id" | "projectPath">;

export function shellQuote(p: string): string {
  return JSON.stringify(p);
}

// null when the agent can't reopen a session from a shell.
export function resumeCommandFor(s: ResumeTarget, opts: { fork?: boolean } = {}): string | null {
  const cd = `cd ${shellQuote(s.projectPath)} && `;
  switch (s.agent) {
    case "claude":
      return `${cd}claude --resume ${s.id}${opts.fork ? " --fork-session" : ""}`;
    case "codex":
      return `${cd}codex resume ${s.id}`;
    case "opencode":
      return `${cd}opencode --session ${s.id}${opts.fork ? " --fork" : ""}`;
    case "openclaw":
      return null;
  }
}
