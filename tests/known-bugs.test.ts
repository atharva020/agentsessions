// Known parser bugs, each written as the behavior we *want*. `it.fails`
// passes while the bug exists; once a fix lands the test starts failing,
// which is the signal to flip it to a plain `it`.
//
// Ground truth comes from ccusage (fixtures/ccusage, regenerated with
// scripts/fixtures-oracle.mjs).
import { describe, expect, it } from "vitest";
import { listSessions } from "@/lib/sessions";
import { CLAUDE_PROJECTS, ccusageSessions, totalTokens } from "./helpers";

const SESSION_MAIN = "11111111-1111-4111-8111-111111111111";
const SESSION_NO_REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_CONFIG_ROOT = "44444444-4444-4444-8444-444444444444";

function oracle(id: string) {
  const row = ccusageSessions().find((r) => r.period === id);
  if (!row) throw new Error(`no ccusage row for ${id}`);
  return row;
}

async function parsed(id: string) {
  const s = (await listSessions(CLAUDE_PROJECTS)).find((x) => x.id === id);
  if (!s) throw new Error(`parser did not return ${id}`);
  return s;
}

describe("bug 1: overcounting repeated content-block lines", () => {
  it.fails("dedupes by message.id + requestId", async () => {
    const s = await parsed(SESSION_MAIN);
    // Main-thread only: msg_A + msg_B + msg_C, each counted once.
    expect(s.tokens.output).toBe(50 + 30 + 80);
  });

  it.fails("dedupes lines that have no requestId", async () => {
    const s = await parsed(SESSION_NO_REQUEST_ID);
    expect(totalTokens(s)).toBe(oracle(SESSION_NO_REQUEST_ID).totalTokens);
  });

  it.fails("counts one message per API response, not per line", async () => {
    const s = await parsed(SESSION_MAIN);
    // 2 user prompts + 1 tool_result + 3 main-thread assistant responses.
    expect(s.messageCount).toBe(6);
  });
});

describe("bug 2: undercounting subagent traffic", () => {
  it.fails("includes subagents/*.jsonl and isSidechain usage", async () => {
    const s = await parsed(SESSION_MAIN);
    expect(totalTokens(s)).toBe(oracle(SESSION_MAIN).totalTokens);
  });
});

describe("bug 3: missed config roots", () => {
  it.fails("finds sessions under ~/.config/claude/projects", async () => {
    // Today the parser only takes a single projects dir; the Phase 1 API
    // will discover every root from HOME and CLAUDE_CONFIG_DIR.
    const ids = (await listSessions(CLAUDE_PROJECTS)).map((s) => s.id);
    expect(ids).toContain(SESSION_CONFIG_ROOT);
  });
});
