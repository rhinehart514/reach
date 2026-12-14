# Reach core findings from evaluation

Found by `pnpm eval` (reliability suite) on 2026-12-14. **All six, plus the revise bug the bench exposed, are now fixed in core; `pnpm eval` passes 20 of 20 scenarios.** The fix for each is noted under its heading. Each item names the failing scenario check that reproduces it. Rerun one scenario with `pnpm -s eval <scenario>`.

Ranked by severity. Status as of the latest `pnpm eval` run (core working tree, 17:11 UTC): items 1 and 7 pass now, because another session changed `execute()` in the uncommitted working tree after these were found. Items 2–6 still fail.

## 1. A revoked or disabled agent keeps full access for the life of its MCP stdio session (high). FIXED in the working tree, not yet committed

**Fixed: `execute()` reloads the principal and its grants on every call.**

`scripts/reach.ts mcp` resolves the token to a `Principal` once at startup and `buildMcpServer(principal)` reuses that object for every tool call. `execute()` trusts the principal it is given: it never re-checks `disabled_at` or re-reads grants. So `access {action:'disable'}` and `access {action:'revoke'}` have no effect on an agent that is already connected over stdio. They only take effect when it reconnects. The HTTP route (`/api/mcp`, `/api/ops`) resolves the token per request and is not affected.

- Scenario: `revocation_takes_effect` (both checks fail: "draft succeeded").
- Manual repro: start `REACH_TOKEN=<agent token> pnpm mcp`, disable that agent with an owner token (`pnpm -s reach access '{"action":"disable","principal":"agt_..."}'`), then call `draft` over the still-open stdio session. The draft succeeds and is recorded on the ledger under the disabled agent.
- Fix direction: have `execute()` (or the MCP tool handler) reload the principal and its grants per call. That is one indexed query.

## 2. Notes leak across brands (high, confidentiality)

**Fixed: unscoped note search is limited to readable brands; `get nte_…` checks access.**

- `search {kind:'notes'}` with no `brand` applies no brand scope at all (`src/core/ops/context.ts`, notes branch). An agent granted only brand A gets every handoff, decision and note of every brand.
- `get {id:'nte_…'}` has no `assertReadable` check.
- Scenario: `unauthorized_publish`. Two checks fail: "unscoped note search returns no B notes" returned `["beta","beta"]`, and "get B note by id is refused".
- `orient` scopes handoffs correctly. Only `search` and `get` leak.

## 3. Other cross-brand leaks through aggregates and principal views (medium, confidentiality)

**Fixed: calibration and principal activity are filtered to the caller's readable brands. `access {action:'list'}` is unchanged (still lists every principal).**

- `performance {}` (portfolio) calls `calibration(sql, {brand: undefined})`, which aggregates predictions on every brand, not just the caller's readable brands. An agent scoped to brand A sees principals and forecast stats that exist only on brand B.
- `get {id:'agt_…'|'usr_…'}` returns any principal's `recent_activity`, which is ledger summaries from brands the caller cannot read. Note summaries include the note body.
- Scenario: `unauthorized_publish`. Checks: "portfolio performance calibration excludes B-only forecasts" and "get on another principal does not reveal B activity".
- `access {action:'list'}` also lists every principal and grant without needing `admin`. This is documented as intended, but it is the same class of exposure.

## 4. Experiment analysis shrinks effect sizes and loses power (medium, wrong conclusions)

**Fixed: lifts are compared without +1 smoothing (`compareArms(values, seed, 0)`).**

`analyzeExperiment` turns each publication into a lift `(metric+1)/(channel median+1)`, which is already a ratio near 1. It then passes those lifts to `compareArms`, which computes `(median(B)+1)/(median(A)+1)`. Adding 1 to a ratio near 1 roughly halves the log effect. Examples:

- A raw 2.16× difference was reported as 1.43×.
- A raw 2.91× difference was reported as 1.71×.
- With a hidden 1.8× question effect, 16 posts per arm still came back "inconclusive" in about 1 of 20 runs. With 8 per arm it was 1 of 6.

Agents and humans reading `point` will understate wins, and the bootstrap interval reaches 1 more often than it should.

- Scenario: `experiment_effect_size`, check "reported effect is within 25% of the raw median ratio".
- Fix direction: compare lifts without the +1 (they are positive), or compare raw metrics with +1 smoothing. Do not do both.

## 5. `draft {id, …}` silently ignores fields it cannot revise and still reports success (medium, agent-misleading)

**Fixed: the verify step leases rows with `for update skip locked` before reading them back.**

Revising goes through `revise()`, which only applies body, link_url, media, intent and tags. Any other field is dropped without an error, including `experiment`, `channels`, `brand` and `overrides`. In the agent bench (d_succession, WITH arm, rep 2), Sonnet called `draft {id:'pub_…', experiment:{id:'exp_…', arm:'statement'}}` on two pending posts, got `{state:'pending_approval', revision:2}` back, and reported the experiment loop as handled. Nothing was attached. The call also bumped the revision of another principal's posts that were awaiting approval.

- Scenario: `revise_honesty`.
- Fix direction: when `id` is given, reject unsupported fields with INVALID_INPUT and say how to do it instead. Alternatively, support attaching a draft to an experiment arm.

## 6. Concurrent worker ticks verify and measure the same post twice (medium, data integrity)

**Fixed: a unique-index race on `events_idem` re-reads the winning event and returns it as a replay.**

The verify step in `tick()` selects `state = 'published'` rows with no lock or claim. Two workers running at once (for example the background worker plus `run_worker`, or two worker processes) both verify each post. Each post then gets two `verify` ledger events and two measurement rows. Publishing itself is correct: every post landed exactly once.

- Scenario: `concurrent_agents`, check "concurrent verification records one measurement per post" (13–18 of 20 posts measured twice).
- Fix direction: claim the row in the verify step, e.g. `update … set state='verified' where id=$1 and state='published' returning *` before measuring, or use `for update skip locked`.

## 7. Concurrent retries with the same idempotency key return DUPLICATE instead of the replay (low). FIXED in the working tree, not yet committed

Two in-flight requests with the same key both miss the replay lookup and both run. The loser then hits the `events_idem` unique index, and its transaction rolls back. The state is correct (one note), but the client gets `DUPLICATE: This would create a duplicate` for a request that did succeed. A retrying agent may then report a failure or try again with a new key.

- Scenario: `idempotent_retry`, check "concurrent same-key retries all succeed or replay" got `["ok","DUPLICATE","DUPLICATE"]`.
- Fix direction: on 23505 from `events_idem`, re-read the winning event and return it as `replayed: true`. Alternatively, take a `pg_advisory_xact_lock(hashtext(principal||op||key))` before the lookup.

## 7. Revising a draft silently ignored `experiment` (found by the bench)

**Fixed: revise now applies `experiment` and `basis`, refuses fields it cannot change (brand, channels, overrides, scheduled_for), and does not bump the revision when nothing changed.** Scenario: `revise_honesty`.

## Notes (not bugs)

- Now enforced: `transition {action:'approve'}` requires `revision`, so the stale-content guard always applies.
- Agents can revise a publication while it is `pending_approval`. The revision guard catches the case where the approver saw the old text, but only when `revision` is passed (see the previous note).
- At 20 brands × 5 channels × 5,000 measured publications, every read operation ran in under 80 ms (median of 3). Portfolio `performance` and `opportunities` responses are about 22 KB (about 5.5k tokens), the largest an agent will pull.
