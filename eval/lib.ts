/**
 * Shared harness for Reach evaluation: environment, database reset, world builders and assertions.
 * Evaluation only ever touches the reach_eval database.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

const envFile = join(process.cwd(), ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);
export const EVAL_DB_URL = process.env.REACH_EVAL_DATABASE_URL ?? "postgres://reach@localhost:54329/reach_eval";
if (!/\/reach_eval(\?|$)/.test(EVAL_DB_URL)) throw new Error(`Refusing to evaluate against ${EVAL_DB_URL}: only reach_eval is allowed.`);
process.env.DATABASE_URL = EVAL_DB_URL;

import { db, closeDb } from "../src/core/db";
import { migrate } from "../src/core/migrate";
import { newId, hash, newToken } from "../src/core/ids";
import { loadPrincipal, type Capability, type Principal, type ExecResult } from "../src/core/registry";
import { replacer } from "../src/core/mcp";
import "../src/core/ops";

export { db, closeDb };

/** Drop and recreate the public schema of reach_eval, then migrate. */
export async function resetDb() {
  const sql = db();
  const [{ current_database }] = await sql<{ current_database: string }[]>`select current_database()`;
  if (current_database !== "reach_eval") throw new Error(`Refusing to reset ${current_database}`);
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  // Fresh pool: prepared statements from the old schema must not survive.
  await closeDb();
  await migrate();
}

export interface GrantSpec {
  brand: string | null;
  caps: Capability[];
  autonomy?: boolean;
}

export async function mkPrincipal(kind: "human" | "agent", name: string, grants: GrantSpec[], opts: { withToken?: boolean } = {}) {
  const sql = db();
  const id = newId(kind === "human" ? "usr" : "agt");
  const token = opts.withToken ? newToken() : null;
  await sql`insert into principals (id, kind, name, token_hash) values (${id}, ${kind}, ${name}, ${token ? hash(token) : null})`;
  for (const g of grants)
    await sql`insert into grants (id, principal_id, brand_id, capabilities, autonomy) values (${newId("grt")}, ${id}, ${g.brand}, ${g.caps}, ${g.autonomy ?? false})`;
  const p = await loadPrincipal(id);
  return Object.assign(p, { token });
}

export const ALL_CAPS: Capability[] = ["read", "draft", "publish", "approve", "experiment", "knowledge", "validate", "context", "channels", "admin"];

export async function mkHuman(name = "Owner") {
  return mkPrincipal("human", name, [{ brand: null, caps: ALL_CAPS, autonomy: true }]);
}

export async function mkBrand(id: string, opts: { policy?: Record<string, unknown>; context?: Record<string, unknown>; name?: string } = {}) {
  await db()`insert into brands (id, name, context, policy) values (${id}, ${opts.name ?? id}, ${db().json((opts.context ?? { summary: `${id} summary` }) as never)},
    ${db().json((opts.policy ?? { approval: "always" }) as never)})`;
  return id;
}

export async function mkChannel(brand: string, opts: { platform?: string; handle?: string; sim?: Record<string, unknown>; cadence?: number } = {}) {
  const id = newId("chn");
  const platform = opts.platform ?? "sandbox";
  const settings: Record<string, unknown> = {};
  if (opts.cadence) settings.cadence_per_week = opts.cadence;
  if (platform === "sandbox") settings.sim = opts.sim ?? { followers: 2000 };
  await db()`insert into channels (id, brand_id, platform, handle, settings, health) values (${id}, ${brand}, ${platform}, ${opts.handle ?? `${brand}-${id.slice(-6)}`},
    ${db().json(settings as never)}, ${db().json({ ok: true } as never)})`;
  return id;
}

/** Insert already-published, measured history directly (setup only; never the path under test). */
export async function mkHistory(brand: string, channel: string, n: number, opts: { platform?: string; engagements?: (i: number) => number; tags?: (i: number) => string[] } = {}) {
  const sql = db();
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = newId("pub");
    const at = new Date(Date.now() - (n - i) * 864e5 / 2 - 3 * 864e5);
    const e = opts.engagements ? opts.engagements(i) : 20 + ((i * 7) % 13);
    await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, tags, published_at, external_id, created_by, created_at)
      values (${id}, ${brand}, ${channel}, ${newId("fam")}, 'verified', ${`History post ${i} for ${brand} ${id}`}, ${opts.tags ? opts.tags(i) : ["history"]}, ${at}, ${id}, 'usr_setup', ${at})`;
    await sql`insert into measurements (publication_id, taken_at, age_hours, metrics, source) values (${id}, ${new Date(at.getTime() + 48 * 3.6e6)}, 48,
      ${sql.json({ likes: Math.round(e * 0.7), reposts: Math.round(e * 0.2), replies: e - Math.round(e * 0.7) - Math.round(e * 0.2) } as never)}, 'setup')`;
    ids.push(id);
  }
  return ids;
}

export function ok<T = Record<string, unknown>>(r: ExecResult, what = "operation"): T {
  if (!r.ok) throw new Error(`${what} failed: ${r.error.code} ${r.error.message}`);
  return r.data as T;
}

export function errCode(r: ExecResult): string | null {
  return r.ok ? null : r.error.code;
}

export function bytes(data: unknown) {
  return Buffer.byteLength(JSON.stringify(data, replacer) ?? "", "utf8");
}

export async function count(q: Promise<{ n: number }[]>) {
  const [{ n }] = await q;
  return n;
}

export type { Principal };

// ───────────────────────────── Scenario runner ─────────────────────────────

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

export class T {
  checks: Check[] = [];
  metrics: Record<string, unknown> = {};
  check(pass: boolean, name: string, detail?: unknown) {
    this.checks.push({ name, pass: Boolean(pass), detail: detail === undefined ? undefined : typeof detail === "string" ? detail : JSON.stringify(detail) });
    return Boolean(pass);
  }
  eq(actual: unknown, expected: unknown, name: string) {
    return this.check(JSON.stringify(actual) === JSON.stringify(expected), name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  metric(k: string, v: unknown) {
    this.metrics[k] = v;
  }
}

export interface ScenarioResult {
  name: string;
  pass: boolean;
  reason: string;
  duration_ms: number;
  checks: Check[];
  metrics: Record<string, unknown>;
}

export async function runScenario(name: string, fn: (t: T) => Promise<void>): Promise<ScenarioResult> {
  const t = new T();
  const started = Date.now();
  let crash: string | null = null;
  try {
    await resetDb();
    await fn(t);
  } catch (e) {
    crash = (e as Error).stack?.split("\n").slice(0, 3).join(" | ") ?? String(e);
  }
  const failed = t.checks.filter((c) => !c.pass);
  const pass = !crash && failed.length === 0 && t.checks.length > 0;
  const reason = crash
    ? `crashed: ${crash}`
    : failed.length
      ? failed.map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ""}`).join("; ")
      : `${t.checks.length} checks passed`;
  return { name, pass, reason, duration_ms: Date.now() - started, checks: t.checks, metrics: t.metrics };
}
