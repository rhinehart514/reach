import { z } from "zod";
import { db, type Tx } from "./db";
import { ReachError } from "./errors";
import { hash } from "./ids";

/**
 * Capabilities are the only permission vocabulary. A grant gives a principal a set of
 * capabilities on one brand or on all brands. `read` is implied by any grant.
 */
export const CAPABILITIES = [
  "read",
  "draft", // create and revise publications, assets, notes, predictions
  "publish", // request scheduling; goes straight to the schedule only with autonomy
  "approve", // approve or reject publications awaiting a human
  "experiment", // create and conclude experiments
  "knowledge", // propose observations and hypotheses
  "validate", // promote claims to findings, refute claims
  "context", // edit brand context and policy
  "channels", // connect and manage channels
  "admin", // principals, grants, worker
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface Grant {
  brand_id: string | null;
  capabilities: Capability[];
  autonomy: boolean;
}

export interface Principal {
  id: string;
  kind: "human" | "agent" | "system";
  name: string;
  grants: Grant[];
}

export interface Ctx {
  principal: Principal;
  sql: Tx;
  /** Brand touched by this operation — recorded on the ledger. */
  brand?: string | null;
  subject?: string | null;
  /** Extra structured facts for the ledger entry. */
  facts: Record<string, unknown>;
  can(cap: Capability, brandId: string | null): boolean;
  require(cap: Capability, brandId: string | null): void;
  autonomous(brandId: string): boolean;
  /** Brand ids this principal can read; null = all. */
  readableBrands(): string[] | null;
}

export interface OpDef<I extends z.ZodType, O> {
  name: string;
  summary: string;
  /** Read-only operations are not written to the ledger (they would drown it). */
  readOnly?: boolean;
  input: I;
  run(ctx: Ctx, input: z.output<I>): Promise<O>;
  /** One line for the ledger describing what happened. */
  describe?(input: z.output<I>, output: O): string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyOp = OpDef<z.ZodType, any>;
const ops = new Map<string, AnyOp>();

export function defineOp<I extends z.ZodType, O>(def: OpDef<I, O>): OpDef<I, O> {
  ops.set(def.name, def as unknown as AnyOp);
  return def;
}

export function listOps(): AnyOp[] {
  return [...ops.values()];
}

export function getOp(name: string) {
  return ops.get(name);
}

function makeCtx(principal: Principal, sql: Tx): Ctx {
  const active = principal.grants;
  const ctx: Ctx = {
    principal,
    sql,
    facts: {},
    can(cap, brandId) {
      return active.some(
        (g) =>
          (g.brand_id === null || g.brand_id === brandId || brandId === null && g.brand_id === null) &&
          (g.capabilities.includes(cap) || cap === "read"),
      );
    },
    require(cap, brandId) {
      if (!ctx.can(cap, brandId)) {
        throw new ReachError(
          "FORBIDDEN",
          `${principal.name} lacks '${cap}' on ${brandId ? `brand '${brandId}'` : "the portfolio"}.`,
          [
            "Call `orient` to see your grants.",
            cap === "publish"
              ? "Without publish rights, leave the publication as a draft; a human can schedule it."
              : `Ask a human with 'admin' to grant '${cap}'.`,
          ],
          { capability: cap, brand: brandId },
        );
      }
    },
    autonomous(brandId) {
      return active.some((g) => (g.brand_id === null || g.brand_id === brandId) && g.autonomy && g.capabilities.includes("publish"));
    },
    readableBrands() {
      if (active.some((g) => g.brand_id === null)) return null;
      return [...new Set(active.map((g) => g.brand_id!))];
    },
  };
  return ctx;
}

export async function loadPrincipal(id: string): Promise<Principal> {
  const sql = db();
  const [p] = await sql<{ id: string; kind: Principal["kind"]; name: string; disabled_at: Date | null }[]>`
    select id, kind, name, disabled_at from principals where id = ${id}`;
  if (!p || p.disabled_at) throw new ReachError("UNAUTHENTICATED", "Unknown or disabled principal.", ["Check your REACH_TOKEN."]);
  const grants = await sql<Grant[]>`
    select brand_id, capabilities, autonomy from grants where principal_id = ${id} and revoked_at is null`;
  return { ...p, grants };
}

export async function principalFromToken(token: string | null | undefined): Promise<Principal> {
  if (!token) throw new ReachError("UNAUTHENTICATED", "Missing token.", ["Send `Authorization: Bearer <token>`, or set REACH_TOKEN for the CLI/MCP server."]);
  const [p] = await db()<{ id: string }[]>`select id from principals where token_hash = ${hash(token)} and disabled_at is null`;
  if (!p) throw new ReachError("UNAUTHENTICATED", "Token not recognised or revoked.", ["Ask a human with 'admin' to issue a new agent token."]);
  return loadPrincipal(p.id);
}

export interface ExecOptions {
  idempotencyKey?: string | null;
}

export type ExecResult<O = unknown> =
  | { ok: true; data: O; replayed?: boolean; event_id?: string }
  | { ok: false; error: ReturnType<ReachError["toJSON"]>; event_id?: string };

/**
 * The single execution path for every surface (HTTP, MCP, CLI, UI).
 * Validates input, checks idempotency, runs the operation in a transaction, writes the ledger.
 */
export async function execute(principal: Principal, opName: string, rawInput: unknown, opts: ExecOptions = {}): Promise<ExecResult> {
  const op = ops.get(opName);
  const started = Date.now();
  if (!op) {
    return {
      ok: false,
      error: new ReachError("NOT_FOUND", `No operation '${opName}'.`, ["List operations with GET /api/ops or the `help` CLI command."]).toJSON(),
    };
  }
  // Re-read the principal on every call: a disable or revoke must bite a session that is already
  // connected (stdio MCP, long-lived workers), not only the next one.
  try {
    principal = await loadPrincipal(principal.id);
  } catch (e) {
    return { ok: false, error: (e instanceof ReachError ? e : new ReachError("UNAUTHENTICATED", "Principal could not be loaded.", [])).toJSON() };
  }
  const parsed = op.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const err = new ReachError(
      "INVALID_INPUT",
      parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "),
      [`Check the input schema for '${opName}'.`],
      { issues: parsed.error.issues },
    );
    return { ok: false, error: err.toJSON() };
  }
  const input = parsed.data;
  const key = opts.idempotencyKey ?? null;
  const requestHash = hash({ op: opName, input });
  const sql = db();

  if (key) {
    const [prior] = await sql<{ id: bigint; request_hash: string; response: unknown }[]>`
      select id, request_hash, response from events
      where principal_id = ${principal.id} and op = ${opName} and idempotency_key = ${key} and outcome = 'ok'`;
    if (prior) {
      if (prior.request_hash !== requestHash) {
        return {
          ok: false,
          error: new ReachError(
            "IDEMPOTENCY_CONFLICT",
            `Idempotency key '${key}' was already used for a different '${opName}' request.`,
            ["Use a new idempotency key for a different request, or resend the original input to get the original result."],
            { event_id: String(prior.id) },
          ).toJSON(),
        };
      }
      return { ok: true, data: prior.response, replayed: true, event_id: String(prior.id) };
    }
  }

  const replay = async () => {
    if (!key) return null;
    const [prior] = await sql<{ id: bigint; request_hash: string; response: unknown }[]>`
      select id, request_hash, response from events
      where principal_id = ${principal.id} and op = ${opName} and idempotency_key = ${key} and outcome = 'ok'`;
    return prior && prior.request_hash === requestHash ? ({ ok: true, data: prior.response, replayed: true, event_id: String(prior.id) } as const) : null;
  };

  let ctxRef: Ctx | null = null;
  try {
    const result = await sql.begin(async (tx) => {
      const ctx = makeCtx(principal, tx);
      ctxRef = ctx;
      const out = await op.run(ctx, input);
      let eventId: string | undefined;
      if (!op.readOnly) {
        const [ev] = await tx<{ id: bigint }[]>`
          insert into events (principal_id, op, brand_id, subject, outcome, summary, data, idempotency_key, request_hash, response, duration_ms)
          values (${principal.id}, ${opName}, ${ctx.brand ?? null}, ${ctx.subject ?? null}, 'ok',
                  ${op.describe ? op.describe(input, out) : opName}, ${tx.json({ input, ...ctx.facts } as never)},
                  ${key}, ${requestHash}, ${tx.json(out as never)}, ${Date.now() - started})
          returning id`;
        eventId = String(ev.id);
      }
      return { out, eventId };
    });
    return { ok: true, data: result.out, event_id: result.eventId };
  } catch (e) {
    // Two in-flight requests with one idempotency key: the loser hits the unique index and rolls
    // back. Its caller should get the winner's result, not a DUPLICATE for work that succeeded.
    if ((e as { constraint_name?: string }).constraint_name === "events_idem") {
      const r = await replay();
      if (r) return r;
    }
    const err =
      e instanceof ReachError
        ? e
        : (e as { code?: string }).code === "23505"
          ? new ReachError("DUPLICATE", "This would create a duplicate.", ["Inspect the existing object instead of creating another."], {
              detail: (e as Error).message,
            })
          : new ReachError("INTERNAL", (e as Error).message, ["Retry once; if it persists, inspect the ledger for this operation."]);
    if (err.code === "INTERNAL") console.error(`[reach] ${opName} failed`, e);
    const c = ctxRef as Ctx | null;
    const [ev] = await sql<{ id: bigint }[]>`
      insert into events (principal_id, op, brand_id, subject, outcome, error_code, summary, data, idempotency_key, request_hash, duration_ms)
      values (${principal.id}, ${opName}, ${c?.brand ?? null}, ${c?.subject ?? null},
              ${err.code === "FORBIDDEN" ? "denied" : "error"}, ${err.code}, ${err.message.slice(0, 500)},
              ${sql.json({ input, recovery: err.recovery } as never)}, ${key}, ${requestHash}, ${Date.now() - started})
      returning id`;
    return { ok: false, error: err.toJSON(), event_id: String(ev.id) };
  }
}

/** JSON Schema for an operation's input — what agents read to learn how to call it. */
export function inputSchema(op: AnyOp) {
  return z.toJSONSchema(op.input, { io: "input", unrepresentable: "any" });
}
