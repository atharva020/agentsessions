// The team-export boundary. The privacy promise (no prompts, code or paths)
// is enforced here: rows carry exactly the allowlisted keys, and nothing
// from the session metadata leaks into the output.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listAllSessions } from "@/lib/agents";
import {
  hashId,
  loadClientsConfig,
  loadSalt,
  parseClientsConfig,
  resolveProject,
} from "@/lib/export/config";
import {
  buildUsageExport,
  EXPORT_ROW_KEYS,
  splitInt,
  usageExportToCsv,
} from "@/lib/export/usage-export";
import { getUsageReport } from "@/lib/usage/report";
import { failingClient, fixtureAdapters, fixtureClient, readFixture } from "./helpers";

const SALT = "test-salt";
const NO_CLIENTS = parseClientsConfig({});

async function exportWith(config = NO_CLIENTS, client = fixtureClient(), opts = {}) {
  const sessions = await listAllSessions(fixtureAdapters());
  const usage = await getUsageReport(sessions, { days: 7, client });
  return { sessions, e: buildUsageExport(sessions, usage, config, SALT, { now: new Date("2026-12-07T00:00:00Z"), ...opts }) };
}

describe("privacy", () => {
  it("rows carry exactly the allowlisted keys", async () => {
    const { e } = await exportWith();
    expect(e.rows.length).toBeGreaterThan(0);
    for (const r of e.rows) expect(Object.keys(r).sort()).toEqual([...EXPORT_ROW_KEYS].sort());
  });

  it("contains no prompts, titles, paths or session ids", async () => {
    const { sessions, e } = await exportWith();
    const out = JSON.stringify(e) + usageExportToCsv(e);
    const secrets = sessions.flatMap((s) => [s.firstPrompt, s.lastPrompt, s.title, s.projectPath, s.id, s.usageKey]);
    for (const secret of secrets.filter((x): x is string => !!x && x.length > 3)) {
      expect(out).not.toContain(secret);
    }
  });

  it("hashes projects unless clients.json names them", async () => {
    const { e } = await exportWith();
    const projects = new Set(e.rows.map((r) => r.project));
    for (const p of projects) expect(p).toMatch(/^(p_[0-9a-f]{12}|unattributed)$/);
    expect(hashId("p", "/tmp/demo-app", SALT)).not.toBe(hashId("p", "/tmp/demo-app", "other-salt"));
  });

  it("can hash branch names too", async () => {
    const { e } = await exportWith(parseClientsConfig({ hashBranches: true }));
    const branches = e.rows.map((r) => r.branch).filter(Boolean);
    expect(branches.length).toBeGreaterThan(0);
    for (const b of branches) expect(b).toMatch(/^b_[0-9a-f]{12}$/);
  });
});

describe("numbers", () => {
  it("tokens and cost add up to ccusage's totals", async () => {
    const { e } = await exportWith();
    const totals = (readFixture("session.json") as { totals: Record<string, number> }).totals;
    const sum = (k: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens") =>
      e.rows.reduce((n, r) => n + r[k], 0);
    expect(sum("inputTokens")).toBe(totals.inputTokens);
    expect(sum("outputTokens")).toBe(totals.outputTokens);
    expect(sum("cacheReadTokens")).toBe(totals.cacheReadTokens);
    expect(sum("cacheWriteTokens")).toBe(totals.cacheCreationTokens);
    expect(e.rows.reduce((n, r) => n + (r.cost ?? 0), 0)).toBeCloseTo(totals.totalCost, 5);
  });

  it("splits a session across the days it ran", async () => {
    // The archived Codex session switched models mid-session; each model's
    // usage lands on its own row for that day.
    const { e } = await exportWith();
    const nov20 = e.rows.filter((r) => r.day === "2026-11-20" && r.agent === "codex");
    expect(nov20.map((r) => r.model).sort()).toEqual(["gpt-5.3-codex", "gpt-5.4"]);
  });

  it("leaves cost null for unpriced models and when there are no prices", async () => {
    const { e } = await exportWith();
    expect(e.rows.find((r) => r.model === "mystery-local-7b")?.cost).toBeNull();
    const local = (await exportWith(NO_CLIENTS, failingClient())).e;
    expect(local.source).toBe("local");
    expect(local.rows.every((r) => r.cost === null)).toBe(true);
  });

  it("filters by day", async () => {
    const { e } = await exportWith(NO_CLIENTS, fixtureClient(), { since: "2026-12-04", until: "2026-12-05" });
    expect(e.rows.length).toBeGreaterThan(0);
    for (const r of e.rows) expect(r.day >= "2026-12-04" && r.day <= "2026-12-05").toBe(true);
  });

  it("splitInt keeps the total exact", () => {
    expect(splitInt(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(splitInt(7, [0, 0])).toEqual([7, 0]);
    expect(splitInt(1_000_003, [3, 5, 11]).reduce((a, b) => a + b, 0)).toBe(1_000_003);
  });
});

describe("clients.json", () => {
  const config = parseClientsConfig({
    clients: [
      { name: "Acme", projects: [{ name: "acme-web", path: "/tmp/demo-app" }] },
      { name: "Globex", projects: [{ name: "globex-api", paths: ["/tmp/other-app", "/work/globex"] }] },
      { name: 42 },
    ],
  });

  it("maps project paths to client and project names", async () => {
    expect(resolveProject("/tmp/demo-app", config, SALT)).toEqual({ client: "Acme", project: "acme-web" });
    expect(resolveProject("/tmp/demo-app/packages/ui", config, SALT)).toEqual({ client: "Acme", project: "acme-web" });
    expect(resolveProject("/tmp/demo-application", config, SALT).client).toBeNull();
    const { e } = await exportWith(config);
    expect(new Set(e.rows.map((r) => r.client))).toEqual(new Set(["Acme", "Globex", null]));
  });

  it("ignores malformed entries and files", async () => {
    expect(config.clients.map((c) => c.name)).toEqual(["Acme", "Globex"]);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agentsessions-"));
    try {
      await fs.writeFile(path.join(tmp, "clients.json"), "{ not json");
      expect(await loadClientsConfig(tmp)).toEqual({ hashBranches: false, clients: [] });
      const salt = await loadSalt(tmp);
      expect(salt).toMatch(/^[0-9a-f]{32}$/);
      expect(await loadSalt(tmp)).toBe(salt); // stable once created
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("csv", () => {
  it("quotes cells that need it", () => {
    const csv = usageExportToCsv({
      schemaVersion: 1,
      generatedAt: "",
      source: "ccusage",
      pricing: "offline",
      ccusageVersion: null,
      since: null,
      until: null,
      rows: [
        {
          day: "2026-12-01",
          agent: "claude",
          model: "m",
          client: 'Acme, "Inc"',
          project: "p",
          branch: null,
          inputTokens: 1,
          outputTokens: 2,
          cacheReadTokens: 3,
          cacheWriteTokens: 4,
          cost: null,
        },
      ],
    });
    expect(csv.split("\n")[1]).toBe('2026-12-01,claude,m,"Acme, ""Inc""",p,,1,2,3,4,');
  });
});
