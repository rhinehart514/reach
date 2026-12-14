import Link from "next/link";
import { read } from "@/lib/reach";
import { Empty, Mono, PageHeader, PlatformMark, StateChip, Tag, cx } from "@/components/ui";
import { PostPreview } from "@/components/signature/post-preview";
import { OpButton } from "@/components/patterns/op-button";
import { clock, num, rel, stamp } from "@/lib/format";
import { LiftPill } from "@/components/signature/approval-queue";

type Row = { id: string; brand: string; channel: string; state: string; at: string; body: string; tags: string[]; experiment?: string; engagements?: number; lift?: number; settled?: boolean };

const FILTERS: { key: string; label: string; states?: string[] }[] = [
  { key: "all", label: "All" },
  { key: "pending_approval", label: "Needs approval", states: ["pending_approval"] },
  { key: "scheduled", label: "Scheduled", states: ["scheduled", "publishing"] },
  { key: "live", label: "Live", states: ["published", "verified"] },
  { key: "failed", label: "Failed", states: ["failed"] },
  { key: "draft", label: "Drafts", states: ["draft"] },
];

export default async function Publications({ searchParams }: PageProps<"/publications">) {
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const brand = s("b");
  const filter = FILTERS.find((f) => f.key === s("state")) ?? FILTERS[0];
  const q = s("q");
  const tag = s("tag");
  const sort = (s("sort") as "recent" | "engagements" | undefined) ?? "recent";
  const offset = Number(s("offset") ?? 0);
  const id = s("id");
  const limit = 60;
  const res = await read<{ results: Row[]; next_offset: number | null }>("search", {
    kind: "publications",
    limit,
    offset,
    sort,
    ...(brand ? { brand } : {}),
    ...(filter.states ? { state: filter.states } : {}),
    ...(q ? { text: q } : {}),
    ...(tag ? { tag } : {}),
  });
  const [detail, orient] = await Promise.all([id ? read("get", { id }).catch(() => null) : null, read("orient", {})]);
  const brandName: Record<string, string> = Object.fromEntries(orient.brands.map((b: { id: string; name: string }) => [b.id, b.name]));
  const showBrand = !brand && !detail;
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { b: brand, state: filter.key === "all" ? undefined : filter.key, q, tag, sort: sort === "recent" ? undefined : sort, id, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/publications${p.size ? `?${p}` : ""}`;
  };

  return (
    <div className="flex h-dvh flex-col">
      <PageHeader title="Publications" meta={brand ? `Filtered to ${brand}` : "Every brand"} />
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-6 py-2">
        <div className="flex gap-0.5 rounded-md bg-sunken p-0.5">
          {FILTERS.map((f) => (
            <Link key={f.key} href={href({ state: f.key === "all" ? undefined : f.key, offset: undefined, id: undefined })} className={cx("rounded px-2.5 py-1 text-xs", f.key === filter.key ? "bg-surface font-medium shadow-sm" : "text-ink-2 hover:text-ink")}>
              {f.label}
            </Link>
          ))}
        </div>
        <form action="/publications" className="ml-auto flex items-center gap-2">
          {brand && <input type="hidden" name="b" value={brand} />}
          {filter.key !== "all" && <input type="hidden" name="state" value={filter.key} />}
          <input name="q" defaultValue={q} placeholder="Search text, intent, tags" className="h-7 w-64 rounded-md border border-line-strong bg-surface px-2.5 text-xs outline-none focus:border-accent" />
          <select name="sort" defaultValue={sort} className="h-7 rounded-md border border-line-strong bg-surface px-2 text-xs">
            <option value="recent">Most recent</option>
            <option value="engagements">Most engagement</option>
          </select>
          {tag && (
            <Link href={href({ tag: undefined })}>
              <Tag tone="accent">#{tag} ×</Tag>
            </Link>
          )}
        </form>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className={cx("min-w-0 flex-1 overflow-y-auto", detail && "max-lg:hidden")}>
          {res.results.length ? (
            <table className="w-full table-fixed text-left">
              <thead className="sticky top-0 z-10 bg-canvas text-2xs font-semibold tracking-wide text-ink-3 uppercase">
                <tr className="border-b border-line">
                  <th className="w-32 py-2 pl-6 font-semibold">When</th>
                  {showBrand && <th className="w-36 font-semibold">Brand</th>}
                  <th className="w-36 font-semibold">Channel</th>
                  <th className="font-semibold">Content</th>
                  <th className="w-28 pr-3 text-right font-semibold" title="Engagements against the channel's median; shown once a post is 24h old">vs normal</th>
                  <th className="w-32 pr-6 font-semibold">State</th>
                </tr>
              </thead>
              <tbody>
                {res.results.map((r) => (
                  <tr key={r.id} className={cx("border-b border-line", r.id === id ? "bg-accent-soft/60" : "bg-surface hover:bg-canvas")}>
                    <td className="py-0 pl-6 text-xs text-ink-3 tabular">
                      <Link href={href({ id: r.id })} className="block py-2.5">
                        {stamp(r.at)}
                      </Link>
                    </td>
                    {showBrand && <td className="truncate text-xs text-ink-2">{brandName[r.brand] ?? r.brand}</td>}
                    <td className="text-xs">
                      <Link href={href({ id: r.id })} className="flex items-center gap-1.5 py-2.5">
                        {r.channel.split(":")[0] !== "sandbox" && <PlatformMark platform={r.channel.split(":")[0]} />}
                        <span className="truncate text-ink-2">{r.channel.split(":")[1]}</span>
                      </Link>
                    </td>
                    <td className="min-w-0">
                      <Link href={href({ id: r.id })} className="block truncate py-2.5">
                        {r.body}
                        {r.tags.map((t) => (
                          <span key={t} className="ml-2 text-2xs text-ink-3">
                            #{t}
                          </span>
                        ))}
                      </Link>
                    </td>
                    <td className="pr-3 text-right text-xs tabular">
                      {r.lift !== undefined ? (
                        <LiftPill lift={r.lift} />
                      ) : r.engagements !== undefined ? (
                        <span className="text-ink-3" title="Under 24h old: too early to compare">{num(r.engagements)} so far</span>
                      ) : (
                        <span className="text-ink-4">—</span>
                      )}
                    </td>
                    <td className="pr-6">
                      <StateChip state={r.state} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-6">
              <Empty title={q ? `Nothing matches "${q}".` : "No publications here yet."} hint="Change the filter, or start one from New publication." />
            </div>
          )}
          <div className="flex items-center justify-between px-6 py-3 text-xs text-ink-3">
            <span className="tabular">
              {offset + 1}–{offset + res.results.length}
            </span>
            <div className="flex gap-3">
              {offset > 0 && <Link href={href({ offset: String(Math.max(0, offset - limit)) })}>← Newer</Link>}
              {res.next_offset !== null && <Link href={href({ offset: String(res.next_offset) })}>Older →</Link>}
            </div>
          </div>
        </div>
        {detail && <Detail pub={detail} brandName={brandName[detail.brand_id] ?? detail.brand_id} close={href({ id: undefined })} />}
      </div>
    </div>
  );
}

function Detail({ pub, brandName, close }: { pub: any; brandName: string; close: string }) {
  const pred = pub.predictions[0];
  const median: number | null = pub.evidence?.channel_median ?? null;
  const actual: number | undefined = pub.latest_metrics?.engagements;
  return (
    <aside className="w-[30rem] shrink-0 overflow-y-auto border-l border-line bg-surface max-lg:w-full">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface px-5 py-3">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <StateChip state={pub.state} />
          <span className="truncate font-medium text-ink-2">{brandName}</span>
          <span className="truncate text-ink-3">@{pub.channel.handle}</span>
          {pub.channel.simulated && <Tag tone="sim">simulated</Tag>}
        </div>
        <Link href={close} className="text-xs text-ink-3 hover:text-ink" aria-label="Close">
          Close
        </Link>
      </div>
      <div className="space-y-6 p-5">
        {(actual !== undefined || pred) && <Headline pub={pub} pred={pred} median={median} actual={actual} />}

        <div>
          <PostPreview platform={pub.channel.platform} handle={pub.channel.handle} text={pub.outbound_text} linkUrl={pub.link_url} compact />
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
            {pub.tags.map((t: string) => (
              <Link key={t} href={`/publications?tag=${t}`}>
                <Tag>#{t}</Tag>
              </Link>
            ))}
            {pub.external?.url && (
              <a href={pub.external.url.startsWith("http") ? pub.external.url : undefined} className="ml-auto truncate text-accent" target="_blank" rel="noreferrer">
                {pub.external.url.startsWith("http") ? "View on platform" : pub.external.url}
              </a>
            )}
          </div>
          {pub.issues.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {pub.issues.map((i: { level: string; message: string }, k: number) => (
                <li key={k} className={cx("text-xs", i.level === "error" ? "text-bad" : "text-warn")}>
                  {i.message}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-start gap-2">
          {pub.state === "pending_approval" && (
            <>
              <OpButton op="transition" input={{ id: pub.id, action: "approve", revision: pub.revision }} variant="primary" success="Approved">
                Approve
              </OpButton>
              <OpButton op="transition" input={{ id: pub.id, action: "reject", reason: "Sent back from detail" }}>Send back</OpButton>
            </>
          )}
          {pub.state === "scheduled" && (
            <OpButton op="transition" input={{ id: pub.id, action: "recall" }} success="Recalled to approval">
              Recall to approval
            </OpButton>
          )}
          {pub.state === "draft" && (
            <OpButton op="transition" input={{ id: pub.id, action: "submit" }} variant="primary" success="Submitted">
              Submit
            </OpButton>
          )}
          {pub.state === "failed" && (
            <OpButton op="transition" input={{ id: pub.id, action: "retry" }} variant="primary" success="Queued">
              Retry
            </OpButton>
          )}
          {["draft", "pending_approval", "scheduled", "failed"].includes(pub.state) && (
            <OpButton op="transition" input={{ id: pub.id, action: "cancel" }} variant="ghost" success="Cancelled">
              Cancel
            </OpButton>
          )}
          {["published", "verified"].includes(pub.state) && (
            <details className="ml-auto text-xs">
              <summary className="cursor-pointer list-none rounded-md px-2 py-1 text-ink-3 hover:bg-sunken hover:text-ink">More</summary>
              <div className="mt-2">
                <OpButton op="transition" input={{ id: pub.id, action: "remove" }} variant="danger" confirm="Delete this post from the platform? The record stays here." success="Removed from platform">
                  Delete from platform
                </OpButton>
              </div>
            </details>
          )}
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <p className="text-ink-3">Why</p>
            <p className="mt-0.5 leading-relaxed text-ink-2">{pub.intent ?? "No reason given."}</p>
          </div>
          {pub.evidence?.basis?.length > 0 && (
            <div>
              <p className="text-ink-3">Relies on</p>
              {pub.evidence.basis.map((b: { id: string; status: string; statement: string }) => (
                <p key={b.id} className="mt-0.5 text-ink-2">
                  <Tag tone={b.status === "finding" ? "ok" : "warn"}>{b.status}</Tag> {b.statement}
                </p>
              ))}
            </div>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label="Scheduled">{pub.scheduled_for ? stamp(pub.scheduled_for) : "—"}</Field>
            <Field label="Published">{pub.published_at ? stamp(pub.published_at) : "—"}</Field>
            <Field label="Attempts">{pub.attempts}</Field>
            {pub.experiment && (
              <Field label="Experiment">
                <Link className="text-accent hover:underline" href={`/learning?exp=${pub.experiment.id}`}>
                  arm {pub.experiment.arm}
                </Link>
              </Field>
            )}
            {pub.siblings.length > 0 && <Field label="Also on">{pub.siblings.map((s: { id: string; state: string }) => s.state).join(", ")}</Field>}
          </dl>
        </div>

        {pub.cited_by.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold text-ink-2">Cited as evidence</h3>
            {pub.cited_by.map((c: { id: string; status: string; statement: string }) => (
              <p key={c.id} className="text-xs text-ink-2">
                <Tag tone={c.status === "finding" ? "ok" : "neutral"}>{c.status}</Tag> {c.statement}
              </p>
            ))}
          </section>
        )}

        <section>
          <h3 className="mb-2 text-xs font-semibold text-ink-2">Trace</h3>
          <ol className="relative space-y-2.5 border-l border-line pl-4">
            {pub.trace.map((e: any, i: number) => (
              <li key={i} className="text-xs">
                <span className={cx("absolute -left-[3.5px] mt-1.5 size-1.5 rounded-full", e.outcome === "ok" ? (e.source === "measurement" ? "bg-ink-4" : "bg-ok") : e.outcome === "denied" || e.outcome === "miss" ? "bg-warn" : "bg-bad")} />
                <p className={e.source === "measurement" ? "text-ink-3" : "text-ink-2"}>{e.what}</p>
                <p className="text-2xs text-ink-3">
                  {e.by} · {stamp(e.at)} {e.error_code && <Mono>{e.error_code}</Mono>}
                </p>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-2xs text-ink-4">
            <Mono>{pub.id}</Mono>
          </p>
        </section>
      </div>
    </aside>
  );
}

/** The answer to "did it work?": actual against its own forecast and the channel's normal, then the curve. */
function Headline({ pub, pred, median, actual }: { pub: any; pred: any; median: number | null; actual?: number }) {
  const series: { age_hours: number; metrics: Record<string, number> }[] = pub.measurements;
  const eng = (m: Record<string, number>) => (m.likes ?? 0) + (m.reposts ?? 0) + (m.replies ?? 0) + (m.quotes ?? 0);
  const W = 400;
  const H = 72;
  const maxX = Math.max(pred?.horizon_hours ?? 24, ...series.map((s) => s.age_hours), 1);
  const maxY = Math.max(1, pred?.high ?? 0, median ?? 0, ...series.map((s) => eng(s.metrics))) * 1.1;
  const x = (h: number) => (Math.log1p(h) / Math.log1p(maxX)) * W;
  const y = (v: number) => H - (v / maxY) * H;
  const path = series.map((s, i) => `${i ? "L" : "M"}${x(s.age_hours).toFixed(1)},${y(eng(s.metrics)).toFixed(1)}`).join(" ");
  const resolved = pred?.resolved_at;
  return (
    <section className="rounded-lg border border-line p-4">
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular">{actual !== undefined ? num(actual) : "—"}</span>
        <span className="text-xs text-ink-3">engagements{series.length ? ` at ${Math.round(series.at(-1)!.age_hours)}h` : " so far"}</span>
        {resolved && (
          <span className={cx("ml-auto rounded px-1.5 py-0.5 text-2xs font-medium", pred.within ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn")}>
            {pred.within ? "Inside forecast" : actual !== undefined && actual > pred.high ? "Beat forecast" : "Missed forecast"}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-xs text-ink-3 tabular">
        {pred ? `Forecast ${num(pred.expected)} (${num(pred.low)} to ${num(pred.high)}) at ${pred.horizon_hours}h` : "No forecast was made"}
        {median !== null && ` · channel normal ${num(median)}`}
      </p>
      {(series.length > 0 || pred) && (
        <svg viewBox={`-8 0 ${W + 16} ${H + 14}`} className="mt-3 w-full" role="img" aria-label="Engagements over time against the forecast range">
          {pred && <rect x={x(pred.horizon_hours) - 5} width={10} y={y(pred.high)} height={Math.max(2, y(pred.low) - y(pred.high))} rx={2} className="fill-accent/20" />}
          {pred && <line x1={x(pred.horizon_hours) - 7} x2={x(pred.horizon_hours) + 7} y1={y(pred.expected)} y2={y(pred.expected)} className="stroke-accent" strokeWidth={2} />}
          {median !== null && <line x1={0} x2={W} y1={y(median)} y2={y(median)} className="stroke-ink-4" strokeDasharray="3 3" />}
          {path && <path d={path} fill="none" className="stroke-ink" strokeWidth={1.75} />}
          {series.map((s, i) => (
            <circle key={i} cx={x(s.age_hours)} cy={y(eng(s.metrics))} r={2.5} className="fill-ink" />
          ))}
          {[1, 6, 24, 72, 168].filter((h) => h <= maxX).map((h) => (
            <text key={h} x={x(h)} y={H + 12} textAnchor="middle" className="fill-ink-3 text-[9px]">
              {h < 24 ? `${h}h` : `${h / 24}d`}
            </text>
          ))}
        </svg>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-3">{label}</dt>
      <dd className="text-ink-2">{children}</dd>
    </div>
  );
}
