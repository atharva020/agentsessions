# AgentSessions

A local studio to **browse, resume and cost** your coding-agent sessions — Claude Code, Codex, OpenCode and OpenClaw — with accurate token and cost accounting from [ccusage](https://github.com/ccusage/ccusage), cross-model resume for Claude Code, and an opt-in usage export for client billing. Runs entirely on your machine.

> Every coding agent saves its sessions somewhere different, and once the terminal is closed it's hard to find which project a conversation lived in, or what it cost. AgentSessions gives you one searchable, cross-project, cross-agent view.

## Run it

```bash
npx @paragchirde/agentsessions
```

It starts a local server on `127.0.0.1` and opens your browser. Requires **Node ≥ 22.15** (older versions run, but skip OpenCode sessions and compressed Codex logs). Ollama is optional — if it's running, its models are auto-detected.

```bash
agentsessions --port 4317        # choose a port (default 4317)
agentsessions --no-open          # don't auto-open the browser
agentsessions --online-pricing   # fetch current prices instead of ccusage's built-in table
agentsessions export --format csv --since 2026-12-01 --out usage.csv
```

## What it does

- **Sessions** — every session from every supported agent, searchable and grouped by project (a project worked on with several agents is one group). Each card shows the model, live context size, subagents, and a copyable resume command. Claude Code sessions can be **continued on any model** (Anthropic, Ollama, or a LiteLLM/OpenRouter backend) with a context-fit check and an **estimate of what continuing costs** on each model.
- **Launch** — auto-discovers your model backends and composes a new Claude Code session command with a project, model, permission mode and first prompt.
- **Analytics** — total cost and tokens, cost by model, agent, project and git branch, tool usage, and a 30-day cost timeline. Numbers come from ccusage; models it has no price for are listed and left out of totals rather than counted as free.
- **Export** — token and cost totals per day, agent, model, project and branch as CSV or JSON, for client billing or a team roll-up.

### Supported agents

| Agent | Sessions | Resume | Cost |
|---|---|---|---|
| Claude Code | ✓ (incl. subagents) | ✓ on any model, fork | ✓ |
| Codex | ✓ (incl. archived, `.jsonl.zst`) | `codex resume` | ✓ |
| OpenCode | ✓ | `opencode --session`, fork | ✓ |
| OpenClaw | ✓ | — (chat-channel sessions) | ✓ |
| Gemini CLI, Antigravity, Copilot CLI, Amp, Goose, Qwen and others ccusage reads | — | — | ✓ |
| Cursor, Warp | — | — | — (history isn't stored locally) |

The Analytics page lists which of these it found on your machine. Notes on each agent's storage format are in [docs/agents.md](docs/agents.md).

## Privacy

- Session logs are read from disk and never leave your machine. The server binds to `127.0.0.1`.
- ccusage runs with its telemetry **disabled** and with `--offline` pricing (its built-in LiteLLM price table) unless you pass `--online-pricing`.
- The export contains only these fields: `day, agent, model, client, project, branch, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cost`. No prompts, code, titles or file paths. Projects appear as a salted hash unless you name them:

```jsonc
// ~/.agentsessions/clients.json
{
  "hashBranches": false,          // true to hash branch names as well
  "clients": [
    {
      "name": "Acme",
      "projects": [
        { "name": "acme-web", "path": "/Users/me/work/acme-web" },
        { "name": "acme-api", "paths": ["/Users/me/work/acme-api", "/Users/me/.codex/worktrees"] }
      ]
    }
  ]
}
```

## How it works

Two data planes joined on the session id:

- **Metadata** (titles, prompts, project, branch, tools, context size) comes from AgentSessions' own readers in `lib/agents/`, one adapter per agent.
- **Accounting** (tokens, cost) comes from the pinned `ccusage` binary, run as a child process (`lib/usage/`). If ccusage is missing or fails, the app falls back to its own token counts — same de-duplication rules, no prices — and says why.

For launching and resuming, it generates copyable shell commands; it never executes them or handles your credentials. Custom model profiles are stored in your browser.

## Develop

```bash
nvm use                  # Node 22 (see .nvmrc)
npm install
npm run dev              # http://localhost:3000
npm test                 # vitest
npm run fixtures:oracle  # rebuild binary fixtures + re-run ccusage over fixtures/home
npm run package          # production build + standalone bundle (what gets published)
```

Tests run against synthetic logs in `fixtures/home`. ccusage's output over the same fixtures (`fixtures/ccusage/`) is the ground truth the parsers are checked against. See [docs/ROADMAP.md](docs/ROADMAP.md) for the architecture and plan.

## License

MIT © Parag Chirde
