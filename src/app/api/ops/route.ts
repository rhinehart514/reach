import "@/core/ops";
import { listOps, inputSchema } from "@/core/registry";
import { MCP_INSTRUCTIONS } from "@/core/mcp";

export async function GET() {
  return Response.json({
    instructions: MCP_INSTRUCTIONS,
    auth: "Authorization: Bearer <agent token>. Writes accept an Idempotency-Key header.",
    call: "POST /api/ops/{name} with a JSON body matching input_schema.",
    mcp: "Streamable HTTP MCP at /api/mcp with the same bearer token.",
    operations: listOps().map((op) => ({ name: op.name, summary: op.summary, read_only: Boolean(op.readOnly), input_schema: inputSchema(op) })),
  });
}
