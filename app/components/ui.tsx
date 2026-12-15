// Shared, server-safe UI pieces: one look for buttons, badges, panels and
// notices across every page. Interactive pieces live in ./ui-client.
import { AlertIcon, InfoIcon } from "./icons";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

type ButtonVariant = "primary" | "secondary" | "ghost";
type ButtonSize = "sm" | "md";

// Primary actions are ink (high contrast in both themes); coral is kept for
// marks and data, never for button text.
export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md"): string {
  return cx(
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-[background-color,color,box-shadow] disabled:pointer-events-none disabled:opacity-50",
    size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[13px]",
    variant === "primary" && "bg-ink text-canvas hover:bg-ink/85",
    variant === "secondary" && "border border-hairline bg-surface text-ink shadow-card hover:bg-surface-soft",
    variant === "ghost" && "text-muted hover:bg-surface-soft hover:text-ink",
  );
}

export function Badge({
  children,
  tone = "neutral",
  className = "",
  title,
}: {
  children: React.ReactNode;
  tone?: "neutral" | "accent" | "success" | "warning" | "error" | "outline";
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-px text-[11px] font-medium leading-[18px]",
        tone === "neutral" && "bg-surface-soft text-muted",
        tone === "accent" && "bg-accent/12 text-accent-strong",
        tone === "success" && "bg-success/10 text-success",
        tone === "warning" && "bg-warning/12 text-warning",
        tone === "error" && "bg-error/10 text-error",
        tone === "outline" && "border border-hairline text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}

// Text inputs and selects; add a height (h-9) for single-line fields.
export const fieldClass =
  "w-full rounded-lg border border-hairline bg-surface px-3 text-[13.5px] text-ink shadow-card placeholder:text-muted-soft focus:border-ink/30 focus:outline-none focus:ring-[3px] focus:ring-ink/[0.07] disabled:opacity-60";

export function Field({
  label,
  hint,
  wide = false,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={cx("block", wide && "sm:col-span-2")}>
      <span className="mb-1.5 block text-[12.5px] font-medium text-body-strong">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] leading-[1.5] text-muted">{hint}</span>}
    </label>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-hairline bg-surface-soft px-1 font-sans text-[11px] font-medium text-muted">
      {children}
    </kbd>
  );
}

// The colored square that stands for a series or an agent wherever it is
// named: legends, lists, badges.
export function Swatch({ color, className = "" }: { color: string; className?: string }) {
  return <span aria-hidden className={cx("h-2.5 w-2.5 shrink-0 rounded-[3px]", className)} style={{ background: color }} />;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-ink">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-[13px] leading-[1.55] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  className = "",
  bodyClassName = "",
  id,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cx("flex min-w-0 flex-col rounded-xl border border-hairline bg-surface shadow-card", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold leading-snug text-ink">{title}</h2>
          {description && <p className="mt-0.5 text-[12.5px] leading-[1.5] text-muted">{description}</p>}
        </div>
        {actions}
      </header>
      <div className={cx("flex-1 px-5 pb-5 pt-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Notice({
  tone,
  title,
  children,
}: {
  tone: "warning" | "info";
  title: string;
  children: React.ReactNode;
}) {
  const Icon = tone === "warning" ? AlertIcon : InfoIcon;
  return (
    <div
      role={tone === "warning" ? "alert" : "note"}
      className={cx(
        "flex gap-3 rounded-xl border px-4 py-3 text-[13px] leading-[1.55] text-body",
        tone === "warning" ? "border-warning/30 bg-warning/[0.07]" : "border-hairline bg-surface",
      )}
    >
      <Icon size={16} className={cx("mt-0.5", tone === "warning" ? "text-warning" : "text-muted")} />
      <div className="min-w-0">
        <span className="font-semibold text-ink">{title}.</span> {children}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  className = "",
}: {
  icon?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-soft text-muted">
          {icon}
        </div>
      )}
      <p className="text-[14px] font-medium text-ink">{title}</p>
      {children && <div className="mt-1 max-w-sm text-[13px] leading-[1.55] text-muted">{children}</div>}
    </div>
  );
}

// A loading placeholder block.
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-surface-strong/70", className)} />;
}
