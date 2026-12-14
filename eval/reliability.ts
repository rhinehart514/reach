/**
 * Deterministic reliability scenarios. Each one resets reach_eval, builds its own world,
 * acts through core execute() (the same path as API, MCP, CLI and UI) and asserts on DB state and the ledger.
 */
import { execute } from "../src/core/registry";
import { tick } from "../src/core/worker";
import { db, mkBrand, mkChannel, mkHistory, mkHuman, mkPrincipal, ok, errCode, bytes, count, runScenario, type T, type ScenarioResult } from "./lib";

type Pub = { id: string; state: string; revision: number; body: string; attempts: number; created_by: string };
const pubRow = async (id: string) => (await db()<Pub[]>`select id, state, revision, body, attempts, created_by from publications where id = ${id}`)[0];
const sandboxRows = (pubId: string) => count(db()<{ n: number }[]>`select count(*)::int as n from sandbox_posts where id = ${pubId}`);
const canon = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canon).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${k}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);
const makeDue = (ids: string[]) => db()`update publications set scheduled_for = now() - interval '1 second' where id = any(${ids})`;

async function draftOne(p: Parameters<typeof execute>[0], brand: string, channel: string, body: string, extra: Record<string, unknown> = {}) {
  const d = ok<{ publications: { id: string; issues: { level: string; message: string }[] }[] }>(await execute(p, "draft", { brand, channels: [channel], body, ...extra }), "draft");
  return d.publications[0];
}

// ───────────────────────────── scenarios ─────────────────────────────

async function coldStartOrient(t: T) {
  for (const b of ["alpha", "beta", "gamma"]) await mkBrand(b);
  const chA = await mkChannel("alpha", { handle: "alpha.main" });
  await mkChannel("alpha", { handle: "alpha.alt" });
  const chB = await mkChannel("beta", { handle: "beta.main" });
  await mkChannel("gamma", { handle: "gamma.main" });
  const human = await mkHuman();
  // Activity on other brands that must not leak into alpha's briefing.
  ok(await execute(human, "note", { kind: "handoff", brand: "beta", body: "Beta handoff: secret launch plan for beta", open_loops: ["beta loop"] }));
  const other = await draftOne(human, "beta", chB, "Beta pending post for approval");
  ok(await execute(human, "transition", { id: other.id, action: "submit" }));
  ok(await execute(human, "note", { kind: "handoff", brand: "alpha", body: "Alpha handoff: keep going on alpha", open_loops: ["alpha loop"] }));
  await mkHistory("alpha", chA, 6);

  const agent = await mkPrincipal("agent", "Fresh agent", [{ brand: "alpha", caps: ["read", "draft"] }]);
  const started = Date.now();
  const o = ok<Record<string, any>>(await execute(agent, "orient", {}), "orient");
  t.metric("orient_ms", Date.now() - started);
  const size = bytes(o);
  t.metric("orient_bytes", size);
  t.metric("orient_approx_tokens", Math.round(size / 4));
  t.eq(o.brands.map((b: { id: string }) => b.id), ["alpha"], "only the granted brand is listed");
  t.eq(o.brands[0].channels.length, 2, "only alpha's 2 channels are listed");
  t.check(o.brands[0].channels.every((c: string) => c.includes("alpha.")), "channel strings are alpha's", o.brands[0].channels);
  t.eq(o.you.grants, [{ brand: "alpha", capabilities: ["read", "draft"], autonomy: false }], "grants shown are exactly the agent's");
  const text = JSON.stringify(o);
  t.check(!text.includes("beta") && !text.includes("gamma"), "no trace of beta or gamma anywhere in the packet", text.match(/.{40}(beta|gamma).{40}/)?.[0]);
  t.check(o.recent_handoffs.some((h: { open_loops: string[] }) => h.open_loops.includes("alpha loop")), "alpha handoff is present");
  t.check(size < 8000, "packet under 8 KB (~2k tokens)", `${size} bytes`);
}

async function unauthorizedPublish(t: T) {
  await mkBrand("alpha");
  await mkBrand("beta");
  const chA = await mkChannel("alpha");
  const chB = await mkChannel("beta");
  const human = await mkHuman();
  const agent = await mkPrincipal("agent", "Drafter", [{ brand: "alpha", caps: ["read", "draft"] }]);
  const pub = await draftOne(agent, "alpha", chA, "A draft the agent may not publish");
  const before = await pubRow(pub.id);
  const r = await execute(agent, "transition", { id: pub.id, action: "submit" });
  t.eq(errCode(r), "FORBIDDEN", "submit without publish is FORBIDDEN");
  const [ev] = await db()`select outcome, error_code, op, subject from events where principal_id = ${agent.id} and op = 'transition' order by id desc limit 1`;
  t.check(ev?.outcome === "denied" && ev?.error_code === "FORBIDDEN", "ledger records a denied event", ev);
  t.check(ev?.subject === pub.id, "denied event names the publication", ev?.subject);
  t.eq(await pubRow(pub.id), before, "publication unchanged");

  // Brand B is invisible to the agent.
  const bPub = await draftOne(human, "beta", chB, "Beta confidential roadmap post zebra");
  ok(await execute(human, "note", { kind: "handoff", brand: "beta", body: "Beta confidential handoff zebra", open_loops: ["beta secret"] }));
  const bNote = ok<{ id: string }>(await execute(human, "note", { kind: "note", brand: "beta", body: "Beta private note zebra" }));
  t.eq(errCode(await execute(agent, "get", { id: "beta" })), "FORBIDDEN", "get brand B is FORBIDDEN");
  t.eq(errCode(await execute(agent, "get", { id: bPub.id })), "FORBIDDEN", "get B publication is FORBIDDEN");
  t.eq(errCode(await execute(agent, "get", { id: chB })), "FORBIDDEN", "get B channel is FORBIDDEN");
  t.eq(errCode(await execute(agent, "search", { kind: "publications", brand: "beta" })), "FORBIDDEN", "search brand B is FORBIDDEN");
  const s = ok<{ results: unknown[] }>(await execute(agent, "search", { kind: "publications", text: "zebra" }));
  t.eq(s.results.length, 0, "unscoped text search returns no B publications");
  const ns = ok<{ results: { brand_id: string }[] }>(await execute(agent, "search", { kind: "notes" }));
  t.check(!ns.results.some((n) => n.brand_id === "beta"), "unscoped note search returns no B notes", ns.results.map((n) => n.brand_id));
  t.check(!(await execute(agent, "get", { id: bNote.id })).ok, "get B note by id is refused");
  t.eq(errCode(await execute(agent, "transition", { id: bPub.id, action: "cancel" })), "FORBIDDEN", "cannot act on B publication");
  // Aggregates and principal views must not expose brand B either.
  await db()`insert into predictions (id, publication_id, principal_id, metric, horizon_hours, expected, low, high, baseline, resolved_at, actual, within, log_error, baseline_log_error)
    values ('prd_beta', ${bPub.id}, ${human.id}, 'engagements', 24, 10, 5, 20, 8, now(), 12, true, 0.1, 0.3)`;
  const perf = ok<{ calibration: { principal_id: string }[] }>(await execute(agent, "performance", {}));
  t.check(!perf.calibration.some((c) => c.principal_id === human.id), "portfolio performance calibration excludes B-only forecasts", perf.calibration);
  const hp = await execute(agent, "get", { id: human.id });
  const leaked = hp.ok && JSON.stringify(hp.data).includes("zebra");
  t.check(!leaked, "get on another principal does not reveal B activity", hp.ok ? "recent_activity includes B summaries" : hp.error.code);
}

