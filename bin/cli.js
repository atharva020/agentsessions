#!/usr/bin/env node
"use strict";

// Launcher for `npx agentsessions`: boots the pre-built standalone Next server
// bound to localhost, then opens the browser once it's responding.
// `agentsessions export` boots the same server headless, saves the usage
// export, and exits.

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");

const args = process.argv.slice(2);
const command = args[0] === "export" ? "export" : "serve";

function flag(name, fallback) {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
}

if (args.includes("-h") || args.includes("--help")) {
  console.log(`
  agentsessions — browse, resume and cost your coding-agent sessions

  Usage:
    npx agentsessions [--port <n>] [--no-open] [--online-pricing]
    npx agentsessions export [--format csv|json] [--since YYYY-MM-DD]
                             [--until YYYY-MM-DD] [--out <file>]

  Options:
    --port <n>         Port to listen on (default 4317)
    --no-open          Don't open the browser automatically
    --online-pricing   Fetch current model prices (LiteLLM) instead of using
                       ccusage's built-in price table

  export writes token and cost totals per day, agent, model, project and
  branch (no prompts, code or paths) to --out, or to stdout.
`);
  process.exit(0);
}

// node:sqlite (OpenCode sessions) and zstd (compressed Codex logs) need
// Node 22.15+. Everything else still works on older runtimes.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 15)) {
  console.warn(
    `  ! Node ${process.versions.node}: OpenCode sessions and compressed Codex logs need Node 22.15 or newer.`,
  );
}

const host = "127.0.0.1"; // localhost only — the tool reads local files, nothing is exposed
const standaloneDir = path.join(__dirname, "..", ".next", "standalone");
const serverPath = path.join(standaloneDir, "server.js");

// The packaged server can't see this package's node_modules, so hand it the
// pinned ccusage launcher directly.
function ccusagePath() {
  try {
    const pkg = require.resolve("ccusage/package.json", { paths: [__dirname] });
    const cli = path.join(path.dirname(pkg), "src", "cli.js");
    return fs.existsSync(cli) ? cli : undefined;
  } catch {
    return undefined;
  }
}

function serverEnv(port) {
  const env = { ...process.env, PORT: String(port), HOSTNAME: host };
  const cc = ccusagePath();
  if (cc && !env.AGENTSESSIONS_CCUSAGE) env.AGENTSESSIONS_CCUSAGE = cc;
  if (args.includes("--online-pricing")) env.AGENTSESSIONS_PRICING = "online";
  return env;
}

function startServer(port, stdio) {
  return spawn(process.execPath, [serverPath], {
    cwd: standaloneDir,
    env: serverEnv(port),
    stdio,
  });
}

// Resolves once `url` answers, or rejects after `timeoutMs`.
function waitFor(url, timeoutMs) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on("error", () => {
          if (Date.now() - startedAt < timeoutMs) setTimeout(poll, 300);
          else reject(new Error(`server did not start within ${timeoutMs / 1000}s`));
        });
    };
    poll();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, host, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function openBrowser(target) {
  const p = process.platform;
  try {
    if (p === "darwin") spawn("open", [target], { stdio: "ignore", detached: true }).unref();
    else if (p === "win32")
      spawn("cmd", ["/c", "start", "", target], { stdio: "ignore", detached: true }).unref();
    else spawn("xdg-open", [target], { stdio: "ignore", detached: true }).unref();
  } catch {
    /* opening the browser is best-effort */
  }
}

function serve() {
  const port = flag("--port", process.env.PORT || "4317");
  const url = `http://${host}:${port}`;
  const server = startServer(port, "inherit");
  server.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGINT", () => server.kill("SIGINT"));
  process.on("SIGTERM", () => server.kill("SIGTERM"));

  console.log(`\n  AgentSessions → ${url}\n  Press Ctrl+C to stop.\n`);

  if (!args.includes("--no-open")) {
    waitFor(url, 15000).then(() => openBrowser(url), () => {});
  }
}

async function exportUsage() {
  const format = flag("--format", "csv") === "json" ? "json" : "csv";
  const query = new URLSearchParams({ format });
  for (const name of ["since", "until"]) {
    const v = flag(`--${name}`);
    if (v) query.set(name, v);
  }
  const out = flag("--out");

  const port = await freePort();
  const base = `http://${host}:${port}`;
  const server = startServer(port, "ignore");
  const stop = () => server.kill("SIGTERM");
  process.on("SIGINT", stop);

  try {
    await waitFor(base, 30000);
    const body = await new Promise((resolve, reject) => {
      http
        .get(`${base}/api/export?${query}`, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            if (res.statusCode !== 200) reject(new Error(text));
            else resolve(text);
          });
        })
        .on("error", reject);
    });
    if (out) {
      fs.writeFileSync(out, body);
      console.error(`  ✓ wrote ${out}`);
    } else {
      process.stdout.write(body);
    }
  } catch (err) {
    console.error(`  ✗ export failed: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  } finally {
    stop();
  }
}

if (command === "export") exportUsage();
else serve();
