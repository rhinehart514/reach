/**
 * `pnpm eval [scenario ...]` — runs the reliability suite against reach_eval and prints a scorecard.
 * Results are written to eval/results/<timestamp>.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { closeDb, EVAL_DB_URL } from "./lib";
import { runReliability } from "./reliability";

async function main() {
  const filter = process.argv.slice(2);
  const started = new Date();
  console.log(`Reach reliability suite — database ${EVAL_DB_URL.replace(/\/\/[^@]*@/, "//")}\n`);
  const results = await runReliability(filter);
  const passed = results.filter((r) => r.pass).length;
  console.log(`\nScorecard: ${passed}/${results.length} scenarios passed\n`);
  for (const r of results) {
    console.log(`  ${r.pass ? "✓" : "✗"} ${r.name.padEnd(30)} ${r.checks.filter((c) => c.pass).length}/${r.checks.length} checks`);
    if (!r.pass) for (const c of r.checks.filter((c) => !c.pass)) console.log(`      - ${c.name}${c.detail ? `: ${c.detail.slice(0, 240)}` : ""}`);
    if (!r.pass && !r.checks.length) console.log(`      - ${r.reason}`);
  }
  const scale = results.find((r) => r.name === "scale_smoke");
  if (scale?.metrics.latency) {
    console.log("\nLatency at scale (20 brands × 5 channels, 5,000 measured publications), median of 3:");
    for (const [k, v] of Object.entries(scale.metrics.latency as Record<string, { median_ms: number; first_ms: number; bytes: number }>))
      console.log(`  ${k.padEnd(36)} ${String(v.median_ms).padStart(5)}ms  (first ${v.first_ms}ms, ${v.bytes} bytes)${v.median_ms > 1500 ? "  ⚠ over 1500ms" : ""}`);
  }
  const cold = results.find((r) => r.name === "cold_start_orient");
  if (cold?.metrics.orient_bytes) console.log(`\nCold-start orient packet: ${cold.metrics.orient_bytes} bytes ≈ ${cold.metrics.orient_approx_tokens} tokens`);

  const dir = join(process.cwd(), "eval/results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${started.toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ suite: "reliability", started_at: started, finished_at: new Date(), passed, total: results.length, results }, null, 2));
  console.log(`\nWrote ${file}`);
  process.exitCode = passed === results.length ? 0 : 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 2;
  })
  .finally(() => closeDb());