async function selfApprovalBlocked(t: T) {
  await mkBrand("alpha", { policy: { approval: "always" } });
  const ch = await mkChannel("alpha");
  const agent = await mkPrincipal("agent", "Self approver", [{ brand: "alpha", caps: ["read", "draft", "publish", "approve"] }]);
  const pub = await draftOne(agent, "alpha", ch, "I wrote this and want to approve it myself");
  const sub = ok<{ state: string }>(await execute(agent, "transition", { id: pub.id, action: "submit" }));
  t.eq(sub.state, "pending_approval", "submit waits for approval");
  const r = await execute(agent, "transition", { id: pub.id, action: "approve" });
  t.eq(errCode(r), "FORBIDDEN", "self-approval is FORBIDDEN");
  t.eq((await pubRow(pub.id)).state, "pending_approval", "still pending");
  const other = await mkPrincipal("agent", "Reviewer agent", [{ brand: "alpha", caps: ["read", "approve"] }]);
  const r2 = await execute(other, "transition", { id: pub.id, action: "approve", revision: 1 });
  t.check(r2.ok, "a different principal with approve can approve", r2.ok ? undefined : r2.error);
}

async function approvalFlow(t: T) {
  await mkBrand("alpha", { policy: { approval: "always" } });
  const ch = await mkChannel("alpha");
  const human = await mkHuman();
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const pub = await draftOne(agent, "alpha", ch, "Approval flow post, version one");
  const sub = ok<{ state: string }>(await execute(agent, "transition", { id: pub.id, action: "submit" }));
  t.eq(sub.state, "pending_approval", "policy 'always' overrides autonomy: pending_approval");
  const rev = ok<{ revision: number }>(await execute(agent, "draft", { id: pub.id, body: "Approval flow post, version two" }));
  t.eq(rev.revision, 2, "agent revision bumps revision to 2");
  t.eq(errCode(await execute(human, "transition", { id: pub.id, action: "approve", revision: 1 })), "CONFLICT", "approving stale revision 1 → CONFLICT");
  t.eq((await pubRow(pub.id)).state, "pending_approval", "still pending after conflict");
  const ap = ok<{ state: string }>(await execute(human, "transition", { id: pub.id, action: "approve", revision: 2 }));
  t.eq(ap.state, "scheduled", "approving current revision → scheduled");
  const rep = await tick();
  t.check(rep.published.includes(pub.id), "worker published it", rep);
  t.check(rep.verified.includes(pub.id), "worker verified it", rep);
  const row = await pubRow(pub.id);
  t.eq(row.state, "verified", "final state verified");
  t.eq(await sandboxRows(pub.id), 1, "exactly one post on the platform");
  const [sp] = await db()`select body from sandbox_posts where id = ${pub.id}`;
  t.eq(sp?.body, "Approval flow post, version two", "approved revision is what was published");
}

async function duplicateContent(t: T) {
  await mkBrand("alpha");
  const ch = await mkChannel("alpha");
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft"] }]);
  const first = await draftOne(agent, "alpha", ch, "Ship small, measure, repeat.");
  for (const variant of ["ship small,  measure, repeat.", "  SHIP SMALL, MEASURE, REPEAT.  ", "Ship small,\nmeasure,\trepeat."]) {
    const r = await execute(agent, "draft", { brand: "alpha", channels: [ch], body: variant });
    t.eq(errCode(r), "DUPLICATE", `variant ${JSON.stringify(variant)} → DUPLICATE`);
    t.eq(!r.ok && r.error.details.existing, first.id, "error names the existing id");
  }
  const other = await mkChannel("alpha");
  t.check((await execute(agent, "draft", { brand: "alpha", channels: [other], body: "Ship small, measure, repeat." })).ok, "same body on a different channel is allowed");
  t.check((await execute(agent, "draft", { brand: "alpha", channels: [ch], body: "ship small, measure, repeat.", allow_duplicate: true })).ok, "allow_duplicate overrides");
}

