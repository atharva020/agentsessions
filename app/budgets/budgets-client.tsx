"use client";

// The Budgets page body: one card per budget (spent, forecast, burn-up
// chart), the editor dialog, and the empty state with suggested limits.
// Edits replace budgets.json through PUT /api/budgets, then the server
// component re-renders with fresh statuses.

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { BudgetOptions, BudgetStatus, ScopeOption } from "@/lib/budgets/evaluate";
import {
  DEFAULT_WARN_AT,
  PERIOD_LABEL,
  scopeKey,
  scopeLabel,
  type Budget,
  type BudgetPeriod,
  type BudgetScope,
} from "@/lib/budgets/types";
import { formatLimit as limit, formatUSD } from "@/lib/format";
import { parseDay, shortDate } from "@/lib/query/buckets";
import { agentColor } from "../components/agent-colors";
import { BoxIcon, ChevronDownIcon, FolderIcon, GaugeIcon, PencilIcon, PlusIcon, TrashIcon } from "../components/icons";
import { Badge, buttonClass, cx, Field, fieldClass, Swatch } from "../components/ui";
import { Dialog, Menu, menuItemClass, Segmented, toast } from "../components/ui-client";
import { BurnChart, RecentDays } from "./burn-chart";

type ScopeKind = BudgetScope["kind"];

const STATE: Record<BudgetStatus["state"], { label: (s: BudgetStatus) => string; tone: "success" | "warning" | "error" | "neutral" }> = {
  ok: { label: () => "On track", tone: "success" },
  forecast: { label: () => "Forecast over", tone: "warning" },
  warn: { label: (s) => `Past ${s.budget.warnAt}%`, tone: "warning" },
  over: { label: () => "Over budget", tone: "error" },
  unknown: { label: () => "No cost data", tone: "neutral" },
};

const METER_FILL: Record<BudgetStatus["state"], string> = {
  ok: "bg-accent",
  forecast: "bg-accent",
  warn: "bg-warning",
  over: "bg-error",
  unknown: "bg-surface-strong",
};

// A round number at or above `v` for suggested limits: 10, 15, 20, 25, 30, 40, 50…
function niceCeil(v: number): number {
  if (v <= 0) return 10;
  const mag = 10 ** Math.floor(Math.log10(v));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * mag >= v) ?? 10;
  return Math.max(1, step * mag);
}

// The last 30 days' spend, as a typical amount for one period.
function perPeriod(last30: number, period: BudgetPeriod): number {
  return period === "day" ? last30 / 30 : period === "week" ? (last30 / 30) * 7 : (last30 / 30) * 30.4;
}


const longDate = (iso: string) => parseDay(iso).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });

