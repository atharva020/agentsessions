"use client";

// Compose a new Claude Code session: pick a project and a model, set the
// options, copy the command. The command panel stays beside the form so the
// result of every choice is visible as it is made.

import { useMemo, useState } from "react";
import { buildCommand, PERMISSION_MODES, type ModelInfo, type Provider } from "@/lib/models";
import { formatCompact, relativeTime } from "@/lib/format";
import { K_CUSTOM, K_OVR, K_RECENT, useHydrated, useStoredJSON, type Override } from "@/lib/profile-store";
import { CheckIcon, PencilIcon, PlusIcon, ResetIcon, TrashIcon } from "../components/icons";
import { Badge, buttonClass, cx, Skeleton } from "../components/ui";
import { copyText, CopyButton, Dialog } from "../components/ui-client";
import { CommandBlock } from "../session-detail";

export type DiscoveredDTO = {
  model: ModelInfo;
  source: "anthropic" | "ollama";
  detail?: string;
  isDefault?: boolean;
};
type Source = "anthropic" | "ollama" | "env" | "custom";
type Merged = {
  model: ModelInfo;
  source: Source;
  detail?: string;
  isDefault?: boolean;
  custom: boolean;
};
type Recent = {
  id: string;
  modelId: string;
  modelLabel: string;
  projectPath: string;
  projectName: string;
  prompt: string;
  permissionMode: string;
  command: string;
  ts: number;
};

const CUSTOM = "__custom_path__";

const fieldCls =
  "w-full rounded-lg border border-hairline bg-surface px-3 text-[13.5px] text-ink shadow-card placeholder:text-muted-soft focus:border-ink/30 focus:outline-none focus:ring-[3px] focus:ring-ink/[0.07] disabled:opacity-60";
const selectCls = `${fieldCls} h-9`;
const inputCls = `${fieldCls} h-9`;

