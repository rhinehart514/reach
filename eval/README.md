# Reach evaluation

Everything here runs against the `reach_eval` database only. A guard refuses any other database. Every scenario, and every bench task × rep, drops and recreates its public schema first. Postgres must be running (`pnpm db:start`). `.env.local` supplies `REACH_SECRET_KEY`. `DATABASE_URL` is always overridden to `postgres://reach@localhost:54329/reach_eval`; set `REACH_EVAL_DATABASE_URL` to point somewhere else.

## Reliability suite (deterministic, about 3 s, free)

```
pnpm eval                       # all scenarios: prints a scorecard, writes eval/results/<timestamp>.json
pnpm -s eval approval_flow      # one or more named scenarios
```

Each scenario builds its own principals, brands and channels, acts through core `execute()` and `tick()`, and asserts on DB state and the ledger. One exception is noisy: `experiment_loop` relies on sandbox outcome noise seeded by random publication ids, so its "detects the hidden effect" check misses about 1 run in 20. A miss there is the power issue described in FINDINGS.md item 4, not harness flakiness.

## Agent bench (costs money: about $1–3 for the full run)

```
pnpm -s tsx eval/agent-bench/run.ts --reps 2                     # 5 tasks × with/without × 2
pnpm -s tsx eval/agent-bench/run.ts --reps 1 --tasks e --arms with
  [--model claude-sonnet-5-5] [--judge claude-haiku-5-5] [--budget-per-run 1.50] [--timeout-min 10]
```

- Each task × rep gets a freshly seeded world (`scripts/seed.ts`) and a new "Bench agent" principal with the rehearsal agent's grants.
- WITH: headless `claude -p` with the Reach MCP server (`pnpm --silent --dir <repo> mcp`, stdio, token in env).
- WITHOUT: the same world exported to `world/` as brand markdown, a publications CSV with metrics, notes, experiments and knowledge, plus an `out/actions.json` outbox.
- Both arms get the same built-in tools (Read, Write, Edit, Glob, Grep, Bash), with `--setting-sources ""` and `--strict-mcp-config`. The agent process never sees `REACH_*` or `DATABASE_URL`.
- Scoring:
  - Deterministic checks against ground truth computed from the seeded DB.
  - A blind LLM judge (Haiku) for quality. The judge sees the task, the reference facts and the answer, with tool and file words redacted.
- Output: `eval/results/bench-<timestamp>.json` and `eval/results/LATEST.md`. Transcripts stay in a temp dir (`REACH_BENCH_TMP`).
- Tasks live in `agent-bench/tasks/`. No task-specific prompt tuning was done; the harness was smoke-tested on task e only.

Core bugs found are in `FINDINGS.md`.
