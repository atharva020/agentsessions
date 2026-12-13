# AgentSessions roadmap

AgentSessions is growing from a Claude Code session browser into a local
session manager for every coding agent that keeps its history on disk, with
accurate token and cost accounting from [ccusage](https://github.com/ccusage/ccusage).

## Architecture

```
          ┌──────────── Presentation ────────────┐
          │  Sessions · Analytics · Launch · API  │
          └──────────────────┬───────────────────┘
                     Query / aggregation            rollups by project, branch, agent, day
               ┌─────────────┴─────────────┐
      Metadata plane                Accounting plane
   (what happened: ours)         (what it cost: ccusage)
   AgentAdapter[]                UsageProvider
   claude · codex · …            ccusage → fallback: local parser
               └─────── join on (agent, usageKey) ───────┘
                      Index cache (mtime-keyed)
                      Raw logs on disk
                                ┆
                      [later] Export/Sync boundary  allowlisted fields only
```

- **Two planes, one join key.** AgentSessions owns metadata (titles, prompts,
  branch, tools, context size). ccusage owns accounting (tokens, cost).
  Neither computes the other's data, except the local parser as a degraded
  fallback when ccusage is unavailable.
- **Capability flags, not agent checks.** Each adapter declares what it
  supports (`browse`, `resume`, `fork`, `crossModel`). The UI reads the flags
  and never branches on `agent === "…"`.
- **Two kinds of support per agent.** Cost comes free from ccusage for about
  25 agents. Browsing and resuming needs an adapter per agent, and the effort
  depends on how that agent stores its data.

## Phases

Each phase ships on its own and leaves the app working.

### Phase 0: Safety net ✅
- vitest, synthetic fixtures in `fixtures/home`, golden snapshots of the
  current parser output.
- `tests/known-bugs.test.ts` encodes each parser bug as an `it.fails`. A fix
  turns it red, which is the signal to flip it to `it`.
- The ccusage oracle (`npm run fixtures:oracle`) runs the pinned ccusage
  against the fixtures. Its output is ground truth for the tests.
- The contract test pins the ccusage JSON shape we depend on.

**Exit:** tests green in CI.

### Phase 1: Adapter seam and parser correctness
- `lib/agents/types.ts`: `AgentAdapter { id, roots(), discover(), parse(),
  resumeCommand(), capabilities }`, and `SessionSummary` gains `agent` and
  `usageKey`.
- Move the Claude parser to `lib/agents/claude.ts` and fix:
  1. De-duplicate assistant lines by `message.id + requestId`, falling back to
     session + timestamp. This also fixes `messageCount`.
  2. Read `<id>/subagents/*.jsonl` and `isSidechain` usage into the parent
     session's totals. Sidechain lines stay out of prompts and `contextTokens`.
  3. Find every root: `~/.claude/projects`, `~/.config/claude/projects`, and
     `CLAUDE_CONFIG_DIR` (comma-separated).
- Index cache: re-parse a file only when `(path, mtime, size)` changes.

**Exit:** every `known-bugs` test is flipped to `it`. Snapshot diffs are only
the intended corrections. Fixture totals match ccusage.

### Phase 2: Accounting plane (ccusage)
- `UsageProvider` with `CcusageProvider` (primary) and `LocalUsageProvider`
  (de-duplicated tokens, no cost).
- Treat ccusage as an untrusted external process:
  - pinned exact version as a dependency
  - `execFile` with no shell, a timeout and a stdout size cap
  - schema check on its JSON
  - an in-memory TTL cache
  - `--offline` by default
  - `CCUSAGE_TELEMETRY_DISABLED=1` on every run
- Binary lookup: path passed in by `bin/cli.js`, then `require.resolve` in
  dev, then `PATH`, then report unavailable.
- Provider selection returns `{source, degradedReason}`, and the UI shows a
  banner from that.

**Exit:** Analytics shows cost, labels unpriced models clearly, and still
works when ccusage is missing.

### Phase 3: Query layer and Analytics
- Move aggregation into `lib/query/`. Pages call query functions and never
  loop over raw sessions.
- ccusage rows with no matching session go into an explicit "Unattributed"
  bucket, so totals always add up.
- Add cost by project, branch and agent, and keep unpriced models out of the
  $ total.

**Exit:** every number on the page traces back to one tested query function.

### Phase 4: Agent adapter rollout
Before each adapter, write a short research note: where the agent stores
data, the format, how its session ID maps to ccusage's, and how to resume.

| Order | Agent | Storage | ccusage | Notes |
|---|---|---|---|---|
| 1 | Codex | JSONL in `${CODEX_HOME:-~/.codex}/sessions`, `archived_sessions` | ✅ | ccusage key = path under `sessions/`; resume via `codex resume` |
| 2 | OpenCode | SQLite `~/.local/share/opencode/opencode.db` | ✅ | needs `node:sqlite` (Node ≥22.5) |
| 3 | Gemini CLI, Antigravity, Copilot CLI, OpenClaw | to research | ✅ | |
| — | Warp, Cursor | agent history appears to be stored on their servers | ❌ | show "detected, not stored locally" unless research proves otherwise |

Agents with ccusage support but no adapter show up as cost-only.

**Exit for each adapter:** it lives in `lib/agents/<agent>.ts` with its
fixtures, and needs no changes outside that file and its badge.

### Phase 5: Team edition (separate deliverable)
- The local app stays authoritative and offline. Syncing is an opt-in export
  of allowlisted fields only: agent, day, model, tokens, cost, project ID and
  branch. Never prompts or code.
- Project-to-client mapping lives in a local `clients.json`. Paths can
  optionally be hashed.
- The collector server is a separate package. Settle consent and retention
  for client-owned laptops before building it.

Cost-aware model switching is a feature on top of Phase 3, built into the
resume dialog.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| ccusage integration | Child process, pinned exact version | Rust binary, and its JSON shape changes between releases |
| Pricing source | `--offline` by default | "Nothing leaves your machine" |
| ccusage telemetry | Disabled per run with an env var | Same, without touching the user's global setting |
| Node baseline | 22 (`.nvmrc`, CI, `@types/node`); raise `engines` in Phase 4 | `node:sqlite` and zstd are built in |
| Codex join key | Path under `sessions/`, not `session_meta.id` | That's how ccusage keys Codex rows |
