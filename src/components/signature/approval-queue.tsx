"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { operateDirect } from "@/app/actions";
import { PostPreview } from "./post-preview";
import { Button, Mono, PlatformMark, Tag, cx } from "@/components/ui";
import { clock, num, rel, trait } from "@/lib/format";

export type QueuePub = {
  id: string;
  brand_id: string;
  state: string;
  revision: number;
  body: string;
  outbound_text: string;
  link_url: string | null;
  intent: string | null;
  tags: string[];
  channel: { id: string; platform: string; handle: string; simulated: boolean };
  scheduled_for: string | null;
  created_by: string;
  created_at: string;
  last_error: { message?: string; attempt?: number } | null;
  experiment: { id: string; arm: string } | null;
  predictions: { by: string; expected: number; low: number; high: number; baseline: number | null; rationale: string | null; horizon_hours: number }[];
  checks: { label: string; ok: boolean; detail: string | null }[];
  evidence: {
    channel_median: number | null;
    channel_n: number;
    traits: { key: string; lift: number; n: number }[];
    basis: { id: string; status: string; statement: string; evidence_n: number }[];
    constraints: string[];
  };
};

type Toast = { id: string; text: string; undo?: () => Promise<void>; tone: "ok" | "bad" };

/**
 * The approval queue: one decision at a time, from the keyboard. j/k move, a approves (or retries a
 * failure), s sends back with a reason, u undoes the last approval. Everything a reviewer needs to
 * judge the post is in the focused pane: the post as it will appear, why it exists, the forecast
 * against the channel's normal, how its traits have done on this channel, and the checks it passed.
 */
