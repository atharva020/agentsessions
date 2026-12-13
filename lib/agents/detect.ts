import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeRoots } from "./claude";
import { codexHome } from "./codex";
import { openclawStateDir } from "./openclaw";
import { opencodeDbPath } from "./opencode";

// Which coding agents have left data on this machine, and how much of it the
// app can use. Three levels of support:
//   browse     — sessions are listed (and resumable where the agent allows)
//   cost-only  — ccusage reports its usage, but there is no adapter yet
//   none       — history isn't stored locally in a readable form
export type SupportLevel = "browse" | "cost-only" | "none";

export type DetectedAgent = {
  id: string;
  label: string;
  support: SupportLevel;
  detected: boolean;
  location: string; // where we looked (first match, or the default path), with ~ for home
  note?: string;
};

type Probe = {
  id: string;
  label: string;
  support: SupportLevel;
  paths: (env: Record<string, string | undefined>, home: string) => string[];
  note?: string;
};

const PROBES: Probe[] = [
  { id: "claude", label: "Claude Code", support: "browse", paths: (e, h) => claudeRoots(e, h) },
  {
    id: "codex",
    label: "Codex",
    support: "browse",
    paths: (e, h) => [path.join(codexHome(e, h), "sessions"), path.join(codexHome(e, h), "archived_sessions")],
  },
  { id: "opencode", label: "OpenCode", support: "browse", paths: (e, h) => [opencodeDbPath(e, h)] },
  {
    id: "openclaw",
    label: "OpenClaw",
    support: "browse",
    paths: (e, h) => [path.join(openclawStateDir(e, h), "agents")],
    note: "browse only — sessions belong to chat channels",
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    support: "cost-only",
    paths: (_e, h) => [path.join(h, ".gemini", "tmp")],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    support: "cost-only",
    paths: (_e, h) => [path.join(h, ".gemini", "antigravity", "conversations")],
  },
  {
    id: "copilot",
    label: "Copilot CLI",
    support: "cost-only",
    paths: (e, h) => [path.join(e.COPILOT_HOME?.trim() || path.join(h, ".copilot"), "session-state")],
  },
  { id: "amp", label: "Amp", support: "cost-only", paths: (_e, h) => [path.join(h, ".local", "share", "amp")] },
  { id: "goose", label: "Goose", support: "cost-only", paths: (_e, h) => [path.join(h, ".local", "share", "goose")] },
  { id: "qwen", label: "Qwen Code", support: "cost-only", paths: (_e, h) => [path.join(h, ".qwen")] },
  {
    id: "cursor",
    label: "Cursor",
    support: "none",
    paths: (_e, h) => [path.join(h, ".cursor")],
    note: "agent history isn't kept in local logs",
  },
  {
    id: "warp",
    label: "Warp",
    support: "none",
    paths: (_e, h) => [
      path.join(h, "Library", "Application Support", "dev.warp.Warp-Stable"),
      path.join(h, ".warp"),
    ],
    note: "agent history isn't kept in local logs",
  },
];

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

// Paths are shown on screen; "~/.codex" reads better than the full home path.
function tildify(p: string, home: string): string {
  return p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

export async function detectAgents(
  env: Record<string, string | undefined> = process.env,
  home = os.homedir(),
): Promise<DetectedAgent[]> {
  return Promise.all(
    PROBES.map(async (p) => {
      const paths = p.paths(env, home);
      let found: string | null = null;
      for (const candidate of paths) {
        if (await exists(candidate)) {
          found = candidate;
          break;
        }
      }
      return {
        id: p.id,
        label: p.label,
        support: p.support,
        detected: found !== null,
        location: tildify(found ?? paths[0], home),
        ...(p.note ? { note: p.note } : {}),
      };
    }),
  );
}
