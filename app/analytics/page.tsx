import { detectAgents, type DetectedAgent } from "@/lib/agents/detect";
import { agentLabel } from "@/lib/agents/types";
import { formatCompact, formatNumber, formatUSD, pct } from "@/lib/format";
import type { AnalyticsView } from "@/lib/query/analytics";
import { getAnalytics } from "@/lib/sessions";
import { SiteNav } from "../components/site-nav";
import { BarList, ShareBar, SpendOverTime, Sparkline, TokenMix, type BarRow, type Series } from "./charts";

export const dynamic = "force-dynamic";

const DAYS = 30;

const FAILURE_TEXT: Record<NonNullable<AnalyticsView["degraded"]>["reason"], string> = {
  missing: "ccusage isn't installed",
  timeout: "ccusage timed out",
  exit: "ccusage exited with an error",
  "bad-json": "ccusage returned output that isn't JSON",
  "bad-shape": "ccusage returned JSON in a format this version doesn't recognize",
};

// Fixed color per agent (validated order), so a color always means the same
// agent no matter which agents are present. Anything else folds into Other.
const AGENT_SLOTS: Record<string, string> = {
  claude: "var(--viz-agent-1)",
  codex: "var(--viz-agent-2)",
  opencode: "var(--viz-agent-3)",
  openclaw: "var(--viz-agent-4)",
};
const OTHER = "var(--viz-other)";

function agentSeries(a: AnalyticsView): Series[] {
  const present = new Set(a.byAgent.map((r) => r.agent));
  const series = Object.keys(AGENT_SLOTS)
    .filter((id) => present.has(id))
    .map((id) => ({ key: id, label: agentLabel(id), color: AGENT_SLOTS[id] }));
  if ([...present].some((id) => !AGENT_SLOTS[id])) series.push({ key: "other", label: "Other", color: OTHER });
  return series;
}