export function ApprovalQueue({ items, brandName, authors }: { items: QueuePub[]; brandName: Record<string, string>; authors: Record<string, string> }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const queue = items.filter((p) => !hidden.has(p.id));
  const [sel, setSel] = useState(0);
  const [reason, setReason] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [pending, start] = useTransition();
  const reasonRef = useRef<HTMLInputElement>(null);
  const cur = queue[Math.min(sel, queue.length - 1)];

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const hide = (id: string) => setHidden((h) => new Set(h).add(id));
  const unhide = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      n.delete(id);
      return n;
    });

  const act = useCallback(
    (p: QueuePub, action: string, extra: Record<string, unknown> = {}, label = "Done") =>
      start(async () => {
        hide(p.id);
        const res = await operateDirect("transition", { id: p.id, action, ...extra });
        if (!res.ok) {
          unhide(p.id);
          setToast({ id: p.id, text: `${res.message}${res.recovery?.[0] ? ` ${res.recovery[0]}` : ""}`, tone: "bad" });
          return;
        }
        setToast({
          id: p.id,
          text: label,
          tone: "ok",
          undo:
            action === "approve"
              ? async () => {
                  const r = await operateDirect("transition", { id: p.id, action: "recall" });
                  if (r.ok) unhide(p.id);
                  setToast(r.ok ? { id: p.id, text: "Recalled to approval", tone: "ok" } : { id: p.id, text: r.message ?? "Could not recall", tone: "bad" });
                }
              : undefined,
        });
      }),
    [],
  );

  const approve = useCallback(
    (p: QueuePub) =>
      p.state === "failed"
        ? act(p, "retry", {}, "Queued for retry")
        : act(p, "approve", { revision: p.revision }, `Approved · ${p.scheduled_for ? `goes out ${clock(p.scheduled_for)}` : "goes out next publisher pass"}`),
    [act],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "j" || e.key === "ArrowDown") setSel((s) => Math.min(s + 1, queue.length - 1));
      else if (e.key === "k" || e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
      else if (e.key === "a" && cur && !pending) approve(cur);
      else if (e.key === "s" && cur && cur.state === "pending_approval") {
        setReason("");
        setTimeout(() => reasonRef.current?.focus(), 0);
      } else if (e.key === "u" && toast?.undo) start(toast.undo);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [queue.length, cur, pending, toast, approve]);

  if (!queue.length)
    return (
      <>
        <div className="rounded-xl border border-dashed border-line px-6 py-8 text-center">
          <p className="font-medium text-ink-2">Nothing needs a decision.</p>
          <p className="mt-1 text-xs text-ink-3">Agents with autonomy publish directly. Everything else lands here.</p>
        </div>
        <ToastBar toast={toast} onUndo={() => toast?.undo && start(toast.undo)} />
      </>
    );

  const pred = cur.predictions[0];
  const median = cur.evidence.channel_median;
  const failing = cur.checks.filter((c) => !c.ok);

  return (
    <>
      <div className="grid overflow-hidden rounded-xl border border-line bg-surface lg:grid-cols-[15rem_minmax(0,1fr)]">
        <ol className="max-h-[38rem] overflow-y-auto border-b border-line lg:border-r lg:border-b-0" aria-label="Decisions waiting">
          {queue.map((p, i) => (
            <li key={p.id}>
              <button
                onClick={() => setSel(i)}
                aria-current={p === cur}
                className={cx("block w-full border-b border-line px-3.5 py-2.5 text-left last:border-b-0", p === cur ? "bg-accent-soft/60" : "hover:bg-canvas")}
              >
                <span className="flex items-center gap-1.5 text-2xs text-ink-3">
                  <PlatformMark platform={p.channel.platform} />
                  <span className="font-medium text-ink-2">{brandName[p.brand_id] ?? p.brand_id}</span>
                  <span className="ml-auto">{p.state === "failed" ? <span className="text-bad">failed</span> : !p.predictions.length ? <span className="text-warn">no forecast</span> : rel(p.created_at)}</span>
                </span>
                <span className="mt-0.5 line-clamp-2 text-xs text-ink">{p.body}</span>
              </button>
            </li>
          ))}
        </ol>

        <div className="@container min-w-0 p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-ink-3">
            <span className="font-medium text-ink">{brandName[cur.brand_id] ?? cur.brand_id}</span>
            <span>@{cur.channel.handle}</span>
            {cur.channel.simulated && <Tag tone="sim">simulated</Tag>}
            {cur.experiment && <Tag tone="accent">experiment arm {cur.experiment.arm}</Tag>}
            <span className="ml-auto">
              {authors[cur.created_by] ?? cur.created_by} · {rel(cur.created_at)}
            </span>
          </div>

          <div className="grid gap-5 @2xl:grid-cols-[minmax(0,1fr)_16rem]">
            <div className="min-w-0 space-y-4">
              <PostPreview platform={cur.channel.platform} handle={cur.channel.handle} text={cur.outbound_text} linkUrl={cur.link_url} />
              {cur.state === "failed" && cur.last_error?.message && (
                <p className="rounded-md bg-bad-soft px-3 py-2 text-xs text-bad">
                  Attempt {cur.last_error.attempt}: {cur.last_error.message}
                </p>
              )}
              <div>
                <p className="text-2xs font-semibold tracking-wide text-ink-3 uppercase">Why this post</p>
                <p className="mt-1 leading-relaxed text-ink-2">{cur.intent ?? <span className="text-warn">The author gave no reason.</span>}</p>
              </div>
              <ul className="flex flex-wrap gap-1.5" aria-label="Checks">
                {cur.checks.map((c) => (
                  <li key={c.label} title={c.detail ?? undefined} className={cx("rounded-md px-2 py-0.5 text-2xs", c.ok ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad")}>
                    {c.ok ? "✓" : "✕"} {c.label}
                  </li>
                ))}
              </ul>
              {failing.some((c) => c.detail) && <p className="text-xs text-bad">{failing.find((c) => c.detail)?.detail}</p>}
            </div>

            <aside className="grid min-w-0 content-start gap-5 text-xs @md:grid-cols-2 @2xl:grid-cols-1">
              <Forecast pred={pred} median={median} n={cur.evidence.channel_n} />
              {cur.evidence.traits.length > 0 && (
                <div>
                  <p className="text-2xs font-semibold tracking-wide text-ink-3 uppercase">How these traits do here</p>
                  <ul className="mt-2 space-y-1.5">
                    {cur.evidence.traits.map((t) => (
                      <li key={t.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-2">
                        <span className="truncate text-ink-2" title={trait(t.key)}>
                          {trait(t.key)}
                        </span>
                        <LiftPill lift={t.lift} n={t.n} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {cur.evidence.basis.length > 0 && (
                <div>
                  <p className="text-2xs font-semibold tracking-wide text-ink-3 uppercase">Relies on</p>
                  <ul className="mt-1.5 space-y-1.5">
                    {cur.evidence.basis.map((b) => (
                      <li key={b.id}>
                        <Link href={`/learning?claim=${b.id}`} className="text-ink-2 hover:underline">
                          {b.statement}
                        </Link>
                        <span className={cx("ml-1.5", b.status === "finding" ? "text-ok" : "text-warn")}>{b.status === "finding" ? "finding" : `${b.status}, unproven`}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {cur.evidence.constraints.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-2xs font-semibold tracking-wide text-ink-3 uppercase">Brand rules ({cur.evidence.constraints.length})</summary>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-ink-2">
                    {cur.evidence.constraints.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </details>
              )}
            </aside>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {reason !== null ? (
              <form
                className="flex flex-1 items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  act(cur, "reject", { reason: reason || "Sent back from review" }, "Sent back to the author");
                  setReason(null);
                }}
              >
                <input
                  ref={reasonRef}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && setReason(null)}
                  placeholder="What should change? The author's agent reads this."
                  className="h-8 flex-1 rounded-md border border-line bg-surface px-2.5 text-xs outline-none focus:border-accent"
                />
                <Button size="sm" variant="primary">
                  Send back
                </Button>
                <Button size="sm" variant="ghost" type="button" onClick={() => setReason(null)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <Button size="sm" variant="primary" disabled={pending || (cur.state !== "failed" && failing.length > 0)} onClick={() => approve(cur)}>
                  {cur.state === "failed" ? "Retry" : "Approve"} <Kbd>A</Kbd>
                </Button>
                {cur.state === "pending_approval" ? (
                  <Button size="sm" disabled={pending} onClick={() => (setReason(""), setTimeout(() => reasonRef.current?.focus(), 0))}>
                    Send back <Kbd>S</Kbd>
                  </Button>
                ) : (
                  <Button size="sm" disabled={pending} onClick={() => act(cur, "cancel", {}, "Cancelled")}>
                    Cancel post
                  </Button>
                )}
                <span className="ml-auto flex items-center gap-3 text-2xs text-ink-3">
                  <span>
                    <Kbd>J</Kbd> <Kbd>K</Kbd> move
                  </span>
                  <span>{cur.scheduled_for ? `Slot ${clock(cur.scheduled_for)}` : "Next publisher pass"}</span>
                  <Link href={`/publications?id=${cur.id}`} className="hover:text-ink">
                    <Mono>{cur.id.slice(-8)}</Mono>
                  </Link>
                </span>
              </>
            )}
          </div>
        </div>
      </div>
      <ToastBar toast={toast} onUndo={() => toast?.undo && start(toast.undo)} />
    </>
  );
}

function Forecast({ pred, median, n }: { pred?: QueuePub["predictions"][number]; median: number | null; n: number }) {
  if (!pred)
    return (
      <div className="rounded-lg bg-warn-soft px-3 py-2.5">
        <p className="font-medium text-warn">No forecast</p>
        <p className="mt-0.5 text-ink-2">The author did not say what this should do, so nothing will be learned from it. {median !== null && `This channel's normal is ${num(median)}.`}</p>
      </div>
    );
  const max = Math.max(pred.high, median ?? 0) * 1.1 || 1;
  const pct = (v: number) => `${(v / max) * 100}%`;
  const vs = median ? pred.expected / median : null;
  return (
    <div>
      <p className="text-2xs font-semibold tracking-wide text-ink-3 uppercase">Forecast at {pred.horizon_hours}h</p>
      <p className="mt-1 tabular">
        <span className="text-xl font-semibold text-ink">{num(pred.expected)}</span>
        <span className="text-ink-3"> engagements</span>
        {vs !== null && <span className={cx("ml-1.5 font-medium", vs >= 1 ? "text-ok" : "text-warn")}>{vs.toFixed(1)}× normal</span>}
      </p>
      <div className="relative mt-2 h-2 rounded-full bg-sunken" aria-hidden>
        <div className="absolute inset-y-0 rounded-full bg-accent/25" style={{ left: pct(pred.low), width: `calc(${pct(pred.high)} - ${pct(pred.low)})` }} />
        <div className="absolute inset-y-[-2px] w-0.5 rounded bg-accent" style={{ left: pct(pred.expected) }} />
        {median !== null && <div className="absolute inset-y-[-3px] w-px bg-ink-3" style={{ left: pct(median) }} />}
      </div>
      <p className="mt-1.5 text-ink-3 tabular">
        Range {num(pred.low)} to {num(pred.high)} · channel normal {median !== null ? num(median) : "unknown"}
        {n ? ` (${n} posts)` : ""}
      </p>
      {pred.rationale && <p className="mt-1.5 text-ink-2">{pred.rationale}</p>}
    </div>
  );
}

/** A lift against the channel's normal. Strength fades when the sample is small. */
export function LiftPill({ lift, n }: { lift: number; n?: number }) {
  return (
    <span className={cx("justify-self-end rounded px-1.5 py-0.5 text-right text-2xs tabular", lift >= 1.1 ? "bg-ok-soft text-ok" : lift <= 0.9 ? "bg-warn-soft text-warn" : "bg-sunken text-ink-2", n !== undefined && n < 8 && "opacity-60")}>
      {lift.toFixed(2)}×{n !== undefined && <span className="text-ink-3"> n={n}</span>}
    </span>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="ml-1 rounded border border-current/25 px-1 font-mono text-[10px] leading-none opacity-70">{children}</kbd>;
}

function ToastBar({ toast, onUndo }: { toast: Toast | null; onUndo: () => void }) {
  if (!toast) return null;
  return (
    <div role="status" className={cx("fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg px-4 py-2.5 text-xs shadow-lg", toast.tone === "ok" ? "bg-ink text-white" : "bg-bad text-white")}>
      <span>{toast.text}</span>
      {toast.undo && (
        <button onClick={onUndo} className="font-semibold underline-offset-2 hover:underline">
          Undo <Kbd>U</Kbd>
        </button>
      )}
    </div>
  );
}
