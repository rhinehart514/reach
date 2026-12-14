import { z } from "zod";
import { defineOp, type Ctx } from "../registry";
import { ReachError } from "../errors";
import { hash, newId, shortCode } from "../ids";
import { unseal } from "../crypto";
import { adapterFor, PlatformError } from "../platforms/adapters";
import { analyse, outcomes } from "../intel";
import { assertReadable, clip, contentIssues, getBrand, getChannel, getPub, type PubRow } from "./shared";

const media = z.array(z.object({ uri: z.string().url(), alt: z.string().max(1000).optional() })).max(20);

function normalized(body: string) {
  return hash(body.toLowerCase().replace(/\s+/g, " ").trim());
}

export const draft = defineOp({
  name: "draft",
  summary:
    "Create a publication for one or more channels of a brand (one per channel, sharing a family id; per-channel body overrides allowed), or revise an existing draft by passing `id`. Returns each variant with platform-native validation issues. Refuses near-identical content already used on the same channel in the last 30 days unless allow_duplicate.",
  input: z.object({
    id: z.string().optional().describe("Revise this publication instead of creating"),
    brand: z.string().optional(),
    channels: z.array(z.string()).max(50).optional().describe("Channel ids"),
    body: z.string().max(10000).optional(),
    overrides: z.record(z.string(), z.object({ body: z.string().max(10000) })).optional().describe("Per-channel body, keyed by channel id"),
    link_url: z.string().url().nullable().optional(),
    media: media.optional(),
    intent: z.string().max(1000).optional().describe("Why this exists: the outcome it is meant to produce"),
    tags: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/)).max(12).optional().describe("Topic/format tags used for learning, lowercase-kebab"),
    experiment: z.object({ id: z.string(), arm: z.string() }).optional(),
    basis: z.array(z.string()).max(10).optional().describe("Claim ids this post relies on (findings or hypotheses), shown to reviewers"),
    allow_duplicate: z.boolean().default(false),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    if (i.id) return revise(ctx, i.id, i);
    if (!i.brand || !i.channels?.length || !i.body)
      throw new ReachError("INVALID_INPUT", "New drafts need brand, channels and body.", ["Pass `id` to revise an existing draft."]);
    ctx.require("draft", i.brand);
    ctx.brand = i.brand;
    const brand = await getBrand(sql, i.brand);
    if (i.experiment) await checkExperiment(ctx, i.brand, i.experiment);
    if (i.basis?.length) await checkBasis(ctx, i.basis);
    const family = newId("fam");
    const out = [];
    for (const channelId of [...new Set(i.channels)]) {
      const ch = await getChannel(sql, channelId);
      if (ch.brand_id !== i.brand) throw new ReachError("INVALID_INPUT", `Channel ${channelId} belongs to ${ch.brand_id}, not ${i.brand}.`);
      const body = i.overrides?.[channelId]?.body ?? i.body;
      // Serialise drafting per channel so two agents can't create the same post concurrently.
      await sql`select pg_advisory_xact_lock(hashtext(${channelId}))`;
      if (!i.allow_duplicate) {
        const recent = await sql<{ id: string; body: string; state: string }[]>`
          select id, body, state from publications where channel_id = ${channelId}
            and state not in ('cancelled','removed') and created_at > now() - interval '30 days'`;
        const dupe = recent.find((r) => normalized(r.body) === normalized(body));
        if (dupe)
          throw new ReachError(
            "DUPLICATE",
            `Same content already exists on ${ch.platform}:${ch.handle} as ${dupe.id} (${dupe.state}).`,
            [`Inspect it with get {id:'${dupe.id}'}.`, "Revise that draft instead, or pass allow_duplicate:true if repeating is intentional."],
            { existing: dupe.id },
          );
      }
      const id = newId("pub");
      await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, media, link_url, link_code, intent, tags, experiment_id, arm, basis, created_by)
        values (${id}, ${i.brand}, ${channelId}, ${family}, 'draft', ${body}, ${sql.json((i.media ?? []) as never)}, ${i.link_url ?? null},
                ${i.link_url ? shortCode() : null}, ${i.intent ?? null}, ${i.tags ?? []}, ${i.experiment?.id ?? null}, ${i.experiment?.arm ?? null}, ${i.basis ?? []}, ${ctx.principal.id})`;
      await sql`insert into events (principal_id, op, brand_id, subject, outcome, summary, data)
        values (${ctx.principal.id}, 'draft', ${i.brand}, ${id}, 'ok', ${`Drafted for ${ch.platform}:${ch.handle}`}, ${sql.json({ family } as never)})`;
      out.push({ id, channel: `${ch.platform}:${ch.handle}`, state: "draft", issues: contentIssues(brand, ch, { body, link_url: i.link_url, media: i.media }) });
    }
    ctx.subject = family;
    return { family_id: family, publications: out, next: "Optionally `predict`, then `transition` {action:'submit'} each publication." };
  },
  describe: (i, o) => ("family_id" in o ? `Drafted ${o.publications.length} publication(s) for ${i.brand}` : `Revised ${i.id}`),
});

async function checkExperiment(ctx: Ctx, brand: string, x: { id: string; arm: string }) {
  const [e] = await ctx.sql`select brand_id, arms, status from experiments where id = ${x.id}`;
  if (!e || e.brand_id !== brand) throw new ReachError("NOT_FOUND", `No experiment '${x.id}' on ${brand}.`);
  if (e.status !== "running") throw new ReachError("INVALID_STATE", `Experiment ${x.id} is ${e.status}.`);
  if (!(e.arms as string[]).includes(x.arm)) throw new ReachError("INVALID_INPUT", `Arm '${x.arm}' is not one of ${(e.arms as string[]).join(", ")}.`);
}

async function checkBasis(ctx: Ctx, basis: string[]) {
  const found = await ctx.sql`select id from claims where id = any(${basis}) and status not in ('refuted','retired')`;
  const missing = basis.filter((b) => !found.some((f) => f.id === b));
  if (missing.length) throw new ReachError("NOT_FOUND", `Unknown or retired claims in basis: ${missing.join(", ")}.`, ["Cite live claim ids from `search` {kind:'claims'}."]);
}

type ReviseInput = {
  body?: string;
  link_url?: string | null;
  media?: { uri: string; alt?: string }[];
  intent?: string;
  tags?: string[];
  experiment?: { id: string; arm: string };
  basis?: string[];
  brand?: string;
  channels?: string[];
  overrides?: unknown;
  scheduled_for?: unknown;
};

async function revise(ctx: Ctx, id: string, i: ReviseInput) {
  const { sql } = ctx;
  const p = await getPub(sql, id, true);
  ctx.require("draft", p.brand_id);
  ctx.brand = p.brand_id;
  ctx.subject = id;
  if (!["draft", "pending_approval", "failed"].includes(p.state))
    throw new ReachError("INVALID_STATE", `Cannot revise a ${p.state} publication.`, [
      p.state === "scheduled" ? "Cancel it with transition {action:'cancel'}, then draft again." : "Draft a new publication instead.",
    ]);
  // Never accept a field and quietly drop it: an agent would report work that did not happen.
  const ignored = (["brand", "channels", "overrides", "scheduled_for"] as const).filter((k) => i[k] !== undefined);
  if (ignored.length)
    throw new ReachError("INVALID_INPUT", `Revising cannot change ${ignored.join(", ")}.`, [
      "Cancel this publication and draft a new one for a different brand or channel; schedule with transition {action:'reschedule'}.",
    ]);
  if (i.experiment) await checkExperiment(ctx, p.brand_id, i.experiment);
  if (i.basis?.length) await checkBasis(ctx, i.basis);
  const next = {
    body: i.body ?? p.body,
    link_url: i.link_url === undefined ? p.link_url : i.link_url,
    media: i.media ?? p.media,
    intent: i.intent ?? p.intent,
    tags: i.tags ?? p.tags,
    experiment_id: i.experiment?.id ?? p.experiment_id,
    arm: i.experiment?.arm ?? p.arm,
    basis: i.basis ?? p.basis,
  };
  const changed =
    next.body !== p.body || next.link_url !== p.link_url || JSON.stringify(next.media) !== JSON.stringify(p.media) || next.intent !== p.intent ||
    JSON.stringify(next.tags) !== JSON.stringify(p.tags) || next.experiment_id !== p.experiment_id || next.arm !== p.arm || JSON.stringify(next.basis) !== JSON.stringify(p.basis);
  if (!changed) return { id, state: p.state, revision: p.revision, changed: false, issues: contentIssues(await getBrand(sql, p.brand_id), await getChannel(sql, p.channel_id), next) };
  ctx.facts.previous = { body: p.body, link_url: p.link_url, tags: p.tags, experiment_id: p.experiment_id, arm: p.arm, revision: p.revision };
  await sql`update publications set body = ${next.body}, link_url = ${next.link_url}, media = ${sql.json(next.media as never)},
    intent = ${next.intent}, tags = ${next.tags}, experiment_id = ${next.experiment_id}, arm = ${next.arm}, basis = ${next.basis},
    revision = revision + 1, updated_at = now(),
    link_code = ${next.link_url ? (p.link_code ?? shortCode()) : null}
    where id = ${id}`;
  const brand = await getBrand(sql, p.brand_id);
  const ch = await getChannel(sql, p.channel_id);
  return { id, state: p.state, revision: p.revision + 1, changed: true, experiment: next.experiment_id ? { id: next.experiment_id, arm: next.arm } : null, issues: contentIssues(brand, ch, next) };
}

export const transition = defineOp({
  name: "transition",
  summary:
    "Move a publication through its lifecycle. submit: request publishing at `at` (default now) — goes to the schedule if you have autonomy and brand policy allows, otherwise waits for human approval. approve / reject (needs 'approve'; pass `revision` to guard against approving content that changed). recall: take an approved, scheduled publication back to approval (the undo for approve). cancel: stop anything not yet published. retry: re-queue a failed publication. reschedule: change the time. remove: delete a published post from the platform.",
  input: z.object({
    id: z.string(),
    action: z.enum(["submit", "approve", "reject", "recall", "cancel", "retry", "reschedule", "remove"]),
    at: z.string().datetime({ offset: true }).optional().describe("ISO time for submit/reschedule"),
    revision: z.number().int().optional().describe("Required for approve: the revision you reviewed. Approval is refused if the content changed since."),
    reason: z.string().max(1000).optional(),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    const p = await getPub(sql, i.id, true);
    ctx.brand = p.brand_id;
    ctx.subject = p.id;
    assertReadable(ctx, p.brand_id);
    const bad = (allowed: string[]) => {
      if (!allowed.includes(p.state))
        throw new ReachError("INVALID_STATE", `Cannot ${i.action} a publication that is ${p.state}.`, recoveryFor(p), { state: p.state });
    };
    const at = i.at ? new Date(i.at) : null;
    if (at && at.getTime() < Date.now() - 60_000)
      throw new ReachError("INVALID_INPUT", "`at` is in the past.", ["Omit `at` to publish as soon as possible."]);
    ctx.facts.from = p.state;

    switch (i.action) {
      case "submit": {
        ctx.require("publish", p.brand_id);
        bad(["draft"]);
        await assertPublishable(ctx, p, at);
        const brand = await getBrand(sql, p.brand_id);
        const direct = brand.policy.approval === "autonomy" && ctx.autonomous(p.brand_id);
        const state = direct ? "scheduled" : "pending_approval";
        await sql`update publications set state = ${state}, scheduled_for = ${at ?? null}, approved_by = ${direct ? ctx.principal.id : null},
          updated_at = now() where id = ${p.id}`;
        return {
          id: p.id,
          state,
          scheduled_for: at,
          note: direct
            ? "Scheduled under your autonomy grant. The worker will publish, then verify it on the platform."
            : "Waiting for human approval (brand policy or your grant requires it).",
        };
      }
      case "approve": {
        ctx.require("approve", p.brand_id);
        bad(["pending_approval"]);
        if (p.created_by === ctx.principal.id && ctx.principal.kind === "agent")
          throw new ReachError("FORBIDDEN", "Agents cannot approve their own publications.", ["A human or a different principal must approve."]);
        if (i.revision === undefined)
          throw new ReachError("INVALID_INPUT", "Approving needs the revision you reviewed, so content edited after review cannot slip through.", [
            `Read it with get {id:'${p.id}'} and approve with revision ${p.revision}.`,
          ]);
        if (i.revision !== p.revision)
          throw new ReachError("CONFLICT", `Content changed: you approved revision ${i.revision}, current is ${p.revision}.`, [
            `Review the current content with get {id:'${p.id}'} and approve revision ${p.revision}.`,
          ]);
        const when = at ?? p.scheduled_for;
        await assertPublishable(ctx, p, when);
        await sql`update publications set state = 'scheduled', scheduled_for = ${when}, approved_by = ${ctx.principal.id}, updated_at = now() where id = ${p.id}`;
        return { id: p.id, state: "scheduled", scheduled_for: when, revision: p.revision };
      }
      case "reject": {
        ctx.require("approve", p.brand_id);
        bad(["pending_approval"]);
        await sql`update publications set state = 'draft', updated_at = now() where id = ${p.id}`;
        ctx.facts.reason = i.reason;
        return { id: p.id, state: "draft", reason: i.reason ?? null };
      }
      case "recall": {
        ctx.require("approve", p.brand_id);
        bad(["scheduled"]);
        await sql`update publications set state = 'pending_approval', approved_by = null, updated_at = now() where id = ${p.id}`;
        return { id: p.id, state: "pending_approval" };
      }
      case "cancel": {
        if (!ctx.can("approve", p.brand_id)) ctx.require("publish", p.brand_id);
        bad(["draft", "pending_approval", "scheduled", "failed"]);
        await sql`update publications set state = 'cancelled', updated_at = now() where id = ${p.id}`;
        return { id: p.id, state: "cancelled" };
      }
      case "retry": {
        ctx.require("publish", p.brand_id);
        bad(["failed"]);
        await assertPublishable(ctx, p, at);
        await sql`update publications set state = 'scheduled', scheduled_for = ${at ?? null}, last_error = null, updated_at = now() where id = ${p.id}`;
        return { id: p.id, state: "scheduled" };
      }
      case "reschedule": {
        ctx.require("publish", p.brand_id);
        bad(["scheduled", "pending_approval"]);
        if (!at) throw new ReachError("INVALID_INPUT", "reschedule needs `at`.");
        await sql`update publications set scheduled_for = ${at}, updated_at = now() where id = ${p.id}`;
        return { id: p.id, state: p.state, scheduled_for: at };
      }
      case "remove": {
        ctx.require("approve", p.brand_id);
        bad(["published", "verified"]);
        const ch = await getChannel(sql, p.channel_id);
        const adapter = adapterFor(ch.platform);
        if (!adapter || !p.external_id) throw new ReachError("PLATFORM_UNSUPPORTED", "This platform cannot delete posts through Reach.");
        try {
          await adapter.remove({ id: ch.id, handle: ch.handle, settings: ch.settings, creds: unseal(ch.credentials) }, p.external_id);
        } catch (e) {
          if (!(e instanceof PlatformError && e.kind === "not_found")) throw new ReachError("PLATFORM_ERROR", (e as Error).message, ["Retry; check channel health."]);
        }
        const check = await adapter.fetch({ id: ch.id, handle: ch.handle, settings: ch.settings, creds: unseal(ch.credentials) }, p.external_id).catch(() => null);
        if (check?.exists) throw new ReachError("PLATFORM_ERROR", "The platform still shows the post after deletion.", ["Retry in a minute."]);
        await sql`update publications set state = 'removed', updated_at = now() where id = ${p.id}`;
        return { id: p.id, state: "removed", verified_absent: check ? !check.exists : null };
      }
    }
  },
  describe: (i, o) => `${i.action} ${i.id} → ${(o as { state: string }).state}${i.reason ? `: ${i.reason}` : ""}`,
});

function recoveryFor(p: PubRow): string[] {
  switch (p.state) {
    case "scheduled":
      return ["It is already scheduled. Use reschedule or cancel."];
    case "pending_approval":
      return ["It is waiting for approval. A principal with 'approve' must act, or cancel it."];
    case "published":
    case "verified":
      return [`Already published at ${p.external_url}. Use remove to delete it.`];
    case "failed":
      return ["Inspect last_error with get, fix the cause, then retry."];
    case "publishing":
      return ["The worker is publishing it now. Check again shortly with get."];
    default:
      return [`It is ${p.state}. Draft a new publication if needed.`];
  }
}

async function assertPublishable(ctx: Ctx, p: PubRow, at: Date | null) {
  const { sql } = ctx;
  const brand = await getBrand(sql, p.brand_id);
  const ch = await getChannel(sql, p.channel_id);
  const errors = contentIssues(brand, ch, p).filter((x) => x.level === "error");
  if (errors.length)
    throw new ReachError("CONSTRAINT_VIOLATION", errors.map((e) => e.message).join(" "), [`Revise with draft {id:'${p.id}', body:...}.`], { issues: errors });
  if (ch.status === "disconnected")
    throw new ReachError("INVALID_STATE", `Channel ${ch.platform}:${ch.handle} is disconnected.`, ["A human must reconnect it (update_channel action 'reconnect')."]);
  const cap = brand.policy.max_per_channel_per_day;
  if (cap) {
    const day = at ?? new Date();
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from publications where channel_id = ${ch.id} and id <> ${p.id}
        and state in ('pending_approval','scheduled','publishing','published','verified')
        and date_trunc('day', coalesce(published_at, scheduled_for, now()) at time zone 'utc') = date_trunc('day', ${day}::timestamptz at time zone 'utc')`;
    if (n >= cap)
      throw new ReachError("CONSTRAINT_VIOLATION", `${ch.handle} already has ${n} publications that day (brand cap ${cap}).`, ["Pick another day with `at`."]);
  }
}

