// The ccusage wrapper: lookup, failure handling, shape checks, caching and
// privacy flags (with a fake binary), and the real pinned binary end to end.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CCUSAGE_VERSION,
  createCcusageClient,
  parseSessionReport,
  resolveCcusage,
  type CcusageCommand,
} from "@/lib/usage/ccusage";
import { FIXTURE_HOME, ROOT, readFixture } from "./helpers";

const fake: CcusageCommand = {
  file: process.execPath,
  args: [path.join(ROOT, "tests", "fake-ccusage.mjs")],
};

function client(mode: string, extra: Record<string, string> = {}, timeoutMs = 10_000) {
  return createCcusageClient({
    command: fake,
    env: { PATH: process.env.PATH, FAKE_CCUSAGE_MODE: mode, ...extra },
    timeoutMs,
  });
}

describe("lookup", () => {
  it("pins the same version package.json installs", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    expect(pkg.dependencies.ccusage).toBe(CCUSAGE_VERSION);
  });

  it("prefers the path bin/cli.js passes, then node_modules", () => {
    expect(resolveCcusage({ AGENTSESSIONS_CCUSAGE: "/x/ccusage/src/cli.js" }, "/nowhere")).toEqual({
      file: process.execPath,
      args: ["/x/ccusage/src/cli.js"],
    });
    expect(resolveCcusage({}, ROOT)?.args[0]).toBe(path.join(ROOT, "node_modules", "ccusage", "src", "cli.js"));
    expect(resolveCcusage({ PATH: "" }, "/nowhere")).toBeNull();
  });
});

describe("failure handling", () => {
  it("reports a missing binary", async () => {
    const c = createCcusageClient({ command: null, env: {} });
    expect(await c.sessions()).toMatchObject({ ok: false, reason: "missing" });
    expect(await c.version()).toBeNull();
  });

  it("reports a binary that can't be spawned as missing", async () => {
    const c = createCcusageClient({ command: { file: "/nonexistent/ccusage", args: [] }, env: {} });
    expect(await c.sessions()).toMatchObject({ ok: false, reason: "missing" });
  });

  it("reports the npm launcher's missing platform package as missing", async () => {
    expect(await client("missing-native").sessions()).toMatchObject({ ok: false, reason: "missing" });
  });

  it("reports a non-zero exit with its stderr", async () => {
    expect(await client("exit").sessions()).toMatchObject({
      ok: false,
      reason: "exit",
      detail: "boom: something failed",
    });
  });

  it("rejects output that isn't JSON", async () => {
    expect(await client("bad-json").sessions()).toMatchObject({ ok: false, reason: "bad-json" });
  });

  it("rejects JSON in an unexpected shape", async () => {
    expect(await client("bad-shape").sessions()).toMatchObject({ ok: false, reason: "bad-shape" });
  });

  it("times out a hung run", async () => {
    expect(await client("hang", {}, 300).sessions()).toMatchObject({ ok: false, reason: "timeout" });
  });
});

describe("runs", () => {
  it("disables telemetry and uses offline pricing by default", async () => {
    // Telemetry is forced off even if the user's environment turned it on.
    const r = await client("echo", { CCUSAGE_TELEMETRY_DISABLED: "0" }).sessions();
    expect(r.ok && r.data.sessions[0].usageKey).toBe("telemetry=1 dnt=1 args=session --json --offline");
  });

  it("cuts sessions to a window with --since, cached apart from all time", async () => {
    const c = client("echo");
    const since = await c.sessions("2026-12-01");
    expect(since.ok && since.data.sessions[0].usageKey).toBe("telemetry=1 dnt=1 args=session --since 20261201 --json --offline");
    const all = await c.sessions();
    expect(all.ok && all.data.sessions[0].usageKey).toBe("telemetry=1 dnt=1 args=session --json --offline");
  });

  it("fetches live prices only when asked to", async () => {
    const r = await client("echo", { AGENTSESSIONS_PRICING: "online" }).sessions();
    expect(r.ok && r.data.sessions[0].usageKey).toContain("--no-offline");
  });

  it("parses the session and daily reports", async () => {
    const c = client("ok");
    const s = await c.sessions();
    const d = await c.daily("2026-11-01");
    expect(s.ok && s.data.sessions.length).toBe(13);
    expect(s.ok && s.data.unpricedModels).toEqual(["mystery-local-7b"]);
    expect(d.ok && d.data.map((x) => x.date)).toContain("2026-12-04");
    expect(await c.version()).toBe("20.1.3");
  });

  it("marks models without a price as null cost, not $0", () => {
    const report = parseSessionReport(readFixture("session.json"));
    const unpriced = report.sessions.find((s) => s.usageKey.startsWith("99999999"));
    expect(unpriced?.models).toEqual([
      expect.objectContaining({ model: "mystery-local-7b", cost: null }),
    ]);
  });

  it("shares one run between concurrent callers within the TTL", async () => {
    const c = client("ok");
    const [a, b] = await Promise.all([c.sessions(), c.sessions()]);
    expect(a).toBe(b); // the same result object: one child process
    expect(await c.sessions()).toBe(a);
  });
});

describe("real pinned binary", () => {
  it("reproduces the oracle from fixtures/home", async () => {
    const c = createCcusageClient({
      env: { PATH: process.env.PATH, HOME: FIXTURE_HOME, USERPROFILE: FIXTURE_HOME, TZ: "UTC" },
    });
    const r = await c.sessions();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const oracle = parseSessionReport(readFixture("session.json"));
    const key = (x: { agent: string; usageKey: string }) => `${x.agent}:${x.usageKey}`;
    expect(r.data.sessions.map(key).sort()).toEqual(oracle.sessions.map(key).sort());
    expect(await c.version()).toBe(CCUSAGE_VERSION);
  }, 60_000);
});
