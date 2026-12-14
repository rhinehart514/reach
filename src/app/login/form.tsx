"use client";
import { useActionState } from "react";
import { login } from "../actions";
import { Button } from "@/components/ui";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="mt-6 space-y-3">
      <label className="block">
        <span className="text-xs font-medium text-ink-2">Token</span>
        <input
          name="token"
          type="password"
          autoFocus
          required
          autoComplete="off"
          className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-3 font-mono text-[13px] outline-none focus:border-accent"
          placeholder="rk_…"
        />
      </label>
      {state && !state.ok && <p className="text-xs text-bad">{state.message}</p>}
      <Button variant="primary" className="w-full" disabled={pending}>
        {pending ? "Checking…" : "Sign in"}
      </Button>
    </form>
  );
}
