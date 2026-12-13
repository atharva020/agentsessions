import { readFileSync } from "node:fs";
import path from "node:path";
import type { SessionSummary } from "@/lib/sessions";

export const FIXTURE_HOME = path.resolve(__dirname, "..", "fixtures", "home");
export const CLAUDE_PROJECTS = path.join(FIXTURE_HOME, ".claude", "projects");

// Subset of `ccusage session --json` (v20.1.3) the tests rely on.
export type CcusageSessionRow = {
  agent: string;
  period: string; // session id (Claude) or path under sessions/ (Codex)
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  totalCost: number;
};

export function ccusageSessions(): CcusageSessionRow[] {
  const file = path.resolve(__dirname, "..", "fixtures", "ccusage", "session.json");
  return JSON.parse(readFileSync(file, "utf8")).session;
}

// mtime and size change whenever the repo is checked out; drop them so
// snapshots only capture what the parser derives from file contents.
export function stable(s: SessionSummary) {
  const { modifiedAt, sizeBytes, ...rest } = s;
  void modifiedAt;
  void sizeBytes;
  return rest;
}

export function totalTokens(s: SessionSummary): number {
  const t = s.tokens;
  return t.input + t.output + t.cacheRead + t.cacheWrite;
}
