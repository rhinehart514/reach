import Link from "next/link";
import { read } from "@/lib/reach";
import { Empty, Mono, PageHeader, SectionTitle, Tag, cx } from "@/components/ui";
import { OpButton } from "@/components/patterns/op-button";
import { num, rel, trait } from "@/lib/format";

type Claim = { id: string; brand_id: string | null; status: string; statement: string; tags: string[]; evidence_n: number; has_experiment: boolean; simulated_evidence: boolean; created_by: string; updated_at: string };
type Lift = { key: string; n: number; median_lift: number; share_of_recent: number };

const STATUS_TONE: Record<string, "ok" | "accent" | "neutral" | "bad"> = { finding: "ok", hypothesis: "accent", observation: "neutral", refuted: "bad", retired: "neutral" };

export default async function Learning({ searchParams }: PageProps<"/learning">) {
  const sp = await searchParams;
  const brand = typeof sp.b === "string" ? sp.b : undefined;
  const expId = typeof sp.exp === "string" ? sp.exp : undefined;
  const [claims, perf, orient] = await Promise.all([
    read<{ results: Claim[] }>("search", { kind: "claims", limit: 100, ...(brand ? { brand } : {}) }),
    read("performance", brand ? { brand } : {}),
    read("orient", brand ? { brand } : {}),
  ]);
  const brandIds: string[] = orient.brands.map((b: { id: string }) => b.id);
  const brandName: Record<string, string> = Object.fromEntries(orient.brands.map((b: { id: string; name: string }) => [b.id, b.name]));
  const experiments = (
    await Promise.all(brandIds.map((b) => read("get", { id: b }).then((g) => g.running_experiments.map((e: any) => ({ ...e, brand: b })))))
  ).flat();
  const analyses = await Promise.all(experiments.map((e: any) => read("experiment", { action: "analyze", id: e.id })));
  const focus = expId ? await read("get", { id: expId }).catch(() => null) : null;
  const groups = ["finding", "hypothesis", "observation"].map((s) => ({ s, items: claims.results.filter((c) => c.status === s) }));
  const real = perf.real;
  const sim = perf.simulated;
  const p = real ?? sim;

  return (
    <>
      <PageHeader title="Learning" meta="What the portfolio knows, how it knows it, and what is being tested" />
      <div className="grid gap-8 px-6 py-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-8">
          <section>
            <SectionTitle count={claims.results.length}>Knowledge</SectionTitle>
            <p className="mb-3 px-1 text-xs text-ink-3">
              Observations and hypotheses are proposals. A finding needs a person with validate rights and real evidence: a concluded experiment, or five or more measured publications.
            </p>
            {groups.map(({ s, items }) =>
              items.length ? (
                <div key={s} className="mb-4 overflow-hidden rounded-xl border border-line bg-surface">
                  <div className="border-b border-line bg-canvas/60 px-4 py-1.5 text-2xs font-semibold tracking-wide text-ink-3 uppercase">
                    {s === "finding" ? "Findings" : s === "hypothesis" ? "Hypotheses" : "Observations"} <span className="font-normal">{items.length}</span>
                  </div>
                  {items.map((c) => (
                    <div key={c.id} className="border-b border-line px-4 py-3 last:border-b-0">
                      <p className="leading-snug">{c.statement}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-2xs text-ink-3">
                        <Tag tone={STATUS_TONE[c.status]}>{c.status}</Tag>
                        {c.simulated_evidence && <Tag tone="sim">simulated evidence</Tag>}
                        <span>{c.brand_id ? brandName[c.brand_id] ?? c.brand_id : "Portfolio-wide"}</span>
                        <span>· {c.evidence_n === 0 ? "no evidence yet" : `${c.evidence_n} piece${c.evidence_n === 1 ? "" : "s"} of evidence`}{c.has_experiment ? ", incl. an experiment" : ""}</span>
                        <span>· {rel(c.updated_at)}</span>
                        <Mono>{c.id.slice(-6)}</Mono>
                        {c.status !== "finding" && (
                          <span className="ml-auto flex gap-1.5">
                            {c.has_experiment || c.evidence_n >= 5 ? (
                              <OpButton op="claim" input={{ action: "validate", id: c.id, note: "Validated from Learning" }} size="sm" variant="ghost" success="Promoted to finding">
                                Validate
                              </OpButton>
                            ) : (
                              <span className="self-center text-ink-4" title="A finding needs a concluded experiment or five or more measured publications">
                                Validate needs {5 - c.evidence_n} more measured post{5 - c.evidence_n === 1 ? "" : "s"} or an experiment
                              </span>
                            )}
                            <OpButton op="claim" input={{ action: "refute", id: c.id, note: "Refuted from Learning" }} size="sm" variant="ghost" success="Refuted">
                              Refute
                            </OpButton>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null,
            )}
            {claims.results.length === 0 && <Empty title="No knowledge yet." hint="Agents propose observations as publications are measured." />}
          </section>

          <section>
            <SectionTitle count={experiments.length}>Experiments running</SectionTitle>
            {experiments.length ? (
              <div className="space-y-3">
                {experiments.map((e: any, i: number) => {
                  const a = analyses[i];
                  return (
                    <div key={e.id} className={cx("rounded-xl border bg-surface p-4", e.id === expId ? "border-accent" : "border-line")}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium">{e.title}</p>
                          <p className="text-xs text-ink-3">
                            {brandName[e.brand] ?? e.brand} · {e.metric} · {a.channels} channel{a.channels === 1 ? "" : "s"}
                          </p>
                        </div>
                        <Tag tone={a.ready ? "ok" : "accent"}>{a.ready ? "ready to conclude" : "collecting"}</Tag>
                      </div>
                      <div className="mt-3 space-y-1.5">
                        {a.arms.map((arm: any) => (
                          <div key={arm.arm} className="grid grid-cols-[6rem_minmax(0,1fr)_7rem] items-center gap-3 text-xs">
                            <span className="truncate font-medium">{arm.arm}</span>
                            <Diverging lift={arm.median_lift} n={arm.n} />
                            <span className="text-right text-ink-3 tabular">
                              {arm.median_lift !== null ? `${arm.median_lift}×` : "—"} · n={arm.n}
                              {arm.pending ? ` +${arm.pending}` : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                      <p className="mt-3 text-xs text-ink-2">
                        {a.comparison ? (
                          <>
                            {a.comparison.ratio}: <span className="font-medium tabular">{a.comparison.point}×</span> (90% interval {a.comparison.interval_90[0]} to {a.comparison.interval_90[1]}). {a.comparison.verdict}
                          </>
                        ) : (
                          "Not enough measured publications to compare yet."
                        )}
                      </p>
                      {e.id === expId && focus && <p className="mt-2 text-xs text-ink-3">Hypothesis: {focus.hypothesis}. Variable: {focus.variable}.</p>}
                      <p className="mt-2 text-2xs text-ink-3">{a.caution}</p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <Empty title="No experiments running." hint="Agents start experiments to test hypotheses. Untested hypotheses show up in the Inbox as signals." />
            )}
          </section>
        </div>

        <div className="min-w-0 space-y-8">
          <section>
            <SectionTitle>Prediction track record</SectionTitle>
            {perf.calibration.length ? (
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="bg-canvas/60 text-2xs tracking-wide text-ink-3 uppercase">
                    <tr>
                      <th className="px-4 py-1.5 font-semibold">Forecaster</th>
                      <th className="text-right font-semibold">n</th>
                      <th className="text-right font-semibold" title="Ranges are stated as 80% intervals">Held (80% stated)</th>
                      <th className="text-right font-semibold">Error</th>
                      <th className="pr-4 text-right font-semibold">vs naive</th>
                    </tr>
                  </thead>
                  <tbody>
                    {perf.calibration.map((c: any) => (
                      <tr key={c.principal_id} className="border-t border-line">
                        <td className="px-4 py-2">
                          <Link href={`/agents?p=${c.principal_id}`} className="hover:underline">
                            {c.name}
                          </Link>
                          <span className="block text-2xs text-ink-3">{c.reading}</span>
                        </td>
                        <td className="text-right tabular">{c.n}</td>
                        <td className="text-right tabular">
                          {Math.round(c.coverage * 100)}%
                          <span className="block text-2xs text-ink-3">{c.n < 5 ? "too few" : c.coverage > 0.9 ? "ranges too wide" : c.coverage < 0.7 ? "overconfident" : "well calibrated"}</span>
                        </td>
                        <td className="text-right tabular">{c.median_log_error}</td>
                        <td className={cx("pr-4 text-right font-medium tabular", c.skill > 0 ? "text-ok" : "text-bad")}>{c.skill !== null ? `${c.skill > 0 ? "+" : ""}${Math.round(c.skill * 100)}%` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="border-t border-line px-4 py-2 text-2xs text-ink-3">
                  Held: how often the outcome landed inside the stated range, which claims 80%. Error: median |log(actual / predicted)|. vs naive: how much smaller that error is than always guessing the channel's median. Positive means the forecaster knows something.
                </p>
              </div>
            ) : (
              <Empty title="No resolved predictions." />
            )}
          </section>

          <section>
            <SectionTitle>Performance · {brand ? brandName[brand] ?? brand : "portfolio"} · 90 days</SectionTitle>
            {!real && sim && (
              <p className="mb-3 rounded-md bg-sim-soft px-3 py-2 text-xs text-sim">
                Only simulated channels have outcomes in this scope. Numbers below come from the sandbox network and never feed real findings.
              </p>
            )}
            {p ? (
              <div className="space-y-6">
                <div className="overflow-hidden rounded-xl border border-line bg-surface">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-canvas/60 text-2xs tracking-wide text-ink-3 uppercase">
                      <tr>
                        <th className="px-4 py-1.5 font-semibold">Channel</th>
                        <th className="text-right font-semibold">Median</th>
                        <th className="text-right font-semibold">p25–p75</th>
                        <th className="text-right font-semibold">Posts/wk</th>
                        <th className="pr-4 text-right font-semibold">n</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.channels.map((c: any) => (
                        <tr key={c.channel_id} className="border-t border-line">
                          <td className="px-4 py-2">{c.handle}</td>
                          <td className="text-right font-medium tabular">{num(c.median)}</td>
                          <td className="text-right text-ink-3 tabular">
                            {num(c.p25)}–{num(c.p75)}
                          </td>
                          <td className="text-right tabular">{c.posts_per_week}</td>
                          <td className="pr-4 text-right text-ink-3 tabular">{c.n}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="border-t border-line px-4 py-2 text-2xs text-ink-3">{p.definition}</p>
                </div>
                <p className="px-1 text-2xs text-ink-3">Each bar is median engagement against the channel's own normal (the centre line, 1×), from one third to three times. Faded bars rest on fewer than 8 posts.</p>
                <LiftChart title="Topics" rows={p.tags} linkTags />
                <LiftChart title="Format" rows={p.format} />
                <LiftChart title="Posting window" rows={[...p.hours].sort((a: Lift, b: Lift) => a.key.localeCompare(b.key))} />
                {p.fatigue.length > 0 && (
                  <div className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-xs">
                    <p className="font-medium text-warn">Fatigue</p>
                    {p.fatigue.map((f: any) => (
                      <p key={f.channel_id + f.tag} className="text-ink-2">
                        "{trait(f.tag)}" fell from {f.first_half_lift}× to {f.second_half_lift}× across {f.n} uses (rank correlation {f.rho}).
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <Empty title="No measured outcomes yet." hint="Performance appears once publications are 24h old and measured." />
            )}
          </section>

        </div>
      </div>
    </>
  );
}

/** Lift diverges from 1× (the channel's normal) on a log scale, so 0.5× and 2× look equally far. */
function Diverging({ lift, n }: { lift: number | null; n: number }) {
  if (lift === null) return <div className="h-3 rounded-sm bg-sunken" />;
  const span = Math.log(3);
  const x = Math.max(-1, Math.min(1, Math.log(lift) / span));
  return (
    <div className="relative h-3 rounded-sm bg-sunken/60" title={`${lift}× normal, n=${n}`}>
      <div className="absolute inset-y-[-2px] left-1/2 w-px bg-ink-4" />
      <div
        className={cx("absolute inset-y-0 rounded-sm", x >= 0 ? "bg-ok/70" : "bg-warn/60", n < 8 && "opacity-45")}
        style={x >= 0 ? { left: "50%", width: `${x * 50}%` } : { right: "50%", width: `${-x * 50}%` }}
      />
    </div>
  );
}

function LiftChart({ title, rows, linkTags }: { title: string; rows: Lift[]; linkTags?: boolean }) {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="mb-2 px-1 text-xs font-medium text-ink-2">{title}</h3>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.key} className="grid grid-cols-[11rem_minmax(0,1fr)_6.5rem] items-center gap-3 text-xs">
            {linkTags ? (
              <Link href={`/publications?tag=${r.key}`} className="truncate text-ink-2 hover:underline">
                {trait(r.key)}
              </Link>
            ) : (
              <span className="truncate text-ink-2">{trait(r.key)}</span>
            )}
            <Diverging lift={r.median_lift} n={r.n} />
            <span className={cx("text-right tabular", r.n < 8 ? "text-ink-4" : "text-ink-3")}>
              <span className={cx("font-medium", r.n < 8 ? "text-ink-3" : "text-ink")}>{r.median_lift}×</span> n={r.n}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
