import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import "./ops";
import { execute, listOps, type Principal } from "./registry";

export const MCP_INSTRUCTIONS = `Reach is the distribution environment for a portfolio of brands. You operate within explicit grants.
1. Call \`orient\` first: your grants, brands, channels, what needs attention, and handoffs from earlier agents.
2. \`get\` any id for full detail; \`search\` history; \`performance\` and \`opportunities\` for evidence-backed signals (each number carries its n).
3. To publish: \`draft\` → optionally \`predict\` (scored later against the outcome and the channel-median baseline) → \`transition\` {action:'submit'}. Without autonomy it waits for human approval. The publisher verifies each post on the platform; confirm with \`get\` (state 'verified', external url).
4. Learn: \`experiment\` to test one variable; \`claim\` to propose observations/hypotheses with evidence ids. Only principals with 'validate' can make findings, and only with real evidence.
5. Before you stop, \`note\` {kind:'handoff'} with what you did and open loops.
Every write is recorded on the ledger with your identity. Pass idempotency_key on writes you might retry. Errors carry a code and recovery steps. Sandbox channels are simulated and labelled so.`;

export function buildMcpServer(principal: Principal) {
  const server = new McpServer({ name: "reach", version: "0.1.0" }, { instructions: MCP_INSTRUCTIONS });
  for (const op of listOps()) {
    const base = op.input as unknown as z.ZodObject;
    const schema = op.readOnly ? base : base.extend({ idempotency_key: z.string().max(200).optional().describe("Reuse to make retries safe") });
    server.registerTool(
      op.name,
      {
        description: op.summary,
        inputSchema: schema,
        annotations: { readOnlyHint: Boolean(op.readOnly), destructiveHint: op.name === "transition" || op.name === "access", idempotentHint: Boolean(op.readOnly) },
      },
      async (args: Record<string, unknown>) => {
        const { idempotency_key, ...input } = args ?? {};
        const res = await execute(principal, op.name, input, { idempotencyKey: (idempotency_key as string) ?? null });
        return {
          isError: !res.ok,
          content: [{ type: "text" as const, text: JSON.stringify(res.ok ? res.data : { error: res.error }, replacer) }],
        };
      },
    );
  }
  return server;
}

/** Compact JSON: drop nulls and empty arrays to save agent tokens. */
export function replacer(_k: string, v: unknown) {
  if (v === null || (Array.isArray(v) && v.length === 0)) return undefined;
  if (typeof v === "bigint") return Number(v);
  return v;
}
