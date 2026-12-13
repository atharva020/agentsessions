// Shared client-side store for user profile customizations, persisted in
// localStorage. Both the Launch page and the Sessions switch-model picker read
// from here so a custom/edited model shows up everywhere. Client components
// only.

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { MODELS, type ModelInfo } from "./models";

export type Override = {
  label?: string;
  contextWindow?: number;
  agentCapable?: boolean;
};

export const K_OVR = "ccs:profile-overrides";
export const K_CUSTOM = "ccs:custom-profiles";
export const K_RECENT = "ccs:recent-launches";

export function loadJSON<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const v = window.localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

// Same-tab writes don't fire "storage" events, so saveJSON announces them.
const CHANGE_EVENT = "ccs:storage";

export function saveJSON(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* localStorage unavailable */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

// A JSON value kept in localStorage, shared live by every component that
// reads the same key. Renders `fallback` on the server and first paint.
export function useStoredJSON<T>(key: string, fallback: T): [T, (next: T) => void] {
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(key),
    () => null,
  );
  const value = useMemo(() => {
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
    // `fallback` is a fresh literal each render; only the stored text matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw]);
  const set = useCallback((next: T) => saveJSON(key, next), [key]);
  return [value, set];
}

const noopSubscribe = () => () => {};

// False during server rendering and hydration, true afterwards. For UI that
// depends on browser-only state (localStorage, the theme class).
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

export function applyOverride(m: ModelInfo, o?: Override): ModelInfo {
  if (!o) return m;
  return {
    ...m,
    ...(o.label ? { label: o.label } : {}),
    ...(o.contextWindow != null ? { contextWindow: o.contextWindow } : {}),
    ...(o.agentCapable != null ? { agentCapable: o.agentCapable } : {}),
  };
}

// Merge a base model list with stored overrides + custom profiles, deduped by id.
export function mergeModels(
  base: ModelInfo[],
  overrides: Record<string, Override>,
  custom: ModelInfo[],
): ModelInfo[] {
  const out: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const m of base) {
    out.push(applyOverride(m, overrides[m.id]));
    seen.add(m.id);
  }
  for (const c of custom) {
    if (!seen.has(c.id)) {
      out.push(applyOverride(c, overrides[c.id]));
      seen.add(c.id);
    }
  }
  return out;
}

// The full model universe a user can pick from: built-in registry + their
// custom profiles, with overrides applied.
export function allUserModels(
  overrides: Record<string, Override>,
  custom: ModelInfo[],
): ModelInfo[] {
  return mergeModels(MODELS, overrides, custom);
}

// Find the registry/custom model that produced a session's usage id.
export function findModelForUsage(
  models: ModelInfo[],
  usageId: string | null,
): ModelInfo | undefined {
  if (!usageId) return undefined;
  return models.find(
    (m) => m.usageIds.includes(usageId) || m.launchModel === usageId,
  );
}
