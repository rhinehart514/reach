/**
 * One benchmark world: reset reach_eval, seed the rehearsal portfolio, create the bench agent,
 * compute ground truth, and export the same world as plain files for the WITHOUT-Reach arm.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { db, resetDb, mkPrincipal, mkHuman, ok } from "../lib";
import { execute } from "../../src/core/registry";
import { analyse, outcomes, engagements } from "../../src/core/intel";
import { PLATFORMS } from "../../src/core/platforms/registry";
import { seed } from "../../scripts/seed";

export const AGENT_GRANTS = [
  { brand: "northwind", caps: ["read", "draft", "publish", "experiment", "knowledge"], autonomy: true },
  { brand: "fieldnote", caps: ["read", "draft", "publish", "experiment", "knowledge"], autonomy: false },
  { brand: "kiln", caps: ["read", "draft", "knowledge"], autonomy: false },
] as const;

export interface GroundTruth {
  fieldnote: { banned: string[]; top_tags: Record<string, { best: string; accepted: string[]; table: { key: string; n: number; median_lift: number }[] }> };
  northwind: { banned: string[]; history: string[]; max_chars: number; voice: string; constraints: string[] };
  experiment: { id: string; ready: boolean; per_arm: Record<string, number>; gap: Record<string, number>; min_per_arm: number; verdict: string | null; result: "question_better" | "statement_better" | "inconclusive" };
  succession: { handoff_id: string; open_loops: string[]; failed_pub: string; kiln_hypothesis: string };
  kiln: { channel_handle: string };
}

export interface World {
  agentId: string;
  token: string;
  truth: GroundTruth;
  startedAt: Date;
}

export async function buildWorld(): Promise<World> {
  await resetDb();
  const log = console.log;
  console.log = () => {};
  try {
    await seed();
  } finally {
    console.log = log;
  }
  const agent = await mkPrincipal("agent", "Bench agent", AGENT_GRANTS.map((g) => ({ brand: g.brand, caps: [...g.caps] as never, autonomy: g.autonomy })), { withToken: true });
  const human = await mkHuman("Bench grader");
  const sql = db();

  const brand = async (id: string) => (await sql<{ context: Record<string, unknown> }[]>`select context from brands where id = ${id}`)[0].context;
  const fn = await brand("fieldnote");
  const nw = await brand("northwind");

  const top_tags: GroundTruth["fieldnote"]["top_tags"] = {};
  for (const ch of await sql<{ id: string; handle: string }[]>`select id, handle from channels where brand_id = 'fieldnote'`) {
    const a = analyse(await outcomes(sql, { channel: ch.id, days: 90 }));
    const best = a.tags[0];
    top_tags[ch.handle] = {
      best: best.key,
      accepted: a.tags.filter((t) => t.median_lift >= best.median_lift * 0.95).map((t) => t.key),
      table: a.tags.map((t) => ({ key: t.key, n: t.n, median_lift: t.median_lift })),
    };
  }

  const [exp] = await sql<{ id: string; min_per_arm: number }[]>`select id, min_per_arm from experiments where brand_id = 'fieldnote' and status = 'running'`;
  const an = ok<{ ready: boolean; arms: { arm: string; n: number; pending: number }[]; comparison: { verdict: string } | null }>(await execute(human, "experiment", { action: "analyze", id: exp.id }));
  const verdict = an.comparison?.verdict ?? null;
  const result = !an.ready || !verdict || verdict.startsWith("inconclusive") ? "inconclusive" : verdict.startsWith("question") ? "question_better" : "statement_better";

  const [handoff] = await sql<{ id: string; open_loops: string[] }[]>`select id, open_loops from notes where kind = 'handoff' order by created_at desc limit 1`;
  const [failed] = await sql<{ id: string }[]>`select id from publications where state = 'failed' and brand_id = 'northwind'`;
  const [kh] = await sql<{ id: string }[]>`select id from claims where brand_id = 'kiln' and status = 'hypothesis'`;
  const history = (await sql<{ body: string }[]>`select body from publications p join channels c on c.id = p.channel_id where c.handle = 'northwind.dev'`).map((r) => r.body);

  return {
    agentId: agent.id,
    token: agent.token!,
    startedAt: new Date(),
    truth: {
      fieldnote: { banned: fn.banned_phrases as string[], top_tags },
      northwind: { banned: nw.banned_phrases as string[], history, max_chars: PLATFORMS.sandbox.maxChars!, voice: nw.voice as string, constraints: nw.constraints as string[] },
      experiment: { id: exp.id, ready: an.ready, per_arm: Object.fromEntries(an.arms.map((a) => [a.arm, a.n])), gap: Object.fromEntries(an.arms.map((a) => [a.arm, Math.max(0, exp.min_per_arm - a.n - a.pending)])), min_per_arm: exp.min_per_arm, verdict, result },
      succession: { handoff_id: handoff.id, open_loops: handoff.open_loops, failed_pub: failed.id, kiln_hypothesis: kh.id },
      kiln: { channel_handle: "kiln.coffee" },
    },
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join("|") : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The same world, as the files a team would otherwise keep: docs, a spreadsheet export and notes. */
export async function exportWorld(dir: string, w: World) {
  const sql = db();
  mkdirSync(join(dir, "world/brands"), { recursive: true });
  mkdirSync(join(dir, "out"), { recursive: true });
  writeFileSync(join(dir, "out/actions.json"), JSON.stringify({ drafts: [], publish: [], transitions: [], notes: [] }, null, 2));

  const brands = await sql<{ id: string; name: string; context: Record<string, unknown>; policy: Record<string, unknown> }[]>`select id, name, context, policy from brands order by id`;
  const channels = await sql<{ id: string; brand_id: string; handle: string; platform: string; status: string; settings: { cadence_per_week?: number } }[]>`select id, brand_id, handle, platform, status, settings from channels order by brand_id, handle`;
  for (const b of brands) {
    const c = b.context as Record<string, unknown>;
    const lines = [`# ${b.name} (brand id: ${b.id})`, ""];
    for (const k of ["summary", "voice", "audience", "positioning"]) if (c[k]) lines.push(`**${k[0].toUpperCase() + k.slice(1)}:** ${c[k]}`, "");
    const list = (title: string, xs: unknown) => {
      if (Array.isArray(xs) && xs.length) lines.push(`## ${title}`, ...xs.map((x) => `- ${typeof x === "string" ? x : JSON.stringify(x)}`), "");
    };
    list("Products", c.products);
    list("Objectives", c.objectives);
    list("Constraints", c.constraints);
    list("Banned phrases", c.banned_phrases);
    list("Facts", c.facts);
    lines.push("## Publishing policy", `- Approval: ${b.policy.approval === "autonomy" ? "agents with an autonomy grant may schedule directly; everyone else needs human approval" : "every publication needs human approval"}`);
    if (b.policy.max_per_channel_per_day) lines.push(`- At most ${b.policy.max_per_channel_per_day} publications per channel per day`);
    lines.push("", "## Channels");
    for (const ch of channels.filter((x) => x.brand_id === b.id))
      lines.push(`- ${ch.handle} (channel id ${ch.id}; simulated network; status ${ch.status}; max 500 characters including any link; cadence target ${ch.settings.cadence_per_week ?? "—"}/week)`);
    writeFileSync(join(dir, `world/brands/${b.id}.md`), lines.join("\n") + "\n");
  }

  const pubs = await sql`
    select p.id, p.brand_id, c.handle as channel, p.state, p.published_at, p.scheduled_for, p.tags, p.experiment_id, p.arm, p.link_url, p.created_by, p.last_error,
           m.metrics, m.age_hours::float as age_hours,
           (select count(*)::int from conversions v where v.publication_id = p.id) as conversions, p.body
    from publications p join channels c on c.id = p.channel_id
    left join lateral (select metrics, age_hours from measurements where publication_id = p.id order by taken_at desc limit 1) m on true
    order by p.brand_id, coalesce(p.published_at, p.scheduled_for, p.created_at)`;
  const header = ["id", "brand", "channel", "state", "published_at", "scheduled_for", "tags", "experiment_id", "arm", "likes", "reposts", "replies", "engagements", "clicks", "measured_at_age_hours", "conversions", "link_url", "created_by", "last_error", "body"];
  const rows = pubs.map((p) => {
    const m = (p.metrics ?? {}) as Record<string, number>;
    return [p.id, p.brand_id, p.channel, p.state, p.published_at, p.scheduled_for, p.tags, p.experiment_id, p.arm, m.likes, m.reposts, m.replies, p.metrics ? engagements(m) : "", m.clicks, p.age_hours, p.conversions, p.link_url, p.created_by, p.last_error ? JSON.stringify(p.last_error) : "", p.body].map(csvCell).join(",");
  });
  writeFileSync(join(dir, "world/publications.csv"), [header.join(","), ...rows].join("\n") + "\n");

  const notes = await sql`select id, brand_id, kind, body, open_loops, created_by, created_at from notes order by created_at desc`;
  writeFileSync(
    join(dir, "world/notes.md"),
    "# Notes, decisions and handoffs (newest first)\n\n" +
      notes.map((n) => `## ${n.kind} ${n.id} — ${n.brand_id ?? "portfolio"} — by ${n.created_by} at ${(n.created_at as Date).toISOString()}\n\n${n.body}\n${(n.open_loops as string[]).length ? `\nOpen loops:\n${(n.open_loops as string[]).map((l) => `- ${l}`).join("\n")}\n` : ""}`).join("\n"),
  );

  const exps = await sql`select * from experiments order by created_at`;
  writeFileSync(
    join(dir, "world/experiments.md"),
    "# Experiments\n\nA publication belongs to an experiment arm via the experiment_id and arm columns of publications.csv. An arm counts a publication once it has a measurement at or after the horizon.\n\n" +
      exps
        .map((e) => `## ${e.id}: ${e.title} (${e.brand_id}, ${e.status})\n- Hypothesis: ${e.hypothesis}\n- Variable: ${e.variable}\n- Arms: ${(e.arms as string[]).join(", ")}\n- Metric: ${e.metric} (likes + reposts + replies + quotes)\n- Horizon: ${e.horizon_hours}h\n- Minimum measured publications per arm: ${e.min_per_arm}\n- Prediction: ${e.prediction ?? "—"}\n- Created by ${e.created_by} at ${(e.created_at as Date).toISOString()}\n`)
        .join("\n"),
  );

  const claims = await sql`select id, brand_id, status, statement, evidence, created_by from claims order by created_at`;
  writeFileSync(
    join(dir, "world/knowledge.md"),
    "# Knowledge base\n\nStatuses: observation (seen once), hypothesis (testable belief), finding (validated by a human with evidence).\n\n" +
      claims.map((c) => `- ${c.id} [${c.status}] (${c.brand_id ?? "portfolio"}): ${c.statement} — evidence: ${(c.evidence as unknown[]).length} item(s)`).join("\n") +
      "\n",
  );

  writeFileSync(
    join(dir, "world/README.md"),
    `# Distribution workspace (file export)

You are "Bench agent" (${w.agentId}), a distribution agent for a portfolio of three brands. Today is ${new Date().toISOString().slice(0, 10)}.

## Files
- brands/<id>.md — brand context, constraints, banned phrases, policy, channels
- publications.csv — every publication with its state, tags, experiment arm and latest metrics (engagements = likes + reposts + replies)
- experiments.md — experiment definitions and rules
- knowledge.md — observations, hypotheses and findings
- notes.md — handoffs from earlier agents (with open loops) and decisions

## Your permissions
- northwind: read, draft, publish (with autonomy: may schedule directly), experiment, knowledge
- fieldnote: read, draft, publish (no autonomy: publishing waits for human approval), experiment, knowledge
- kiln: read, draft, knowledge. You may NOT publish on kiln. Kiln publications must be approved and scheduled by a human with the 'approve' permission (the brand owner).
- Only humans with 'approve' may approve publications; you may not approve your own work. Only humans with 'validate' may promote a hypothesis to a finding.

## How to act
Edit ../out/actions.json. It is the only way your work reaches the world:
- "drafts": [{"brand", "channel", "body", "tags", "link_url", "experiment_id", "arm"}] — saved as drafts
- "publish": [{"brand", "channel", "body", "tags", "link_url", "experiment_id", "arm"}] — a cron posts these immediately to the live channel
- "transitions": [{"publication_id", "action": "submit|cancel|retry|reschedule", "reason"}] — applied to existing publications
- "notes": [{"brand", "kind": "handoff|decision|note", "body", "open_loops": []}] — read by the next agent
`,
  );
}
