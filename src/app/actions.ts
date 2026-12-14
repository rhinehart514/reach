"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { principalFromToken } from "@/core";
import { SESSION_COOKIE, write, type ActionState } from "@/lib/reach";

export async function login(_: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "").trim();
  try {
    const p = await principalFromToken(token);
    if (p.kind !== "human") return { ok: false, message: "That token belongs to an agent. Sign in with a human token." };
  } catch {
    return { ok: false, message: "Token not recognised." };
  }
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 30, path: "/" });
  redirect("/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

function done(res: ActionState) {
  revalidatePath("/", "layout");
  return res;
}

/** Generic operation call from a form: `op` and `input` (JSON) fields. One path for every human write. */
export async function operate(_: ActionState, form: FormData): Promise<ActionState> {
  const op = String(form.get("op"));
  let input: Record<string, unknown> = {};
  try {
    input = JSON.parse(String(form.get("input") ?? "{}"));
  } catch {
    return { ok: false, message: "Malformed input." };
  }
  for (const [k, v] of form.entries()) {
    if (k === "op" || k === "input" || k.startsWith("$")) continue;
    if (typeof v === "string" && v !== "") input[k] = v;
  }
  const res = await write(op, input);
  const message = res.ok ? (form.get("$success") as string | null) ?? "Done" : res.message;
  return done({ ok: res.ok, message, recovery: res.recovery, at: Date.now() });
}

export async function operateDirect(op: string, input: Record<string, unknown>) {
  const res = await write(op, input);
  revalidatePath("/", "layout");
  return res;
}
