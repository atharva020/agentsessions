// Codex, OpenCode and OpenClaw adapters, plus the pieces shared by every
// agent (registry, resume commands, detection). Token totals are checked
// against the ccusage oracle like the Claude parser's.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENTS, listAllSessions, type AgentId } from "@/lib/agents";
import { resumeCommandFor } from "@/lib/agents/commands";
import { codexSupportsZstd, codexUsageKey } from "@/lib/agents/codex";
import { detectAgents } from "@/lib/agents/detect";
import { createOpencodeAdapter } from "@/lib/agents/opencode";
import { FIXTURE_HOME, ccusageSessions, fixtureAdapters, totalTokens } from "./helpers";

async function sessions(agent: AgentId) {
  return listAllSessions(fixtureAdapters([agent]));
}

async function session(agent: AgentId, id: string) {
  const s = (await sessions(agent)).find((x) => x.id === id);
  if (!s) throw new Error(`${agent} adapter did not return ${id}`);
  return s;
}

const CODEX_LIVE = "0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
const CODEX_ARCHIVED = "0199bbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
const CODEX_ZST = "0199cccc-cccc-7ccc-8ccc-cccccccccccc";

describe("every adapter matches ccusage", () => {
  // Sessions we list must carry the same token totals ccusage reports for
  // them, keyed the way ccusage keys them.
  const rows = ccusageSessions().filter((r) => r.agent !== "claude");
  it.each(rows.map((r) => [`${r.agent} ${r.period}`, r] as const))("%s", async (_, row) => {
    const listed = await sessions(row.agent as AgentId);
    const s = listed.find((x) => x.usageKey === row.period);
    if (!s) {
      // Only hidden sessions (archived/deleted) may be missing; their usage
      // shows up as Unattributed.
      expect(["ses_fixtureCCCC", "88888888-8888-4888-8888-888888888888"]).toContain(row.period);
      return;
    }
    expect(totalTokens(s)).toBe(row.totalTokens);
    expect(s.tokens.input).toBe(row.inputTokens);
    expect(s.tokens.cacheRead).toBe(row.cacheReadTokens);
  });
});

describe("codex", () => {
  it("keys sessions the way ccusage does", () => {
    const base = "/home/u/.codex/sessions";
    expect(codexUsageKey(base, `${base}/2026/12/04/rollout-x.jsonl`)).toBe("2026/12/04/rollout-x");
    expect(codexUsageKey("/a", "/a/rollout-y.jsonl.zst")).toBe("rollout-y");
  });

  it("reads metadata, prompts, tools and the latest thread title", async () => {
    const s = await session("codex", CODEX_LIVE);
    expect(s).toMatchObject({
      agent: "codex",
      title: "Explain the build script",
      firstPrompt: "Explain the build script",
      projectPath: "/tmp/demo-app",
      gitBranch: "main",
      version: "0.107.0",
      primaryModel: "gpt-5.3-codex",
      tools: { exec_command: 1 },
    });
    // Uncached input and cached input are split like ccusage does.
    expect(s.tokens).toEqual({ input: 4000, output: 450, cacheRead: 7000, cacheWrite: 0 });
    expect(s.contextTokens).toBe(6000); // last turn's full prompt
  });

  it("handles archived, older-format rollouts with a model switch", async () => {
    const s = await session("codex", CODEX_ARCHIVED);
    expect(s.firstPrompt).toBe("Bump the version"); // injected context skipped
    expect(s.lastPrompt).toBe("Now tag it");
    expect(s.messageCount).toBe(4);
    expect(s.tools).toEqual({ shell: 1, apply_patch: 1 });
    // The repeated token_count with an unchanged total adds nothing.
    expect(s.models["gpt-5.3-codex"]).toMatchObject({ input: 2000, cacheRead: 1000, output: 100 });
    expect(s.models["gpt-5.4"]).toMatchObject({ input: 1000, cacheRead: 3000, output: 150 });
  });

  it.runIf(codexSupportsZstd)("reads zstd-compressed rollouts", async () => {
    const s = await session("codex", CODEX_ZST);
    expect(s.firstPrompt).toBe("Summarize the README");
    expect(s.usageKey).toBe("rollout-2026-11-25T10-00-00-0199cccc-cccc-7ccc-8ccc-cccccccccccc");
  });
});

