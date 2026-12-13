// Builds the binary fixtures that can't be hand-written: the OpenCode SQLite
// database and a zstd-compressed Codex rollout. Run before the oracle:
//
//   node scripts/fixtures-build.mjs && node scripts/fixtures-oracle.mjs
//
// Needs Node 22.15+ (node:sqlite, zlib zstd).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import zlib from "node:zlib";

const home = path.join(process.cwd(), "fixtures", "home");

// ── Codex: compress the plain-text source of the .zst fixture ────────────
const archived = path.join(home, ".codex", "archived_sessions");
const zstSource = path.join(process.cwd(), "fixtures", "src", "codex-compressed.jsonl");
writeFileSync(
  path.join(archived, "rollout-2026-11-25T10-00-00-0199cccc-cccc-7ccc-8ccc-cccccccccccc.jsonl.zst"),
  zlib.zstdCompressSync(readFileSync(zstSource)),
);
console.log("✓ codex .jsonl.zst");

// ── OpenCode: a small database with the real 1.x schema ──────────────────
const dbDir = path.join(home, ".local", "share", "opencode");
mkdirSync(dbDir, { recursive: true });
const dbPath = path.join(dbDir, "opencode.db");
for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) rmSync(f, { force: true });
const db = new DatabaseSync(dbPath);
db.exec(`
  CREATE TABLE project (id text PRIMARY KEY, worktree text NOT NULL, vcs text, name text,
    icon_url text, icon_url_override text, icon_color text, time_created integer NOT NULL,
    time_updated integer NOT NULL, time_initialized integer, sandboxes text NOT NULL, commands text);
  CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, workspace_id text, parent_id text,
    slug text NOT NULL, directory text NOT NULL, path text, title text NOT NULL, version text NOT NULL,
    share_url text, summary_additions integer, summary_deletions integer, summary_files integer,
    summary_diffs text, metadata text, cost real DEFAULT 0 NOT NULL,
    tokens_input integer DEFAULT 0 NOT NULL, tokens_output integer DEFAULT 0 NOT NULL,
    tokens_reasoning integer DEFAULT 0 NOT NULL, tokens_cache_read integer DEFAULT 0 NOT NULL,
    tokens_cache_write integer DEFAULT 0 NOT NULL, revert text, permission text, agent text, model text,
    time_created integer NOT NULL, time_updated integer NOT NULL, time_compacting integer,
    time_archived integer,
    FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE);
  CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL,
    time_updated integer NOT NULL, data text NOT NULL,
    FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE);
  CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL,
    time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL,
    FOREIGN KEY (message_id) REFERENCES message(id) ON DELETE CASCADE);
`);
const t0 = Date.parse("2026-12-05T09:00:00.000Z");
db.prepare("INSERT INTO project VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(
  "global", "/", null, null, null, null, null, t0, t0, null, "[]", null,
);
const addSession = db.prepare(
  `INSERT INTO session (id, project_id, slug, directory, title, version, model, time_created, time_updated, time_archived)
   VALUES (?, 'global', ?, ?, ?, '1.18.4', ?, ?, ?, ?)`,
);
const addMessage = db.prepare("INSERT INTO message VALUES (?,?,?,?,?)");
const addPart = db.prepare("INSERT INTO part VALUES (?,?,?,?,?,?)");
const tokens = (input, output, read = 0, write = 0) => ({
  total: input + output + read + write, input, output, reasoning: 0, cache: { read, write },
});
let n = 0;
function message(sessionId, role, at, extra, parts = []) {
  const id = `msg_fixture${String(++n).padStart(3, "0")}`;
  const data = role === "user"
    ? { role, time: { created: at }, agent: "build", model: { providerID: "anthropic", modelID: "claude-sonnet-4-6" } }
    : { role, mode: "build", agent: "build", cost: 0, providerID: "anthropic", time: { created: at, completed: at + 2000 }, finish: "stop", ...extra };
  addMessage.run(id, sessionId, at, at, JSON.stringify(data));
  parts.forEach((p, i) => addPart.run(`prt_${id}_${i}`, id, sessionId, at + i, at + i, JSON.stringify(p)));
}

// A: titled session, two turns, one tool call, cache use.
addSession.run("ses_fixtureAAAA", "brave-otter", "/tmp/demo-app", "Fix flaky test",
  JSON.stringify({ id: "claude-sonnet-4-6", providerID: "anthropic" }), t0, t0 + 60_000, null);
message("ses_fixtureAAAA", "user", t0, null, [{ type: "text", text: "The login test is flaky, fix it" }]);
message("ses_fixtureAAAA", "assistant", t0 + 1000, { modelID: "claude-sonnet-4-6", tokens: tokens(1200, 300, 0, 800) },
  [{ type: "tool", tool: "bash", callID: "call_1", state: { status: "completed", input: {}, output: "ok" } }, { type: "text", text: "Found it." }]);
message("ses_fixtureAAAA", "user", t0 + 30_000, null, [{ type: "text", text: "Also add a retry" }, { type: "text", text: "injected", synthetic: true }]);
message("ses_fixtureAAAA", "assistant", t0 + 31_000, { modelID: "claude-sonnet-4-6", tokens: tokens(150, 90, 1600, 0) }, [{ type: "text", text: "Done." }]);

// B: untouched default title, no token usage.
addSession.run("ses_fixtureBBBB", "quiet-lake", "/tmp/other-app", "New session - 2026-12-05T10:00:00.000Z",
  JSON.stringify({ id: "claude-sonnet-4-6", providerID: "anthropic" }), t0 + 3_600_000, t0 + 3_601_000, null);
message("ses_fixtureBBBB", "user", t0 + 3_600_000, null, [{ type: "text", text: "\"Say the single word: PONG\"" }]);
message("ses_fixtureBBBB", "assistant", t0 + 3_600_500, { modelID: "claude-sonnet-4-6", tokens: tokens(0, 0) });

// C: archived — hidden from the browser; its usage is still on the books.
addSession.run("ses_fixtureCCCC", "old-fern", "/tmp/demo-app", "Archived experiment",
  JSON.stringify({ id: "claude-sonnet-4-6", providerID: "anthropic" }), t0 - 86_400_000, t0 - 86_000_000, t0);
message("ses_fixtureCCCC", "user", t0 - 86_400_000, null, [{ type: "text", text: "Try a different approach" }]);
message("ses_fixtureCCCC", "assistant", t0 - 86_399_000, { modelID: "claude-sonnet-4-6", tokens: tokens(500, 50) });
db.close();
console.log("✓ opencode.db");
