import Link from "next/link";
import { read } from "@/lib/reach";
import { Mono, PageHeader, SectionTitle, Tag, cx } from "@/components/ui";
import { OpButton } from "@/components/patterns/op-button";
import { clock, rel } from "@/lib/format";
import { IssueAgent } from "./issue";

export default async function Agents({ searchParams }: PageProps<"/agents">) {
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const principal = s("p");
  const outcome = s("outcome");
  const brand = s("b");
  const offset = Number(s("offset") ?? 0);
  const [people, ledger, perf, o] = await Promise.all([
    read<any[]>("access", { action: "list" }),
    read("search", { kind: "events", limit: 50, offset, ...(principal ? { principal } : {}), ...(outcome ? { state: [outcome] } : {}), ...(brand ? { brand } : {}) }),
    read("performance", {}),
    read("orient"),
  ]);
  const calib = Object.fromEntries(perf.calibration.map((c: any) => [c.principal_id, c]));
  const name = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const q = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ p: principal, outcome, b: brand, ...patch })) if (v) u.set(k, v);
    return `/agents${u.size ? `?${u}` : ""}`;
  };
  return (
    <>
      <PageHeader title="Agents & ledger" meta="Who can act, what they did, and how good their calls have been" />
      <div className="grid gap-8 px-6 py-6 xl:grid-cols-[26rem_minmax(0,1fr)]">
        <div className="min-w-0 space-y-8">
          <section>
            <SectionTitle count={people.length}>Principals</SectionTitle>
            <div className="space-y-2">
              {people.map((p) => {
                const c = calib[p.id];
                return (
                  <div key={p.id} className={cx("rounded-xl border bg-surface p-3.5", principal === p.id ? "border-accent" : "border-line", p.disabled_at && "opacity-50")}>
                    <div className="flex items-center justify-between gap-2">
                      <Link href={q({ p: p.id, offset: undefined })} className="font-medium hover:underline">
                        {p.name}
                      </Link>
                      <Tag tone={p.kind === "agent" ? "accent" : p.kind === "human" ? "neutral" : "sim"}>{p.kind}</Tag>
                    </div>
                    <p className="text-2xs text-ink-3">
                      <Mono>{p.id}</Mono> {p.model && `· ${p.model}`} · {p.ops_7d} ops this week · active {rel(p.last_active)}
                      {p.disabled_at && " · disabled"}
                    </p>
                    {p.grants.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {p.grants.map((g: any) => (
                          <li key={g.id} className="flex flex-wrap items-center gap-1 text-2xs">
                            <span className="font-medium text-ink-2">{g.brand === "*" ? "All brands" : g.brand}</span>
                            {g.capabilities.filter((x: string) => x !== "read").map((x: string) => (
                              <Tag key={x}>{x}</Tag>
                            ))}
                            {g.autonomy && <Tag tone="warn">autonomy</Tag>}
                            {p.kind === "agent" && (
                              <OpButton op="access" input={{ action: "revoke", grant: g.id }} size="sm" variant="ghost" confirm="Revoke this grant?" success="Revoked" className="ml-auto">
                                Revoke
                              </OpButton>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {c && (
                      <p className="mt-2 border-t border-line pt-2 text-2xs text-ink-3">
                        Predictions: {c.n} resolved · {Math.round(c.coverage * 100)}% in range ·{" "}
                        <span className={c.skill > 0 ? "text-ok" : "text-bad"}>{c.skill !== null ? `${c.skill > 0 ? "+" : ""}${Math.round(c.skill * 100)}% vs naive` : "—"}</span>
                      </p>
                    )}
                    {p.kind === "agent" && !p.disabled_at && (
                      <div className="mt-2">
                        <OpButton op="access" input={{ action: "disable", principal: p.id }} size="sm" variant="ghost" confirm={`Disable ${p.name}? Its token stops working immediately.`} success="Disabled">
                          Disable
                        </OpButton>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          <section>
            <SectionTitle>Connect an agent</SectionTitle>
            <IssueAgent brands={o.brands.map((b: { id: string; name: string }) => ({ id: b.id, name: b.name }))} />
          </section>
        </div>

        <section className="min-w-0">
          <SectionTitle
            action={
              <div className="flex gap-1 text-xs">
                {["ok", "error", "denied"].map((x) => (
                  <Link key={x} href={q({ outcome: outcome === x ? undefined : x, offset: undefined })} className={cx("rounded px-2 py-0.5", outcome === x ? "bg-ink text-white" : "text-ink-3 hover:text-ink")}>
                    {x}
                  </Link>
                ))}
                {(principal || outcome) && (
                  <Link href={q({ p: undefined, outcome: undefined })} className="px-2 py-0.5 text-ink-3 hover:text-ink">
                    clear
                  </Link>
                )}
              </div>
            }
          >
            Ledger {principal && `· ${name[principal] ?? principal}`}
          </SectionTitle>
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="bg-canvas/60 text-2xs tracking-wide text-ink-3 uppercase">
                <tr>
                  <th className="w-36 px-4 py-1.5 font-semibold">When</th>
                  <th className="w-36 font-semibold">Who</th>
                  <th className="w-28 font-semibold">Operation</th>
                  <th className="font-semibold">What happened</th>
                </tr>
              </thead>
              <tbody>
                {ledger.results.map((e: any) => (
                  <tr key={e.id} className="border-t border-line align-top">
                    <td className="px-4 py-2 text-ink-3 tabular" title={new Date(e.at).toISOString()}>
                      {clock(e.at)}
                    </td>
                    <td className="truncate py-2">
                      <Link href={q({ p: e.principal_id })} className="hover:underline">
                        {name[e.principal_id] ?? e.principal_id}
                      </Link>
                    </td>
                    <td className="py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={cx("size-1.5 rounded-full", e.outcome === "ok" ? "bg-ok" : e.outcome === "denied" ? "bg-warn" : "bg-bad")} />
                        <Mono className="text-ink-2">{e.op}</Mono>
                      </span>
                    </td>
                    <td className="py-2 pr-4">
                      {e.subject?.startsWith("pub_") ? (
                        <Link href={`/publications?id=${e.subject}`} className="hover:underline">
                          {e.summary}
                        </Link>
                      ) : (
                        e.summary
                      )}
                      {e.error_code && <Mono className="ml-1.5 text-bad">{e.error_code}</Mono>}
                      {e.brand_id && <span className="ml-1.5 text-ink-3">· {e.brand_id}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-3 px-1 py-3 text-xs text-ink-3">
            {offset > 0 && <Link href={q({ offset: String(Math.max(0, offset - 50)) })}>← Newer</Link>}
            {ledger.results.length === 50 && <Link href={q({ offset: String(offset + 50) })}>Older →</Link>}
          </div>
        </section>
      </div>
    </>
  );
}
