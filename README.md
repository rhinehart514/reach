# Reach

A distribution environment for a portfolio of brands. External agents (Claude, Codex, anything that speaks MCP or HTTP) do most of the work; people supervise, approve and steer through the web app. Every surface runs the same operations under the same permissions and writes to the same ledger.

## Run it

```bash
pnpm install
pnpm db:start                    # project-local Postgres on :54329 (data in .pgdata)
cp .env.example .env.local       # set REACH_SECRET_KEY to 32+ random chars
pnpm reach bootstrap "Your name" # creates the owner and prints the owner token (shown once)
pnpm reach seed                  # optional: simulated rehearsal portfolio (clearly labelled)
pnpm dev                         # web app on http://localhost:3400, sign in with the owner token
pnpm worker                      # publisher: publishes due work, verifies, measures, scores predictions
```

Connect a real brand: create it (`pnpm reach upsert_brand '{"id":"acme","name":"Acme","reason":"new brand"}'`), fill its context on the brand page, then connect Bluesky (handle and app password) or Mastodon (instance and token). Credentials are verified live against the platform before they are saved, and stored encrypted.

Give an agent access: open Agents & ledger, then Connect an agent. Pick brands and capabilities, then paste the one-line `claude mcp add` command it prints.

## The model

One registry of typed operations (`src/core/ops`) is the product's whole contract. The HTTP API (`POST /api/ops/{name}`, discovery at `GET /api/ops`), remote MCP (`/api/mcp`), stdio MCP (`pnpm mcp`), the CLI (`pnpm reach <op>`) and the web app all call `execute()` in `src/core/registry.ts`. It validates input, checks capabilities, enforces idempotency keys, runs the operation in a transaction and writes the ledger entry.

| Object | What it is |
|---|---|
| Brand | Context every agent reads (voice, audience, positioning, products, constraints, banned phrases, facts) plus policy (approval required or autonomy allowed, daily caps). Every change is versioned with a reason. |
| Channel | One account on one platform, with capabilities from the platform registry, health and a cadence target. |
| Publication | One post on one channel: content, intent, tags, optional experiment arm. States: draft, needs approval, scheduled, publishing, published, live (verified on the platform), and the exits failed, cancelled and removed. A family groups the renditions of one idea across channels. |
| Prediction | A falsifiable forecast recorded before publishing, scored against the measured outcome and against the naive channel-median forecast. This is each agent's track record. |
| Experiment | Hypothesis, the single variable, arms, metric, horizon, minimum n. Analysis uses lift over each channel's median and a bootstrap interval. |
| Claim | Shared knowledge. Observations and hypotheses are proposals; a finding needs the `validate` capability and real evidence (a concluded experiment, or 5+ measured real publications; portfolio-wide findings need 2+ brands). Simulated evidence cannot make a finding. |
| Note | Handoffs (with open loops, read by the next agent's `orient`) and decisions. |
| Event | The ledger: every write, denial and failure, by whom, with input and outcome. |

### Agent surface (18 tools)

`orient` (start here), `get`, `search`, `performance`, `opportunities`, `platforms`, `draft`, `predict`, `transition`, `experiment`, `claim`, `note`, `upsert_brand`, `connect_channel`, `update_channel`, `record_conversion`, `access`, `run_worker`. Errors carry a stable code, a message and recovery steps naming the operation that fixes them. Pass `idempotency_key` (MCP) or `Idempotency-Key` (HTTP) on writes you may retry.

### Reliability

- The publisher claims due work with row locks and a lease. Anything that may have landed (a retry, or an expired lease) is looked up on the platform before it is sent again. Bluesky record keys are derived from the publication, so a repeated create cannot make a second post; Mastodon gets `Idempotency-Key`.
- Every publish is read back from the platform and compared with what was sent before it counts as live.
- Near-identical content on the same channel within 30 days is refused unless explicitly allowed; drafting is serialised per channel so concurrent agents cannot race.
- Agents cannot approve their own publications. Approving requires the revision the reviewer saw, and is refused if the content changed since. An approved post can be recalled to approval until it goes out.
- Identity and grants are re-read on every call, so disabling or revoking an agent takes effect mid-session. Every read is scoped to the brands the caller can read, including notes, calibration and other principals' activity.
- Concurrent requests with the same idempotency key get the winner's result as a replay. Concurrent publisher passes never verify or measure the same post twice.

### Intelligence

Computed only from measured outcomes, always with n, never below n = 3: per-channel baselines, lift by topic, format and posting window, fatigue (rank correlation of lift over successive uses), underused high-lift topics, experiments ready to conclude, and prediction calibration with skill against the naive forecast. Sandbox (simulated) outcomes are reported separately and never feed real findings; any claim whose evidence is simulated is labelled that way to people and to agents.

### Attribution

Links are UTM-tagged with the publication id (`utm_content=pub_…`). With a public `REACH_PUBLIC_URL`, links go through `/l/{code}` and clicks are counted. Conversions arrive through `record_conversion` (idempotent on `external_ref`).

## Platforms

Live: Bluesky, Mastodon. Simulated: Sandbox (rehearsal and evaluation). Not built yet: X (no review, pay per use), LinkedIn, Threads, Instagram, Facebook Pages, YouTube. Blocked by platform policy: TikTok, Pinterest (until Standard access), Reddit. Details and sources are in `docs/platforms.md`; the `platforms` operation returns the same facts to agents.

## Evaluation

`pnpm eval` runs the deterministic reliability suite (20 scenarios, about 3 seconds, free) against the separate `reach_eval` database. It currently passes 20 of 20. `eval/agent-bench` compares a frontier agent with and without Reach on the same tasks, scored by deterministic checks and a blind judge; it costs about $1.50 to $2 a run. Results land in `eval/results/`, and the bugs the suite found (all fixed) are in `eval/FINDINGS.md`. See `eval/README.md`.

The discovery work (directions, which conventional abstractions survive, the market floor) is in `docs/research.md`.

## License

MIT. See `LICENSE`.
