// Parser correctness for Claude Code logs. Ground truth comes from ccusage
// (fixtures/ccusage, regenerated with `npm run fixtures:oracle`): token totals
// must match it exactly so the session browser and Analytics never disagree
// with the cost numbers.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { claudeRoots, createClaudeAdapter } from "@/lib/agents/claude";
import { createFileCache } from "@/lib/agents/file-cache";
import { listSessions } from "@/lib/sessions";
import { FIXTURE_HOME, ccusageSessions, fixtureAdapters, totalTokens } from "./helpers";

const claudeOnly = () => fixtureAdapters(["claude"]);

const SESSION_MAIN = "11111111-1111-4111-8111-111111111111";
const SESSION_NO_REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_EMPTY = "33333333-3333-4333-8333-333333333333";
const SESSION_CONFIG_ROOT = "44444444-4444-4444-8444-444444444444";
const SESSION_PARTIAL_USAGE = "55555555-5555-4555-8555-555555555555";
const SESSION_PROXY_PARTIAL = "66666666-6666-4666-8666-666666666666";

// Sessions where we deliberately differ from ccusage. Each has its own test
// below that pins both numbers, so a change on either side is noticed.
const KNOWN_DIVERGENCES = new Set([SESSION_PROXY_PARTIAL]);

function oracle(id: string) {
  const row = ccusageSessions().find((r) => r.period === id);
  if (!row) throw new Error(`no ccusage row for ${id}`);
  return row;
}

async function parsed(id: string) {
  const s = (await listSessions(claudeOnly())).find((x) => x.id === id);
  if (!s) throw new Error(`parser did not return ${id}`);
  return s;
}

describe("token totals match ccusage", () => {
  const claudeRows = ccusageSessions().filter((r) => r.agent === "claude");
  const comparable = claudeRows.filter((r) => !KNOWN_DIVERGENCES.has(r.period));

  it.each(comparable.map((r) => [r.period, r] as const))("%s", async (id, row) => {
    const s = await parsed(id);
    expect({
      input: s.tokens.input,
      output: s.tokens.output,
      cacheRead: s.tokens.cacheRead,
      cacheWrite: s.tokens.cacheWrite,
    }).toEqual({
      input: row.inputTokens,
      output: row.outputTokens,
      cacheRead: row.cacheReadTokens,
      cacheWrite: row.cacheCreationTokens,
    });
  });

  it("finds every session ccusage finds, and no more", async () => {
    const ids = (await listSessions(claudeOnly())).map((s) => s.id).sort();
    expect(ids).toEqual(claudeRows.map((r) => r.period).sort());
  });
});

describe("de-duplication", () => {
  it("counts a response split across content-block lines once", async () => {
    const s = await parsed(SESSION_MAIN);
    // msg_A + msg_B + msg_C on the main thread, msg_S inline sidechain,
    // msg_D in the subagent file: each once.
    expect(s.tokens.output).toBe(50 + 30 + 20 + 80 + 40);
  });

  it("dedupes lines that have no requestId by session + timestamp", async () => {
    const s = await parsed(SESSION_NO_REQUEST_ID);
    expect(totalTokens(s)).toBe(oracle(SESSION_NO_REQUEST_ID).totalTokens);
  });

  it("without requestId, joins lines chained by parentUuid with the same message.id", async () => {
    const s = await parsed(SESSION_NO_REQUEST_ID);
    // msg_E (same timestamp twice) + msg_H (3 chained lines) + msg_H again,
    // unchained, which ccusage counts as a separate response.
    expect(s.models["deepseek-v4-pro"]).toMatchObject({ messages: 2, output: 120 + 5 });
    expect(s.tools).toEqual({ Edit: 1, Bash: 1, Read: 1 });
  });

  it("keeps the last line's usage when an early line is a partial snapshot", async () => {
    const s = await parsed(SESSION_PARTIAL_USAGE);
    expect(s.tokens.output).toBe(350);
  });

  it("counts one message per API response, not per line", async () => {
    const s = await parsed(SESSION_MAIN);
    // 2 user prompts + 1 tool_result + 3 main-thread assistant responses.
    expect(s.messageCount).toBe(6);
  });
});

