"use client";
import { useActionState, useEffect, useState } from "react";
import { operate } from "@/app/actions";
import { Button, cx } from "@/components/ui";

/** A button that runs one Reach operation as the signed-in human and shows the outcome in place. */
export function OpButton({
  op,
  input,
  children,
  variant = "secondary",
  size = "sm",
  success,
  confirm,
  className,
}: {
  op: string;
  input: Record<string, unknown>;
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  success?: string;
  confirm?: string;
  className?: string;
}) {
  const [state, action, pending] = useActionState(operate, null);
  return (
    <form
      action={action}
      className={cx("inline-flex flex-col items-start", className)}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="input" value={JSON.stringify(input)} />
      {success && <input type="hidden" name="$success" value={success} />}
      <Button variant={variant} size={size} disabled={pending}>
        {pending ? "…" : children}
      </Button>
      <Outcome state={state} />
    </form>
  );
}

export function Outcome({ state }: { state: { ok: boolean; message?: string; recovery?: string[]; at?: number } | null }) {
  const [shown, setShown] = useState(state);
  useEffect(() => {
    setShown(state);
    if (state?.ok) {
      const t = setTimeout(() => setShown(null), 2500);
      return () => clearTimeout(t);
    }
  }, [state]);
  if (!shown) return null;
  return (
    <p role="status" className={cx("mt-1 max-w-80 text-2xs", shown.ok ? "text-ok" : "text-bad")}>
      {shown.message}
      {!shown.ok && shown.recovery?.[0] && <span className="block text-ink-3">{shown.recovery[0]}</span>}
    </p>
  );
}