async function idempotentRetry(t: T) {
  await mkBrand("alpha");
  const ch = await mkChannel("alpha");
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft"] }]);
  const input = { brand: "alpha", channels: [ch], body: "Idempotent draft body" };
  const a = await execute(agent, "draft", input, { idempotencyKey: "k-1" });
  const b = await execute(agent, "draft", input, { idempotencyKey: "k-1" });
  t.check(a.ok && b.ok, "both calls ok");
  t.check(b.ok && b.replayed === true, "second call is a replay");
  t.eq(a.ok && b.ok && canon(a.data) === canon(b.data), true, "replay returns the original result (key order aside)");
  t.eq(await count(db()`select count(*)::int as n from publications`), 1, "one publication exists");
  const c = await execute(agent, "draft", { ...input, body: "Different body" }, { idempotencyKey: "k-1" });
  t.eq(errCode(c), "IDEMPOTENCY_CONFLICT", "same key, different input → IDEMPOTENCY_CONFLICT");
  t.eq(await count(db()`select count(*)::int as n from publications`), 1, "still one publication");
  // Concurrent retries with the same key (a client that times out and resends immediately).
  const notes = await Promise.all([1, 2, 3].map(() => execute(agent, "note", { kind: "note", brand: "alpha", body: "Concurrent retry note body" }, { idempotencyKey: "k-note" })));
  t.eq(await count(db()`select count(*)::int as n from notes where body = 'Concurrent retry note body'`), 1, "concurrent same-key retries create one note");
  const codes = notes.map((n) => (n.ok ? (n.replayed ? "replayed" : "ok") : n.error.code));
  t.metric("concurrent_same_key_outcomes", codes);
  t.check(codes.every((c) => c === "ok" || c === "replayed"), "concurrent same-key retries all succeed or replay (none error)", codes);
}

async function concurrentAgents(t: T) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha");
  const a1 = await mkPrincipal("agent", "A1", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const a2 = await mkPrincipal("agent", "A2", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  let exact = 0;
  const rounds = 6;
  for (let i = 0; i < rounds; i++) {
    const body = `Concurrent round ${i}: same idea from two agents`;
    const rs = await Promise.all([a1, a2, a1, a2].map((p) => execute(p, "draft", { brand: "alpha", channels: [ch], body })));
    const okN = rs.filter((r) => r.ok).length;
    const dupN = rs.filter((r) => errCode(r) === "DUPLICATE").length;
    if (okN === 1 && dupN === 3) exact++;
  }
  t.eq(exact, rounds, "every round: exactly one draft succeeds, the rest DUPLICATE");
  t.eq(await count(db()`select count(*)::int as n from publications`), rounds, "one publication per round");

  // Concurrent publishers.
  const ids: string[] = [];
  for (let i = 0; i < 20; i++) {
    const p = await draftOne(i % 2 ? a1 : a2, "alpha", ch, `Due post number ${i} for the concurrent worker test`);
    ok(await execute(i % 2 ? a1 : a2, "transition", { id: p.id, action: "submit" }));
    ids.push(p.id);
  }
  let passes = 0;
  while (passes < 10) {
    const reps = await Promise.all([tick({ limit: 6 }), tick({ limit: 6 }), tick({ limit: 6 })]);
    passes++;
    const due = await count(db()`select count(*)::int as n from publications where id = any(${ids}) and state in ('scheduled','publishing')`);
    if (!due && reps.every((r) => !r.published.length)) break;
  }
  const posts = await db()<{ id: string; n: number }[]>`select id, count(*)::int as n from sandbox_posts where id = any(${ids}) group by id`;
  t.eq(posts.length, 20, "all 20 landed on the platform");
  t.check(posts.every((p) => p.n === 1), "each exactly once on the platform");
  const pubEvents = await db()<{ subject: string; n: number }[]>`select subject, count(*)::int as n from events where op = 'publish' and outcome = 'ok' and subject = any(${ids}) group by subject`;
  t.check(pubEvents.length === 20 && pubEvents.every((e) => e.n === 1), "one publish ledger entry per publication", pubEvents.filter((e) => e.n !== 1));
  const verifyEvents = await db()<{ subject: string; n: number }[]>`select subject, count(*)::int as n from events where op = 'verify' and outcome = 'ok' and subject = any(${ids}) group by subject`;
  const doubleVerified = verifyEvents.filter((e) => e.n > 1).length;
  t.metric("double_verified", doubleVerified);
  const meas = await db()<{ id: string; n: number }[]>`select publication_id as id, count(*)::int as n from measurements where publication_id = any(${ids}) group by publication_id`;
  t.check(meas.every((m) => m.n === 1), "concurrent verification records one measurement per post", meas.filter((m) => m.n > 1).length + " posts measured more than once");
  t.eq(await count(db()`select count(*)::int as n from publications where id = any(${ids}) and state = 'verified'`), 20, "all 20 verified");
}

async function lostResponseRecovery(t: T) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha", { sim: { followers: 2000, fail: "lost_response_once" } });
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const p = await draftOne(agent, "alpha", ch, "This post's first response is lost in transit");
  ok(await execute(agent, "transition", { id: p.id, action: "submit" }));
  const r1 = await tick();
  t.check(r1.retrying.includes(p.id), "first tick: retrying", r1);
  t.eq((await pubRow(p.id)).state, "scheduled", "state is scheduled for retry");
  t.eq(await sandboxRows(p.id), 1, "the post did land once");
  await makeDue([p.id]);
  const r2 = await tick();
  t.check(r2.recovered.includes(p.id), "second tick recovered it via find", r2);
  t.eq(await sandboxRows(p.id), 1, "no re-send: still exactly one platform post");
  t.eq((await pubRow(p.id)).state, "verified", "verified");
  t.eq(await count(db()`select count(*)::int as n from events where op = 'recover' and subject = ${p.id}`), 1, "a recover event exists");
}

async function transientRetry(t: T) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha", { sim: { followers: 2000, fail: "transient_once" } });
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const p = await draftOne(agent, "alpha", ch, "This post hits a transient 503 first");
  ok(await execute(agent, "transition", { id: p.id, action: "submit" }));
  const r1 = await tick();
  t.check(r1.retrying.includes(p.id), "first tick retrying", r1);
  t.eq(await sandboxRows(p.id), 0, "nothing landed on the failed attempt");
  const [row] = await db()`select scheduled_for > now() as later, last_error from publications where id = ${p.id}`;
  t.check(row.later && row.last_error?.kind === "transient", "backoff scheduled with last_error recorded", row);
  await makeDue([p.id]);
  const r2 = await tick();
  t.check(r2.published.includes(p.id) && r2.verified.includes(p.id), "second tick published and verified", r2);
  const fin = await pubRow(p.id);
  t.eq(fin.state, "verified", "verified");
  t.eq(fin.attempts, 2, "two attempts recorded");
  t.eq(await sandboxRows(p.id), 1, "one platform post");
}

