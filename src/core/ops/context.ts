import { z } from "zod";
import { defineOp, type Ctx } from "../registry";
import { ReachError } from "../errors";
import { newId } from "../ids";
import { PLATFORMS } from "../platforms/registry";
import { analyse, calibration, outcomes, engagements, round } from "../intel";
import { assertReadable, clip, getBrand, getPub, publicChannel, outboundText, contentIssues, getChannel, type BrandRow, type ChannelRow, type PubRow } from "./shared";
import { opportunitiesFor } from "./learn";

const brandFilter = (brands: string[] | null) => brands;

export const orient = defineOp({
  name: "orient",
  summary:
    "Start here. A compact briefing: who you are and what you may do, every brand and channel you can access, what needs attention, the latest handoffs from earlier agents, and suggested next operations.",
  readOnly: true,
  input: z.object({
    brand: z.string().optional().describe("Focus the briefing on one brand."),
  }),
  async run(ctx, input) {
    const { sql } = ctx;
    const readable = brandFilter(ctx.readableBrands());
    const brands = await sql<BrandRow[]>`
      select * from brands where true
      ${readable ? sql`and id = any(${readable})` : sql``}
      ${input.brand ? sql`and id = ${input.brand}` : sql``}
      order by name`;
    const ids = brands.map((b) => b.id);
    const channels = await sql<ChannelRow[]>`select * from channels where brand_id = any(${ids}) order by platform, handle`;
    const counts = await sql<{ brand_id: string; state: string; n: number }[]>`
      select brand_id, state, count(*)::int as n from publications
      where brand_id = any(${ids}) and (state not in ('published','verified','cancelled','removed') or published_at > now() - interval '7 days')
      group by brand_id, state`;
    const handoffs = await sql<{ id: string; brand_id: string | null; body: string; open_loops: string[]; created_by: string; created_at: Date }[]>`
      select id, brand_id, body, open_loops, created_by, created_at from notes
      where kind = 'handoff' and (brand_id is null or brand_id = any(${ids}))
      order by created_at desc limit 3`;
    const findings = await sql<{ id: string; brand_id: string | null; statement: string; sim: boolean }[]>`
      select id, brand_id, statement, exists (select 1 from jsonb_array_elements(claims.evidence) e join publications p on p.id = e->>'id' join channels c on c.id = p.channel_id where c.platform = 'sandbox') as sim from claims where status = 'finding' and (brand_id is null or brand_id = any(${ids}))
      order by updated_at desc limit ${input.brand ? 8 : 5}`;
    const attention = (await opportunitiesFor(ctx, { brand: input.brand ?? null })).filter((o) => o.priority !== "low").slice(0, 8);

    return {
      you: {
        id: ctx.principal.id,
        name: ctx.principal.name,
        kind: ctx.principal.kind,
        grants: ctx.principal.grants.map((g) => ({
          brand: g.brand_id ?? "*",
          capabilities: g.capabilities,
          autonomy: g.autonomy,
        })),
      },
      brands: brands.map((b) => {
        const c = counts.filter((x) => x.brand_id === b.id);
        const n = (s: string) => c.find((x) => x.state === s)?.n ?? 0;
        return {
          id: b.id,
          name: b.name,
          summary: clip(b.context.summary as string | undefined, 200),
          approval: b.policy.approval ?? "always",
          channels: channels
            .filter((ch) => ch.brand_id === b.id)
            .map((ch) => `${ch.id} ${ch.platform}:${ch.handle}${ch.status !== "active" ? ` [${ch.status}]` : ""}${ch.platform === "sandbox" ? " [simulated]" : ""}`),
          drafts: n("draft"),
          awaiting_approval: n("pending_approval"),
          scheduled: n("scheduled") + n("publishing"),
          failed: n("failed"),
          published_7d: n("published") + n("verified"),
        };
      }),
      attention,
      findings: findings.map((f) => `${f.id} [${f.brand_id ?? "portfolio"}]${f.sim ? " [simulated evidence only]" : ""} ${f.statement}`),
      recent_handoffs: handoffs.map((h) => ({
        id: h.id,
        brand: h.brand_id,
        by: h.created_by,
        at: h.created_at,
        body: clip(h.body, 400),
        open_loops: h.open_loops,
      })),
      next: [
        "get {id: <brand>} for full brand context, channels, policy and performance",
        "search {kind:'publications', brand, ...} to inspect history",
        "performance {brand} / opportunities {brand} for evidence-backed signals",
        "draft → predict → transition {action:'submit'} to publish; verify with get {id}",
        "note {kind:'handoff'} before you stop, so the next agent can resume",
      ],
    };
  },
});

