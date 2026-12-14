import { read } from "@/lib/reach";
import { Mono, PageHeader, PlatformMark, SectionTitle, Tag, cx } from "@/components/ui";
import { OpButton } from "@/components/patterns/op-button";
import { num, rel } from "@/lib/format";
import { ContextEditor } from "./context-editor";
import { ConnectChannel } from "./connect";

const SECTIONS = ["summary", "voice", "audience", "positioning", "objectives", "constraints", "banned_phrases", "facts", "products"];

export default async function Brand({ params }: PageProps<"/brands/[id]">) {
  const { id } = await params;
  const [b, platforms, decisions, principals] = await Promise.all([
    read("get", { id }),
    read<any[]>("platforms"),
    read("search", { kind: "notes", brand: id, limit: 12 }),
    read<{ id: string; kind: string; name: string; grants: { brand: string | null; capabilities: string[]; autonomy: boolean }[] }[]>("access", { action: "list" }).catch(() => []),
  ]);
  // Who can put a post on these channels, and whether it waits for a person first.
  const agents = principals.filter((p) => p.kind === "agent");
  const onBrand = (p: (typeof agents)[number]) => p.grants.filter((g) => g.brand === id || g.brand === null);
  const direct = b.policy.approval === "autonomy" ? agents.filter((p) => onBrand(p).some((g) => g.autonomy && g.capabilities.includes("publish"))).map((p) => p.name) : [];
  const drafting = agents.filter((p) => onBrand(p).some((g) => g.capabilities.includes("draft"))).map((p) => p.name);
  const goesOut = direct.length ? `Goes out directly from ${direct.join(", ")}; everyone else waits for approval` : drafting.length ? `Every post waits for your approval (${drafting.join(", ")} can draft)` : "Only people can post here";
  return (
    <>
      <PageHeader title={b.name} meta={`Context v${b.context_version} · ${b.policy.approval === "autonomy" ? "autonomous publishing allowed" : "approval required"}${b.policy.max_per_channel_per_day ? ` · max ${b.policy.max_per_channel_per_day}/channel/day` : ""}`} />
      <div className="grid gap-8 px-6 py-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-8">
          <section>
            <SectionTitle>Context</SectionTitle>
            <p className="mb-3 px-1 text-xs text-ink-3">What every agent reads before working on {b.name}. Each edit is versioned with its reason.</p>
            <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {SECTIONS.filter((s) => s in b.context || ["summary", "voice", "audience", "constraints", "banned_phrases"].includes(s)).map((s) => (
                <ContextEditor key={s} brand={b.id} section={s} value={b.context[s] ?? null} />
              ))}
            </div>
          </section>
          <section>
            <SectionTitle>Knowledge</SectionTitle>
            <ul className="space-y-1.5 px-1 text-xs text-ink-2">
              {b.knowledge.map((k: string) => {
                const [cid, status] = k.split(" ");
                return (
                  <li key={cid} className="flex gap-2">
                    <Tag tone={status.startsWith("finding") ? "ok" : status.startsWith("hypothesis") ? "accent" : "neutral"}>{status.replace(/:$/, "")}</Tag>
                    {k.includes("[simulated evidence only]") && <Tag tone="sim">simulated evidence</Tag>}
                    <span>{k.slice(k.indexOf(":") + 1).trim()}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
        <aside className="min-w-0 space-y-8">
          <section>
            <SectionTitle count={b.channels.length}>Channels</SectionTitle>
            <div className="space-y-2">
              {b.channels.map((c: any) => {
                const perf = b.performance_90d.channels.find((p: any) => p.channel_id === c.id);
                return (
                  <div key={c.id} className="rounded-xl border border-line bg-surface p-3.5">
                    <div className="flex items-center gap-2">
                      <PlatformMark platform={c.platform} />
                      <span className="font-medium">{c.handle}</span>
                      <Tag tone={c.status === "active" ? "ok" : c.status === "paused" ? "neutral" : "bad"}>{c.status}</Tag>
                      {c.integration === "simulated" && <Tag tone="sim">simulated</Tag>}
                    </div>
                    <p className={cx("mt-1.5 text-xs", direct.length ? "text-warn" : "text-ink-2")}>{goesOut}</p>
                    <p className="mt-0.5 text-xs text-ink-3">
                      {perf ? `Median ${num(perf.median)} engagements · ${perf.posts_per_week}/wk · n=${perf.n}` : "No measured outcomes yet"}
                      {c.cadence_target_per_week ? ` · target ${c.cadence_target_per_week}/wk` : ""}
                    </p>
                    <p className="text-2xs text-ink-3">
                      Checked {rel(c.health?.last_check_at)} {c.health?.error && <span className="text-bad">· {c.health.error}</span>} · <Mono>{c.id}</Mono>
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      <OpButton op="update_channel" input={{ channel: c.id, action: "check" }} success="Health checked">
                        Check
                      </OpButton>
                      {c.status === "paused" ? (
                        <OpButton op="update_channel" input={{ channel: c.id, action: "resume" }} success="Resumed">
                          Resume
                        </OpButton>
                      ) : (
                        <OpButton op="update_channel" input={{ channel: c.id, action: "pause" }} success="Paused: scheduled posts will wait">
                          Pause
                        </OpButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          <section>
            <SectionTitle>Connect an account</SectionTitle>
            <ConnectChannel brand={b.id} platforms={platforms.map((p) => ({ id: p.id, name: p.name, integration: p.integration, auth: p.auth, notes: p.notes, cost: p.cost, fields: p.credentialFields ?? [] }))} />
          </section>
          <section>
            <SectionTitle>Decisions & handoffs</SectionTitle>
            <ol className="space-y-3">
              {decisions.results.map((n: any) => (
                <li key={n.id} className="text-xs">
                  <p className={cx("text-ink-2", n.kind === "handoff" && "")}>
                    <Tag tone={n.kind === "handoff" ? "accent" : "neutral"}>{n.kind}</Tag> {n.body}
                  </p>
                  <p className="mt-0.5 text-2xs text-ink-3">
                    {n.created_by} · {rel(n.created_at)}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </>
  );
}