describe("opencode", () => {
  it("reads sessions from the SQLite database", async () => {
    const s = await session("opencode", "ses_fixtureAAAA");
    expect(s).toMatchObject({
      title: "Fix flaky test",
      firstPrompt: "The login test is flaky, fix it",
      lastPrompt: "Also add a retry", // synthetic parts skipped
      projectPath: "/tmp/demo-app",
      messageCount: 4,
      primaryModel: "claude-sonnet-4-6",
      tools: { bash: 1 },
      contextTokens: 150 + 1600,
    });
  });

  it("treats OpenCode's default title as untitled and hides archived sessions", async () => {
    const ids = (await sessions("opencode")).map((s) => s.id);
    expect(ids).toContain("ses_fixtureBBBB");
    expect(ids).not.toContain("ses_fixtureCCCC");
    expect((await session("opencode", "ses_fixtureBBBB")).title).toBeNull();
  });

  it("returns nothing when the database is missing", async () => {
    expect(await createOpencodeAdapter("/nonexistent/opencode.db").listSessions()).toEqual([]);
  });

  it("returns nothing for a file that isn't a database", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agentsessions-"));
    const bad = path.join(tmp, "opencode.db");
    await fs.writeFile(bad, "not sqlite");
    try {
      expect(await createOpencodeAdapter(bad).listSessions()).toEqual([]);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("openclaw", () => {
  it("lists live transcripts and skips deleted ones", async () => {
    const all = await sessions("openclaw");
    expect(all.map((s) => s.id)).toEqual(["77777777-7777-4777-8777-777777777777"]);
    expect(all[0]).toMatchObject({
      firstPrompt: "Remind me about the demo",
      projectPath: "/tmp/claw-workspace",
      primaryModel: "gemini-2.5-flash",
      tools: { cron: 1 },
      messageCount: 3,
    });
  });
});

describe("capabilities and resume commands", () => {
  const target = (agent: AgentId) => ({ agent, id: "abc", projectPath: "/tmp/my app" });

  it("builds each agent's native command, quoting the path", () => {
    expect(resumeCommandFor(target("claude"))).toBe('cd "/tmp/my app" && claude --resume abc');
    expect(resumeCommandFor(target("claude"), { fork: true })).toBe(
      'cd "/tmp/my app" && claude --resume abc --fork-session',
    );
    expect(resumeCommandFor(target("codex"))).toBe('cd "/tmp/my app" && codex resume abc');
    expect(resumeCommandFor(target("opencode"), { fork: true })).toBe(
      'cd "/tmp/my app" && opencode --session abc --fork',
    );
    expect(resumeCommandFor(target("openclaw"))).toBeNull();
  });

  it("only advertises resume where a command exists", () => {
    for (const agent of Object.keys(AGENTS) as AgentId[]) {
      expect(AGENTS[agent].capabilities.resume).toBe(resumeCommandFor(target(agent)) !== null);
    }
  });

  it("isolates a failing adapter", async () => {
    const broken = { id: "codex" as const, listSessions: async () => { throw new Error("boom"); } };
    const listed = await listAllSessions([...fixtureAdapters(["claude"]), broken]);
    expect(listed.length).toBeGreaterThan(0);
  });
});

describe("detection", () => {
  it("reports which agents left data on this machine", async () => {
    const found = await detectAgents({}, FIXTURE_HOME);
    const byId = Object.fromEntries(found.map((a) => [a.id, a]));
    for (const id of ["claude", "codex", "opencode", "openclaw"]) {
      expect(byId[id]).toMatchObject({ detected: true, support: "browse" });
    }
    expect(byId.cursor).toMatchObject({ detected: false, support: "none" });
    expect(byId.gemini).toMatchObject({ detected: false, support: "cost-only" });
  });
});