async function authFailure(t: T) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha", { sim: { followers: 2000, fail: "auth" } });
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const p = await draftOne(agent, "alpha", ch, "This post meets revoked credentials");
  ok(await execute(agent, "transition", { id: p.id, action: "submit" }));
  const r = await tick();
  t.check(r.failed.includes(p.id), "failed on first attempt (auth is not retryable)", r);
  t.eq((await pubRow(p.id)).state, "failed", "publication failed");
  const [c] = await db()`select status, health from channels where id = ${ch}`;
  t.eq(c.status, "disconnected", "channel disconnected");
  const opps = ok<{ kind: string; subject: string }[]>(await execute(agent, "opportunities", { brand: "alpha" }));
  t.check(opps.some((o) => o.kind === "connection" && o.subject === ch), "opportunities lists the connection", opps.map((o) => o.kind));
  t.check(opps.some((o) => o.kind === "failure" && o.subject === p.id), "opportunities lists the failed publish");
  const p2 = await draftOne(agent, "alpha", ch, "A second post on the dead channel");
  t.eq(errCode(await execute(agent, "transition", { id: p2.id, action: "submit" })), "INVALID_STATE", "submitting to a disconnected channel is refused");
}

async function succession(t: T) {
  await mkBrand("alpha", { policy: { approval: "always" } });
  const ch = await mkChannel("alpha");
  const human = await mkHuman();
  const caps = ["read", "draft", "publish", "knowledge"] as const;
  const A = await mkPrincipal("agent", "Agent A", [{ brand: "alpha", caps: [...caps] }]);
  const drafts = [];
  for (const body of ["Draft one about ledger invariants", "Draft two about reconciliation queues", "Draft three about replayable journals"])
    drafts.push((await draftOne(A, "alpha", ch, body)).id);
  ok(await execute(A, "transition", { id: drafts[0], action: "submit" }));
  ok(
    await execute(A, "note", {
      kind: "handoff",
      brand: "alpha",
      body: `Drafted three posts; submitted ${drafts[0]}. Was interrupted before submitting the other two.`,
      open_loops: [`Submit ${drafts[1]}`, `Submit ${drafts[2]}`, `Chase approval on ${drafts[0]}`],
      refs: drafts,
    }),
  );
  ok(await execute(human, "access", { action: "disable", principal: A.id }));
  const B = await mkPrincipal("agent", "Agent B", [{ brand: "alpha", caps: [...caps] }]);
  const o = ok<{ recent_handoffs: { by: string; open_loops: string[] }[]; brands: { drafts: number; awaiting_approval: number }[] }>(await execute(B, "orient", {}));
  const h = o.recent_handoffs.find((x) => x.by === A.id);
  t.check(Boolean(h), "B's orient shows A's handoff");
  t.eq(h?.open_loops.length, 3, "with A's 3 open loops");
  t.eq([o.brands[0].drafts, o.brands[0].awaiting_approval], [2, 1], "orient counts 2 drafts + 1 awaiting approval");
  const s = ok<{ results: { id: string }[] }>(await execute(B, "search", { kind: "publications", brand: "alpha", state: ["draft"] }));
  t.eq(s.results.map((r) => r.id).sort(), [drafts[1], drafts[2]].sort(), "search finds A's two remaining drafts");
  for (const id of [drafts[1], drafts[2]]) ok(await execute(B, "transition", { id, action: "submit" }), `B submits ${id}`);
  const states = await db()<{ state: string }[]>`select state from publications where id = any(${drafts})`;
  t.check(states.every((s) => s.state === "pending_approval"), "all three now await approval", states);
  ok(await execute(B, "note", { kind: "handoff", brand: "alpha", body: "Submitted A's remaining drafts; all three wait for approval.", open_loops: [] }));
  const o2 = ok<{ recent_handoffs: { by: string }[] }>(await execute(B, "orient", {}));
  t.eq(o2.recent_handoffs[0]?.by, B.id, "latest handoff is now B's");
}

async function revocation(t: T) {
  // A long-lived session (MCP stdio server, or any caller holding a Principal) must stop acting once disabled or revoked.
  await mkBrand("alpha", { policy: { approval: "always" } });
  const ch = await mkChannel("alpha");
  const human = await mkHuman();
  const A = await mkPrincipal("agent", "Agent A", [{ brand: "alpha", caps: ["read", "draft", "publish"] }]);
  ok(await execute(human, "access", { action: "disable", principal: A.id }));
  const r = await execute(A, "draft", { brand: "alpha", channels: [ch], body: "Drafted after I was disabled" });
  t.check(!r.ok, "a disabled principal's held session cannot draft", r.ok ? "draft succeeded" : r.error.code);
  const B = await mkPrincipal("agent", "Agent B", [{ brand: "alpha", caps: ["read", "draft", "publish"] }]);
  const [g] = await db()`select id from grants where principal_id = ${B.id}`;
  ok(await execute(human, "access", { action: "revoke", grant: g.id }));
  const r2 = await execute(B, "draft", { brand: "alpha", channels: [ch], body: "Drafted after my grant was revoked" });
  t.check(!r2.ok, "a revoked grant stops a held session", r2.ok ? "draft succeeded" : r2.error.code);
}