export const get = defineOp({
  name: "get",
  summary:
    "Fetch any object by id with everything needed to act on it: a brand (context, policy, channels, performance, findings), a publication (content, preview, issues, timeline, metrics, predictions, experiment), an experiment, a claim, a channel or a note.",
  readOnly: true,
  input: z.object({
    id: z.string().describe("Brand id (slug) or prefixed id: pub_, exp_, clm_, chn_, nte_, agt_/usr_"),
  }),
  async run(ctx, { id }): Promise<Record<string, unknown>> {
    const { sql } = ctx;
    const prefix = id.split("_")[0];
    if (id.startsWith("pub_")) return publicationView(ctx, id);
    if (id.startsWith("exp_")) {
      const [e] = await sql`select * from experiments where id = ${id}`;
      if (!e) throw new ReachError("NOT_FOUND", `No experiment '${id}'.`);
      assertReadable(ctx, e.brand_id as string);
      const pubs = await sql`
        select p.id, p.arm, p.state, p.channel_id, left(p.body, 120) as body, m.metrics, m.age_hours::float as age_hours
        from publications p left join lateral (select metrics, age_hours from measurements where publication_id = p.id order by taken_at desc limit 1) m on true
        where p.experiment_id = ${id} order by p.arm, p.created_at`;
      return { kind: "experiment", ...e, publications: pubs.map((p) => ({ ...p, engagements: engagements(p.metrics as Record<string, number>) })) };
    }
    if (id.startsWith("clm_")) {
      const [c] = await sql`select id, brand_id, statement, status, evidence, tags, created_by, created_at, updated_at, reviewed_by, reviewed_at, review_note from claims where id = ${id}`;
      if (!c) throw new ReachError("NOT_FOUND", `No claim '${id}'.`);
      if (c.brand_id) assertReadable(ctx, c.brand_id as string);
      const history = await sql`select at, principal_id, op, summary from events where subject = ${id} order by at`;
      return { kind: "claim", ...c, history };
    }
    if (id.startsWith("chn_")) {
      const c = await getChannel(sql, id);
      assertReadable(ctx, c.brand_id);
      const spec = PLATFORMS[c.platform as keyof typeof PLATFORMS];
      return { kind: "channel", ...publicChannel(c), platform_facts: spec };
    }
    if (id.startsWith("nte_")) {
      const [n] = await sql`select * from notes where id = ${id}`;
      if (!n) throw new ReachError("NOT_FOUND", `No note '${id}'.`);
      if (n.brand_id) assertReadable(ctx, n.brand_id);
      return { kind: "note", ...n };
    }
    if (prefix === "agt" || prefix === "usr") {
      const [p] = await sql`select id, kind, name, model, created_at, disabled_at from principals where id = ${id}`;
      if (!p) throw new ReachError("NOT_FOUND", `No principal '${id}'.`);
      const grants = await sql`select id, brand_id, capabilities, autonomy, created_at from grants where principal_id = ${id} and revoked_at is null`;
      // Only activity and forecasts on brands the caller can read: a principal view must not leak other brands.
      const readable = ctx.readableBrands();
      const activity = await sql`select at, op, outcome, summary, subject from events where principal_id = ${id}
        ${readable ? sql`and (brand_id is null or brand_id = any(${readable}))` : sql``} order by at desc limit 15`;
      return { kind: "principal", ...p, grants, calibration: await calibration(sql, { principal: id, brands: readable }), recent_activity: activity };
    }
    // brand
    assertReadable(ctx, id);
    const b = await getBrand(sql, id);
    const channels = await sql<ChannelRow[]>`select * from channels where brand_id = ${id} order by platform`;
    const rows = await outcomes(sql, { brand: id, days: 90 });
    const perf = analyse(rows.filter((r) => r.platform !== "sandbox" || channels.every((c) => c.platform === "sandbox")));
    const claims = await sql<{ id: string; status: string; statement: string; brand_id: string | null; sim: boolean }[]>`
      select id, status, statement, brand_id, exists (select 1 from jsonb_array_elements(claims.evidence) e join publications p on p.id = e->>'id' join channels c on c.id = p.channel_id where c.platform = 'sandbox') as sim from claims where (brand_id = ${id} or brand_id is null) and status in ('finding','hypothesis','observation')
      order by case status when 'finding' then 0 when 'hypothesis' then 1 else 2 end, updated_at desc limit 20`;
    const decisions = await sql`select id, body, created_by, created_at from notes where brand_id = ${id} and kind = 'decision' order by created_at desc limit 8`;
    const experiments = await sql`select id, title, status, arms, metric from experiments where brand_id = ${id} and status = 'running'`;
    return {
      kind: "brand",
      id: b.id,
      name: b.name,
      context: b.context,
      context_version: b.context_version,
      policy: { approval: "always", ...b.policy },
      channels: channels.map(publicChannel),
      performance_90d: {
        settled: perf.settled,
        channels: perf.channels,
        top_tags: perf.tags.slice(0, 5),
        weak_tags: perf.tags.slice(-3),
        fatigue: perf.fatigue,
        conversions: perf.conversions,
      },
      knowledge: claims.map((c) => `${c.id} ${c.status}${c.brand_id ? "" : " (portfolio)"}${c.sim ? " [simulated evidence only]" : ""}: ${c.statement}`),
      running_experiments: experiments,
      recent_decisions: decisions,
    };
  },
});

