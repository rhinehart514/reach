import type { Tx } from "./db";

/**
 * Distribution intelligence computed from measured outcomes only.
 * Every number carries its sample size; nothing is reported below a minimum n.
 * Effects are expressed relative to each channel's own median ("lift"), so a
 * 2k-follower account and a 200k-follower account are comparable.
 */

export const MIN_N = 3;
export const SETTLED_HOURS = 24;

export function engagements(m: Record<string, unknown> | null | undefined): number {
  if (!m) return 0;
  return ["likes", "reposts", "replies", "quotes"].reduce((s, k) => s + (Number(m[k]) || 0), 0);
}

export function metricValue(m: Record<string, unknown> | null | undefined, metric: string): number {
  if (metric === "engagements") return engagements(m);
  return Number(m?.[metric] ?? 0) || 0;
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function quantile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function round(x: number, d = 2) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

export interface OutcomeRow {
  id: string;
  brand_id: string;
  channel_id: string;
  platform: string;
  handle: string;
  body: string;
  tags: string[];
  link_url: string | null;
  intent: string | null;
  experiment_id: string | null;
  arm: string | null;
  published_at: Date;
  age_hours: number | null;
  metrics: Record<string, number> | null;
  clicks: number;
  conversions: number;
  value: number;
}

/** Published publications with their latest measurement, clicks and conversions. */
export async function outcomes(
  sql: Tx,
  f: { brand?: string | null; channel?: string | null; brands?: string[] | null; days?: number; ids?: string[] },
): Promise<OutcomeRow[]> {
  const days = f.days ?? 120;
  const rows = await sql<OutcomeRow[]>`
    select p.id, p.brand_id, p.channel_id, c.platform, c.handle, p.body, p.tags, p.link_url, p.intent,
           p.experiment_id, p.arm, p.published_at,
           m.age_hours::float as age_hours, m.metrics,
           (select count(*)::int from clicks k where k.publication_id = p.id) as clicks,
           (select count(*)::int from conversions v where v.publication_id = p.id) as conversions,
           (select coalesce(sum(value),0)::float from conversions v where v.publication_id = p.id) as value
    from publications p
    join channels c on c.id = p.channel_id
    left join lateral (
      select age_hours, metrics from measurements where publication_id = p.id order by taken_at desc limit 1
    ) m on true
    where p.state in ('published','verified')
      and p.published_at > now() - make_interval(days => ${days})
      ${f.brand ? sql`and p.brand_id = ${f.brand}` : sql``}
      ${f.brands ? sql`and p.brand_id = any(${f.brands})` : sql``}
      ${f.channel ? sql`and p.channel_id = ${f.channel}` : sql``}
      ${f.ids ? sql`and p.id = any(${f.ids})` : sql``}
    order by p.published_at asc`;
  return rows;
}

export function isQuestion(body: string) {
  return /\?\s*$|\?\s/.test(body);
}

function spearman(xs: number[], ys: number[]) {
  const rank = (a: number[]) => {
    const idx = a.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
    const r = new Array(a.length);
    idx.forEach(([, i], k) => (r[i] = k + 1));
    return r as number[];
  };
  const rx = rank(xs);
  const ry = rank(ys);
  const n = xs.length;
  const d2 = rx.reduce((s, v, i) => s + (v - ry[i]) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

export interface Lift {
  key: string;
  n: number;
  median_lift: number;
  share_of_recent: number;
}

/** Summarise performance for a set of outcome rows. */
export function analyse(rows: OutcomeRow[], metric = "engagements") {
  const settled = rows.filter((r) => r.metrics && (r.age_hours ?? 0) >= SETTLED_HOURS);
  const byChannel = new Map<string, OutcomeRow[]>();
  for (const r of settled) byChannel.set(r.channel_id, [...(byChannel.get(r.channel_id) ?? []), r]);

  const channelMedian = new Map<string, number>();
  const channels = [...byChannel.entries()].map(([id, rs]) => {
    const vals = rs.map((r) => metricValue(r.metrics, metric));
    const med = median(vals);
    channelMedian.set(id, med);
    const allForChannel = rows.filter((r) => r.channel_id === id);
    const fourWeeks = allForChannel.filter((r) => r.published_at.getTime() > Date.now() - 28 * 864e5).length;
    return {
      channel_id: id,
      platform: rs[0].platform,
      handle: rs[0].handle,
      n: rs.length,
      median: round(med, 1),
      p25: round(quantile(vals, 0.25), 1),
      p75: round(quantile(vals, 0.75), 1),
      posts_per_week: round(fourWeeks / 4, 1),
      last_published_at: allForChannel.at(-1)?.published_at ?? null,
    };
  });

  const lift = (r: OutcomeRow) => {
    const base = channelMedian.get(r.channel_id) ?? 0;
    return (metricValue(r.metrics, metric) + 1) / (base + 1);
  };
  const recent = rows.slice(-20);

  const group = (keyOf: (r: OutcomeRow) => string[]): Lift[] => {
    const m = new Map<string, number[]>();
    for (const r of settled) for (const k of keyOf(r)) m.set(k, [...(m.get(k) ?? []), lift(r)]);
    return [...m.entries()]
      .filter(([, v]) => v.length >= MIN_N)
      .map(([key, v]) => ({
        key,
        n: v.length,
        median_lift: round(median(v)),
        share_of_recent: round(recent.filter((r) => keyOf(r).includes(key)).length / Math.max(recent.length, 1)),
      }))
      .sort((a, b) => b.median_lift - a.median_lift);
  };

  const tags = group((r) => r.tags);
  const format = group((r) => [
    isQuestion(r.body) ? "ends_with_question" : "statement",
    r.link_url ? "has_link" : "no_link",
    r.body.length < 120 ? "short(<120)" : r.body.length < 240 ? "medium(120-240)" : "long(240+)",
  ]);
  const hours = group((r) => [`${String(Math.floor(r.published_at.getUTCHours() / 4) * 4).padStart(2, "0")}-${String(Math.floor(r.published_at.getUTCHours() / 4) * 4 + 4).padStart(2, "0")} UTC`]);

  // Fatigue: within each channel+tag, does relative performance fall with successive uses?
  const fatigue: { channel_id: string; tag: string; n: number; rho: number; first_half_lift: number; second_half_lift: number }[] = [];
  const seq = new Map<string, OutcomeRow[]>();
  for (const r of settled) for (const t of r.tags) seq.set(`${r.channel_id}|${t}`, [...(seq.get(`${r.channel_id}|${t}`) ?? []), r]);
  for (const [k, rs] of seq) {
    if (rs.length < 5) continue;
    const ls = rs.map(lift);
    const rho = spearman(
      ls.map((_, i) => i),
      ls,
    );
    const half = Math.floor(ls.length / 2);
    const a = median(ls.slice(0, half));
    const b = median(ls.slice(half));
    if (rho <= -0.5 && b < a * 0.8) {
      const [channel_id, tag] = k.split("|");
      fatigue.push({ channel_id, tag, n: rs.length, rho: round(rho), first_half_lift: round(a), second_half_lift: round(b) });
    }
  }

  const top = [...settled].sort((a, b) => lift(b) - lift(a));
  const brief = (r: OutcomeRow) => ({
    id: r.id,
    handle: r.handle,
    lift: round(lift(r)),
    [metric]: metricValue(r.metrics, metric),
    tags: r.tags,
    body: r.body.length > 140 ? r.body.slice(0, 137) + "…" : r.body,
  });

  return {
    metric,
    definition: metric === "engagements" ? "likes + reposts + replies + quotes, latest measurement ≥24h after publishing" : metric,
    settled: settled.length,
    unsettled: rows.length - settled.length,
    channels,
    tags,
    format,
    hours,
    fatigue,
    best: top.slice(0, 3).map(brief),
    worst: top.slice(-3).reverse().map(brief),
    clicks: rows.reduce((s, r) => s + r.clicks, 0),
    conversions: rows.reduce((s, r) => s + r.conversions, 0),
    conversion_value: round(rows.reduce((s, r) => s + r.value, 0)),
    channelMedian,
  };
}

/** Prediction track record: interval coverage and accuracy versus the naive channel-median forecast. */
export async function calibration(sql: Tx, f: { principal?: string; brand?: string | null; brands?: string[] | null }) {
  const rows = await sql<
    { principal_id: string; name: string; n: number; coverage: number; median_log_error: number; baseline_median_log_error: number }[]
  >`
    select pr.principal_id, pp.name, count(*)::int as n,
           avg(case when within then 1 else 0 end)::float as coverage,
           percentile_cont(0.5) within group (order by log_error)::float as median_log_error,
           percentile_cont(0.5) within group (order by baseline_log_error)::float as baseline_median_log_error
    from predictions pr
    join principals pp on pp.id = pr.principal_id
    join publications p on p.id = pr.publication_id
    where pr.resolved_at is not null
      ${f.principal ? sql`and pr.principal_id = ${f.principal}` : sql``}
      ${f.brand ? sql`and p.brand_id = ${f.brand}` : sql``}
      ${f.brands ? sql`and p.brand_id = any(${f.brands})` : sql``}
    group by pr.principal_id, pp.name
    order by n desc`;
  return rows.map((r) => ({
    ...r,
    coverage: round(r.coverage),
    median_log_error: round(r.median_log_error),
    baseline_median_log_error: round(r.baseline_median_log_error),
    skill: r.baseline_median_log_error > 0 ? round(1 - r.median_log_error / r.baseline_median_log_error) : null,
    reading:
      r.n < 5
        ? "too few resolved predictions to judge"
        : r.median_log_error < r.baseline_median_log_error
          ? "beats the naive channel-median forecast"
          : "does not beat the naive channel-median forecast",
  }));
}

/** Two-arm comparison: median lift per arm and a bootstrap interval on the ratio of medians. */
/**
 * Pass raw counts with the default +1 smoothing (zeros are common). Pass already-positive ratios,
 * such as lifts, with smoothing 0: adding 1 to a ratio near 1 roughly halves its log effect.
 */
export function compareArms(values: Record<string, number[]>, seed = 7, smoothing = 1) {
  const arms = Object.keys(values);
  const summary = arms.map((a) => ({ arm: a, n: values[a].length, median: round(median(values[a]), 1), mean: round(values[a].reduce((s, v) => s + v, 0) / Math.max(values[a].length, 1), 1) }));
  if (arms.length !== 2 || arms.some((a) => values[a].length < 2)) return { summary, comparison: null };
  let x = seed;
  const rand = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const [A, B] = arms;
  const ratios: number[] = [];
  for (let i = 0; i < 2000; i++) {
    const sa = values[A].map(() => values[A][Math.floor(rand() * values[A].length)]);
    const sb = values[B].map(() => values[B][Math.floor(rand() * values[B].length)]);
    ratios.push((median(sb) + smoothing) / (median(sa) + smoothing));
  }
  const lo = quantile(ratios, 0.05);
  const hi = quantile(ratios, 0.95);
  const point = (median(values[B]) + smoothing) / (median(values[A]) + smoothing);
  return {
    summary,
    comparison: {
      ratio: `${B} / ${A}`,
      point: round(point),
      interval_90: [round(lo), round(hi)],
      verdict: lo > 1 ? `${B} outperformed ${A}` : hi < 1 ? `${A} outperformed ${B}` : "inconclusive — the interval includes no difference",
    },
  };
}
