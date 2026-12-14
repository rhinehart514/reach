#!/usr/bin/env tsx
/**
 * reach — the CLI. Same operations, same permissions, same ledger as the API, MCP and UI.
 *   reach help [op]                     list operations / show an op's input schema
 *   reach <op> '{"json":"input"}'       call an operation (REACH_TOKEN identifies you)
 *   reach <op> --key value ...          flags become input fields (JSON values parsed)
 *   reach migrate | bootstrap | worker | mcp | seed
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
const envFile = process.env.REACH_ENV_FILE ?? join(process.cwd(), ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [cmd, ...rest] = process.argv.slice(2);

async function main() {
  const core = await import("../src/core/index");
  const { closeDb, db } = await import("../src/core/db");
  const { replacer } = await import("../src/core/mcp");
  try {
    if (!cmd || cmd === "help") {
      const op = rest[0] && core.getOp(rest[0]);
      if (op) console.log(JSON.stringify({ name: op.name, summary: op.summary, input: core.inputSchema(op) }, null, 2));
      else for (const o of core.listOps()) console.log(`${o.name.padEnd(18)} ${o.summary.split(". ")[0]}.`);
      return;
    }
    if (cmd === "migrate") {
      const { migrate } = await import("../src/core/migrate");
      await migrate();
      console.log("migrated");
      return;
    }
    if (cmd === "bootstrap") {
      const { migrate } = await import("../src/core/migrate");
      const { hash, newToken } = await import("../src/core/ids");
      await migrate();
      const sql = db();
      const token = newToken();
      const name = rest[0] ?? "Owner";
      await sql`insert into principals (id, kind, name, token_hash) values ('usr_owner', 'human', ${name}, ${hash(token)})
        on conflict (id) do update set token_hash = excluded.token_hash, name = excluded.name`;
      const [g] = await sql`select id from grants where principal_id = 'usr_owner' and brand_id is null and revoked_at is null`;
      if (!g)
        await sql`insert into grants (id, principal_id, brand_id, capabilities, autonomy) values ('grt_owner', 'usr_owner', null,
          ${["read", "draft", "publish", "approve", "experiment", "knowledge", "validate", "context", "channels", "admin"]}, true)`;
      console.log(JSON.stringify({ principal: "usr_owner", token, note: "Owner token (all capabilities). Shown once." }));
      return;
    }
    if (cmd === "worker") {
      const { tick } = await import("../src/core/worker");
      const every = Number(process.env.WORKER_INTERVAL_MS ?? 15000);
      console.log(`worker: every ${every}ms`);
      let stop = false;
      process.on("SIGINT", () => (stop = true));
      process.on("SIGTERM", () => (stop = true));
      while (!stop) {
        const r = await tick().catch((e) => ({ error: String(e) }));
        if (JSON.stringify(r).match(/"pub_|error/)) console.log(new Date().toISOString(), JSON.stringify(r));
        await new Promise((res) => setTimeout(res, every));
      }
      return;
    }
    if (cmd === "mcp") {
      const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
      const { buildMcpServer } = await import("../src/core/mcp");
      const principal = await core.principalFromToken(process.env.REACH_TOKEN);
      const server = buildMcpServer(principal);
      await server.connect(new StdioServerTransport());
      await new Promise(() => {});
      return;
    }
    if (cmd === "seed") {
      const { seed } = await import("./seed");
      await seed();
      return;
    }
    // Operation call
    let input: Record<string, unknown> = {};
    let idem: string | null = null;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a.startsWith("{")) input = { ...input, ...JSON.parse(a) };
      else if (a === "--idempotency-key") idem = rest[++i];
      else if (a.startsWith("--")) {
        const v = rest[++i];
        let parsed: unknown = v;
        try {
          parsed = JSON.parse(v);
        } catch {}
        input[a.slice(2).replace(/-/g, "_")] = parsed;
      }
    }
    const principal = await core.principalFromToken(process.env.REACH_TOKEN);
    const res = await core.execute(principal, cmd, input, { idempotencyKey: idem });
    console.log(JSON.stringify(res, replacer, 2));
    process.exitCode = res.ok ? 0 : 1;
  } finally {
    if (cmd !== "mcp") await closeDb();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