export async function publicationView(ctx: Ctx, id: string) {
  const { sql } = ctx;
  const p = await getPub(sql, id);
  assertReadable(ctx, p.brand_id);
  const ch = await getChannel(sql, p.channel_id);
  const brand = await getBrand(sql, p.brand_id);
  const timeline = await sql`select id, at, principal_id as by, op, outcome, error_code, summary from events where subject = ${id} order by at`;
  const measurements = await sql`select taken_at, age_hours::float as age_hours, metrics, source from measurements where publication_id = ${id} order by taken_at`;
  const predictions = await sql`select id, principal_id as by, metric, horizon_hours, expected, low, high, rationale, baseline, created_at, resolved_at, actual, within, log_error from predictions where publication_id = ${id}`;
  const family = await sql`select id, channel_id, state from publications where family_id = ${p.family_id} and id <> ${id}`;
  const citedBy = await sql`select id, status, statement from claims where evidence @> ${sql.json([{ id }] as never)}`;
  const [clicks] = await sql`select count(*)::int as n from clicks where publication_id = ${id}`;
  const conv = await sql`select kind, value, at from conversions where publication_id = ${id} order by at`;
  const latest = measurements.at(-1);
  // Evidence a reviewer needs: how this channel normally does, and how this post's traits have done on it.
  const perf = analyse(await outcomes(sql, { channel: ch.id, days: 90 }));
  const median = perf.channelMedian.get(ch.id) ?? null;
  const q = /\?\s*$|\?\s/.test(p.body);
  const traits = [
    ...p.tags.map((t) => perf.tags.find((x) => x.key === t)).filter(Boolean),
    perf.format.find((x) => x.key === (q ? "ends_with_question" : "statement")),
    perf.format.find((x) => x.key === (p.link_url ? "has_link" : "no_link")),
  ].filter(Boolean) as { key: string; n: number; median_lift: number }[];
  const basis = p.basis?.length
    ? await sql`select id, status, statement, jsonb_array_length(evidence) as evidence_n from claims where id = any(${p.basis})`
    : [];
  // The full trace: recorded operations plus lifecycle facts the record itself proves, so history
  // is complete even for work that predates the ledger or happened inside the worker.
  const ops = new Set(timeline.map((e) => e.op));
  const trace = [
    ...timeline.map((e) => ({ at: e.at, by: e.by, what: e.summary, outcome: e.outcome, error_code: e.error_code, source: "ledger" })),
    ...(ops.has("draft") ? [] : [{ at: p.created_at, by: p.created_by, what: `Drafted for @${ch.handle}`, outcome: "ok", error_code: null, source: "record" }]),
    ...predictions.flatMap((r) => [
      ...(ops.has("predict") ? [] : [{ at: r.created_at ?? p.created_at, by: r.by, what: `Forecast ${Math.round(r.expected)} ${r.metric} at ${r.horizon_hours}h (${Math.round(r.low)} to ${Math.round(r.high)})`, outcome: "ok", error_code: null, source: "record" }]),
      ...(r.resolved_at ? [{ at: r.resolved_at, by: "sys_worker", what: `Forecast resolved: actual ${Math.round(r.actual)}, ${r.within ? "inside" : "outside"} the range`, outcome: r.within ? "ok" : "miss", error_code: null, source: "record" }] : []),
    ]),
    ...(p.published_at && !ops.has("publish") ? [{ at: p.published_at, by: "sys_worker", what: `Published${p.external_id ? ` as ${p.external_id}` : ""}`, outcome: "ok", error_code: null, source: "record" }] : []),
    ...measurements.map((m) => ({ at: m.taken_at, by: m.source === "simulated" ? "sandbox" : "sys_worker", what: `Measured at ${Math.round(m.age_hours)}h: ${engagements(m.metrics)} engagements`, outcome: "ok", error_code: null, source: "measurement" })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const cap = brand.policy.max_per_channel_per_day ?? null;
  const day = p.scheduled_for ?? new Date();
  const [{ n: sameDay }] = await sql<{ n: number }[]>`
    select count(*)::int as n from publications where channel_id = ${ch.id} and id <> ${p.id}
      and state in ('scheduled','publishing','published','verified')
      and date_trunc('day', coalesce(published_at, scheduled_for, now()) at time zone 'utc') = date_trunc('day', ${day}::timestamptz at time zone 'utc')`;
  const issues = contentIssues(brand, ch, p);
  const checks = [
    { label: "Platform limits", ok: !issues.some((x) => x.level === "error" && !x.message.includes("banned")), detail: issues.find((x) => x.level === "error" && !x.message.includes("banned"))?.message ?? null },
    { label: "Banned phrases", ok: !issues.some((x) => x.message.toLowerCase().includes("banned")), detail: issues.find((x) => x.message.toLowerCase().includes("banned"))?.message ?? null },
    { label: cap ? `Daily cap ${sameDay + 1}/${cap}` : "No daily cap", ok: !cap || sameDay < cap, detail: null },
    { label: "Channel connected", ok: ch.status === "active", detail: ch.status === "active" ? null : ch.status },
  ];
  return {
    kind: "publication",
    id: p.id,
    brand_id: p.brand_id,
    channel: { id: ch.id, platform: ch.platform, handle: ch.handle, status: ch.status, simulated: ch.platform === "sandbox" },
    family_id: p.family_id,
    siblings: family,
    state: p.state,
    revision: p.revision,
    body: p.body,
    outbound_text: outboundText(p, ch.platform),
    link_url: p.link_url,
    media: p.media,
    intent: p.intent,
    tags: p.tags,
    experiment: p.experiment_id ? { id: p.experiment_id, arm: p.arm } : null,
    issues,
    checks,
    evidence: {
      channel_median: median,
      channel_n: perf.channels[0]?.n ?? 0,
      traits: traits.map((t) => ({ key: t.key, lift: t.median_lift, n: t.n })),
      basis,
      constraints: brand.context.constraints ?? [],
    },
    scheduled_for: p.scheduled_for,
    published_at: p.published_at,
    external: p.external_id ? { id: p.external_id, url: p.external_url } : null,
    attempts: p.attempts,
    last_error: p.last_error,
    approved_by: p.approved_by,
    created_by: p.created_by,
    created_at: p.created_at,
    latest_metrics: latest ? { ...(latest.metrics as object), engagements: engagements(latest.metrics as Record<string, number>), clicks: clicks.n, age_hours: latest.age_hours } : null,
    measurements,
    predictions,
    conversions: conv,
    cited_by: citedBy,
    timeline,
    trace,
  };
}

const searchInput = z.object({
  kind: z.enum(["publications", "claims", "notes", "events", "assets"]).default("publications"),
  brand: z.string().optional(),
  channel: z.string().optional(),
  state: z.array(z.string()).optional().describe("Publication states, e.g. ['scheduled','pending_approval']"),
  status: z.array(z.string()).optional().describe("Claim statuses"),
  tag: z.string().optional(),
  text: z.string().optional().describe("Full-text query"),
  experiment: z.string().optional(),
  principal: z.string().optional().describe("Events/notes by this principal"),
  subject: z.string().optional().describe("Events about this object id"),
  since: z.string().optional().describe("ISO date"),
  until: z.string().optional(),
  sort: z.enum(["recent", "engagements", "scheduled"]).default("recent"),
  limit: z.number().int().min(1).max(200).default(25),
  offset: z.number().int().min(0).default(0),
});

export const search = defineOp({
  name: "search",
  summary:
    "Search history. kind=publications (filter by brand, channel, state, tag, text, date; sort by recent/engagements/scheduled), claims (knowledge), notes (handoffs/decisions), events (the ledger), assets. Returns compact rows; use `get` for full detail.",
  readOnly: true,
  input: searchInput,
  async run(ctx, f) {
    const { sql } = ctx;
    const readable = ctx.readableBrands();
    if (f.brand) assertReadable(ctx, f.brand);
    const brandScope = f.brand ? sql`and brand_id = ${f.brand}` : readable ? sql`and brand_id = any(${readable})` : sql``;
    const since = f.since ? new Date(f.since) : null;
    const until = f.until ? new Date(f.until) : null;
    if (f.kind === "publications") {
      const rows = await sql<(PubRow & { metrics: Record<string, number> | null; age_hours: number | null; platform: string; handle: string })[]>`
        select p.*, c.platform, c.handle, m.metrics, m.age_hours from publications p
        join channels c on c.id = p.channel_id
        left join lateral (select metrics, age_hours::float as age_hours from measurements where publication_id = p.id order by taken_at desc limit 1) m on true
        where true ${f.brand ? sql`and p.brand_id = ${f.brand}` : readable ? sql`and p.brand_id = any(${readable})` : sql``}
          ${f.channel ? sql`and p.channel_id = ${f.channel}` : sql``}
          ${f.state ? sql`and p.state = any(${f.state})` : sql``}
          ${f.tag ? sql`and ${f.tag} = any(p.tags)` : sql``}
          ${f.experiment ? sql`and p.experiment_id = ${f.experiment}` : sql``}
          ${f.text ? sql`and p.search @@ websearch_to_tsquery('english', ${f.text})` : sql``}
          ${since ? sql`and coalesce(p.published_at, p.scheduled_for, p.created_at) >= ${since}` : sql``}
          ${until ? sql`and coalesce(p.published_at, p.scheduled_for, p.created_at) < ${until}` : sql``}
        order by ${
          f.sort === "engagements"
            ? sql`coalesce((m.metrics->>'likes')::int,0)+coalesce((m.metrics->>'reposts')::int,0)+coalesce((m.metrics->>'replies')::int,0)+coalesce((m.metrics->>'quotes')::int,0) desc`
            : f.sort === "scheduled"
              ? sql`p.scheduled_for asc nulls last`
              : sql`coalesce(p.published_at, p.scheduled_for, p.created_at) desc`
        }
        limit ${f.limit + 1} offset ${f.offset}`;
      const chIds = [...new Set(rows.map((r) => r.channel_id))];
      const meds = chIds.length
        ? await sql<{ channel_id: string; med: number }[]>`
            select p.channel_id, percentile_cont(0.5) within group (order by
              coalesce((m.metrics->>'likes')::int,0)+coalesce((m.metrics->>'reposts')::int,0)+coalesce((m.metrics->>'replies')::int,0)+coalesce((m.metrics->>'quotes')::int,0)) as med
            from publications p
            join lateral (select metrics, age_hours from measurements where publication_id = p.id order by taken_at desc limit 1) m on true
            where p.channel_id = any(${chIds}) and m.age_hours >= 24 and p.published_at > now() - interval '90 days'
            group by p.channel_id`
        : [];
      const medOf = new Map(meds.map((m) => [m.channel_id, Number(m.med)]));
      return {
        kind: f.kind,
        results: rows.slice(0, f.limit).map((p) => ({
          id: p.id,
          brand: p.brand_id,
          channel: `${p.platform}:${p.handle}`,
          state: p.state,
          at: p.published_at ?? p.scheduled_for ?? p.created_at,
          body: clip(p.body, 140),
          tags: p.tags,
          experiment: p.experiment_id ? `${p.experiment_id}/${p.arm}` : undefined,
          engagements: p.metrics ? engagements(p.metrics) : undefined,
          lift: p.metrics && (p.age_hours ?? 0) >= 24 && medOf.has(p.channel_id) ? round((engagements(p.metrics) + 1) / (medOf.get(p.channel_id)! + 1)) : undefined,
          settled: p.metrics ? (p.age_hours ?? 0) >= 24 : undefined,
        })),
        next_offset: rows.length > f.limit ? f.offset + f.limit : null,
      };
    }
    if (f.kind === "claims") {
      const rows = await sql`
        select id, brand_id, status, statement, tags, jsonb_array_length(evidence) as evidence_n, evidence @> '[{"type":"experiment"}]'::jsonb as has_experiment,
          exists (select 1 from jsonb_array_elements(claims.evidence) e join publications p on p.id = e->>'id' join channels c on c.id = p.channel_id where c.platform = 'sandbox') as simulated_evidence,
          created_by, updated_at from claims
        where true ${f.brand ? sql`and (brand_id = ${f.brand} or brand_id is null)` : readable ? sql`and (brand_id = any(${readable}) or brand_id is null)` : sql``}
          ${f.status ? sql`and status = any(${f.status})` : sql``}
          ${f.tag ? sql`and ${f.tag} = any(tags)` : sql``}
          ${f.text ? sql`and search @@ websearch_to_tsquery('english', ${f.text})` : sql``}
        order by case status when 'finding' then 0 when 'hypothesis' then 1 when 'observation' then 2 else 3 end, updated_at desc
        limit ${f.limit} offset ${f.offset}`;
      return { kind: f.kind, results: rows };
    }
    if (f.kind === "notes") {
      const rows = await sql`
        select id, brand_id, kind, body, open_loops, created_by, created_at from notes
        where true ${f.brand ? sql`and (brand_id = ${f.brand} or brand_id is null)` : readable ? sql`and (brand_id = any(${readable}) or brand_id is null)` : sql``}
          ${f.principal ? sql`and created_by = ${f.principal}` : sql``}
          ${f.text ? sql`and to_tsvector('english', body) @@ websearch_to_tsquery('english', ${f.text})` : sql``}
        order by created_at desc limit ${f.limit} offset ${f.offset}`;
      return { kind: f.kind, results: rows };
    }
    if (f.kind === "assets") {
      const rows = await sql`select id, brand_id, kind, title, uri, alt, left(body, 200) as body, created_at from assets where true ${brandScope}
        ${f.text ? sql`and (title ilike ${"%" + f.text + "%"} or body ilike ${"%" + f.text + "%"})` : sql``}
        order by created_at desc limit ${f.limit} offset ${f.offset}`;
      return { kind: f.kind, results: rows };
    }
    const rows = await sql`
      select id::text, at, principal_id, op, brand_id, subject, outcome, error_code, summary from events
      where true ${f.brand ? sql`and brand_id = ${f.brand}` : readable ? sql`and (brand_id = any(${readable}) or brand_id is null)` : sql``}
        ${f.principal ? sql`and principal_id = ${f.principal}` : sql``}
        ${f.subject ? sql`and subject = ${f.subject}` : sql``}
        ${f.state ? sql`and outcome = any(${f.state})` : sql``}
        ${since ? sql`and at >= ${since}` : sql``}
      order by at desc limit ${f.limit} offset ${f.offset}`;
    return { kind: "events", results: rows };
  },
});

export const upsertBrand = defineOp({
  name: "upsert_brand",
  summary:
    "Create a brand, or update its context (summary, voice, audience, positioning, products, objectives, constraints, banned_phrases, facts) and policy. Context is merged section by section; every change is versioned on the ledger with your reason.",
  input: z.object({
    id: z.string().regex(/^[a-z0-9-]{2,40}$/).describe("Slug, e.g. 'acme'"),
    name: z.string().optional(),
    context: z.record(z.string(), z.unknown()).optional().describe("Sections to set; null removes a section"),
    policy: z
      .object({
        approval: z.enum(["always", "autonomy"]).optional(),
        max_per_channel_per_day: z.number().int().min(1).max(50).optional(),
      })
      .optional(),
    reason: z.string().min(3).describe("Why this change — recorded as a decision"),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    ctx.brand = i.id;
    ctx.subject = i.id;
    const [existing] = await sql<BrandRow[]>`select * from brands where id = ${i.id} for update`;
    if (!existing) {
      ctx.require("admin", null);
      if (!i.name) throw new ReachError("INVALID_INPUT", "A new brand needs a name.");
      await sql`insert into brands (id, name, context, policy) values (${i.id}, ${i.name}, ${sql.json((i.context ?? {}) as never)}, ${sql.json((i.policy ?? { approval: "always" }) as never)})`;
      await sql`insert into notes (id, brand_id, kind, body, created_by) values (${newId("nte")}, ${i.id}, 'decision', ${`Brand created: ${i.reason}`}, ${ctx.principal.id})`;
      return { id: i.id, created: true, context_version: 1 };
    }
    ctx.require("context", i.id);
    if (i.policy && i.policy.approval === "autonomy") ctx.require("admin", i.id);
    const context = { ...existing.context };
    const changed: string[] = [];
    for (const [k, v] of Object.entries(i.context ?? {})) {
      if (JSON.stringify(context[k]) === JSON.stringify(v)) continue;
      changed.push(k);
      if (v === null) delete context[k];
      else context[k] = v;
    }
    const policy = { ...existing.policy, ...(i.policy ?? {}) };
    const version = existing.context_version + (changed.length ? 1 : 0);
    await sql`update brands set name = ${i.name ?? existing.name}, context = ${sql.json(context as never)}, policy = ${sql.json(policy as never)},
      context_version = ${version}, updated_at = now() where id = ${i.id}`;
    ctx.facts.changed_sections = changed;
    ctx.facts.previous = Object.fromEntries(changed.map((k) => [k, existing.context[k] ?? null]));
    if (changed.length || i.policy)
      await sql`insert into notes (id, brand_id, kind, body, created_by) values (${newId("nte")}, ${i.id}, 'decision',
        ${`Context v${version}${changed.length ? ` changed ${changed.join(", ")}` : ""}${i.policy ? ` policy ${JSON.stringify(i.policy)}` : ""}: ${i.reason}`}, ${ctx.principal.id})`;
    return { id: i.id, created: false, context_version: version, changed_sections: changed };
  },
  describe: (i, o) => (o.created ? `Created brand ${i.id}` : `Updated ${i.id} context v${o.context_version}: ${i.reason}`),
});

export const note = defineOp({
  name: "note",
  summary:
    "Leave durable knowledge for people and future agents: kind=handoff (what you did, what's open — read by the next agent's `orient`), decision (a choice and its reason), or note.",
  input: z.object({
    kind: z.enum(["handoff", "decision", "note"]),
    brand: z.string().optional(),
    body: z.string().min(10).max(4000),
    open_loops: z.array(z.string()).max(20).default([]).describe("Unfinished items the next agent should pick up"),
    refs: z.array(z.string()).max(50).default([]).describe("Ids this note concerns"),
  }),
  async run(ctx, i) {
    if (i.brand) assertReadable(ctx, i.brand);
    const id = newId("nte");
    ctx.brand = i.brand ?? null;
    ctx.subject = id;
    await ctx.sql`insert into notes (id, brand_id, kind, body, open_loops, refs, created_by)
      values (${id}, ${i.brand ?? null}, ${i.kind}, ${i.body}, ${i.open_loops}, ${ctx.sql.json(i.refs as never)}, ${ctx.principal.id})`;
    return { id };
  },
  describe: (i) => `${i.kind}: ${clip(i.body, 90)}`,
});
