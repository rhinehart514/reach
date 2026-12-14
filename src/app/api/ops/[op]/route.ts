import { execute, principalFromToken, ReachError, httpStatus } from "@/core";
import { replacer } from "@/core/mcp";

export async function POST(req: Request, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  let principal;
  try {
    principal = await principalFromToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  } catch (e) {
    const err = e as ReachError;
    return Response.json({ ok: false, error: err.toJSON() }, { status: 401 });
  }
  let body: unknown = {};
  try {
    const text = await req.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return Response.json({ ok: false, error: new ReachError("INVALID_INPUT", "Body is not valid JSON.").toJSON() }, { status: 400 });
  }
  const res = await execute(principal, op, body, { idempotencyKey: req.headers.get("idempotency-key") });
  const status = res.ok ? 200 : httpStatus[res.error.code as keyof typeof httpStatus] ?? 500;
  return new Response(JSON.stringify(res, replacer), { status, headers: { "content-type": "application/json" } });
}
