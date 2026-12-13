import { promises as fs } from "node:fs";

// Memoizes a per-file parse on (mtime, size), so a page load only re-reads
// session files that changed since the last one. Lives for the server
// process; entries for deleted files are dropped on the next lookup.
export type CachedFile<T> = { value: T; mtimeMs: number; size: number };

export function createFileCache<T>(parse: (filePath: string) => Promise<T>) {
  const entries = new Map<string, CachedFile<T>>();

  async function get(filePath: string): Promise<CachedFile<T> | null> {
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      entries.delete(filePath);
      return null;
    }
    const hit = entries.get(filePath);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;

    const entry = { value: await parse(filePath), mtimeMs: stat.mtimeMs, size: stat.size };
    entries.set(filePath, entry);
    return entry;
  }

  return { get, size: () => entries.size };
}
