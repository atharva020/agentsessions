"use client";

// Interactive building blocks shared by every page: segmented controls,
// copy buttons with a toast, a dropdown menu, a side sheet and a dialog.

import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon, XIcon } from "./icons";
import { cx } from "./ui";

/* ── Toasts ─────────────────────────────────────────────────────────── */

type ToastItem = { id: number; text: string; ok: boolean };
const listeners = new Set<(t: ToastItem) => void>();
let toastId = 0;

export function toast(text: string, ok = true) {
  const t = { id: ++toastId, text, ok };
  for (const l of listeners) l(t);
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const add = (t: ToastItem) => {
      setItems((xs) => [...xs.slice(-2), t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), 2400);
    };
    listeners.add(add);
    return () => {
      listeners.delete(add);
    };
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex flex-col items-center gap-2 px-4">
      {items.map((t) => (
        <div
          key={t.id}
          className="flex animate-toast-in items-center gap-2 rounded-lg bg-inverse px-3.5 py-2 text-[13px] font-medium text-on-inverse shadow-pop"
        >
          {t.ok ? <CheckIcon size={15} className="text-prompt" /> : <XIcon size={15} className="text-error" />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

export async function copyText(text: string, message = "Copied to clipboard"): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
    return true;
  } catch {
    toast("Couldn't copy. Select the text and copy it instead.", false);
    return false;
  }
}

// A button that copies `text`, confirms with a check for a moment and a toast.
export function CopyButton({
  text,
  message,
  label = "Copy",
  className = "",
  iconOnly = false,
  onCopied,
}: {
  text: string;
  message?: string;
  label?: string;
  className?: string;
  iconOnly?: boolean;
  onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={iconOnly ? label : undefined}
      aria-label={iconOnly ? label : undefined}
      onClick={async (e) => {
        e.stopPropagation();
        if (await copyText(text, message)) {
          setCopied(true);
          onCopied?.();
          setTimeout(() => setCopied(false), 1500);
        }
      }}
      className={className}
    >
      {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      {!iconOnly && <span>{copied ? "Copied" : label}</span>}
    </button>
  );
}

/* ── Segmented control ──────────────────────────────────────────────── */

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: { key: T; label: string; disabled?: boolean; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx("inline-flex max-w-full overflow-x-auto rounded-lg border border-hairline bg-surface-soft p-0.5", className)}
    >
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.key)}
          className={cx(
            "h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-[12.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            value === o.key
              ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_1px_var(--color-hairline)]"
              : "text-muted enabled:hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Dropdown menu ──────────────────────────────────────────────────── */

export function Menu({
  label,
  buttonClassName,
  align = "end",
  children,
}: {
  label: React.ReactNode;
  buttonClassName: string;
  align?: "start" | "end";
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} className={buttonClassName}>
        {label}
      </button>
      {open && (
        <div
          role="menu"
          onClick={() => setOpen(false)}
          className={cx(
            "absolute top-full z-40 mt-1.5 w-72 animate-fade-in rounded-xl border border-hairline bg-surface p-1 shadow-pop",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export const menuItemClass =
  "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-body-strong transition-colors hover:bg-surface-soft";

/* ── Overlays: side sheet and dialog ────────────────────────────────── */

// Esc closes; the page behind doesn't scroll; focus moves in and comes back.
function useOverlay(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      }
    };
    document.addEventListener("keydown", esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [open]);
  return panel;
}

export function Sheet({
  open,
  onClose,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: React.ReactNode;
}) {
  const panel = useOverlay(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 animate-fade-in bg-black/30 dark:bg-black/55" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="absolute inset-y-0 right-0 flex w-full max-w-[520px] animate-sheet-in flex-col border-l border-hairline bg-surface shadow-pop outline-none"
      >
        {children}
      </div>
    </div>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const panel = useOverlay(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 pt-[10vh]">
      <div className="fixed inset-0 animate-fade-in bg-black/30 dark:bg-black/55" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative w-full max-w-lg animate-fade-in rounded-xl border border-hairline bg-surface shadow-pop outline-none"
      >
        <div className="flex items-center justify-between gap-4 border-b border-hairline px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-muted hover:bg-surface-soft hover:text-ink">
            <XIcon size={16} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-hairline px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}