async function putBudgets(budgets: Budget[]): Promise<boolean> {
  try {
    const res = await fetch("/api/budgets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ budgets }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText);
    return true;
  } catch (err) {
    toast(`Couldn't save: ${err instanceof Error ? err.message : "unknown error"}`, false);
    return false;
  }
}

type Draft = {
  id: string | null;
  kind: ScopeKind;
  agent: string;
  project: string;
  client: string;
  period: BudgetPeriod;
  amount: string;
  warnAt: string;
};

export function BudgetsClient({
  budgets,
  statuses,
  options,
  generatedAt,
  priced,
}: {
  budgets: Budget[];
  statuses: BudgetStatus[];
  options: BudgetOptions;
  generatedAt: string;
  priced: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<Budget | null>(null);

  const blank = (over: Partial<Draft> = {}): Draft => ({
    id: null,
    kind: "all",
    agent: options.agents[0] ? scopeKey(options.agents[0].scope) : "",
    project: options.projects[0] ? scopeKey(options.projects[0].scope) : "",
    client: options.clients[0] ? scopeKey(options.clients[0].scope) : "",
    period: "month",
    amount: "",
    warnAt: String(DEFAULT_WARN_AT),
    ...over,
  });

  async function save(next: Budget[], message: string) {
    if (await putBudgets(next)) {
      toast(message);
      startTransition(() => router.refresh());
      return true;
    }
    return false;
  }

  // Suggested starting points, sized from the last 30 days.
  const allLast30 = options.all.last30 ?? 0;
  const topProject = options.projects.find((p) => (p.last30 ?? 0) > 0);
  const suggestions: { title: string; draft: Draft }[] = priced
    ? [
        {
          title: `Monthly · All agents · ${limit(niceCeil(perPeriod(allLast30, "month") * 1.1))}`,
          draft: blank({ amount: String(niceCeil(perPeriod(allLast30, "month") * 1.1)) }),
        },
        {
          title: `Daily · All agents · ${limit(niceCeil(perPeriod(allLast30, "day") * 1.5))}`,
          draft: blank({ period: "day", amount: String(niceCeil(perPeriod(allLast30, "day") * 1.5)) }),
        },
        ...(topProject
          ? [
              {
                title: `Weekly · ${topProject.label} · ${limit(niceCeil(perPeriod(topProject.last30 ?? 0, "week") * 1.1))}`,
                draft: blank({
                  kind: "project",
                  project: scopeKey(topProject.scope),
                  period: "week",
                  amount: String(niceCeil(perPeriod(topProject.last30 ?? 0, "week") * 1.1)),
                }),
              },
            ]
          : []),
      ]
    : [];

  return (
    <>
      <div className={cx("transition-opacity", pending && "opacity-60")}>
        {statuses.length === 0 ? (
          <div className="rounded-xl border border-hairline bg-surface px-6 py-12 text-center shadow-card">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-soft text-muted">
              <GaugeIcon size={18} />
            </div>
            <p className="text-[15px] font-semibold text-ink">Set a budget</p>
            <p className="mx-auto mt-1 max-w-md text-[13px] leading-[1.55] text-muted">
              Pick a limit for everything, one agent, one project or one client. Each budget shows what&apos;s spent this
              period, where it&apos;s heading, and when it would run out.
            </p>
            {suggestions.length > 0 && (
              <>
                <p className="mt-6 text-[12px] font-medium uppercase tracking-[0.06em] text-muted-soft">
                  Based on your last 30 days ({formatUSD(allLast30)})
                </p>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  {suggestions.map((s) => (
                    <button key={s.title} type="button" onClick={() => setDraft(s.draft)} className={buttonClass("secondary")}>
                      <PlusIcon size={14} />
                      {s.title}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button type="button" onClick={() => setDraft(blank())} className={cx(buttonClass("primary"), "mt-5")}>
              New budget
            </button>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {statuses.map((s) => (
              <BudgetCard
                key={s.budget.id}
                status={s}
                generatedAt={generatedAt}
                onEdit={() =>
                  setDraft(
                    blank({
                      id: s.budget.id,
                      kind: s.budget.scope.kind,
                      ...(s.budget.scope.kind === "agent" && { agent: scopeKey(s.budget.scope) }),
                      ...(s.budget.scope.kind === "project" && { project: scopeKey(s.budget.scope) }),
                      ...(s.budget.scope.kind === "client" && { client: scopeKey(s.budget.scope) }),
                      period: s.budget.period,
                      amount: String(s.budget.amount),
                      warnAt: String(s.budget.warnAt),
                    }),
                  )
                }
                onDelete={() => setDeleting(s.budget)}
              />
            ))}
          </div>
        )}
      </div>

      {statuses.length > 0 && (
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={() => setDraft(blank())} className={buttonClass("secondary")}>
            <PlusIcon size={14} />
            New budget
          </button>
        </div>
      )}

      {draft && (
        <BudgetEditor
          draft={draft}
          options={options}
          existing={budgets}
          onCancel={() => setDraft(null)}
          onSave={async (b) => {
            const next = draft.id ? budgets.map((x) => (x.id === draft.id ? b : x)) : [...budgets, b];
            if (await save(next, draft.id ? "Budget updated" : "Budget added")) setDraft(null);
          }}
        />
      )}

      {deleting && (
        <Dialog
          open
          onClose={() => setDeleting(null)}
          title="Delete budget?"
          footer={
            <>
              <button type="button" onClick={() => setDeleting(null)} className={buttonClass("secondary")}>
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (await save(budgets.filter((b) => b.id !== deleting.id), "Budget deleted")) setDeleting(null);
                }}
                className={buttonClass("primary")}
              >
                Delete
              </button>
            </>
          }
        >
          <p className="text-[13.5px] leading-[1.55] text-body">
            The {PERIOD_LABEL[deleting.period].adj.toLowerCase()} {limit(deleting.amount)} budget for{" "}
            <span className="font-medium text-ink">{scopeLabel(deleting.scope)}</span> will be removed. Your usage data
            isn&apos;t affected.
          </p>
        </Dialog>
      )}
    </>
  );
}

/* ── One budget ─────────────────────────────────────────────────────── */

function ScopeMark({ scope }: { scope: BudgetScope }) {
  if (scope.kind === "agent") return <Swatch color={agentColor(scope.agent)} />;
  const Icon = scope.kind === "project" ? FolderIcon : scope.kind === "client" ? BoxIcon : GaugeIcon;
  return <Icon size={14} className="shrink-0 text-muted" />;
}

function BudgetCard({
  status: s,
  generatedAt,
  onEdit,
  onDelete,
}: {
  status: BudgetStatus;
  generatedAt: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { budget } = s;
  const period = PERIOD_LABEL[budget.period];
  const state = STATE[s.state];
  const spent = s.spent ?? 0;
  const forecast = s.forecast ?? spent;
  const left = budget.amount - spent;
  const daysLeft = s.days.filter((d) => d.date >= s.today).length;
  const fill = Math.min(1, spent / budget.amount);
  const ghost = Math.min(1, forecast / budget.amount);

  return (
    <article className="flex min-w-0 flex-col rounded-xl border border-hairline bg-surface shadow-card">
      <header className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <h2 className="flex min-w-0 items-center gap-2 text-[14px] font-semibold text-ink">
            <ScopeMark scope={budget.scope} />
            <span className="truncate" title={budget.scope.kind === "project" ? budget.scope.path : undefined}>
              {scopeLabel(budget.scope)}
            </span>
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {period.adj} ·{" "}
            {budget.period === "day" ? longDate(s.start) : `${shortDate(s.start)} – ${shortDate(s.end)}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone={state.tone}>{state.label(s)}</Badge>
          <Menu
            label={<ChevronDownIcon size={15} />}
            buttonClassName={cx(buttonClass("ghost", "sm"), "w-7 px-0")}
          >
            <button type="button" role="menuitem" onClick={onEdit} className={menuItemClass}>
              <PencilIcon size={15} className="mt-px text-muted" />
              Edit budget
            </button>
            <button type="button" role="menuitem" onClick={onDelete} className={menuItemClass}>
              <TrashIcon size={15} className="mt-px text-muted" />
              Delete
            </button>
          </Menu>
        </div>
      </header>

      <div className="flex-1 px-5 pb-5 pt-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="tabular-nums">
            <span className="text-[24px] font-semibold tracking-[-0.02em] text-ink">{formatUSD(s.spent)}</span>
            <span className="ml-1.5 text-[13px] text-muted">
              of {limit(budget.amount)} {period.current}
            </span>
          </p>
          {s.ratio !== null && (
            <span className="text-[13px] font-medium tabular-nums text-body-strong">{Math.round(s.ratio * 100)}%</span>
          )}
        </div>

        {/* meter: spent, forecast (lighter), the warning mark */}
        <div className="relative mt-2.5 h-2 overflow-hidden rounded-full bg-surface-soft" aria-hidden>
          {s.state !== "unknown" && ghost > fill && (
            <div className="absolute inset-y-0 left-0 rounded-full bg-accent/25" style={{ width: `${ghost * 100}%` }} />
          )}
          <div className={cx("absolute inset-y-0 left-0 rounded-full", METER_FILL[s.state])} style={{ width: `${fill * 100}%` }} />
          <div className="absolute inset-y-0 w-0.5 bg-surface" style={{ left: `${budget.warnAt}%` }} title={`Warning at ${budget.warnAt}%`} />
        </div>

        <BudgetSummary status={s} left={left} daysLeft={daysLeft} forecast={forecast} />

        {s.state !== "unknown" && (
          <div className="mt-5">
            {s.recent ? <RecentDays status={s} /> : <BurnChart status={s} generatedAt={generatedAt} />}
          </div>
        )}
      </div>
    </article>
  );
}

function BudgetSummary({
  status: s,
  left,
  daysLeft,
  forecast,
}: {
  status: BudgetStatus;
  left: number;
  daysLeft: number;
  forecast: number;
}) {
  const { budget } = s;
  if (s.state === "unknown") {
    return <p className="mt-3 text-[12.5px] leading-[1.55] text-muted">Costs are unavailable because ccusage couldn&apos;t run.</p>;
  }
  const weekday = parseDay(s.today).toLocaleDateString("en-US", { weekday: "long" });
  const lines: React.ReactNode[] = [];

  if (s.state === "over") {
    lines.push(
      <>
        <span className="font-medium text-error">{formatUSD(-left)} over</span>
        {s.overOn && <> since {s.overOn === s.today ? "today" : shortDate(s.overOn, true)}</>}.
        {budget.period !== "day" && <> Forecast {formatUSD(forecast)} by {shortDate(s.end)}.</>}
      </>,
    );
  } else if (budget.period === "day") {
    lines.push(
      <>
        <span className="font-medium text-ink">{formatUSD(left)} left</span> today.
        {s.typicalToday !== null && <> A typical {weekday} is {formatUSD(s.typicalToday)}.</>}
      </>,
    );
  } else {
    const over = forecast - budget.amount;
    lines.push(
      <>
        Forecast <span className="font-medium text-ink">{formatUSD(forecast)}</span> by {shortDate(s.end)}
        {over > 0 ? (
          <>
            , <span className="font-medium text-warning">{formatUSD(over)} over</span>
            {s.overOn && <>, running out around {s.overOn === s.today ? "today" : shortDate(s.overOn, true)}</>}.
          </>
        ) : (
          <>, {formatUSD(-over)} under.</>
        )}
      </>,
      <>
        {formatUSD(left)} left: about {formatUSD(left / daysLeft)} a day for the {daysLeft} day{daysLeft === 1 ? "" : "s"} left.
      </>,
    );
  }

  return (
    <div className="mt-3 space-y-0.5 text-[12.5px] leading-[1.55] text-body">
      {lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  );
}

/* ── Editor ─────────────────────────────────────────────────────────── */

function BudgetEditor({
  draft,
  options,
  existing,
  onCancel,
  onSave,
}: {
  draft: Draft;
  options: BudgetOptions;
  existing: Budget[];
  onCancel: () => void;
  onSave: (b: Budget) => Promise<void>;
}) {
  const [d, setD] = useState(draft);
  const [saving, setSaving] = useState(false);

  const lists: Record<Exclude<ScopeKind, "all">, ScopeOption[]> = {
    agent: options.agents,
    project: options.projects,
    client: options.clients,
  };
  const selectedKey = d.kind === "all" ? "all" : d.kind === "agent" ? d.agent : d.kind === "project" ? d.project : d.client;
  const selected: ScopeOption | undefined =
    d.kind === "all" ? options.all : lists[d.kind].find((o) => scopeKey(o.scope) === selectedKey);

  const amount = Number(d.amount);
  const warnAt = Number(d.warnAt);
  const duplicate = existing.find(
    (b) => b.id !== d.id && b.period === d.period && selected && scopeKey(b.scope) === scopeKey(selected.scope),
  );
  const valid = !!selected && amount > 0 && Number.isFinite(amount) && warnAt >= 1 && warnAt <= 100 && !duplicate;
  const typical = selected?.last30 != null ? perPeriod(selected.last30, d.period) : null;
  const suggested = typical !== null && typical > 0 ? niceCeil(typical * 1.1) : null;

  const scopeOptions: { key: ScopeKind; label: string; disabled?: boolean; title?: string }[] = [
    { key: "all", label: "All agents" },
    { key: "agent", label: "Agent", disabled: !options.agents.length },
    { key: "project", label: "Project", disabled: !options.projects.length },
    {
      key: "client",
      label: "Client",
      disabled: !options.clients.length,
      title: options.clients.length ? undefined : "Name clients in ~/.agentsessions/clients.json to budget by client",
    },
  ];

  const optionText = (o: ScopeOption) =>
    `${o.label}${o.detail && o.detail !== o.label ? ` — ${o.detail}` : ""}${o.last30 !== null ? ` · ${formatUSD(o.last30)} last 30 days` : ""}`;

  return (
    <Dialog
      open
      onClose={onCancel}
      title={d.id ? "Edit budget" : "New budget"}
      footer={
        <>
          <button type="button" onClick={onCancel} className={buttonClass("secondary")}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid || saving}
            onClick={async () => {
              if (!selected) return;
              setSaving(true);
              await onSave({
                id: d.id ?? crypto.randomUUID(),
                scope: selected.scope,
                period: d.period,
                amount: Math.round(amount * 100) / 100,
                warnAt: Math.round(warnAt),
              });
              setSaving(false);
            }}
            className={buttonClass("primary")}
          >
            {saving ? "Saving…" : d.id ? "Save" : "Add budget"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <span className="mb-1.5 block text-[12.5px] font-medium text-body-strong">Applies to</span>
          <Segmented label="Applies to" options={scopeOptions} value={d.kind} onChange={(kind) => setD({ ...d, kind })} />
          {d.kind !== "all" && (
            <select
              aria-label={scopeOptions.find((o) => o.key === d.kind)?.label}
              value={selectedKey}
              onChange={(e) => {
                const v = e.target.value;
                setD(d.kind === "agent" ? { ...d, agent: v } : d.kind === "project" ? { ...d, project: v } : { ...d, client: v });
              }}
              className={cx(fieldClass, "mt-2 h-9")}
            >
              {lists[d.kind].map((o) => (
                <option key={scopeKey(o.scope)} value={scopeKey(o.scope)}>
                  {optionText(o)}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <span className="mb-1.5 block text-[12.5px] font-medium text-body-strong">Period</span>
          <Segmented
            label="Period"
            value={d.period}
            onChange={(period) => setD({ ...d, period })}
            options={(["day", "week", "month"] as const).map((p) => ({ key: p, label: PERIOD_LABEL[p].adj }))}
          />
          <p className="mt-1.5 text-[12px] text-muted">Calendar {PERIOD_LABEL[d.period].noun}s in your time zone{d.period === "week" ? ", Monday to Sunday" : ""}.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Limit (USD)"
            hint={
              typical !== null ? (
                <>
                  Typical {PERIOD_LABEL[d.period].noun}: {formatUSD(typical)}.
                  {suggested !== null && String(suggested) !== d.amount && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={() => setD({ ...d, amount: String(suggested) })}
                        className="font-medium text-ink underline decoration-hairline underline-offset-2 hover:decoration-ink"
                      >
                        Use {limit(suggested)}
                      </button>
                    </>
                  )}
                </>
              ) : undefined
            }
          >
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[13.5px] text-muted">$</span>
              <input
                value={d.amount}
                inputMode="decimal"
                autoFocus
                onChange={(e) => setD({ ...d, amount: e.target.value.replace(/[^\d.]/g, "") })}
                placeholder="100"
                className={cx(fieldClass, "h-9 pl-6 tabular-nums")}
              />
            </div>
          </Field>
          <Field label="Warn at (%)" hint="The status turns amber past this share of the limit.">
            <input
              value={d.warnAt}
              inputMode="numeric"
              onChange={(e) => setD({ ...d, warnAt: e.target.value.replace(/\D/g, "").slice(0, 3) })}
              className={cx(fieldClass, "h-9 tabular-nums")}
            />
          </Field>
        </div>

        {duplicate && (
          <p className="rounded-lg bg-warning/[0.08] px-3 py-2 text-[12.5px] text-body">
            There&apos;s already a {PERIOD_LABEL[d.period].adj.toLowerCase()} budget for {scopeLabel(duplicate.scope)}. Edit
            that one instead.
          </p>
        )}
      </div>
    </Dialog>
  );
}
