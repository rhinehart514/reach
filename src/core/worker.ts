import { db } from "./db";
import { unseal } from "./crypto";
import { adapterFor, PlatformError, type ChannelCtx, type OutboundPost } from "./platforms/adapters";
import { metricValue } from "./intel";
import { outboundText, type PubRow } from "./ops/shared";

/**
 * The publisher. Every step is idempotent and safe to run concurrently:
 *  - claims due work with row locks (SKIP LOCKED) and a lease
 *  - before re-sending anything that may have landed, asks the platform whether it exists
 *  - verifies every publish by reading it back from the platform
 *  - measures at fixed horizons and scores predictions against the result
 */
export const WORKER = "sys_worker";
export const HORIZONS = [1, 6, 24, 72, 168];
const MAX_ATTEMPTS = 5;

async function log(op: string, brand: string, subject: string, outcome: "ok" | "error", summary: string, data: object = {}, error_code?: string) {
  await db()`insert into events (principal_id, op, brand_id, subject, outcome, error_code, summary, data)
    values (${WORKER}, ${op}, ${brand}, ${subject}, ${outcome}, ${error_code ?? null}, ${summary}, ${db().json(data as never)})`;
}

function channelCtx(c: { id: string; handle: string; settings: Record<string, unknown>; credentials: string | null }): ChannelCtx {
  return { id: c.id, handle: c.handle, settings: c.settings, creds: unseal(c.credentials) };
}

function sameText(a: string, b: string) {
  const n = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80);
  return n(a) === n(b) || n(b).startsWith(n(a).slice(0, 40));
}

type Claimed = PubRow & { recovering: boolean; platform: string; handle: string; settings: Record<string, unknown>; credentials: string | null };

export async function tick(opts: { limit?: number } = {}) {
  const sql = db();
  const report = { published: [] as string[], recovered: [] as string[], retrying: [] as string[], failed: [] as string[], verified: [] as string[], measured: 0, resolved: 0 };

  const claimed = await sql.begin(async (tx) => {
    const due = await tx<Claimed[]>`
      select p.*, (p.state = 'publishing') as recovering, c.platform, c.handle, c.settings, c.credentials
      from publications p join channels c on c.id = p.channel_id
      where c.status in ('active','degraded')
        and ((p.state = 'scheduled' and coalesce(p.scheduled_for, now()) <= now())
          or (p.state = 'publishing' and p.lease_until < now()))
      order by p.scheduled_for nulls first
      limit ${opts.limit ?? 25}
      for update of p skip locked`;
    if (due.length)
      await tx`update publications set state = 'publishing', lease_until = now() + interval '2 minutes', attempts = attempts + 1, updated_at = now()
        where id = any(${due.map((d) => d.id)})`;
    return due;
  });

  for (const p of claimed) {
    const adapter = adapterFor(p.platform)!;
    const ch = channelCtx({ id: p.channel_id, handle: p.handle, settings: p.settings, credentials: p.credentials });
    const post: OutboundPost = { id: p.id, text: outboundText(p, p.platform), link_url: p.link_url ? outboundLink(p) : null, media: p.media, created_at: p.created_at };
    try {
      let remote = null;
      // Anything that might already have landed is looked up before being sent again.
      if (p.recovering || p.attempts > 0) {
        remote = await adapter.find(ch, post);
        if (remote) {
          report.recovered.push(p.id);
          await log("recover", p.brand_id, p.id, "ok", `Found existing post on ${p.platform} after an interrupted attempt; not re-sending`, remote);
        }
      }
      remote ??= await adapter.publish(ch, post);
      await sql`update publications set state = 'published', published_at = now(), external_id = ${remote.external_id},
        external_url = ${remote.external_url}, lease_until = null, last_error = null, updated_at = now() where id = ${p.id}`;
      await log("publish", p.brand_id, p.id, "ok", `Published to ${p.platform}:${p.handle}`, { ...remote, attempt: p.attempts + 1 });
      report.published.push(p.id);
    } catch (e) {
      const err = e instanceof PlatformError ? e : new PlatformError((e as Error).message, "transient");
      const attempt = p.attempts + 1;
      if (err.retryable && attempt < MAX_ATTEMPTS) {
        const delay = Math.min(30 * 2 ** (attempt - 1), 1800);
        await sql`update publications set state = 'scheduled', scheduled_for = now() + make_interval(secs => ${delay}), lease_until = null,
          last_error = ${sql.json({ message: err.message, kind: err.kind, attempt } as never)}, updated_at = now() where id = ${p.id}`;
        await log("publish", p.brand_id, p.id, "error", `Attempt ${attempt} failed (${err.kind}); retrying in ${delay}s: ${err.message}`, {}, "PLATFORM_ERROR");
        report.retrying.push(p.id);
      } else {
        await sql`update publications set state = 'failed', lease_until = null,
          last_error = ${sql.json({ message: err.message, kind: err.kind, attempt } as never)}, updated_at = now() where id = ${p.id}`;
        if (err.kind === "auth")
          await sql`update channels set status = 'disconnected', health = health || ${sql.json({ ok: false, kind: "auth", error: err.message, last_check_at: new Date().toISOString() } as never)} where id = ${p.channel_id}`;
        await log("publish", p.brand_id, p.id, "error", `Failed permanently (${err.kind}): ${err.message}`, {}, "PLATFORM_ERROR");
        report.failed.push(p.id);
      }
    }
  }

  // Verify: read every published post back from the platform. Claim rows with a short lease first so
  // two workers running at once never verify (and measure) the same post twice.
  const toVerify = await sql<{ id: string }[]>`
    update publications set lease_until = now() + interval '2 minutes'
    where id in (select id from publications where state = 'published' and external_id is not null
                   and (lease_until is null or lease_until < now()) limit 50 for update skip locked)
    returning id`;
  const unverified = toVerify.length
    ? await sql<(PubRow & { platform: string; handle: string; settings: Record<string, unknown>; credentials: string | null })[]>`
        select p.*, c.platform, c.handle, c.settings, c.credentials from publications p join channels c on c.id = p.channel_id
        where p.id = any(${toVerify.map((c) => c.id)})`
    : [];
  for (const p of unverified) {
    const adapter = adapterFor(p.platform)!;
    try {
      const f = await adapter.fetch(channelCtx(p), p.external_id!);
      const expected = outboundText(p, p.platform);
      if (f.exists && (!f.text || sameText(expected, f.text))) {
        await sql`update publications set state = 'verified', lease_until = null, updated_at = now() where id = ${p.id}`;
        await recordMeasurement(p.id, p.published_at!, f.metrics, p.platform);
        await log("verify", p.brand_id, p.id, "ok", `Verified on ${p.platform}: post exists and text matches`, { external_id: p.external_id });
        report.verified.push(p.id);
      } else if (!f.exists) {
        await log("verify", p.brand_id, p.id, "error", "Platform does not show the post yet", {}, "PLATFORM_ERROR");
      } else {
        await log("verify", p.brand_id, p.id, "error", "Post exists but text differs from what was sent", { seen: f.text?.slice(0, 200) }, "PLATFORM_ERROR");
      }
    } catch (e) {
      await log("verify", p.brand_id, p.id, "error", `Verification read failed: ${(e as Error).message}`, {}, "PLATFORM_ERROR");
    }
  }

  // Measure at horizons.
  const toMeasure = await sql<(PubRow & { platform: string; handle: string; settings: Record<string, unknown>; credentials: string | null; age: number })[]>`
    select p.*, c.platform, c.handle, c.settings, c.credentials, extract(epoch from now() - p.published_at)/3600 as age
    from publications p join channels c on c.id = p.channel_id
    where p.state = 'verified' and p.published_at > now() - interval '9 days'
      and exists (
        select 1 from unnest(${HORIZONS}::int[]) h
        where extract(epoch from now() - p.published_at)/3600 >= h
          and not exists (select 1 from measurements m where m.publication_id = p.id and m.age_hours >= h)
      )
    limit 100`;
  for (const p of toMeasure) {
    try {
      const f = await adapterFor(p.platform)!.fetch(channelCtx(p), p.external_id!);
      if (!f.exists) {
        await log("measure", p.brand_id, p.id, "error", "Post no longer exists on the platform", {}, "NOT_FOUND");
        await sql`update publications set state = 'removed', updated_at = now() where id = ${p.id}`;
        continue;
      }
      await recordMeasurement(p.id, p.published_at!, f.metrics, p.platform);
      report.measured++;
    } catch (e) {
      await log("measure", p.brand_id, p.id, "error", `Measurement failed: ${(e as Error).message}`, {}, "PLATFORM_ERROR");
    }
  }

  report.resolved = await resolvePredictions();
  return report;
}

