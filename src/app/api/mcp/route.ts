import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { principalFromToken, type ReachError } from "@/core";
import { buildMcpServer } from "@/core/mcp";

async function handle(req: Request) {
  let principal;
  try {
    principal = await principalFromToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  } catch (e) {
    return Response.json({ error: (e as ReachError).toJSON() }, { status: 401 });
  }
  const server = buildMcpServer(principal);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