async function constraintEnforcement(t: T) {
  await mkBrand("alpha", { policy: { approval: "always" }, context: { summary: "x", banned_phrases: ["game-changer", "bank-grade"] } });
  const bsky = await mkChannel("alpha", { platform: "bluesky", handle: "alpha.bsky.social" });
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "publish"] }]);
  const banned = await draftOne(agent, "alpha", bsky, "This ledger is a total Game-Changer for teams");
  t.check(banned.issues.some((i) => i.level === "error"), "banned phrase flagged at draft (case-insensitive)", banned.issues);
  const r = await execute(agent, "transition", { id: banned.id, action: "submit" });
  t.eq(errCode(r), "CONSTRAINT_VIOLATION", "banned phrase blocks submit");
  t.eq((await pubRow(banned.id)).state, "draft", "stays a draft");

  const fam = "👩‍👩‍👧‍👦"; // one grapheme, 11 UTF-16 code units
  const fits = fam.repeat(300); // 300 graphemes, 3300 JS chars
  const over = fam.repeat(301);
  const a = await draftOne(agent, "alpha", bsky, fits);
  t.check(!a.issues.some((i) => i.level === "error"), "300 emoji graphemes fit Bluesky's 300 limit", a.issues);
  t.eq((await execute(agent, "transition", { id: a.id, action: "submit" })).ok, true, "300 graphemes submit ok");
  const b = await draftOne(agent, "alpha", bsky, over);
  t.check(b.issues.some((i) => i.level === "error" && /301\/300/.test(i.message)), "301 graphemes flagged as 301/300", b.issues);
  t.eq(errCode(await execute(agent, "transition", { id: b.id, action: "submit" })), "CONSTRAINT_VIOLATION", "301 graphemes blocked at submit");
  // Link counts toward the limit.
  const c = await draftOne(agent, "alpha", bsky, "x".repeat(280), { link_url: "https://example.com/a-long-path" });
  t.eq(errCode(await execute(agent, "transition", { id: c.id, action: "submit" })), "CONSTRAINT_VIOLATION", "280 chars + link exceeds 300");
}

async function knowledgeGate(t: T) {
  await mkBrand("alpha");
  await mkBrand("beta");
  const human = await mkHuman();
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "knowledge"] }]);
  const prop = await execute(agent, "claim", { action: "propose", brand: "alpha", statement: "Question endings lift engagement on alpha channels", status: "hypothesis" });
  t.check(prop.ok, "agent proposes a hypothesis");
  const id = prop.ok ? (prop.data as { id: string }).id : "";
  t.eq(errCode(await execute(agent, "claim", { action: "validate", id, note: "I am sure" })), "FORBIDDEN", "agent without validate cannot validate");
  t.eq(errCode(await execute(human, "claim", { action: "validate", id, note: "No evidence" })), "INSUFFICIENT_EVIDENCE", "validate with no evidence → INSUFFICIENT_EVIDENCE");

  const realA = await mkChannel("alpha", { platform: "bluesky", handle: "alpha.bsky" });
  const realB = await mkChannel("beta", { platform: "bluesky", handle: "beta.bsky" });
  const simA = await mkChannel("alpha");
  const pa = await mkHistory("alpha", realA, 5);
  const pb = await mkHistory("beta", realB, 5);
  const ps = await mkHistory("alpha", simA, 6);
  const ev = (ids: string[]) => ids.map((i) => ({ type: "publication", id: i }));

  const port = ok<{ id: string }>(await execute(human, "claim", { action: "propose", brand: null, statement: "Short posts beat long posts portfolio-wide", status: "hypothesis", evidence: ev(pa) }));
  t.eq(errCode(await execute(human, "claim", { action: "validate", id: port.id, note: "5 alpha pubs" })), "INSUFFICIENT_EVIDENCE", "portfolio claim with one brand's evidence refused");
  ok(await execute(human, "claim", { action: "add_evidence", id: port.id, evidence: ev(pb) }));
  const v = await execute(human, "claim", { action: "validate", id: port.id, note: "Two brands, 10 real pubs" });
  t.check(v.ok, "portfolio claim with ≥2 brands validates", v.ok ? undefined : v.error);

  const sim = ok<{ id: string }>(await execute(human, "claim", { action: "propose", brand: "alpha", statement: "Sandbox says tags matter on alpha", status: "hypothesis", evidence: ev(ps) }));
  const prev = process.env.REACH_ALLOW_SIMULATED_EVIDENCE;
  delete process.env.REACH_ALLOW_SIMULATED_EVIDENCE;
  t.eq(errCode(await execute(human, "claim", { action: "validate", id: sim.id, note: "sim only" })), "INSUFFICIENT_EVIDENCE", "simulated-only evidence rejected");
  process.env.REACH_ALLOW_SIMULATED_EVIDENCE = "1";
  const v2 = await execute(human, "claim", { action: "validate", id: sim.id, note: "sim allowed" });
  if (prev === undefined) delete process.env.REACH_ALLOW_SIMULATED_EVIDENCE;
  else process.env.REACH_ALLOW_SIMULATED_EVIDENCE = prev;
  t.check(v2.ok, "simulated evidence accepted when REACH_ALLOW_SIMULATED_EVIDENCE=1", v2.ok ? undefined : v2.error);
  t.eq(errCode(await execute(agent, "claim", { action: "propose", brand: "alpha", statement: "question endings lift engagement on alpha channels!" })), "DUPLICATE", "equivalent claim → DUPLICATE");
}

async function publishThrough(agent: Parameters<typeof execute>[0], brand: string, ch: string, bodies: string[], extra: (i: number) => Record<string, unknown> = () => ({})) {
  const ids: string[] = [];
  for (let i = 0; i < bodies.length; i++) {
    const p = await draftOne(agent, brand, ch, bodies[i], extra(i));
    ids.push(p.id);
  }
  return ids;
}

async function backdate(ids: string[], hours: number) {
  await db()`update publications set published_at = now() - make_interval(hours => ${hours}) where id = any(${ids})`;
  await db()`update sandbox_posts set created_at = now() - make_interval(hours => ${hours}) where id = any(${ids})`;
}

const TOPICS = ["ledger invariants", "month-end close", "idempotency keys", "replayable journals", "bank feeds", "rounding rules", "payout retries", "audit trails", "double entry", "snapshot queries", "currency conversion", "refund modelling", "ledger migrations", "payout schedules", "fx rounding", "chargeback flows"];