function outboundLink(p: PubRow) {
  const text = outboundText(p, "");
  const m = text.match(/https?:\/\/\S+$/);
  return m ? m[0] : p.link_url;
}

export async function recordMeasurement(pubId: string, publishedAt: Date, metrics: Record<string, number>, source: string, ageOverride?: number) {
  const sql = db();
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from clicks where publication_id = ${pubId}`;
  const age = Math.round((ageOverride ?? Math.max(0, (Date.now() - publishedAt.getTime()) / 3.6e6)) * 100) / 100;
  await sql`insert into measurements (publication_id, age_hours, metrics, source)
    values (${pubId}, ${age}, ${sql.json({ ...metrics, clicks: n } as never)}, ${source})`;
}

export async function resolvePredictions() {
  const sql = db();
  const due = await sql<{ id: string; metric: string; expected: string; low: string; high: string; baseline: string | null; metrics: Record<string, number> }[]>`
    select pr.id, pr.metric, pr.expected, pr.low, pr.high, pr.baseline, m.metrics
    from predictions pr
    join lateral (
      select metrics from measurements where publication_id = pr.publication_id and age_hours >= pr.horizon_hours order by age_hours asc limit 1
    ) m on true
    where pr.resolved_at is null`;
  for (const d of due) {
    const actual = metricValue(d.metrics, d.metric);
    const le = Math.abs(Math.log((actual + 1) / (Number(d.expected) + 1)));
    const ble = d.baseline === null ? null : Math.abs(Math.log((actual + 1) / (Number(d.baseline) + 1)));
    await sql`update predictions set resolved_at = now(), actual = ${actual}, within = ${actual >= Number(d.low) && actual <= Number(d.high)},
      log_error = ${le}, baseline_log_error = ${ble} where id = ${d.id}`;
  }
  return due.length;
}
