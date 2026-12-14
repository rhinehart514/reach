import Link from "next/link";
import { read } from "@/lib/reach";
import { Empty, Mono, PageHeader, PlatformMark, SectionTitle, StateChip, Tag, TextLink, cx } from "@/components/ui";
import { ApprovalQueue, type QueuePub } from "@/components/signature/approval-queue";
import { OpButton } from "@/components/patterns/op-button";
import { day, rel } from "@/lib/format";

type Opp = { kind: string; simulated?: boolean; priority: string; brand: string | null; subject: string | null; title: string; evidence: string; action: string };
type Row = { id: string; brand: string; channel: string; state: string; at: string; body: string; tags: string[]; experiment?: string };
type Ev = { id: string; at: string; principal_id: string; op: string; brand_id: string | null; subject: string | null; outcome: string; error_code: string | null; summary: string };

export default async function Inbox({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const brand = typeof sp.b === "string" ? sp.b : undefined;
  const [orient, opps, upcoming, events, principals] = await Promise.all([
    read("orient", brand ? { brand } : {}),
    read<Opp[]>("opportunities", brand ? { brand } : {}),
    read<{ results: Row[] }>("search", { kind: "publications", state: ["scheduled", "publishing"], sort: "scheduled", limit: 40, ...(brand ? { brand } : {}) }),
    read<{ results: Ev[] }>("search", { kind: "events", limit: 14, ...(brand ? { brand } : {}) }),
    read<{ id: string; name: string; kind: string }[]>("access", { action: "list" }),
  ]);
  const authors = Object.fromEntries(principals.map((p) => [p.id, p.name]));
  const brandName = Object.fromEntries(orient.brands.map((b: { id: string; name: string }) => [b.id, b.name]));
  const decisions = opps.filter((o) => o.kind === "approval" || o.kind === "failure");
  const cards = await Promise.all(decisions.slice(0, 40).map((o) => read<QueuePub>("get", { id: o.subject })));
  const connections = opps.filter((o) => o.kind === "connection");
  const signals = opps.filter((o) => !["approval", "failure", "connection", "experiment_running"].includes(o.kind));
  const running = opps.filter((o) => o.kind === "experiment_running");
  const handoff = orient.recent_handoffs[0];

  const byDay = new Map<string, Row[]>();
  for (const r of upcoming.results) byDay.set(day(r.at), [...(byDay.get(day(r.at)) ?? []), r]);

  return (
    <>
      <PageHeader
        title="Inbox"
        meta={
          decisions.length
            ? `${decisions.length} decision${decisions.length > 1 ? "s" : ""} waiting · ${upcoming.results.length} going out`
            : `Nothing waiting on you · ${upcoming.results.length} going out`
        }
        actions={
          <OpButton op="run_worker" input={{}} success="Publisher pass complete" variant="ghost">
            Run publisher now
          </OpButton>
        }
      />
      <div className="grid gap-8 px-6 py-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8">
          {connections.length > 0 && (
            <section>
              <SectionTitle count={connections.length}>Connections</SectionTitle>
              <div className="space-y-2">
                {connections.map((c) => (
                  <div key={c.subject} className="flex items-center justify-between gap-4 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3">
                    <div>
                      <p className="font-medium text-bad">{c.title}</p>
                      <p className="text-xs text-ink-2">{c.evidence}</p>
                    </div>
                    <Link href={`/brands/${c.brand}`} className="text-xs font-medium text-ink hover:underline">
                      Reconnect →
                    </Link>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <SectionTitle count={decisions.length}>Needs you</SectionTitle>
            <ApprovalQueue items={cards} brandName={brandName} authors={authors} />
          </section>

          <section>
            <SectionTitle count={upcoming.results.length} action={<TextLink href={`/publications?state=scheduled${brand ? `&b=${brand}` : ""}`} className="text-xs text-ink-3">All scheduled</TextLink>}>
              Going out
            </SectionTitle>
            {upcoming.results.length ? (
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                {[...byDay.entries()].map(([d, rows]) => (
                  <div key={d}>
                    <div className="border-b border-line bg-canvas/60 px-4 py-1.5 text-2xs font-semibold tracking-wide text-ink-3 uppercase">{d}</div>
                    {rows.map((r) => (
                      <Link key={r.id} href={`/publications?id=${r.id}`} className="grid grid-cols-[4.5rem_1rem_8rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-canvas">
                        <span className="text-xs text-ink-2 tabular">{new Date(r.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
                        <PlatformMark platform={r.channel.split(":")[0]} />
                        <span className="truncate text-xs text-ink-2">{r.channel.split(":")[1]}</span>
                        <span className="truncate">{r.body}</span>
                        <StateChip state={r.state} />
                      </Link>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <Empty title="Nothing scheduled." hint="Draft from New publication, or let an agent propose work." />
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-8">
          {handoff && (
            <section>
              <SectionTitle>Latest handoff</SectionTitle>
              <div className="rounded-xl border border-line bg-surface p-4">
                <p className="text-xs text-ink-3">
                  {authors[handoff.by] ?? handoff.by} · {rel(handoff.at)}
                </p>
                <p className="mt-1.5 leading-relaxed text-ink-2">{handoff.body}</p>
                {handoff.open_loops?.length > 0 && (
                  <ul className="mt-3 space-y-1 border-t border-line pt-3">
                    {handoff.open_loops.map((l: string) => (
                      <li key={l} className="flex gap-2 text-xs text-ink-2">
                        <span className="mt-1.5 size-1 shrink-0 rounded-full bg-ink-4" />
                        {l}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          <section>
            <SectionTitle count={signals.length + running.length}>Signals</SectionTitle>
            {signals.length + running.length ? (
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                {[...signals, ...running].map((s, i) => (
                  <li key={i} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium">{s.title}</p>
                      {s.simulated && <Tag tone="sim">simulated</Tag>}
                      <Tag tone={s.kind === "fatigue" ? "warn" : s.kind.startsWith("experiment") ? "accent" : "neutral"}>{s.kind.replace(/_/g, " ")}</Tag>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-3">{s.evidence}</p>
                    {s.subject?.startsWith("exp_") && (
                      <Link href={`/learning?exp=${s.subject}`} className="mt-1 inline-block text-xs text-accent hover:underline">
                        Open experiment
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="No signals yet." hint="Signals appear once publications have measured outcomes (n ≥ 3)." />
            )}
          </section>

          <section>
            <SectionTitle action={<TextLink href="/agents" className="text-xs text-ink-3">Full ledger</TextLink>}>Just happened</SectionTitle>
            <ol className="space-y-2.5">
              {events.results.map((e) => (
                <li key={e.id} className="grid grid-cols-[0.5rem_minmax(0,1fr)] gap-2.5">
                  <span className={cx("mt-1.5 size-1.5 rounded-full", e.outcome === "ok" ? "bg-ok" : e.outcome === "denied" ? "bg-warn" : "bg-bad")} />
                  <div className="min-w-0">
                    <p className="truncate text-xs text-ink-2">
                      {e.subject?.startsWith("pub_") ? (
                        <Link href={`/publications?id=${e.subject}`} className="hover:text-ink hover:underline">
                          {e.summary}
                        </Link>
                      ) : (
                        e.summary
                      )}
                    </p>
                    <p className="text-2xs text-ink-3">
                      {authors[e.principal_id] ?? e.principal_id} · {rel(e.at)} {e.error_code && <Mono>{e.error_code}</Mono>}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </>
  );
}

