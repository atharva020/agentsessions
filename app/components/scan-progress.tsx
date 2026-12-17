"use client";

import { useEffect, useRef } from "react";
import { AGENTS } from "@/lib/agents/types";
import { useHydrated } from "@/lib/profile-store";
import { AGENT_COLOR } from "./agent-colors";

// Shown by the loading screens while session logs are read from disk. The
// first read of a large history can take minutes; this says what is being
// read and how far along it is.
//
// It can't be an ordinary React component: while the server is busy reading
// logs it is too slow to serve the page's script bundles, so nothing would
// render until the read is nearly over. Instead the panel is filled by a
// small inline script that runs as soon as the loading HTML streams in.
// After client-side navigation (where inline scripts don't run) the effect
// below starts the same code.

type Meta = {
  labels: Record<string, string>;
  colors: Record<string, string>;
  welcomedKey: string;
};

const META: Meta = {
  labels: Object.fromEntries(Object.entries(AGENTS).map(([id, a]) => [id, a.label])),
  colors: AGENT_COLOR,
  // Same key the first-run welcome sets once dismissed.
  welcomedKey: "agentsessions:welcomed",
};

// Self-contained on purpose: it is serialized into the inline script, so it
// may use nothing from outside its own body, nor syntax a build could
// rewrite with imported helpers (spread, ??).
function startScanPanel(root: HTMLElement | null, meta: Meta) {
  if (!root || root.dataset.started) return;
  root.dataset.started = "1";
  const startedAt = Date.now();
  let firstRun = false;
  try {
    firstRun = !localStorage.getItem(meta.welcomedKey);
  } catch {
    /* storage unavailable */
  }

  type Scan = { agent: string; total: number; done: number; running: boolean; startedAt: number };
  const fmt = (n: number) => n.toLocaleString("en-US");
  const el = (tag: string, cls: string, text?: string) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function render(scans: Scan[]) {
    if (!root) return;
    // Agents with no logs have nothing to show; scans from an earlier page
    // load are finished and not worth showing.
    const current = scans.filter((s) => s.total > 0 && (s.running || s.startedAt >= startedAt - 2000));
    if (!current.some((s) => s.running)) {
      root.hidden = true;
      return;
    }
    // Warm loads finish within this; counts would only flash.
    if (Date.now() - startedAt < 700) return;

    const total = current.reduce((n, s) => n + s.total, 0);
    const done = current.reduce((n, s) => n + s.done, 0);
    const seconds = Math.round((Date.now() - startedAt) / 1000);

    const head = el("div", "flex items-baseline justify-between gap-3");
    head.append(
      el("p", "font-medium text-ink", firstRun ? "Welcome to AgentSessions" : "Reading your session history…"),
      el("p", "shrink-0 tabular-nums text-muted", `${fmt(done)} of ${fmt(total)} logs · ${seconds}s`),
    );
    const parts: HTMLElement[] = [head];
    if (firstRun) {
      parts.push(
        el(
          "p",
          "mt-1 text-body",
          "Reading your coding agents' history on this machine for the first time. Nothing is uploaded.",
        ),
      );
    }

    const list = el("ul", "mt-3 space-y-2");
    for (const s of current) {
      const label = meta.labels[s.agent] || s.agent;
      const color = meta.colors[s.agent] || "var(--viz-other)";
      const pct = s.total ? Math.round((s.done / s.total) * 100) : 100;

      const row = el("li", "grid grid-cols-[110px_minmax(0,1fr)_92px] items-center gap-3");
      const name = el("span", "flex min-w-0 items-center gap-1.5 text-body-strong");
      const dot = el("span", "inline-block h-2 w-2 shrink-0 rounded-full");
      dot.style.background = color;
      name.append(dot, el("span", "truncate", label));

      const track = el("span", "h-1.5 overflow-hidden rounded-full bg-surface-strong");
      track.setAttribute("role", "progressbar");
      track.setAttribute("aria-label", `${label} logs read`);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", String(s.total));
      track.setAttribute("aria-valuenow", String(s.done));
      const fill = el("span", "block h-full rounded-full");
      fill.style.width = `${pct}%`;
      fill.style.background = color;
      track.append(fill);

      row.append(
        name,
        track,
        el("span", "text-right tabular-nums text-muted", s.running ? `${fmt(s.done)} / ${fmt(s.total)}` : "done"),
      );
      list.append(row);
    }
    parts.push(
      list,
      el(
        "p",
        "mt-3 text-muted",
        "The first load reads every log once. While the app keeps running, later loads re-read only logs that changed, so they open much faster.",
      ),
    );
    root.textContent = "";
    parts.forEach((p) => root.append(p));
    root.hidden = false;
  }

  function poll() {
    // The page has loaded and replaced the loading screen.
    if (!root || !root.isConnected) return;
    fetch("/api/scan", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { scans: Scan[] } | null) => d && render(d.scans))
      .catch(() => {})
      .finally(() => setTimeout(poll, 500));
  }
  poll();
}

// "<" is escaped so nothing in the data can end the script element.
const INLINE = `(${startScanPanel.toString()})(document.currentScript.previousElementSibling, ${JSON.stringify(
  META,
).replace(/</g, "\\u003c")});`;

export function ScanProgress() {
  const ref = useRef<HTMLElement>(null);
  // True only for a fresh client render (navigation), where the script
  // would never run and React warns about creating one.
  const clientOnly = useHydrated();
  useEffect(() => startScanPanel(ref.current, META), []);
  return (
    <>
      <section
        ref={ref}
        hidden
        role="status"
        aria-live="polite"
        className="rounded-xl border border-hairline bg-surface px-4 py-3.5 text-[12.5px]"
        // Filled in by the script, not by React.
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: "" }}
      />
      {!clientOnly && <script dangerouslySetInnerHTML={{ __html: INLINE }} />}
    </>
  );
}