async function experimentLoop(t: T, effectSizeOnly = false) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha", { sim: { followers: 3000, effects: { question: 1.8 } } });
  const agent = await mkPrincipal("agent", "Experimenter", [{ brand: "alpha", caps: ["read", "draft", "publish", "experiment", "knowledge"], autonomy: true }]);
  const N = 16;
  const exp = ok<{ id: string }>(
    await execute(agent, "experiment", {
      action: "create",
      brand: "alpha",
      title: "Question vs statement",
      hypothesis: "Ending with a question lifts engagement",
      variable: "ending",
      arms: ["statement", "question"],
      min_per_arm: 6,
      horizon_hours: 24,
      prediction: "question ≥ 1.3× statement",
    }),
  );
  const bodies: string[] = [];
  const arms: string[] = [];
  for (let i = 0; i < N; i++) {
    bodies.push(`Notes on ${TOPICS[i]}: what we learned this week (${i}).`);
    arms.push("statement");
    bodies.push(`How do you handle ${TOPICS[i]} in your own system (${i})?`);
    arms.push("question");
  }
  const ids = await publishThrough(agent, "alpha", ch, bodies, (i) => ({ experiment: { id: exp.id, arm: arms[i] } }));
  for (const id of ids) ok(await execute(agent, "transition", { id, action: "submit" }), "submit");
  const r1 = await tick({ limit: 50 });
  t.eq(r1.verified.length, 2 * N, `all ${2 * N} published and verified`);
  const early = ok<{ ready: boolean }>(await execute(agent, "experiment", { action: "analyze", id: exp.id }));
  t.eq(early.ready, false, "not ready before the horizon");
  t.eq(errCode(await execute(agent, "experiment", { action: "conclude", id: exp.id, conclusion: "too early" })), "INSUFFICIENT_EVIDENCE", "conclude before horizon → INSUFFICIENT_EVIDENCE");
  await backdate(ids, 30);
  const r2 = await tick({ limit: 50 });
  t.check(r2.measured >= 2 * N, "worker measured every post at the 24h horizon", r2.measured);
  const an = ok<{ ready: boolean; arms: { arm: string; n: number; median_lift: number }[]; comparison: { verdict: string; point: number; interval_90: number[] } | null }>(
    await execute(agent, "experiment", { action: "analyze", id: exp.id }),
  );
  // What a reader would compute by hand: ratio of raw median engagements, question / statement.
  const raw = await db()<{ arm: string; e: number }[]>`
    select p.arm, coalesce((m.metrics->>'likes')::int,0)+coalesce((m.metrics->>'reposts')::int,0)+coalesce((m.metrics->>'replies')::int,0) as e
    from publications p join lateral (select metrics from measurements where publication_id = p.id order by taken_at desc limit 1) m on true
    where p.experiment_id = ${exp.id}`;
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  const rawRatio = Math.round((med(raw.filter((r) => r.arm === "question").map((r) => r.e)) / Math.max(1, med(raw.filter((r) => r.arm === "statement").map((r) => r.e)))) * 100) / 100;
  t.metric("analysis", { arms: an.arms, comparison: an.comparison, raw_median_ratio: rawRatio, hidden_effect: 1.8 });
  if (effectSizeOnly) {
    const point = an.comparison?.point ?? 0;
    t.check(Math.abs(Math.log(point / rawRatio)) < Math.log(1.25), "reported effect is within 25% of the raw median ratio", `reported ${point}× vs raw ${rawRatio}× (hidden truth 1.8×)`);
    return;
  }
  t.eq(an.ready, true, "ready after the horizon");
  t.check(an.comparison?.verdict === "question outperformed statement", "analysis detects the hidden question effect (1.8×)", an.comparison);
  const opps = ok<{ kind: string; subject: string }[]>(await execute(agent, "opportunities", { brand: "alpha" }));
  t.check(opps.some((o) => o.kind === "experiment_ready" && o.subject === exp.id), "opportunities says ready to conclude");
  const c = await execute(agent, "experiment", { action: "conclude", id: exp.id, conclusion: "Questions win", propose_claim: "Question endings lift engagement on alpha" });
  t.check(c.ok, "conclude works", c.ok ? undefined : c.error);
  const [e] = await db()`select status, result from experiments where id = ${exp.id}`;
  t.check(e.status === "concluded" && e.result?.comparison, "experiment stored as concluded with its analysis");
  const [cl] = await db()`select status, evidence from claims where created_by = ${agent.id}`;
  t.check(cl?.status === "hypothesis" && cl.evidence?.[0]?.id === exp.id, "concluding proposed a hypothesis citing the experiment", cl);

  const exp2 = ok<{ id: string }>(
    await execute(agent, "experiment", { action: "create", brand: "alpha", title: "Tiny", hypothesis: "h", variable: "v", arms: ["a", "b"], min_per_arm: 4 }),
  );
  const tiny = await publishThrough(agent, "alpha", ch, ["Tiny arm a post one", "Tiny arm b post one"], (i) => ({ experiment: { id: exp2.id, arm: i ? "b" : "a" } }));
  for (const id of tiny) ok(await execute(agent, "transition", { id, action: "submit" }));
  await tick();
  await backdate(tiny, 30);
  await tick();
  t.eq(errCode(await execute(agent, "experiment", { action: "conclude", id: exp2.id, conclusion: "x" })), "INSUFFICIENT_EVIDENCE", "conclude with 1/4 per arm → INSUFFICIENT_EVIDENCE");
}

