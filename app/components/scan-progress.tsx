"use client";

import { useEffect, useState } from "react";
import type { ScanProgress as Scan } from "@/lib/agents/progress";
import { AGENTS } from "@/lib/agents/types";
import { formatNumber } from "@/lib/format";
import { agentColor } from "./agent-colors";
import { Swatch } from "./ui";

const POLL_MS = 500;
// Warm loads finish within this; showing counts for them would only flash.
const SHOW_AFTER_MS = 700;

// Shown by the loading screens while session logs are read from disk. The
// first read of a large history can take minutes; this says what is being
// read and how far along it is.
export function ScanProgress() {
  const [scans, setScans] = useState<Scan[]>([]);
  const [visible, setVisible] = useState(false);
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(mountedAt);

  useEffect(() => {
    let stopped = false;
    const timer = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    async function poll() {
      try {
        const res = await fetch("/api/scan", { cache: "no-store" });
        if (res.ok && !stopped) setScans(((await res.json()) as { scans: Scan[] }).scans);
      } catch {
        /* the server is busy reading; try again on the next tick */
      }
      if (!stopped) setNow(Date.now());
    }
    poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(id);
    };
  }, []);

  // Scans from an earlier page load are finished and not worth showing.
  // Agents with no logs to read have nothing to show.
  const current = scans.filter((s) => s.total > 0 && (s.running || s.startedAt >= mountedAt - 2_000));
  const running = current.some((s) => s.running);
  if (!visible || !running) return null;

  const total = current.reduce((n, s) => n + s.total, 0);
  const done = current.reduce((n, s) => n + s.done, 0);
  const seconds = Math.max(0, Math.round((now - mountedAt) / 1000));

  return (
    <section
      role="status"
      aria-live="polite"
      className="rounded-xl border border-hairline bg-surface px-4 py-3.5 text-[12.5px]"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-medium text-ink">Reading your session history…</p>
        <p className="shrink-0 tabular-nums text-muted">
          {formatNumber(done)} of {formatNumber(total)} logs · {seconds}s
        </p>
      </div>
      <ul className="mt-3 space-y-2">
        {current.map((s) => {
          const pct = s.total ? Math.round((s.done / s.total) * 100) : 100;
          return (
            <li key={s.agent} className="grid grid-cols-[110px_minmax(0,1fr)_92px] items-center gap-3">
              <span className="flex min-w-0 items-center gap-1.5 text-body-strong">
                <Swatch color={agentColor(s.agent)} className="h-2 w-2" />
                <span className="truncate">{AGENTS[s.agent].label}</span>
              </span>
              <span
                className="h-1.5 overflow-hidden rounded-full bg-surface-strong"
                role="progressbar"
                aria-label={`${AGENTS[s.agent].label} logs read`}
                aria-valuemin={0}
                aria-valuemax={s.total}
                aria-valuenow={s.done}
              >
                <span
                  className="block h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${pct}%`, background: agentColor(s.agent) }}
                />
              </span>
              <span className="text-right tabular-nums text-muted">
                {s.running ? `${formatNumber(s.done)} / ${formatNumber(s.total)}` : "done"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-muted">
        The first load reads every log once. While the app keeps running, later loads re-read only logs that changed, so they open much faster.
      </p>
    </section>
  );
}