export default async function AnalyticsPage() {
  const [a, agents] = await Promise.all([getAnalytics(DAYS), detectAgents()]);
  const priced = a.source === "ccusage";
  const metric = priced ? "cost" : "tokens";
  const money = (cost: number | null, tokens: number) => (priced ? formatUSD(cost) : formatCompact(tokens));
  const series = agentSeries(a);
  const p = a.period;

  const modelRows: BarRow[] = a.byModel.slice(0, 10).map((m) => ({
    key: m.model,
    label: m.model,
    value: priced ? (m.cost ?? 0) : m.total,
    valueLabel: priced ? (m.priced ? formatUSD(m.cost) : formatCompact(m.total)) : formatCompact(m.total),
    note: priced && !m.priced ? "no price" : undefined,
    meta: `${formatNumber(m.sessions)} sess · ${formatCompact(m.total)} tok`,
    tip: [
      `${formatNumber(m.tokens.output)} output · ${formatNumber(m.tokens.input)} input`,
      `${formatNumber(m.tokens.cacheRead)} cache read · ${formatNumber(m.tokens.cacheWrite)} cache write`,
      ...(priced && !m.priced ? ["ccusage has no price for this model; left out of totals"] : []),
    ],
  }));

  const topProjects = a.byProject.slice(0, 8);
  const restProjects = a.byProject.slice(8);
  const projectRows: BarRow[] = topProjects.map((r) => ({
    key: r.key,
    label: r.projectPath ? r.projectName : "Unattributed",
    value: priced ? (r.cost ?? 0) : r.total,
    valueLabel: money(r.cost, r.total),
    meta: `${r.sessions} sess · ${r.agents.map(agentLabel).join(", ")}`,
    color: r.projectPath ? undefined : OTHER,
    tip: [
      r.projectPath ?? "Usage from sessions AgentSessions can't list (deleted or archived)",
      `${formatCompact(r.total)} tokens`,
    ],
  }));
  if (restProjects.length) {
    const cost = restProjects.reduce((n, r) => n + (r.cost ?? 0), 0);
    const total = restProjects.reduce((n, r) => n + r.total, 0);
    projectRows.push({
      key: "__more",
      label: `${restProjects.length} more project${restProjects.length === 1 ? "" : "s"}`,
      value: priced ? cost : total,
      valueLabel: money(cost, total),
      color: OTHER,
      tip: restProjects.slice(0, 6).map((r) => `${r.projectName}: ${money(r.cost, r.total)}`),
    });
  }

  const totalWeight = a.byAgent.reduce((n, r) => n + (priced ? (r.cost ?? 0) : r.total), 0);
  const agentSegments = a.byAgent.map((r) => ({
    key: r.agent,
    label: r.label,
    value: priced ? (r.cost ?? 0) : r.total,
    color: AGENT_SLOTS[r.agent] ?? OTHER,
    valueLabel: money(r.cost, r.total),
    tip: `${r.sessions} sessions`,
  }));

  return (
    <div className="min-h-screen bg-canvas">
      <SiteNav active="analytics" />

      <div className="mx-auto max-w-[1200px] px-4 pb-24 pt-10 sm:px-6">
        <header className="mb-8">
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-surface-card px-3 py-1 text-[12px] font-medium uppercase tracking-[1.5px] text-muted">
            Usage analytics
          </p>
          <h1 className="font-display text-[40px] leading-[1.05] text-ink sm:text-[44px]">Where your tokens go.</h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-[1.55] text-body">
            {formatNumber(a.totals.sessions)} sessions across {a.totals.agents} {a.totals.agents === 1 ? "agent" : "agents"}.{" "}
            {priced ? (
              <>
                Tokens and cost from <span className="font-mono text-[13px]">ccusage {a.ccusageVersion ?? ""}</span>
                {a.pricing === "offline" ? ", priced with its built-in table (offline)." : ", with live LiteLLM prices."}
              </>
            ) : (
              "Token counts from AgentSessions' own parser — no prices."
            )}
          </p>
        </header>

        {a.degraded && (
          <Notice tone="warning" title="Costs unavailable">
            {FAILURE_TEXT[a.degraded.reason]}, so this page shows token counts from AgentSessions&rsquo; own parser
            instead. <span className="font-mono text-[12px]">{a.degraded.detail}</span>
          </Notice>
        )}
        {a.versionWarning && (
          <Notice tone="warning" title="Untested ccusage version">
            {a.versionWarning}. Numbers may be wrong if its JSON format changed.
          </Notice>
        )}

        {/* KPIs: the window vs the one before it, plus all-time context */}
        <section className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col justify-between gap-4 rounded-xl bg-surface-dark px-6 py-5 sm:col-span-2">
            <div>
              <div className="text-[13px] font-medium text-on-dark-soft">
                {priced ? "Spend" : "Tokens"}, last {DAYS} days
              </div>
              <div className="mt-1 font-sans text-[52px] font-semibold leading-none tracking-tight text-on-dark">
                {priced ? formatUSD(p.cost) : formatCompact(p.total)}
              </div>
              <Delta
                now={priced ? (p.cost ?? 0) : p.total}
                prev={priced ? (p.prevCost ?? 0) : p.prevTotal}
                hasPrev={p.hasPrev}
                upIsBad={priced}
                days={DAYS}
                dark
              />
            </div>
            <div className="flex items-end justify-between gap-4">
              <div className="text-[12px] leading-[1.6] text-on-dark-soft">
                {priced && <div>All time {formatUSD(a.totals.cost)}</div>}
                <div>
                  {formatNumber(p.sessions)} active session{p.sessions === 1 ? "" : "s"} this period
                </div>
              </div>
              <Sparkline
                values={a.byDay.map((d) => (priced ? (d.cost ?? 0) : d.total))}
                label={`Daily ${priced ? "spend" : "tokens"}, last ${DAYS} days`}
              />
            </div>
          </div>

          <Kpi
            label={`Tokens, last ${DAYS} days`}
            value={formatCompact(p.total)}
            sub={<Delta now={p.total} prev={p.prevTotal} hasPrev={p.hasPrev} upIsBad={null} days={DAYS} />}
            chart={<Sparkline values={a.byDay.map((d) => d.total)} label={`Daily tokens, last ${DAYS} days`} />}
          />

          <Kpi
            label="Cache hit rate"
            value={a.cacheHitRate === null ? "—" : `${Math.round(a.cacheHitRate * 100)}%`}
            sub={<span className="text-[12px] text-muted-soft">of prompt tokens read from cache, all time</span>}
            chart={
              a.cacheHitRate !== null && (
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ background: "color-mix(in srgb, var(--viz-bar) 18%, transparent)" }}
                  role="meter"
                  aria-valuenow={Math.round(a.cacheHitRate * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Cache hit rate"
                >
                  <div className="h-full rounded-full" style={{ width: `${a.cacheHitRate * 100}%`, background: "var(--viz-bar)" }} />
                </div>
              )
            }
          />
        </section>

        <section className="mb-8 grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-hairline px-6 py-4 lg:grid-cols-4">
          <MiniStat label="All-time tokens" value={formatCompact(a.totals.total)} />
          <MiniStat
            label={priced ? "Avg cost per session" : "Avg tokens per session"}
            value={
              a.totals.sessions
                ? priced
                  ? formatUSD((a.totals.cost ?? 0) / a.totals.sessions)
                  : formatCompact(Math.round(a.totals.total / a.totals.sessions))
                : "—"
            }
          />
          <MiniStat label="Models used" value={String(a.totals.models)} />
          <MiniStat label="Tool calls" value={formatNumber(a.totals.toolCalls)} />
        </section>

        {a.unpricedModels.length > 0 && (
          <Notice tone="info" title="Models without a price">
            ccusage has no price for{" "}
            {a.unpricedModels.map((m, i) => (
              <span key={m}>
                {i > 0 && ", "}
                <code className="font-mono text-[12px] text-body-strong">{m}</code>
              </span>
            ))}
            . Their tokens are counted, but they are left out of every cost total rather than counted as free.
          </Notice>
        )}

        <Panel title={priced ? "Spend by agent over time" : "Tokens by agent over time"}>
          <SpendOverTime history={a.history} series={series} metric={metric} />
        </Panel>

        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title={priced ? "Spend by model" : "Tokens by model"}>
            {modelRows.length ? <BarList rows={modelRows} mono /> : <Empty>No usage recorded yet.</Empty>}
          </Panel>
          <Panel title="Token mix by model">
            <TokenMix rows={a.byModel.slice(0, 7).map((m) => ({ key: m.model, label: m.model, tokens: m.tokens, total: m.total }))} />
            <p className="mt-4 text-[12px] leading-[1.55] text-muted">
              Cache reads cost about a tenth of fresh input, which is why token volume and spend rank models
              differently.
            </p>
          </Panel>
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <div>
            <Panel title={priced ? "Spend by agent" : "Tokens by agent"}>
              <ShareBar segments={agentSegments} />
              <ul className="mt-4 divide-y divide-hairline-soft">
                {a.byAgent.map((r) => (
                  <li key={r.agent} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: AGENT_SLOTS[r.agent] ?? OTHER }} />
                      <span className="truncate text-body-strong">{r.label}</span>
                      {r.browsable === 0 && (
                        <span className="rounded-full bg-surface-card px-2 py-0.5 text-[11px] text-muted">cost only</span>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted">
                      <span className="font-medium text-ink">{money(r.cost, r.total)}</span> ·{" "}
                      {pct(priced ? (r.cost ?? 0) : r.total, totalWeight).toFixed(1)}% · {r.sessions} sess
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Agents on this machine">
              <AgentList agents={agents} />
            </Panel>
          </div>

          <Panel title={priced ? "Spend by project" : "Tokens by project"}>
            <BarList rows={projectRows} />
          </Panel>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="By branch">
            {a.byBranch.length === 0 ? (
              <Empty>No sessions recorded a git branch.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] text-muted-soft">
                    <tr className="border-b border-hairline">
                      <th className="py-2 pr-3 font-medium">Project</th>
                      <th className="py-2 pr-3 font-medium">Branch</th>
                      <th className="py-2 pr-3 text-right font-medium">Sessions</th>
                      <th className="py-2 text-right font-medium">{priced ? "Spend" : "Tokens"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline-soft tabular-nums">
                    {a.byBranch.slice(0, 10).map((b) => (
                      <tr key={`${b.projectPath}\u0000${b.branch}`}>
                        <td className="max-w-[140px] truncate py-2 pr-3 text-body-strong">{b.projectName}</td>
                        <td className="max-w-[180px] truncate py-2 pr-3 font-mono text-[12px] text-body">{b.branch}</td>
                        <td className="py-2 pr-3 text-right text-muted">{b.sessions}</td>
                        <td className="py-2 text-right font-medium text-ink">{money(b.cost, b.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Tool calls">
            {a.byTool.length === 0 ? (
              <Empty>No tool calls recorded.</Empty>
            ) : (
              <BarList
                mono
                rows={a.byTool.slice(0, 10).map((t) => ({
                  key: t.tool,
                  label: t.tool,
                  value: t.count,
                  valueLabel: formatNumber(t.count),
                  tip: [`${pct(t.count, a.totals.toolCalls).toFixed(1)}% of all tool calls`],
                }))}
              />
            )}
          </Panel>
        </div>

        <div>
          <Panel title="Export usage">
            <p className="text-[14px] leading-[1.55] text-body">
              Download token and cost totals per day, agent, model, project and branch, for client billing or a team
              roll-up. Prompts, code and file paths are never included; projects appear as a short hash unless you
              name them in <code className="font-mono text-[12px]">~/.agentsessions/clients.json</code>.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href="/api/export?format=csv"
                className="rounded-md bg-primary px-3.5 py-2 text-[13px] font-medium text-on-primary transition-colors hover:bg-primary-active"
              >
                Download CSV
              </a>
              <a
                href="/api/export?format=json"
                className="rounded-md border border-hairline px-3.5 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface-soft"
              >
                Download JSON
              </a>
            </div>
            <p className="mt-3 text-[12px] text-muted-soft">
              Or from a terminal: <code className="font-mono">npx @paragchirde/agentsessions export</code>
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}

// Signed change vs the previous window. Direction is shown with an arrow and
// words, never color alone; color only says whether the move is good.
function Delta({
  now,
  prev,
  hasPrev,
  upIsBad,
  days,
  dark = false,
}: {
  now: number;
  prev: number;
  hasPrev: boolean;
  upIsBad: boolean | null; // null = neutral metric
  days: number;
  dark?: boolean;
}) {
  const muted = dark ? "text-on-dark-soft" : "text-muted-soft";
  if (!hasPrev || prev <= 0) {
    return <div className={`mt-2 text-[12px] ${muted}`}>No usage in the previous {days} days to compare</div>;
  }
  const change = (now - prev) / prev;
  const up = change >= 0;
  const tone =
    upIsBad === null || Math.abs(change) < 0.005
      ? muted
      : up === upIsBad
        ? "text-error"
        : "text-success";
  return (
    <div className="mt-2 text-[12px]">
      <span className={`font-medium ${tone}`}>
        {up ? "▲" : "▼"} {Math.abs(change * 100).toFixed(Math.abs(change) < 0.1 ? 1 : 0)}%
      </span>{" "}
      <span className={muted}>vs previous {days} days</span>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  chart,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
  chart?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-hairline bg-surface-card px-6 py-5">
      <div>
        <div className="text-[13px] font-medium text-muted">{label}</div>
        <div className="mt-1 font-sans text-[32px] font-semibold leading-none tracking-tight text-ink">{value}</div>
        {sub && <div className="mt-2">{sub}</div>}
      </div>
      {chart}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-muted-soft">{label}</div>
      <div className="truncate text-[17px] font-semibold text-ink">{value}</div>
    </div>
  );
}

const SUPPORT_TEXT: Record<DetectedAgent["support"], string> = {
  browse: "sessions + cost",
  "cost-only": "cost only",
  none: "not stored locally",
};

function AgentList({ agents }: { agents: DetectedAgent[] }) {
  const shown = agents.filter((a) => a.detected);
  if (shown.length === 0) return <Empty>No coding agent data found.</Empty>;
  return (
    <ul className="divide-y divide-hairline-soft">
      {shown.map((a) => (
        <li key={a.id} className="flex items-baseline justify-between gap-3 py-2">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-[14px] text-body-strong">{a.label}</span>
            <span className="hidden min-w-0 truncate font-mono text-[11px] text-muted-soft sm:block" title={a.location}>
              {a.location}
            </span>
          </span>
          <span className={`shrink-0 text-[12px] ${a.support === "browse" ? "text-success" : "text-muted"}`} title={a.note}>
            {a.support === "browse" ? "✓ " : ""}
            {SUPPORT_TEXT[a.support]}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Notice({ tone, title, children }: { tone: "warning" | "info"; title: string; children: React.ReactNode }) {
  return (
    <div
      role={tone === "warning" ? "alert" : "note"}
      className={`mb-6 rounded-xl border px-5 py-4 text-[14px] leading-[1.55] text-body ${
        tone === "warning" ? "border-warning/50 bg-warning/10" : "border-hairline bg-surface-soft"
      }`}
    >
      <span className="font-medium text-ink">
        {tone === "warning" ? "⚠ " : ""}
        {title}.
      </span>{" "}
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-[14px] text-muted">{children}</p>;
}

function Panel({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-5 min-w-0 rounded-xl border border-hairline bg-canvas p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-[22px] leading-none text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