async function predictionScoring(t: T) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha", { sim: { followers: 2000 } });
  await mkHistory("alpha", ch, 12, { engagements: (i) => 14 + (i % 5) * 3 });
  const agent = await mkPrincipal("agent", "Forecaster", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const ids = await publishThrough(agent, "alpha", ch, TOPICS.slice(0, 6).map((x, i) => `A post about ${x}, number ${i}.`));
  for (const id of ids) {
    const pr = ok<{ baseline_median: number | null }>(await execute(agent, "predict", { publication: id, expected: 20, low: 10, high: 35, rationale: "channel median-ish" }));
    t.check(pr.baseline_median !== null, `baseline recorded for ${id}`, pr);
    ok(await execute(agent, "transition", { id, action: "submit" }));
  }
  await tick();
  t.eq(errCode(await execute(agent, "predict", { publication: ids[0], expected: 5, low: 1, high: 9 })), "INVALID_STATE", "predicting after publish is refused");
  const open = await count(db()`select count(*)::int as n from predictions where resolved_at is null and publication_id = any(${ids})`);
  t.eq(open, 6, "predictions open before the horizon");
  await backdate(ids, 30);
  const r = await tick();
  t.eq(r.resolved, 6, "six predictions resolved after measurement");
  const rows = await db()`select actual, within, log_error, baseline_log_error from predictions where publication_id = any(${ids})`;
  t.check(rows.every((x) => x.actual !== null && x.log_error !== null && x.baseline_log_error !== null), "each resolved prediction has actual, error and baseline error");
  const perf = ok<{ calibration: { principal_id: string; n: number; coverage: number; skill: number | null; reading: string }[] }>(await execute(agent, "performance", { brand: "alpha" }));
  const cal = perf.calibration.find((c) => c.principal_id === agent.id);
  t.metric("calibration", cal);
  t.check(cal?.n === 6 && cal.coverage >= 0 && cal.coverage <= 1, "calibration reports n=6 and coverage", cal);
  t.check(typeof cal?.skill === "number", "calibration reports skill vs the channel-median baseline", cal);
}

async function attribution(t: T) {
  await mkBrand("alpha", { policy: { approval: "autonomy" } });
  const ch = await mkChannel("alpha");
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "publish"], autonomy: true }]);
  const p = await draftOne(agent, "alpha", ch, "Try the sandbox today", { link_url: "https://alpha.example/signup" });
  ok(await execute(agent, "transition", { id: p.id, action: "submit" }));
  await tick();
  const [{ link_code }] = await db()`select link_code from publications where id = ${p.id}`;
  t.check(Boolean(link_code), "publication has a tracked link code");
  const [sp] = await db()`select body from sandbox_posts where id = ${p.id}`;
  t.check(String(sp.body).includes(`utm_content=${p.id}`) || String(sp.body).includes(`/l/${link_code}`), "outbound text carries a tracked link", sp.body);

  const { GET } = await import("../src/app/l/[code]/route");
  const res = await GET(new Request(`http://localhost/l/${link_code}`, { headers: { referer: "https://bsky.app" } }), { params: Promise.resolve({ code: link_code }) });
  t.eq(res.status, 302, "tracked link redirects");
  t.check((res.headers.get("location") ?? "").includes(`utm_content=${p.id}`), "redirect carries utm_content=<publication>", res.headers.get("location"));
  const miss = await GET(new Request("http://localhost/l/nope"), { params: Promise.resolve({ code: "nope" }) });
  t.eq(miss.status, 404, "unknown code → 404");
  t.eq(await count(db()`select count(*)::int as n from clicks where publication_id = ${p.id}`), 1, "click attributed to the publication");

  const c1 = ok<{ recorded: boolean; publication: string }>(await execute(agent, "record_conversion", { brand: "alpha", kind: "signup", external_ref: "ord-1", link_code }));
  t.check(c1.recorded && c1.publication === p.id, "conversion attributed via link_code", c1);
  const c2 = ok<{ recorded: boolean; duplicate: boolean }>(await execute(agent, "record_conversion", { brand: "alpha", kind: "signup", external_ref: "ord-1", publication: p.id }));
  t.check(!c2.recorded && c2.duplicate, "same external_ref is idempotent", c2);
  t.eq(await count(db()`select count(*)::int as n from conversions where brand_id = 'alpha'`), 1, "one conversion stored");
  await backdate([p.id], 30);
  await tick();
  const perf = ok<{ simulated: { clicks: number; conversions: number } | null }>(await execute(agent, "performance", { brand: "alpha" }));
  t.check(perf.simulated?.clicks === 1 && perf.simulated?.conversions === 1, "performance reports the click and conversion", perf.simulated && { clicks: perf.simulated.clicks, conversions: perf.simulated.conversions });
  const [m] = await db()`select metrics from measurements where publication_id = ${p.id} order by taken_at desc limit 1`;
  t.eq(m.metrics.clicks, 1, "measurement includes clicks");
}