describe("known divergence from ccusage", () => {
  // A proxy backend (no requestId) writes a partial snapshot carrying only
  // {input_tokens, output_tokens: 0}, then the final usage on a chained line.
  // It is one API response, so we count it once. ccusage 20.1.3 counts both
  // lines, double-counting the request's input.
  it("counts a chained partial snapshot without requestId once", async () => {
    const s = await parsed(SESSION_PROXY_PARTIAL);
    expect(s.tokens).toEqual({ input: 950, output: 300, cacheRead: 0, cacheWrite: 0 });
    expect(oracle(SESSION_PROXY_PARTIAL)).toMatchObject({ inputTokens: 900 + 950, outputTokens: 300 });
  });
});

describe("subagents", () => {
  it("folds subagents/*.jsonl and inline sidechain usage into the session", async () => {
    const s = await parsed(SESSION_MAIN);
    expect(totalTokens(s)).toBe(oracle(SESSION_MAIN).totalTokens);
    expect(s.subagentCount).toBe(1);
    expect(s.models["claude-haiku-4-5"]?.messages).toBe(2);
  });

  it("counts subagent tool calls", async () => {
    const s = await parsed(SESSION_MAIN);
    expect(s.tools).toEqual({ Read: 1, Task: 1, Grep: 1 });
  });

  it("keeps subagent turns out of the main thread's metadata", async () => {
    const s = await parsed(SESSION_MAIN);
    expect(s.firstPrompt).toBe("Fix the login bug");
    expect(s.primaryModel).toBe("claude-sonnet-4-6");
    expect(s.contextTokens).toBe(20 + 1400); // msg_C, the last main-thread turn
  });
});

describe("roots", () => {
  it("finds sessions under ~/.config/claude/projects", async () => {
    const s = await parsed(SESSION_CONFIG_ROOT);
    expect(s.projectPath).toBe("/tmp/other-app");
  });

  it("skips sessions with no turns", async () => {
    const ids = (await listSessions(claudeOnly())).map((s) => s.id);
    expect(ids).not.toContain(SESSION_EMPTY);
  });

  it("checks both default locations when CLAUDE_CONFIG_DIR is unset", () => {
    expect(claudeRoots({}, "/home/u")).toEqual([
      "/home/u/.config/claude/projects",
      "/home/u/.claude/projects",
    ]);
  });

  it("uses only CLAUDE_CONFIG_DIR entries when set, comma-separated", () => {
    expect(claudeRoots({ CLAUDE_CONFIG_DIR: "/a, ~/b ,," }, "/home/u")).toEqual([
      "/a/projects",
      "/home/u/b/projects",
    ]);
  });

  it("scans a directory reachable through two roots only once", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agentsessions-"));
    const link = path.join(tmp, "claude-link");
    await fs.symlink(path.join(FIXTURE_HOME, ".claude"), link);
    try {
      const roots = claudeRoots(
        { CLAUDE_CONFIG_DIR: `${path.join(FIXTURE_HOME, ".claude")},${link}` },
        FIXTURE_HOME,
      );
      const ids = (await createClaudeAdapter(roots).listSessions()).map((s) => s.id);
      expect(ids.length).toBe(new Set(ids).size);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("file cache", () => {
  it("re-parses a file only when its mtime or size changes", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agentsessions-"));
    const file = path.join(tmp, "a.jsonl");
    let parses = 0;
    const cache = createFileCache(async (p) => {
      parses++;
      return fs.readFile(p, "utf8");
    });
    try {
      await fs.writeFile(file, "one\n");
      await cache.get(file);
      await cache.get(file);
      expect(parses).toBe(1);

      await fs.appendFile(file, "two\n");
      expect((await cache.get(file))?.value).toBe("one\ntwo\n");
      expect(parses).toBe(2);

      await fs.rm(file);
      expect(await cache.get(file)).toBeNull();
      expect(cache.size()).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