export function LaunchClient({
  discovered,
  projects,
  now,
}: {
  discovered: DiscoveredDTO[];
  projects: { name: string; path: string }[];
  now: number;
}) {
  // Profiles and recents live in localStorage, so the builder renders only
  // after hydration.
  const mounted = useHydrated();
  const [overrides, setOverrides] = useStoredJSON<Record<string, Override>>(K_OVR, {});
  const [custom, setCustom] = useStoredJSON<ModelInfo[]>(K_CUSTOM, []);
  const [recents, setRecents] = useStoredJSON<Recent[]>(K_RECENT, []);

  const merged: Merged[] = useMemo(() => {
    const base: Merged[] = discovered.map((d) => {
      const o = overrides[d.model.id];
      const model: ModelInfo = o
        ? {
            ...d.model,
            ...(o.label ? { label: o.label } : {}),
            ...(o.contextWindow != null ? { contextWindow: o.contextWindow } : {}),
            ...(o.agentCapable != null ? { agentCapable: o.agentCapable } : {}),
          }
        : d.model;
      return { model, source: d.source, detail: d.detail, isDefault: d.isDefault, custom: false };
    });
    const customs: Merged[] = custom.map((m) => ({
      model: m,
      source: "custom",
      detail: m.provider === "env" ? "Custom · env" : `Custom · ${m.provider}`,
      custom: true,
    }));
    return [...base, ...customs];
  }, [discovered, overrides, custom]);

  const defaultModelId = discovered.find((d) => d.isDefault)?.model.id ?? merged[0]?.model.id ?? "";

  // ── builder state ───────────────────────────────────────────────
  const [projectChoice, setProjectChoice] = useState(projects[0]?.path ?? CUSTOM);
  const [customPath, setCustomPath] = useState("");
  const [chosenModelId, setModelId] = useState<string | null>(null);
  const [permissionMode, setPermissionMode] = useState<string>("default");
  const [prompt, setPrompt] = useState("");

  // Fall back to the default whenever the chosen profile goes away.
  const modelId = chosenModelId && merged.some((m) => m.model.id === chosenModelId) ? chosenModelId : defaultModelId;
  const selected = merged.find((m) => m.model.id === modelId) ?? merged[0];
  const cwd = projectChoice === CUSTOM ? customPath : projectChoice;
  const command = selected
    ? buildCommand({
        model: selected.model,
        cwd: cwd || "<project-path>",
        prompt: prompt.trim() || undefined,
        permissionMode,
      })
    : "";

  async function copyAndRemember() {
    if (!selected || !(await copyText(command, "Launch command copied"))) return;
    const entry: Recent = {
      id: `${Date.now()}`,
      modelId: selected.model.id,
      modelLabel: selected.model.label,
      projectPath: cwd,
      projectName: projects.find((p) => p.path === cwd)?.name || cwd || "(unset)",
      prompt: prompt.trim(),
      permissionMode,
      command,
      ts: Date.now(),
    };
    setRecents([entry, ...recents.filter((r) => r.command !== command)].slice(0, 8));
  }

  // ── profile editing ─────────────────────────────────────────────
  const [editor, setEditor] = useState<EditorState | null>(null);

  function saveOverride(id: string, ovr: Override) {
    setOverrides({ ...overrides, [id]: ovr });
  }
  function clearOverride(id: string) {
    const next = { ...overrides };
    delete next[id];
    setOverrides(next);
  }
  function upsertCustom(model: ModelInfo) {
    setCustom(custom.some((c) => c.id === model.id) ? custom.map((c) => (c.id === model.id ? model : c)) : [...custom, model]);
  }
  function deleteCustom(id: string) {
    setCustom(custom.filter((c) => c.id !== id));
  }

  if (!mounted) {
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <Skeleton className="h-[520px] rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
      {/* the form */}
      <div className="min-w-0 divide-y divide-hairline rounded-xl border border-hairline bg-surface shadow-card">
        <Step n={1} title="Project" hint="Where the session starts.">
          <select value={projectChoice} onChange={(e) => setProjectChoice(e.target.value)} className={selectCls} aria-label="Project">
            {projects.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name} — {p.path}
              </option>
            ))}
            <option value={CUSTOM}>Another folder…</option>
          </select>
          {projectChoice === CUSTOM && (
            <input
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              placeholder="/absolute/path/to/project"
              aria-label="Project path"
              autoFocus
              className={cx(inputCls, "mt-2 font-mono text-[12.5px]")}
            />
          )}
        </Step>

        <Step
          n={2}
          title="Model"
          hint="Backends found on this machine, plus any you add."
          aside={
            <button type="button" onClick={() => setEditor(blankDraft())} className={buttonClass("ghost", "sm")}>
              <PlusIcon size={14} />
              Add model
            </button>
          }
        >
          <div role="radiogroup" aria-label="Model" className="grid gap-2 sm:grid-cols-2">
            {merged.map((p) => (
              <ModelOption
                key={p.model.id}
                p={p}
                selected={p.model.id === modelId}
                edited={!!overrides[p.model.id]}
                onSelect={() => setModelId(p.model.id)}
                onEdit={() => setEditor(draftFrom(p))}
                onDelete={p.custom ? () => deleteCustom(p.model.id) : undefined}
                onReset={overrides[p.model.id] ? () => clearOverride(p.model.id) : undefined}
              />
            ))}
          </div>
        </Step>

        <Step n={3} title="Options">
          <div className="grid gap-4">
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-medium text-body-strong">Permission mode</span>
              <select value={permissionMode} onChange={(e) => setPermissionMode(e.target.value)} className={cx(selectCls, "sm:max-w-xs")}>
                {PERMISSION_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-medium text-body-strong">
                First prompt <span className="font-normal text-muted">(optional)</span>
              </span>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={3}
                placeholder="What do you want to start working on?"
                className={cx(fieldCls, "resize-y py-2 leading-[1.5]")}
              />
            </label>
          </div>
        </Step>
      </div>

      {/* the result */}
      <div className="space-y-4 lg:sticky lg:top-[72px]">
        <section className="rounded-xl border border-hairline bg-surface p-5 shadow-card">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-[14px] font-semibold text-ink">Command</h2>
            {selected && (
              <span className="truncate text-[12px] text-muted">
                {selected.model.label}
                {selected.model.contextWindow > 0 && ` · ${formatCompact(selected.model.contextWindow)} context`}
              </span>
            )}
          </div>
          <CommandBlock command={command} copy={false} />
          <button type="button" onClick={copyAndRemember} className={cx(buttonClass("primary"), "mt-3 h-9 w-full")}>
            Copy command
          </button>
          <p className="mt-3 text-[12px] leading-[1.55] text-muted">
            Paste it into a terminal to start a fresh session.
            {selected?.source === "ollama" && " Needs Ollama running."}
            {selected?.source === "custom" && selected.model.provider === "env" && " Replace <token> with your key."}
            {selected && !selected.model.agentCapable && " This model is marked chat-only, so tool use may not work."}
          </p>
        </section>

        {recents.length > 0 && (
          <section className="rounded-xl border border-hairline bg-surface shadow-card">
            <div className="flex items-center justify-between px-5 pb-1 pt-4">
              <h2 className="text-[14px] font-semibold text-ink">Recent launches</h2>
              <button type="button" onClick={() => setRecents([])} className="text-[12px] text-muted hover:text-ink">
                Clear
              </button>
            </div>
            <ul className="divide-y divide-hairline-soft px-2 pb-2">
              {recents.map((r) => (
                <li key={r.id} className="group flex items-center gap-2 rounded-lg px-3 py-2.5 hover:bg-surface-soft">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    title="Fill the form with this launch"
                    onClick={() => {
                      setModelId(r.modelId);
                      setPermissionMode(r.permissionMode);
                      setPrompt(r.prompt);
                      if (projects.some((p) => p.path === r.projectPath)) {
                        setProjectChoice(r.projectPath);
                      } else {
                        setProjectChoice(CUSTOM);
                        setCustomPath(r.projectPath);
                      }
                    }}
                  >
                    <span className="block truncate text-[13px] font-medium text-ink">
                      {r.projectName} <span className="font-normal text-muted">· {r.modelLabel}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-muted">
                      {r.prompt || "No first prompt"} · {relativeTime(r.ts, now)}
                    </span>
                  </button>
                  <CopyButton
                    text={r.command}
                    iconOnly
                    label="Copy command"
                    message="Launch command copied"
                    className="shrink-0 rounded-md p-1.5 text-muted hover:bg-surface-strong hover:text-ink"
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {editor && (
        <ProfileEditor
          state={editor}
          onCancel={() => setEditor(null)}
          onSave={(d) => {
            if (d.isCustom) {
              const model = draftToModel(d);
              upsertCustom(model);
              setModelId(model.id);
            } else {
              saveOverride(d.editingId!, {
                label: d.label || undefined,
                contextWindow: d.contextWindow ? Number(d.contextWindow) : undefined,
                agentCapable: d.agentCapable,
              });
            }
            setEditor(null);
          }}
        />
      )}
    </div>
  );
}

function Step({
  n,
  title,
  hint,
  aside,
  children,
}: {
  n: number;
  title: string;
  hint?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="px-5 py-5">
      <div className="mb-3 flex items-center gap-3">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-strong text-[11px] font-semibold text-body-strong">
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold text-ink">
            {title}
            {hint && <span className="ml-2 hidden text-[12.5px] font-normal text-muted sm:inline">{hint}</span>}
          </h2>
        </div>
        {aside}
      </div>
      <div className="sm:pl-8">{children}</div>
    </section>
  );
}

// ── model option ──────────────────────────────────────────────────
function ModelOption({
  p,
  selected,
  edited,
  onSelect,
  onEdit,
  onDelete,
  onReset,
}: {
  p: Merged;
  selected: boolean;
  edited: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete?: () => void;
  onReset?: () => void;
}) {
  return (
    <div
      className={cx(
        "group relative rounded-lg border p-3 transition-colors",
        selected ? "border-ink/70 bg-surface ring-1 ring-ink/70" : "border-hairline hover:border-ink/25 hover:bg-surface-soft/60",
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={p.model.label}
        onClick={onSelect}
        className="absolute inset-0 rounded-lg focus-visible:outline-offset-1"
      />
      <div className="pointer-events-none relative flex items-start gap-2.5">
        <span
          className={cx(
            "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
            selected ? "border-ink bg-ink text-canvas" : "border-hairline bg-surface",
          )}
        >
          {selected && <CheckIcon size={10} strokeWidth={3} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 pr-14">
            <span className="truncate text-[13.5px] font-medium text-ink">{p.model.label}</span>
            {p.isDefault && <Badge tone="accent">Default</Badge>}
            {p.custom && <Badge tone="outline">Custom</Badge>}
            {edited && !p.custom && <Badge tone="outline">Edited</Badge>}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted">{p.model.launchModel}</div>
          <div className="mt-2 flex flex-wrap gap-1">
            <Badge>{p.detail ?? p.source}</Badge>
            <Badge>{p.model.contextWindow > 0 ? `${formatCompact(p.model.contextWindow)} context` : "Context unknown"}</Badge>
            <Badge tone={p.model.agentCapable ? "success" : "neutral"}>{p.model.agentCapable ? "Agent" : "Chat only"}</Badge>
          </div>
        </div>
      </div>
      <div className="absolute right-1.5 top-1.5 z-10 flex opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        <IconAction label={`Edit ${p.model.label}`} onClick={onEdit}>
          <PencilIcon size={13} />
        </IconAction>
        {edited && onReset && (
          <IconAction label="Reset to detected values" onClick={onReset}>
            <ResetIcon size={13} />
          </IconAction>
        )}
        {onDelete && (
          <IconAction label={`Delete ${p.model.label}`} onClick={onDelete} danger>
            <TrashIcon size={13} />
          </IconAction>
        )}
      </div>
    </div>
  );
}

function IconAction({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cx("rounded-md p-1.5 text-muted transition-colors hover:bg-surface-strong", danger ? "hover:text-error" : "hover:text-ink")}
    >
      {children}
    </button>
  );
}

// ── profile editor ──────────────────────────────────────────────────
type EditorState = {
  editingId: string | null;
  isCustom: boolean;
  label: string;
  provider: Provider;
  launchModel: string;
  contextWindow: string;
  agentCapable: boolean;
  baseUrl: string;
};

function blankDraft(): EditorState {
  return {
    editingId: null,
    isCustom: true,
    label: "",
    provider: "env",
    launchModel: "",
    contextWindow: "",
    agentCapable: true,
    baseUrl: "",
  };
}
function draftFrom(p: Merged): EditorState {
  return {
    editingId: p.model.id,
    isCustom: p.custom,
    label: p.model.label,
    provider: p.model.provider,
    launchModel: p.model.launchModel,
    contextWindow: p.model.contextWindow ? String(p.model.contextWindow) : "",
    agentCapable: p.model.agentCapable,
    baseUrl: p.model.baseUrl ?? "",
  };
}
function draftToModel(d: EditorState): ModelInfo {
  const id = d.editingId ?? `custom:${d.launchModel.replace(/[^a-z0-9]+/gi, "-")}:${Date.now()}`;
  return {
    id,
    label: d.label || d.launchModel,
    provider: d.provider,
    launchModel: d.launchModel,
    usageIds: [d.launchModel],
    contextWindow: d.contextWindow ? Number(d.contextWindow) : 0,
    agentCapable: d.agentCapable,
    pricing: null,
    baseUrl: d.provider === "env" ? d.baseUrl || undefined : undefined,
  };
}

function ProfileEditor({
  state,
  onCancel,
  onSave,
}: {
  state: EditorState;
  onCancel: () => void;
  onSave: (d: EditorState) => void;
}) {
  const [d, setD] = useState(state);
  const lockIdentity = !d.isCustom; // discovered profiles: only override soft fields
  const valid = d.isCustom ? d.launchModel.trim().length > 0 : true;

  return (
    <Dialog
      open
      onClose={onCancel}
      title={d.editingId ? (d.isCustom ? "Edit custom model" : `Edit “${state.label}”`) : "Add a model"}
      footer={
        <>
          <button type="button" onClick={onCancel} className={buttonClass("secondary")}>
            Cancel
          </button>
          <button type="button" disabled={!valid} onClick={() => onSave(d)} className={buttonClass("primary")}>
            Save
          </button>
        </>
      }
    >
      {lockIdentity && (
        <p className="mb-4 rounded-lg bg-surface-soft px-3 py-2 text-[12px] leading-[1.5] text-muted">
          Provider and model id come from detection. You can change the label, context window and capability.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Label">
          <input value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} placeholder="My model" className={inputCls} />
        </Field>
        <Field label="Provider">
          <select
            value={d.provider}
            disabled={lockIdentity}
            onChange={(e) => setD({ ...d, provider: e.target.value as Provider })}
            className={selectCls}
          >
            <option value="anthropic">Anthropic (native)</option>
            <option value="ollama">Ollama</option>
            <option value="env">LiteLLM / OpenRouter</option>
          </select>
        </Field>
        <Field label="Model id (--model)">
          <input
            value={d.launchModel}
            disabled={lockIdentity}
            onChange={(e) => setD({ ...d, launchModel: e.target.value })}
            placeholder="e.g. llama3.1:70b"
            className={cx(inputCls, "font-mono text-[12.5px]")}
          />
        </Field>
        <Field label="Context window (tokens)">
          <input
            value={d.contextWindow}
            inputMode="numeric"
            onChange={(e) => setD({ ...d, contextWindow: e.target.value.replace(/\D/g, "") })}
            placeholder="e.g. 131072"
            className={inputCls}
          />
        </Field>
        {d.isCustom && d.provider === "env" && (
          <Field label="Base URL" wide>
            <input
              value={d.baseUrl}
              onChange={(e) => setD({ ...d, baseUrl: e.target.value })}
              placeholder="http://localhost:4000"
              className={cx(inputCls, "font-mono text-[12.5px]")}
            />
          </Field>
        )}
        <label className="flex items-start gap-2.5 text-[13px] text-body sm:col-span-2">
          <input
            type="checkbox"
            checked={d.agentCapable}
            onChange={(e) => setD({ ...d, agentCapable: e.target.checked })}
            className="mt-0.5 accent-[var(--color-ink)]"
          />
          <span>
            <span className="font-medium text-ink">Agent-capable</span>
            <span className="block text-[12px] text-muted">Makes Anthropic-format tool calls reliably, so Claude Code can edit files and run commands with it.</span>
          </span>
        </label>
      </div>
    </Dialog>
  );
}

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={cx("block", wide && "sm:col-span-2")}>
      <span className="mb-1.5 block text-[12.5px] font-medium text-body-strong">{label}</span>
      {children}
    </label>
  );
}
