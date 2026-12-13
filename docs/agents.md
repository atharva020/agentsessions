# Agent storage notes

Where each coding agent keeps its sessions, how its ids map to ccusage's, and
how to resume. "Verified" means checked against real data and ccusage 20.1.3
output, not just documentation.

## Supported (adapter in `lib/agents/`)

### Claude Code — `claude.ts` (verified)
- **Where:** `CLAUDE_CONFIG_DIR` (comma-separated) if set, else
  `~/.config/claude/projects` and `~/.claude/projects`.
- **Format:** `<encoded-project>/<session-uuid>.jsonl`, plus subagent
  transcripts in `<session-uuid>/subagents/*.jsonl`. One line per content
  block; `usage` repeats on each line of a response.
- **De-duplication (same as ccusage):** `message.id + requestId`, last line
  wins. Without `requestId`, a line joins its `parentUuid` parent when the
  `message.id` matches, else it is keyed by session + timestamp.
- **Known divergence:** proxy backends write a partial snapshot
  (`{input_tokens, output_tokens: 0}`) before the final usage. We count one
  response; ccusage 20.1.3 counts both.
- **ccusage key:** session uuid. **Resume:** `claude --resume <id>`
  (`--fork-session` to fork, `--model` to switch).

### Codex — `codex.ts` (verified)
- **Where:** `${CODEX_HOME:-~/.codex}/sessions/YYYY/MM/DD/` and
  `archived_sessions/`, as `rollout-<timestamp>-<uuid>.jsonl` or `.jsonl.zst`.
  Thread titles are in `session_index.jsonl`.
- **Format:** `{timestamp, type, payload}` lines: `session_meta` (id, cwd, git
  branch, cli version), `turn_context` (current model), `event_msg`
  (`user_message`, `token_count`), `response_item` (assistant messages, tool
  calls). Older rollouts have no `user_message` events; prompts are in
  `response_item` user messages next to injected `<environment_context>`.
- **Tokens:** `token_count.info.total_token_usage` is cumulative; usage per
  turn is the delta (repeated events add nothing). `input_tokens` includes
  `cached_input_tokens`; ccusage reports them split, and so do we.
- **ccusage key:** path under `sessions/` (or `archived_sessions/`) without
  the extension, e.g. `2026/12/04/rollout-…`. **Resume:** `codex resume <uuid>`.

### OpenCode — `opencode.ts` (verified, 1.18)
- **Where:** `${XDG_DATA_HOME:-~/.local/share}/opencode/opencode.db` (SQLite,
  opened read-only via `node:sqlite`). Pre-1.x JSON storage under
  `storage/` is not read.
- **Format:** `session` (directory, title, version, `time_archived`),
  `message.data` JSON (role, `modelID`, `tokens {input, output, reasoning,
  cache {read, write}}`), `part.data` JSON (`text` with `synthetic` flag,
  `tool`). Default titles look like `New session - <iso date>`.
- **ccusage key:** session id (`ses_…`); model name is `modelID`.
  **Resume:** `opencode --session <id>` (`--fork` to fork). Archived sessions
  are hidden; their usage shows as Unattributed.

### OpenClaw — `openclaw.ts` (verified, 2026.2)
- **Where:** `${OPENCLAW_STATE_DIR:-~/.openclaw}/agents/<agent>/sessions/<uuid>.jsonl`.
  Deleted sessions are renamed `*.jsonl.deleted.<date>` (ccusage still counts
  them; we hide them, so they show as Unattributed).
- **Format:** `session` header (id, cwd), `model_change`, `message` lines with
  `message.role` user / assistant (`usage {input, output, cacheRead,
  cacheWrite}`, `toolCall` blocks) / toolResult.
- **ccusage key:** session uuid; model is reported as `[openclaw] <model>`.
  **Resume:** none — sessions belong to chat channels (Telegram etc.).

## Cost only (ccusage reads them; no adapter yet)

Not present on the development machine, so formats are unverified. Before
building an adapter, collect a real sample and run ccusage over it.

| Agent | Expected location | Source |
|---|---|---|
| Gemini CLI | `~/.gemini/tmp/<project-hash>/chats/` | Gemini CLI layout, unconfirmed |
| Antigravity | `~/.gemini/antigravity/conversations/` | directory seen locally, empty |
| Copilot CLI | `${COPILOT_HOME:-~/.copilot}/session-state/<id>/events.jsonl` | ccusage 20.1.3 help text |
| Amp, Goose, Qwen Code, Kimi, Cline, Droid, Codebuff, Hermes, pi, Kilo, Grok, ZCode, DeepSeek Harness | see `ccusage <agent> --help` | |

## Not supported

- **Cursor** and **Warp** keep agent history on their own servers; nothing
  readable is stored locally.
