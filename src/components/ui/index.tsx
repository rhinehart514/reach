import Link from "next/link";
import type { ReactNode } from "react";
import { STATE_LABEL } from "@/lib/format";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

const STATE_TONE: Record<string, string> = {
  draft: "bg-sunken text-ink-2",
  pending_approval: "bg-warn-soft text-warn",
  scheduled: "bg-accent-soft text-accent",
  publishing: "bg-accent-soft text-accent",
  published: "bg-ok-soft text-ok",
  verified: "bg-ok-soft text-ok",
  failed: "bg-bad-soft text-bad",
  cancelled: "bg-sunken text-ink-3",
  removed: "bg-sunken text-ink-3",
};

export function StateChip({ state }: { state: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-medium whitespace-nowrap", STATE_TONE[state] ?? "bg-sunken text-ink-2")}>
      <span className={cx("size-1.5 rounded-full bg-current", state === "publishing" && "animate-pulse")} />
      {STATE_LABEL[state] ?? state}
    </span>
  );
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "sim" | "accent" | "ok" | "warn" | "bad" }) {
  const t = {
    neutral: "bg-sunken text-ink-2",
    sim: "bg-sim-soft text-sim",
    accent: "bg-accent-soft text-accent",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
  }[tone];
  return <span className={cx("inline-flex items-center rounded px-1.5 py-px text-2xs font-medium whitespace-nowrap", t)}>{children}</span>;
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("font-mono text-[0.8em] text-ink-3", className)}>{children}</span>;
}

export function Button({
  children,
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" }) {
  const v = {
    primary: "bg-ink text-white hover:bg-ink-2 disabled:bg-ink-4",
    secondary: "bg-surface text-ink border border-line-strong hover:bg-sunken disabled:text-ink-4",
    ghost: "text-ink-2 hover:bg-sunken hover:text-ink disabled:text-ink-4",
    danger: "bg-surface text-bad border border-line-strong hover:bg-bad-soft",
  }[variant];
  const s = size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-[13px]";
  return (
    <button
      className={cx("inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed", v, s, className)}
      {...rest}
    >
      {children}
    </button>
  );
}

export function PageHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex min-h-14 items-center justify-between gap-4 border-b border-line bg-surface px-6">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
        {meta && <div className="truncate text-[13px] text-ink-3">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, count, action }: { children: ReactNode; count?: number; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-1 pb-2">
      <h2 className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
        {children}
        {count !== undefined && <span className="ml-1.5 font-normal tabular">{count}</span>}
      </h2>
      {action}
    </div>
  );
}

export function Empty({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center">
      <p className="text-[13px] font-medium text-ink-2">{title}</p>
      {hint && <p className="mt-1 text-xs text-ink-3">{hint}</p>}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-2xs text-ink-3">{label}</div>
      <div className="text-[15px] font-semibold tabular">{value}</div>
      {sub && <div className="text-2xs text-ink-3">{sub}</div>}
    </div>
  );
}

export function TextLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link href={href} className={cx("text-ink hover:text-accent hover:underline underline-offset-2", className)}>
      {children}
    </Link>
  );
}

export function PlatformMark({ platform }: { platform: string }) {
  const m: Record<string, [string, string]> = {
    bluesky: ["B", "bg-[#1185fe] text-white"],
    mastodon: ["M", "bg-[#6364ff] text-white"],
    sandbox: ["S", "bg-sim-soft text-sim"],
    x: ["X", "bg-ink text-white"],
    linkedin: ["in", "bg-[#0a66c2] text-white"],
    threads: ["@", "bg-ink text-white"],
  };
  const [l, c] = m[platform] ?? [platform[0]?.toUpperCase() ?? "?", "bg-sunken text-ink-2"];
  return <span className={cx("inline-flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-bold", c)} title={platform}>{l}</span>;
}
