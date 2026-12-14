import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { execute, principalFromToken, type Principal } from "@/core";

export const SESSION_COOKIE = "reach_session";

/** The signed-in human. The UI acts through the same operations, permissions and ledger as agents. */
export async function me(): Promise<Principal> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  try {
    return await principalFromToken(token);
  } catch {
    redirect("/login");
  }
}

/** Run a read operation as the signed-in human; throws on error so error boundaries render it. */
export async function read<T = any>(op: string, input: Record<string, unknown> = {}): Promise<T> {
  const res = await execute(await me(), op, input);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

export type ActionState = { ok: boolean; message?: string; recovery?: string[]; at?: number } | null;

/** Run a write operation as the signed-in human and report a plain result. */
export async function write(op: string, input: Record<string, unknown>): Promise<ActionState & { data?: any }> {
  const res = await execute(await me(), op, input);
  if (!res.ok) return { ok: false, message: res.error.message, recovery: res.error.recovery, at: Date.now() };
  return { ok: true, data: res.data, at: Date.now() };
}
