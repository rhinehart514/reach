import { z } from "zod";
import { defineOp, CAPABILITIES } from "../registry";
import { ReachError } from "../errors";
import { hash, newId, newToken } from "../ids";
import { tick } from "../worker";

export const access = defineOp({
  name: "access",
  summary:
    "Manage who can do what. create_agent: issue an agent identity and token (shown once). grant: give capabilities on one brand or all ('*'), optionally with autonomy (schedule without approval where brand policy allows). revoke: remove a grant. disable: switch a principal off. list: principals and grants. Needs 'admin' except list.",
  input: z.object({
    action: z.enum(["list", "create_agent", "grant", "revoke", "disable"]),
    name: z.string().max(80).optional(),
    model: z.string().max(80).optional(),
    principal: z.string().optional(),
    brand: z.string().optional().describe("Brand id or '*' for all brands"),
    capabilities: z.array(z.enum(CAPABILITIES)).optional(),
    autonomy: z.boolean().default(false),
    grant: z.string().optional(),
  }),
  async run(ctx, i) {
    const { sql } = ctx;
    if (i.action === "list") {
      const ps = await sql`select id, kind, name, model, created_at, disabled_at,
        (select max(at) from events e where e.principal_id = p.id) as last_active,
        (select count(*)::int from events e where e.principal_id = p.id and e.at > now() - interval '7 days') as ops_7d
        from principals p order by kind, name`;
      const gs = await sql`select id, principal_id, coalesce(brand_id, '*') as brand, capabilities, autonomy from grants where revoked_at is null`;
      return ps.map((p) => ({ ...p, grants: gs.filter((g) => g.principal_id === p.id) }));
    }
    const brand = i.brand && i.brand !== "*" ? i.brand : null;
    ctx.require("admin", brand);
    if (i.action === "create_agent") {
      if (!i.name) throw new ReachError("INVALID_INPUT", "create_agent needs name.");
      const id = newId("agt");
      const token = newToken();
      ctx.subject = id;
      await sql`insert into principals (id, kind, name, model, token_hash, created_by) values (${id}, 'agent', ${i.name}, ${i.model ?? null}, ${hash(token)}, ${ctx.principal.id})`;
      if (i.capabilities?.length) {
        ctx.brand = brand;
        await sql`insert into grants (id, principal_id, brand_id, capabilities, autonomy, created_by) values (${newId("grt")}, ${id}, ${brand}, ${i.capabilities}, ${i.autonomy}, ${ctx.principal.id})`;
      }
      return { id, token, note: "Store this token now; it is not shown again." };
    }
    if (i.action === "grant") {
      if (!i.principal || !i.capabilities?.length) throw new ReachError("INVALID_INPUT", "grant needs principal and capabilities.");
      const id = newId("grt");
      ctx.subject = i.principal;
      ctx.brand = brand;
      await sql`insert into grants (id, principal_id, brand_id, capabilities, autonomy, created_by) values (${id}, ${i.principal}, ${brand}, ${i.capabilities}, ${i.autonomy}, ${ctx.principal.id})`;
      return { id };
    }
    if (i.action === "revoke") {
      if (!i.grant) throw new ReachError("INVALID_INPUT", "revoke needs grant.");
      const [g] = await sql`update grants set revoked_at = now() where id = ${i.grant} and revoked_at is null returning principal_id`;
      if (!g) throw new ReachError("NOT_FOUND", `No active grant '${i.grant}'.`);
      ctx.subject = g.principal_id as string;
      return { revoked: i.grant };
    }
    if (!i.principal) throw new ReachError("INVALID_INPUT", "disable needs principal.");
    if (i.principal === ctx.principal.id) throw new ReachError("INVALID_INPUT", "You cannot disable yourself.");
    await sql`update principals set disabled_at = now() where id = ${i.principal}`;
    ctx.subject = i.principal;
    return { disabled: i.principal };
  },
  describe: (i, o) => `Access ${i.action}${i.name ? ` ${i.name}` : ""}${i.principal ? ` ${i.principal}` : ""}${i.capabilities ? ` [${i.capabilities.join(",")}]${i.autonomy ? " +autonomy" : ""} on ${i.brand ?? "*"}` : ""}${"id" in (o as object) ? ` → ${(o as { id: string }).id}` : ""}`,
});

export const runWorker = defineOp({
  name: "run_worker",
  summary: "Run one publisher pass now: publish due items, recover interrupted ones, verify on-platform, measure, score predictions. The background worker does this every 15 seconds.",
  input: z.object({}),
  async run(ctx) {
    ctx.require("admin", null);
    return tick();
  },
  describe: (_i, o) => `Worker pass: ${o.published.length} published, ${o.verified.length} verified, ${o.failed.length} failed, ${o.measured} measured`,
});