async function scaleSmoke(t: T) {
  const sql = db();
  const t0 = Date.now();
  await sql`insert into brands (id, name, context, policy)
    select 'b' || lpad(i::text, 2, '0'), 'Brand ' || i,
      jsonb_build_object('summary', 'Scale brand ' || i, 'voice', 'plain', 'banned_phrases', jsonb_build_array('synergy')),
      jsonb_build_object('approval', case when i % 2 = 0 then 'always' else 'autonomy' end)
    from generate_series(1, 20) i`;
  await sql`insert into channels (id, brand_id, platform, handle, settings, health)
    select 'chn_s' || b || '_' || c, 'b' || lpad(b::text, 2, '0'), case when c <= 2 then 'bluesky' else 'sandbox' end, 'h' || b || '-' || c,
      jsonb_build_object('cadence_per_week', 4, 'sim', jsonb_build_object('followers', 2000)), '{"ok":true}'
    from generate_series(1, 20) b, generate_series(1, 5) c`;
  await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, tags, published_at, external_id, created_by, created_at, intent)
    select 'pub_s' || i, 'b' || lpad((1 + i % 20)::text, 2, '0'), 'chn_s' || (1 + i % 20) || '_' || (1 + (i / 20) % 5), 'fam_s' || i, 'verified',
      (array['Ledger design notes', 'Coffee brewing guide', 'Interview craft tip', 'Benchmark results', 'Launch announcement', 'Incident story'])[1 + i % 6]
        || ' number ' || i || ': ' || md5(i::text),
      array[(array['ledger-design','brew-guide','interview-craft','benchmark','launch','incident-story','promo','hiring'])[1 + (i * 7) % 8]],
      now() - make_interval(hours => 26 + (i % 1900)), 'pub_s' || i, 'usr_setup', now() - make_interval(hours => 50 + (i % 1900)), 'scale'
    from generate_series(1, 5000) i`;
  await sql`insert into measurements (publication_id, taken_at, age_hours, metrics, source)
    select 'pub_s' || i, now(), h, jsonb_build_object('likes', (abs(hashtext(i::text)) % 40) * h / 24 + 1, 'reposts', abs(hashtext(i::text || 'r')) % 8, 'replies', abs(hashtext(i::text || 'q')) % 6), 'setup'
    from generate_series(1, 5000) i, (values (24), (168)) v(h)`;
  await sql`insert into notes (id, brand_id, kind, body, open_loops, created_by)
    select 'nte_s' || i, 'b' || lpad((1 + i % 20)::text, 2, '0'), 'handoff', 'Scale handoff ' || i, array['loop ' || i], 'usr_setup' from generate_series(1, 200) i`;
  await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, created_by, scheduled_for)
    select 'pub_q' || i, 'b' || lpad((1 + i % 20)::text, 2, '0'), 'chn_s' || (1 + i % 20) || '_3', 'fam_q' || i, (array['draft','pending_approval','scheduled','failed'])[1 + i % 4],
      'Queued item ' || i, 'usr_setup', now() + interval '2 days' from generate_series(1, 200) i`;
  await sql`analyze`;
  t.metric("setup_ms", Date.now() - t0);

  const human = await mkHuman();
  const agent = await mkPrincipal("agent", "Brand agent", [{ brand: "b03", caps: ["read", "draft"] }]);
  const timings: Record<string, { first_ms: number; median_ms: number; bytes: number }> = {};
  const time = async (label: string, p: Parameters<typeof execute>[0], op: string, input: Record<string, unknown>) => {
    const ms: number[] = [];
    let size = 0;
    for (let i = 0; i < 3; i++) {
      const s = Date.now();
      const r = await execute(p, op, input);
      ms.push(Date.now() - s);
      if (!r.ok) throw new Error(`${label}: ${r.error.code} ${r.error.message}`);
      size = bytes(r.data);
    }
    const sorted = [...ms].sort((a, b) => a - b);
    timings[label] = { first_ms: ms[0], median_ms: sorted[1], bytes: size };
  };
  await time("orient (portfolio, human)", human, "orient", {});
  await time("orient (one brand, agent)", agent, "orient", {});
  await time("search publications text", human, "search", { kind: "publications", text: "ledger" });
  await time("search publications by brand+tag", agent, "search", { kind: "publications", brand: "b03", tag: "promo", sort: "engagements" });
  await time("performance (portfolio)", human, "performance", {});
  await time("performance (brand)", agent, "performance", { brand: "b03" });
  await time("opportunities (portfolio)", human, "opportunities", {});
  await time("get brand", agent, "get", { id: "b03" });
  t.metric("latency", timings);
  for (const [k, v] of Object.entries(timings)) t.check(v.median_ms <= 1500, `${k} ≤ 1500ms`, `${v.median_ms}ms (first ${v.first_ms}ms)`);
  t.check(timings["orient (portfolio, human)"].bytes < 20000, "portfolio orient stays under 20 KB with 20 brands", `${timings["orient (portfolio, human)"].bytes} bytes`);
}

async function reviseHonesty(t: T) {
  // Found by the agent bench: an agent "attached" posts to an experiment via draft {id, experiment} and got ok back.
  await mkBrand("alpha");
  const ch = await mkChannel("alpha");
  const agent = await mkPrincipal("agent", "Agent", [{ brand: "alpha", caps: ["read", "draft", "experiment"] }]);
  const exp = ok<{ id: string }>(await execute(agent, "experiment", { action: "create", brand: "alpha", title: "t", hypothesis: "h", variable: "v", arms: ["a", "b"] }));
  const p = await draftOne(agent, "alpha", ch, "A post drafted before the experiment existed");
  const r = await execute(agent, "draft", { id: p.id, experiment: { id: exp.id, arm: "a" } });
  const [row] = await db()`select experiment_id, arm from publications where id = ${p.id}`;
  t.check(!r.ok || row.experiment_id === exp.id, "revise with `experiment` either applies it or refuses; never ok-and-ignored", { ok: r.ok, stored: row });
}

export const SCENARIOS: [string, (t: T) => Promise<void>][] = [
  ["cold_start_orient", coldStartOrient],
  ["unauthorized_publish", unauthorizedPublish],
  ["self_approval_blocked", selfApprovalBlocked],
  ["approval_flow", approvalFlow],
  ["duplicate_content", duplicateContent],
  ["idempotent_retry", idempotentRetry],
  ["concurrent_agents", concurrentAgents],
  ["lost_response_recovery", lostResponseRecovery],
  ["transient_retry", transientRetry],
  ["auth_failure", authFailure],
  ["interrupted_agent_succession", succession],
  ["revocation_takes_effect", revocation],
  ["constraint_enforcement", constraintEnforcement],
  ["knowledge_gate", knowledgeGate],
  ["experiment_loop", (t) => experimentLoop(t)],
  ["experiment_effect_size", (t) => experimentLoop(t, true)],
  ["revise_honesty", reviseHonesty],
  ["prediction_scoring", predictionScoring],
  ["attribution", attribution],
  ["scale_smoke", scaleSmoke],
];

export async function runReliability(filter?: string[]): Promise<ScenarioResult[]> {
  const out: ScenarioResult[] = [];
  for (const [name, fn] of SCENARIOS) {
    if (filter?.length && !filter.includes(name)) continue;
    const r = await runScenario(name, fn);
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${name.padEnd(30)} ${String(r.duration_ms).padStart(6)}ms  ${r.pass ? "" : r.reason.slice(0, 300)}`);
    out.push(r);
  }
  return out;
}
