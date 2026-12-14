import { z } from "zod";
import { defineOp, type Ctx } from "../registry";
import { ReachError } from "../errors";
import { newId } from "../ids";
import { analyse, calibration, compareArms, metricValue, outcomes, round } from "../intel";
import { assertReadable, clip, getBrand } from "./shared";

// ───────────────────────────── Experiments ─────────────────────────────

export const experiment = defineOp({
  name: "experiment",
  summary:
    "Design and close experiments. create: hypothesis, the one variable that differs between arms, arms, metric, horizon, minimum publications per arm, and your prediction. analyze: arm statistics from measured outcomes (median lift and a bootstrap 90% interval). conclude: store the analysis with your interpretation and optionally propose a claim from it. abandon: stop with a reason.",
  input: z.object({
    action: z.enum(["create", "analyze", "conclude", "abandon"]),
    id: z.string().optional(),
    brand: z.string().optional(),
    title: z.string().max(200).optional(),
    hypothesis: z.string().max(1000).optional(),
    variable: z.string().max(300).optional().describe("The single thing that differs between arms; hold everything else constant"),
    arms: z.array(z.string().regex(/^[a-z0-9_-]{1,30}$/)).min(2).max(4).optional(),
    metric: z.string().default("engagements"),
    horizon_hours: z.number().int().min(1).max(720).default(24),
    min_per_arm: z.number().int().min(2).max(100).default(4),
    prediction: z.string().max(500).optional(),
    conclusion: z.string().max(2000).optional(),
    propose_claim: z.string().max(500).optional().describe("On conclude: statement to propose as a hypothesis citing this experiment"),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    if (i.action === "create") {
      if (!i.brand || !i.title || !i.hypothesis || !i.variable || !i.arms)
        throw new ReachError("INVALID_INPUT", "create needs brand, title, hypothesis, variable, arms.");
      ctx.require("experiment", i.brand);
      await getBrand(sql, i.brand);
      const id = newId("exp");
      ctx.brand = i.brand;
      ctx.subject = id;
      await sql`insert into experiments (id, brand_id, title, hypothesis, variable, arms, metric, horizon_hours, min_per_arm, prediction, created_by)
        values (${id}, ${i.brand}, ${i.title}, ${i.hypothesis}, ${i.variable}, ${i.arms}, ${i.metric}, ${i.horizon_hours}, ${i.min_per_arm}, ${i.prediction ?? null}, ${ctx.principal.id})`;
      return {
        id,
        next: `Draft publications with experiment {id:'${id}', arm}. Alternate arms across similar times and channels; change only "${i.variable}". Need ≥${i.min_per_arm} per arm measured at ${i.horizon_hours}h.`,
      };
    }
    if (!i.id) throw new ReachError("INVALID_INPUT", `${i.action} needs id.`);
    const [e] = await sql`select * from experiments where id = ${i.id} for update`;
    if (!e) throw new ReachError("NOT_FOUND", `No experiment '${i.id}'.`);
    ctx.brand = e.brand_id as string;
    ctx.subject = e.id as string;
    assertReadable(ctx, e.brand_id as string);
    const analysis = await analyzeExperiment(ctx, e as never);
    if (i.action === "analyze") return analysis;
    ctx.require("experiment", e.brand_id as string);
    if (e.status !== "running") throw new ReachError("INVALID_STATE", `Experiment is ${e.status}.`);
    if (i.action === "abandon") {
      await sql`update experiments set status = 'abandoned', conclusion = ${i.conclusion ?? "abandoned"}, concluded_at = now() where id = ${i.id}`;
      return { id: i.id, status: "abandoned" };
    }
    if (!i.conclusion) throw new ReachError("INVALID_INPUT", "conclude needs your interpretation in `conclusion`.");
    if (!analysis.ready)
      throw new ReachError("INSUFFICIENT_EVIDENCE", `Not enough measured publications: ${analysis.arms.map((a) => `${a.arm} ${a.n}/${e.min_per_arm}`).join(", ")}.`, [
        "Publish more in the short arms and wait for the horizon.",
        "Or abandon the experiment with a reason.",
      ]);
    await sql`update experiments set status = 'concluded', result = ${sql.json(analysis as never)}, conclusion = ${i.conclusion}, concluded_at = now() where id = ${i.id}`;
    let claim: string | null = null;
    if (i.propose_claim) {
      claim = newId("clm");
      const evidence = [{ type: "experiment", id: i.id, note: analysis.comparison?.verdict ?? "" }];
      await sql`insert into claims (id, brand_id, statement, status, evidence, created_by)
        values (${claim}, ${e.brand_id as string}, ${i.propose_claim}, 'hypothesis', ${sql.json(evidence as never)}, ${ctx.principal.id})`;
    }
    return { id: i.id, status: "concluded", analysis, claim };
  },
  describe: (i, o) => `Experiment ${i.action}${i.title ? ` "${i.title}"` : ""} ${(o as { id?: string }).id ?? ""}`.trim(),
});

async function analyzeExperiment(ctx: Ctx, e: { id: string; brand_id: string; arms: string[]; metric: string; horizon_hours: number; min_per_arm: number }) {
  const rows = await ctx.sql<{ id: string; arm: string; channel_id: string; metrics: Record<string, number> | null; age_hours: number | null; state: string }[]>`
    select p.id, p.arm, p.channel_id, p.state, m.metrics, m.age_hours::float as age_hours
    from publications p left join lateral (
      select metrics, age_hours from measurements where publication_id = p.id order by taken_at desc limit 1
    ) m on true where p.experiment_id = ${e.id}`;
  // Normalise by each channel's median so arms spread across channels stay comparable.
  const channelIds = [...new Set(rows.map((r) => r.channel_id))];
  const perf = analyse(await outcomes(ctx.sql, { brand: e.brand_id, days: 120 }), e.metric);
  const measured = rows.filter((r) => r.metrics && (r.age_hours ?? 0) >= e.horizon_hours);
  const values: Record<string, number[]> = Object.fromEntries(e.arms.map((a) => [a, []]));
  for (const r of measured) {
    const base = perf.channelMedian.get(r.channel_id) ?? 0;
    values[r.arm]?.push(round((metricValue(r.metrics, e.metric) + 1) / (base + 1), 3));
  }
  const cmp = compareArms(values, 7, 0);
  return {
    id: e.id,
    unit: "lift = (metric + 1) / (channel median + 1)",
    channels: channelIds.length,
    arms: e.arms.map((a) => ({
      arm: a,
      n: values[a].length,
      pending: rows.filter((r) => r.arm === a && !measured.includes(r) && !["cancelled", "removed", "failed"].includes(r.state)).length,
      median_lift: cmp.summary.find((s) => s.arm === a)?.median ?? null,
    })),
    comparison: cmp.comparison,
    ready: e.arms.every((a) => values[a].length >= e.min_per_arm),
    caution:
      "Organic reach is not randomised: timing, news and audience drift confound results. Treat a single experiment as evidence for a hypothesis, not proof.",
  };
}

// ───────────────────────────── Knowledge ─────────────────────────────

const evidenceItem = z.object({
  type: z.enum(["publication", "experiment", "external"]),
  id: z.string(),
  note: z.string().max(300).optional(),
});

export const claim = defineOp({
  name: "claim",
  summary:
    "Build the shared knowledge base. propose: an observation (something seen) or hypothesis (a testable belief) with evidence links. validate: promote to finding — needs 'validate' and real evidence (a concluded experiment, or ≥5 cited publications; portfolio-wide findings need evidence from ≥2 brands). refute or retire with a reason. Agents cannot silently turn speculation into truth.",
  input: z.object({
    action: z.enum(["propose", "validate", "refute", "retire", "add_evidence"]),
    id: z.string().optional(),
    brand: z.string().nullable().optional().describe("Omit or null for a portfolio-wide claim"),
    statement: z.string().min(10).max(500).optional(),
    status: z.enum(["observation", "hypothesis"]).optional(),
    evidence: z.array(evidenceItem).max(100).optional(),
    tags: z.array(z.string()).max(10).optional(),
    note: z.string().max(1000).optional(),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    if (i.action === "propose") {
      if (!i.statement) throw new ReachError("INVALID_INPUT", "propose needs statement.");
      const brand = i.brand ?? null;
      ctx.require("knowledge", brand);
      const evidence = i.evidence ?? [];
      await checkEvidence(ctx, evidence);
      const [similar] = await sql`select id, statement, status from claims where coalesce(brand_id,'') = ${brand ?? ""}
        and status not in ('retired','refuted') and similarity_key(statement) = similarity_key(${i.statement})`;
      if (similar)
        throw new ReachError("DUPLICATE", `An equivalent claim exists: ${similar.id} (${similar.status}).`, [
          `Add evidence to it with claim {action:'add_evidence', id:'${similar.id}'}.`,
        ]);
      const id = newId("clm");
      ctx.brand = brand;
      ctx.subject = id;
      await sql`insert into claims (id, brand_id, statement, status, evidence, tags, created_by)
        values (${id}, ${brand}, ${i.statement}, ${i.status ?? "observation"}, ${sql.json(evidence as never)}, ${i.tags ?? []}, ${ctx.principal.id})`;
      return { id, status: i.status ?? "observation" };
    }
    if (!i.id) throw new ReachError("INVALID_INPUT", `${i.action} needs id.`);
    const [c] = await sql`select * from claims where id = ${i.id} for update`;
    if (!c) throw new ReachError("NOT_FOUND", `No claim '${i.id}'.`);
    ctx.brand = (c.brand_id as string) ?? null;
    ctx.subject = i.id;
    const evidence = [...(c.evidence as z.infer<typeof evidenceItem>[]), ...(i.evidence ?? [])];
    if (i.action === "add_evidence") {
      ctx.require("knowledge", ctx.brand);
      await checkEvidence(ctx, i.evidence ?? []);
      await sql`update claims set evidence = ${sql.json(evidence as never)}, updated_at = now() where id = ${i.id}`;
      return { id: i.id, evidence_n: evidence.length };
    }
    ctx.require(i.action === "retire" ? "knowledge" : "validate", ctx.brand);
    if (!i.note) throw new ReachError("INVALID_INPUT", `${i.action} needs a note explaining why.`);
    if (i.action === "validate") {
      const strength = await evidenceStrength(ctx, evidence);
      const needBrands = c.brand_id ? 1 : 2;
      const sufficient = (strength.concluded_experiments >= 1 || strength.publications >= 5) && strength.brands >= needBrands && !strength.simulated_only;
      if (!sufficient)
        throw new ReachError(
          "INSUFFICIENT_EVIDENCE",
          `A finding needs a concluded experiment or ≥5 real publications${needBrands > 1 ? " across ≥2 brands" : ""}. Has: ${JSON.stringify(strength)}.`,
          ["Design an experiment to test it (experiment {action:'create'}).", "Or add evidence with claim {action:'add_evidence'}."],
          strength,
        );
    }
    const status = i.action === "validate" ? "finding" : i.action === "refute" ? "refuted" : "retired";
    await sql`update claims set status = ${status}, evidence = ${sql.json(evidence as never)}, reviewed_by = ${ctx.principal.id},
      reviewed_at = now(), review_note = ${i.note}, updated_at = now() where id = ${i.id}`;
    return { id: i.id, status };
  },
  describe: (i, o) => `Claim ${i.action} ${(o as { id: string }).id}${i.statement ? `: ${clip(i.statement, 80)}` : ""}`,
});

async function checkEvidence(ctx: Ctx, evidence: z.infer<typeof evidenceItem>[]) {
  for (const ev of evidence) {
    if (ev.type === "external") continue;
    const table = ev.type === "publication" ? "publications" : "experiments";
    const [row] = await ctx.sql`select brand_id from ${ctx.sql(table)} where id = ${ev.id}`;
    if (!row) throw new ReachError("NOT_FOUND", `Evidence ${ev.type} '${ev.id}' does not exist.`, ["Cite real ids from `search`."]);
    assertReadable(ctx, row.brand_id as string);
  }
}

async function evidenceStrength(ctx: Ctx, evidence: z.infer<typeof evidenceItem>[]) {
  const pubs = evidence.filter((e) => e.type === "publication").map((e) => e.id);
  const exps = evidence.filter((e) => e.type === "experiment").map((e) => e.id);
  const p = await ctx.sql`select p.brand_id, c.platform from publications p join channels c on c.id = p.channel_id
    where p.id = any(${pubs}) and p.state in ('published','verified')`;
  const e = await ctx.sql`select x.brand_id, x.status,
      (select bool_and(c.platform = 'sandbox') from publications p join channels c on c.id = p.channel_id where p.experiment_id = x.id) as sim
    from experiments x where x.id = any(${exps})`;
  const concluded = e.filter((x) => x.status === "concluded");
  const real = [...p.filter((x) => x.platform !== "sandbox"), ...concluded.filter((x) => !x.sim)];
  const all = [...p, ...concluded];
  return {
    publications: p.length,
    concluded_experiments: concluded.length,
    brands: new Set(all.map((x) => x.brand_id)).size,
    simulated_only: all.length > 0 && real.length === 0 && process.env.REACH_ALLOW_SIMULATED_EVIDENCE !== "1",
  };
}

// ───────────────────────────── Intelligence ─────────────────────────────

export const performance = defineOp({
  name: "performance",
  summary:
    "Evidence from measured outcomes for a brand or channel: per-channel baselines (median, IQR, cadence), lift by tag / format / posting hour (n ≥ 3, relative to each channel's own median), fatigue signals, best and worst publications, clicks and conversions, and prediction calibration. Simulated (sandbox) channels are reported separately.",
  readOnly: true,
  input: z.object({
    brand: z.string().optional(),
    channel: z.string().optional(),
    days: z.number().int().min(7).max(365).default(90),
    metric: z.string().default("engagements"),
  }),
  async run(ctx, i) {
    if (i.brand) assertReadable(ctx, i.brand);
    const rows = await outcomes(ctx.sql, { brand: i.brand, channel: i.channel, brands: ctx.readableBrands(), days: i.days });
    const real = rows.filter((r) => r.platform !== "sandbox");
    const sim = rows.filter((r) => r.platform === "sandbox");
    const pick = (a: ReturnType<typeof analyse>) => {
      const { channelMedian: _omit, ...rest } = a;
      return rest;
    };
    return {
      scope: { brand: i.brand ?? "portfolio", channel: i.channel ?? null, days: i.days },
      real: real.length ? pick(analyse(real, i.metric)) : null,
      simulated: sim.length ? pick(analyse(sim, i.metric)) : null,
      calibration: await calibration(ctx.sql, { brand: i.brand, brands: ctx.readableBrands() }),
    };
  },
});

export interface Opportunity {
  kind: string;
  simulated?: boolean;
  priority: "high" | "medium" | "low";
  brand: string | null;
  subject: string | null;
  title: string;
  evidence: string;
  action: string;
}

export async function opportunitiesFor(ctx: Ctx, f: { brand: string | null }): Promise<Opportunity[]> {
  const { sql } = ctx;
  const readable = ctx.readableBrands();
  const scope = f.brand ? [f.brand] : readable;
  const out: Opportunity[] = [];
  const inScope = (b: string) => !scope || scope.includes(b);

  const waiting = await sql<{ id: string; brand_id: string; body: string; updated_at: Date; handle: string }[]>`
    select p.id, p.brand_id, p.body, p.updated_at, c.handle from publications p join channels c on c.id = p.channel_id
    where p.state = 'pending_approval' order by p.updated_at limit 50`;
  for (const w of waiting.filter((w) => inScope(w.brand_id)))
    out.push({
      kind: "approval",
      priority: "high",
      brand: w.brand_id,
      subject: w.id,
      title: `Awaiting approval: ${clip(w.body, 70)}`,
      evidence: `${w.handle}, waiting since ${w.updated_at.toISOString()}`,
      action: `transition {id:'${w.id}', action:'approve'|'reject'}`,
    });

  const failed = await sql<{ id: string; brand_id: string; last_error: { message?: string } | null; handle: string }[]>`
    select p.id, p.brand_id, p.last_error, c.handle from publications p join channels c on c.id = p.channel_id where p.state = 'failed' limit 50`;
  for (const x of failed.filter((x) => inScope(x.brand_id)))
    out.push({
      kind: "failure",
      priority: "high",
      brand: x.brand_id,
      subject: x.id,
      title: `Publish failed on ${x.handle}`,
      evidence: x.last_error?.message ?? "unknown error",
      action: `get {id:'${x.id}'} then transition {action:'retry'} or 'cancel'`,
    });

  const channels = await sql<{ id: string; brand_id: string; platform: string; handle: string; status: string; health: { error?: string }; settings: { cadence_per_week?: number } }[]>`
    select id, brand_id, platform, handle, status, health, settings from channels`;
  for (const c of channels.filter((c) => inScope(c.brand_id) && (c.status === "degraded" || c.status === "disconnected")))
    out.push({
      kind: "connection",
      priority: "high",
      brand: c.brand_id,
      subject: c.id,
      title: `${c.platform}:${c.handle} is ${c.status}`,
      evidence: c.health.error ?? "",
      action: `update_channel {channel:'${c.id}', action:'reconnect'} (human)`,
    });

  const rows = await outcomes(sql, { brands: scope, days: 90 });
  const upcoming = await sql<{ channel_id: string; n: number }[]>`
    select channel_id, count(*)::int as n from publications where state in ('scheduled','pending_approval') group by channel_id`;
  for (const c of channels.filter((c) => inScope(c.brand_id) && c.status === "active")) {
    const target = c.settings.cadence_per_week;
    const mine = rows.filter((r) => r.channel_id === c.id);
    const last7 = mine.filter((r) => r.published_at.getTime() > Date.now() - 7 * 864e5).length;
    const queued = upcoming.find((u) => u.channel_id === c.id)?.n ?? 0;
    if (target && last7 + queued < target * 0.6)
      out.push({
        kind: "cadence",
        priority: "medium",
        brand: c.brand_id,
        subject: c.id,
        title: `${c.handle} is under its cadence target`,
        evidence: `${last7} published in 7 days + ${queued} queued vs target ${target}/week`,
        action: `draft for channel ${c.id}`,
      });
  }

  const byBrand = new Map<string, typeof rows>();
  for (const r of rows) byBrand.set(r.brand_id, [...(byBrand.get(r.brand_id) ?? []), r]);
  for (const [brand, rs] of byBrand) {
    const sim = rs.every((r) => r.platform === "sandbox");
    const a = analyse(rs);
    for (const t of a.tags.filter((t) => t.median_lift >= 1.3 && t.share_of_recent < 0.15 && t.n >= 3).slice(0, 2))
      out.push({
        kind: "underused",
        priority: "medium",
        brand,
        subject: null,
        simulated: sim,
        title: `"${t.key}" outperforms but is rarely used`,
        evidence: `median lift ${t.median_lift}× over n=${t.n}; ${Math.round(t.share_of_recent * 100)}% of the last 20 posts`,
        action: `draft more "${t.key}" content, or test it with an experiment`,
      });
    for (const fz of a.fatigue.slice(0, 2))
      out.push({
        kind: "fatigue",
        priority: "medium",
        brand,
        subject: fz.channel_id,
        simulated: sim,
        title: `"${fz.tag}" is wearing out`,
        evidence: `lift fell ${fz.first_half_lift}× → ${fz.second_half_lift}× across ${fz.n} uses (rho ${fz.rho})`,
        action: `rest "${fz.tag}" or change its angle; consider claim {action:'propose', status:'observation'}`,
      });
  }

  const exps = await sql<{ id: string; brand_id: string; title: string; arms: string[]; min_per_arm: number; horizon_hours: number }[]>`
    select id, brand_id, title, arms, min_per_arm, horizon_hours from experiments where status = 'running'`;
  for (const e of exps.filter((e) => inScope(e.brand_id))) {
    const counts = await sql<{ arm: string; n: number }[]>`
      select p.arm, count(*)::int as n from publications p
      where p.experiment_id = ${e.id} and exists (select 1 from measurements m where m.publication_id = p.id and m.age_hours >= ${e.horizon_hours})
      group by p.arm`;
    const n = (a: string) => counts.find((c) => c.arm === a)?.n ?? 0;
    const ready = e.arms.every((a) => n(a) >= e.min_per_arm);
    out.push({
      kind: ready ? "experiment_ready" : "experiment_running",
      priority: ready ? "high" : "low",
      brand: e.brand_id,
      subject: e.id,
      title: ready ? `Ready to conclude: ${e.title}` : `Running: ${e.title}`,
      evidence: e.arms.map((a) => `${a} ${n(a)}/${e.min_per_arm}`).join(", "),
      action: ready ? `experiment {action:'analyze', id:'${e.id}'} then conclude` : "publish more in the short arms",
    });
  }

  const hyps = await sql<{ id: string; brand_id: string | null; statement: string }[]>`
    select id, brand_id, statement from claims c where status = 'hypothesis'
      and not exists (select 1 from experiments x where x.status = 'running' and x.hypothesis = c.statement) limit 20`;
  for (const h of hyps.filter((h) => !h.brand_id || inScope(h.brand_id)).slice(0, 3))
    out.push({
      kind: "untested_hypothesis",
      priority: "low",
      brand: h.brand_id,
      subject: h.id,
      title: `Untested: ${clip(h.statement, 80)}`,
      evidence: "hypothesis without a running experiment",
      action: "experiment {action:'create', hypothesis: ...}",
    });

  const rank = { high: 0, medium: 1, low: 2 };
  return out.filter((o) => !f.brand || o.brand === f.brand || o.brand === null).sort((a, b) => rank[a.priority] - rank[b.priority]);
}

export const opportunities = defineOp({
  name: "opportunities",
  summary:
    "What deserves attention now, derived from evidence: approvals waiting, failed publishes, unhealthy connections, channels under cadence, high-lift topics that are underused, fatigue, experiments ready to conclude, untested hypotheses. Each item names the operation to act on it.",
  readOnly: true,
  input: z.object({ brand: z.string().optional() }),
  async run(ctx, i) {
    if (i.brand) assertReadable(ctx, i.brand);
    return opportunitiesFor(ctx, { brand: i.brand ?? null });
  },
});

// ───────────────────────────── Attribution ─────────────────────────────

export const recordConversion = defineOp({
  name: "record_conversion",
  summary:
    "Attribute a commercial outcome (signup, purchase, demo…) to a publication. Pass the publication id from utm_content or the tracked link. external_ref makes it idempotent (same ref = same conversion).",
  input: z.object({
    brand: z.string(),
    kind: z.string().max(40),
    value: z.number().min(0).default(0),
    external_ref: z.string().max(200),
    publication: z.string().optional(),
    link_code: z.string().optional(),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    ctx.require("draft", i.brand);
    ctx.brand = i.brand;
    let pub = i.publication ?? null;
    if (!pub && i.link_code) {
      const [p] = await sql`select id from publications where link_code = ${i.link_code}`;
      pub = (p?.id as string) ?? null;
    }
    if (pub) {
      const [p] = await sql`select brand_id from publications where id = ${pub}`;
      if (!p || p.brand_id !== i.brand) throw new ReachError("NOT_FOUND", `Publication ${pub} not found on ${i.brand}.`);
    }
    ctx.subject = pub;
    const [row] = await sql`insert into conversions (brand_id, publication_id, kind, value, external_ref) values (${i.brand}, ${pub}, ${i.kind}, ${i.value}, ${i.external_ref})
      on conflict (brand_id, external_ref) do nothing returning id`;
    return { recorded: Boolean(row), publication: pub, duplicate: !row };
  },
  describe: (i) => `Conversion ${i.kind} (${i.value}) ref ${i.external_ref}`,
});
