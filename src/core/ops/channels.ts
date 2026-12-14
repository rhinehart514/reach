import { z } from "zod";
import { defineOp } from "../registry";
import { ReachError } from "../errors";
import { newId } from "../ids";
import { seal, unseal } from "../crypto";
import { PLATFORMS } from "../platforms/registry";
import { adapterFor, PlatformError } from "../platforms/adapters";
import { getBrand, getChannel, publicChannel, type ChannelRow } from "./shared";

export const platforms = defineOp({
  name: "platforms",
  summary:
    "What every platform supports: integration status (live / simulated / not_built / blocked), content limits, metrics available, how publication is verified, auth requirements, cost and rate limits.",
  readOnly: true,
  input: z.object({}),
  async run() {
    return Object.values(PLATFORMS).map((p) => ({ ...p }));
  },
});

export const connectChannel = defineOp({
  name: "connect_channel",
  summary:
    "Connect a social account to a brand. Credentials are verified live against the platform before saving, encrypted at rest and never returned. Sandbox channels need no credentials.",
  input: z.object({
    brand: z.string(),
    platform: z.enum(Object.keys(PLATFORMS) as [string, ...string[]]),
    handle: z.string().optional().describe("Required for sandbox; real platforms report the handle themselves"),
    credentials: z.record(z.string(), z.string()).optional(),
    cadence_per_week: z.number().min(0).max(100).optional(),
    sim: z.record(z.string(), z.unknown()).optional().describe("Sandbox only: simulated audience settings"),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    ctx.require("channels", i.brand);
    ctx.brand = i.brand;
    await getBrand(sql, i.brand);
    const spec = PLATFORMS[i.platform as keyof typeof PLATFORMS];
    const adapter = adapterFor(i.platform);
    if (!adapter || spec.integration === "not_built" || spec.integration === "blocked") {
      throw new ReachError(
        "PLATFORM_UNSUPPORTED",
        `${spec.name} is ${spec.integration === "blocked" ? "blocked" : "not built yet"}: ${spec.notes}`,
        ["Call `platforms` for what each network needs.", "Live today: bluesky, mastodon. Rehearsal: sandbox."],
        { auth: spec.auth, cost: spec.cost },
      );
    }
    const id = newId("chn");
    const settings: Record<string, unknown> = {};
    if (i.cadence_per_week !== undefined) settings.cadence_per_week = i.cadence_per_week;
    if (i.platform === "sandbox") settings.sim = i.sim ?? { followers: 2000 };
    let handle = i.handle ?? "";
    let display: string | undefined;
    let accountId: string | undefined;
    if (i.platform !== "sandbox") {
      const missing = (spec.credentialFields ?? []).filter((f) => !i.credentials?.[f.key]).map((f) => f.key);
      if (missing.length)
        throw new ReachError("INVALID_INPUT", `Missing credentials: ${missing.join(", ")}.`, [spec.auth], { fields: spec.credentialFields });
      try {
        const acct = await adapter.verifyCredentials({ id, handle, settings, creds: i.credentials! });
        handle = acct.handle;
        display = acct.display_name;
        accountId = acct.account_id;
      } catch (e) {
        if (e instanceof PlatformError)
          throw new ReachError("PLATFORM_ERROR", `${spec.name} rejected the credentials: ${e.message}`, [spec.auth]);
        throw e;
      }
    } else if (!handle) throw new ReachError("INVALID_INPUT", "Sandbox channels need a handle.");
    const health = { last_check_at: new Date().toISOString(), ok: true, account_id: accountId ?? null };
    const [dupe] = await sql`select id from channels where platform = ${i.platform} and handle = ${handle}`;
    if (dupe)
      throw new ReachError("DUPLICATE", `${spec.name} account ${handle} is already connected as ${dupe.id}.`, [
        "Use `update_channel` with action 'reconnect' to replace its credentials.",
      ]);
    await sql`insert into channels (id, brand_id, platform, handle, display_name, credentials, health, settings)
      values (${id}, ${i.brand}, ${i.platform}, ${handle}, ${display ?? null}, ${i.credentials ? seal(i.credentials) : null},
              ${sql.json(health as never)}, ${sql.json(settings as never)})`;
    ctx.subject = id;
    return { id, platform: i.platform, handle, display_name: display ?? null, status: "active" };
  },
  describe: (i, o) => `Connected ${o.platform}:${o.handle} to ${i.brand}`,
});

export const updateChannel = defineOp({
  name: "update_channel",
  summary:
    "Manage a channel: pause (stops publishing; scheduled items wait), resume, check (live credential and health check), reconnect (replace credentials), set cadence target.",
  input: z.object({
    channel: z.string(),
    action: z.enum(["pause", "resume", "check", "reconnect", "set_cadence"]),
    credentials: z.record(z.string(), z.string()).optional(),
    cadence_per_week: z.number().min(0).max(100).optional(),
    reason: z.string().optional(),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    const c = await getChannel(sql, i.channel);
    ctx.brand = c.brand_id;
    ctx.subject = c.id;
    ctx.require(i.action === "check" ? "read" : "channels", c.brand_id);
    if (i.action === "pause") {
      await sql`update channels set status = 'paused' where id = ${c.id}`;
      return { id: c.id, status: "paused" };
    }
    if (i.action === "resume") {
      await sql`update channels set status = 'active' where id = ${c.id}`;
      return { id: c.id, status: "active" };
    }
    if (i.action === "set_cadence") {
      await sql`update channels set settings = settings || ${sql.json({ cadence_per_week: i.cadence_per_week ?? null } as never)} where id = ${c.id}`;
      return { id: c.id, cadence_per_week: i.cadence_per_week };
    }
    const creds = i.action === "reconnect" ? (i.credentials ?? null) : unseal(c.credentials);
    const health = await checkHealth(c, creds);
    const status = health.ok ? (c.status === "paused" ? "paused" : "active") : health.kind === "auth" ? "disconnected" : "degraded";
    await sql`update channels set health = ${sql.json(health as never)}, status = ${status}
      ${i.action === "reconnect" && health.ok && creds ? sql`, credentials = ${seal(creds)}` : sql``}
      where id = ${c.id}`;
    if (i.action === "reconnect" && !health.ok)
      throw new ReachError("PLATFORM_ERROR", `Reconnect failed: ${health.error}`, [PLATFORMS[c.platform as keyof typeof PLATFORMS]?.auth ?? ""]);
    return { ...publicChannel({ ...c, health, status }) };
  },
  describe: (i) => `Channel ${i.channel}: ${i.action}`,
});

export async function checkHealth(c: ChannelRow, creds: Record<string, string> | null): Promise<{ last_check_at: string; ok: boolean; kind?: string; error?: string; account_id?: string }> {
  const adapter = adapterFor(c.platform);
  const base = { last_check_at: new Date().toISOString() };
  if (!adapter) return { ...base, ok: false, kind: "unsupported", error: "No adapter" };
  try {
    const acct = await adapter.verifyCredentials({ id: c.id, handle: c.handle, settings: c.settings, creds });
    return { ...base, ok: true, account_id: acct.account_id };
  } catch (e) {
    const kind = e instanceof PlatformError ? e.kind : "transient";
    return { ...base, ok: false, kind, error: (e as Error).message };
  }
}
