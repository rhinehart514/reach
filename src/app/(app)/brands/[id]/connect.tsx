"use client";
import { useState, useTransition } from "react";
import { operateDirect } from "@/app/actions";
import { Button } from "@/components/ui";

type P = { id: string; name: string; integration: string; auth: string; notes: string; cost: string; fields: { key: string; label: string; secret: boolean; hint?: string }[] };

/** Connect a real account. Only platforms Reach can actually publish to are selectable; the rest say why not. */
export function ConnectChannel({ brand, platforms }: { brand: string; platforms: P[] }) {
  const usable = platforms.filter((p) => p.integration === "live");
  const [pid, setPid] = useState(usable[0]?.id);
  const p = platforms.find((x) => x.id === pid);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="rounded-xl border border-line bg-surface p-3.5 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {usable.map((x) => (
          <button
            key={x.id}
            onClick={() => setPid(x.id)}
            title={x.auth}
            className={`rounded-full border px-2.5 py-1 ${x.id === pid ? "border-ink bg-ink text-white" : "border-line-strong hover:border-ink-3"}`}
          >
            {x.name}
          </button>
        ))}
      </div>
      <details className="mt-2 text-2xs text-ink-3">
        <summary className="cursor-pointer">Why not {platforms.filter((x) => x.integration !== "live" && x.integration !== "simulated").map((x) => x.name).slice(0, 4).join(", ")} and others?</summary>
        <ul className="mt-1.5 space-y-1">
          {platforms
            .filter((x) => x.integration !== "live" && x.integration !== "simulated")
            .map((x) => (
              <li key={x.id}>
                <span className="font-medium text-ink-2">{x.name}</span>: {x.notes}
              </li>
            ))}
        </ul>
      </details>
      {p && (
        <div className="mt-3 space-y-2">
          <p className="text-ink-3">{p.auth}</p>
          {p.fields.map((f) => (
            <label key={f.key} className="block">
              <span className="font-medium text-ink-2">{f.label}</span>
              <input
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                placeholder={f.hint}
                value={vals[f.key] ?? ""}
                onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
                className="mt-1 h-8 w-full rounded-md border border-line-strong px-2.5 outline-none focus:border-accent"
              />
            </label>
          ))}
          {msg && <p className={msg.ok ? "text-ok" : "text-bad"}>{msg.text}</p>}
          <Button
            size="sm"
            variant="primary"
            disabled={pending || p.fields.some((f) => !vals[f.key])}
            onClick={() =>
              start(async () => {
                const res = await operateDirect("connect_channel", { brand, platform: p.id, credentials: vals });
                setMsg(res.ok ? { ok: true, text: `Connected ${res.data.handle}. Credentials verified live and encrypted.` } : { ok: false, text: res.message ?? "Failed" });
                if (res.ok) setVals({});
              })
            }
          >
            {pending ? "Verifying with " + p.name + "…" : "Verify and connect"}
          </Button>
        </div>
      )}
      <p className="mt-3 border-t border-line pt-2 text-2xs text-ink-3">
        X is the next network to build: no app review, but it costs $0.015 per post and $0.20 for a post with a link.
      </p>
    </div>
  );
}