export const predict = defineOp({
  name: "predict",
  summary:
    "Record a falsifiable prediction for a publication before it goes out: expected value and an 80% interval for a metric at a horizon. Reach stores the channel's median as the naive baseline and scores both when the horizon passes. Predictions build each agent's calibration record.",
  input: z.object({
    publication: z.string(),
    metric: z.string().default("engagements"),
    horizon_hours: z.number().int().min(1).max(720).default(24),
    expected: z.number().min(0),
    low: z.number().min(0),
    high: z.number().min(0),
    rationale: z.string().max(1000).optional(),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    const p = await getPub(sql, i.publication);
    ctx.require("draft", p.brand_id);
    ctx.brand = p.brand_id;
    ctx.subject = p.id;
    if (["publishing", "published", "verified", "removed", "cancelled"].includes(p.state))
      throw new ReachError("INVALID_STATE", "Predictions must be recorded before publishing.", ["Predict on the next publication."]);
    if (!(i.low <= i.expected && i.expected <= i.high)) throw new ReachError("INVALID_INPUT", "Need low ≤ expected ≤ high.");
    const perf = analyse(await outcomes(sql, { channel: p.channel_id, days: 90 }), i.metric);
    const baseline = perf.channelMedian.get(p.channel_id) ?? null;
    await sql`delete from predictions where publication_id = ${p.id} and principal_id = ${ctx.principal.id} and metric = ${i.metric} and horizon_hours = ${i.horizon_hours} and resolved_at is null`;
    const id = newId("prd");
    await sql`insert into predictions (id, publication_id, principal_id, metric, horizon_hours, expected, low, high, rationale, baseline)
      values (${id}, ${p.id}, ${ctx.principal.id}, ${i.metric}, ${i.horizon_hours}, ${i.expected}, ${i.low}, ${i.high}, ${i.rationale ?? null}, ${baseline})`;
    return { id, baseline_median: baseline, baseline_n: perf.channels[0]?.n ?? 0 };
  },
  describe: (i) => `Predicted ${i.metric}@${i.horizon_hours}h = ${i.expected} [${i.low}–${i.high}] for ${i.publication}: ${clip(i.rationale ?? "", 80)}`,
});
