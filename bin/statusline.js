"use strict";

// `agentsessions statusline` for Claude Code's statusLine setting. It runs on
// every turn, so it never computes anything itself: it prints from the
// snapshot the app writes (~/.agentsessions/cache/status.json) and, when that
// is old, starts a detached `agentsessions budgets --refresh` to rewrite it
// for next time: every 2 minutes while the app is running (a cheap request
// to it), every 10 otherwise (each one boots a headless server).
//
// Claude Code pipes a JSON object on stdin; this reads `cwd` /
// `workspace.current_dir` (to find the project's budget) and
// `cost.total_cost_usd` (the session's own cost) when they are present.

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REFRESH_MS = { appRunning: 2 * 60_000, headless: 10 * 60_000 };
const STALE_MS = 15 * 60_000;
const LOCK_MS = 2 * 60_000; // a refresh that hasn't finished by then is assumed dead

const SEVERITY = { over: 4, warn: 3, forecast: 2, ok: 1, unknown: 0 };
const PERIOD_SHORT = { day: "day", week: "wk", month: "mo" };

function configDir(env) {
  return (env.AGENTSESSIONS_HOME && env.AGENTSESSIONS_HOME.trim()) || path.join(os.homedir(), ".agentsessions");
}

function money(n) {
  if (n === null || n === undefined) return "—";
  if (n > 0 && n < 0.01) return "<$0.01";
  if (Number.isInteger(n)) return `$${n.toLocaleString("en-US")}`;
  return n < 10 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString("en-US")}`;
}

function ago(ms) {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

function inProject(cwd, root) {
  const r = root.replace(/[\\/]+$/, "");
  return cwd === r || cwd.startsWith(r + "/") || cwd.startsWith(r + "\\");
}

// The budgets worth a glance: the one for the project the agent runs in (the
// most specific path, then the most pressing), then whichever others are
// closest to their limits. At most `max`.
function pickBudgets(budgets, cwd, max = 2) {
  const pressing = (a, b) =>
    SEVERITY[b.state] - SEVERITY[a.state] || (b.spent ?? 0) / b.amount - (a.spent ?? 0) / a.amount;
  const project = cwd
    ? budgets
        .filter((b) => b.scope.kind === "project" && inProject(cwd, b.scope.path))
        .sort((a, b) => b.scope.path.length - a.scope.path.length || pressing(a, b))[0]
    : undefined;
  const rest = budgets.filter((b) => b !== project && !(b.scope.kind === "project" && b.state === "ok")).sort(pressing);
  return [project, ...rest].filter(Boolean).slice(0, max);
}

// One status line. Pure, for tests: `snapshot` may be null, `input` is the
// JSON Claude Code sent, `color` switches ANSI colors on.
function format(snapshot, input, now, { color = true } = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const dim = (s) => c("2", s);
  const tone = { over: "31", warn: "33", forecast: "33" };
  const parts = [];

  const sessionCost = input && input.cost && typeof input.cost.total_cost_usd === "number" ? input.cost.total_cost_usd : null;
  if (sessionCost !== null) parts.push(`session ${money(sessionCost)}`);

  if (!snapshot) {
    parts.push(dim("budgets: first check running…"));
    return parts.join(dim(" · "));
  }

  const age = now - Date.parse(snapshot.generatedAt);
  const fresh = snapshot.today === localDay(now);
  if (snapshot.todaySpent !== null && fresh) parts.push(`today ${money(snapshot.todaySpent)}`);

  const cwd = input && ((input.workspace && input.workspace.current_dir) || input.cwd);
  for (const b of pickBudgets(snapshot.budgets, cwd)) {
    if (b.spent === null) continue;
    const name = b.label.split(" · ")[0];
    const pct = Math.round((b.spent / b.amount) * 100);
    let text = `${name} ${pct}% of ${money(b.amount)}/${PERIOD_SHORT[b.period]}`;
    if (b.state !== "over" && b.forecast !== null && b.forecast > b.amount) text += ` → ${money(b.forecast)}`;
    parts.push(tone[b.state] ? c(tone[b.state], text) : text);
  }

  if (age > STALE_MS || !fresh) parts.push(dim(`(as of ${ago(age)} ago)`));
  return parts.join(dim(" · "));
}

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readSnapshot(dir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, "cache", "status.json"), "utf8"));
    return s && s.version === 1 && Array.isArray(s.budgets) ? s : null;
  } catch {
    return null;
  }
}

function readInput() {
  if (process.stdin.isTTY) return null;
  try {
    return JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

// Start a background refresh unless one is already running.
function refreshInBackground(dir, cliPath) {
  const lock = path.join(dir, "cache", "refresh.lock");
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs < LOCK_MS) return;
  } catch {
    // no refresh running
  }
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, String(process.pid));
    spawn(process.execPath, [cliPath, "budgets", "--refresh"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
    // best effort: the next turn tries again
  }
}

function appRunning(dir) {
  try {
    process.kill(JSON.parse(fs.readFileSync(path.join(dir, "cache", "server.json"), "utf8")).pid, 0);
    return true;
  } catch {
    return false;
  }
}

function run(cliPath, env = process.env) {
  const dir = configDir(env);
  const snapshot = readSnapshot(dir);
  const input = readInput();
  const now = Date.now();
  const every = appRunning(dir) ? REFRESH_MS.appRunning : REFRESH_MS.headless;
  if (!snapshot || now - Date.parse(snapshot.generatedAt) > every) refreshInBackground(dir, cliPath);
  process.stdout.write(format(snapshot, input, now, { color: !env.NO_COLOR }) + "\n");
}

module.exports = { configDir, format, money, pickBudgets, run };
