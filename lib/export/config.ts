// Local export settings in ${AGENTSESSIONS_HOME:-~/.agentsessions}:
//   clients.json  — optional names for clients and projects (see README)
//   export-salt   — random per-machine salt for hashed identifiers
// Nothing here is ever sent anywhere; it only shapes the export file.
import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

export type ClientsConfig = {
  hashBranches: boolean;
  clients: { name: string; projects: { name: string; paths: string[] }[] }[];
};

export type ProjectRef = { client: string | null; project: string };

export function configDir(env: Record<string, string | undefined> = process.env): string {
  return env.AGENTSESSIONS_HOME?.trim() || path.join(os.homedir(), ".agentsessions");
}

const EMPTY: ClientsConfig = { hashBranches: false, clients: [] };

function asStrings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

// Tolerant parse: unknown keys are ignored, a project may give `path` or
// `paths`. A broken file means no mapping, never a failed export.
export function parseClientsConfig(json: unknown): ClientsConfig {
  if (!json || typeof json !== "object") return EMPTY;
  const o = json as Record<string, unknown>;
  const clients = Array.isArray(o.clients) ? o.clients : [];
  return {
    hashBranches: o.hashBranches === true,
    clients: clients.flatMap((c) => {
      if (!c || typeof c !== "object" || typeof (c as { name?: unknown }).name !== "string") return [];
      const cc = c as { name: string; projects?: unknown };
      const projects = Array.isArray(cc.projects) ? cc.projects : [];
      return [
        {
          name: cc.name,
          projects: projects.flatMap((p) => {
            if (!p || typeof p !== "object") return [];
            const pp = p as { name?: unknown; path?: unknown; paths?: unknown };
            const paths = [...asStrings(pp.path), ...asStrings(pp.paths)];
            if (typeof pp.name !== "string" || !paths.length) return [];
            return [{ name: pp.name, paths }];
          }),
        },
      ];
    }),
  };
}

export async function loadClientsConfig(dir = configDir()): Promise<ClientsConfig> {
  try {
    return parseClientsConfig(JSON.parse(await fs.readFile(path.join(dir, "clients.json"), "utf8")));
  } catch {
    return EMPTY;
  }
}

// Per-machine salt, created on first use, so hashed ids are stable across
// exports but can't be reversed by hashing guessed paths.
export async function loadSalt(dir = configDir()): Promise<string> {
  const file = path.join(dir, "export-salt");
  try {
    const salt = (await fs.readFile(file, "utf8")).trim();
    if (salt) return salt;
  } catch {
    // first export on this machine
  }
  const salt = randomBytes(16).toString("hex");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, salt + "\n", { mode: 0o600 });
  return salt;
}

export function hashId(prefix: string, value: string, salt: string): string {
  return `${prefix}_${createHash("sha256").update(`${salt}\u0000${value}`).digest("hex").slice(0, 12)}`;
}

// The named project (and client) for a path: the longest configured path that
// equals it or contains it wins. Unnamed projects become a salted hash.
export function resolveProject(projectPath: string, config: ClientsConfig, salt: string): ProjectRef {
  let best: { client: string; project: string; len: number } | null = null;
  for (const c of config.clients) {
    for (const p of c.projects) {
      for (const root of p.paths) {
        const r = root.replace(/[\\/]+$/, "");
        const hit = projectPath === r || projectPath.startsWith(r + "/") || projectPath.startsWith(r + "\\");
        if (hit && (!best || r.length > best.len)) best = { client: c.name, project: p.name, len: r.length };
      }
    }
  }
  return best ? { client: best.client, project: best.project } : { client: null, project: hashId("p", projectPath, salt) };
}
