"use client";
import { useState, useTransition } from "react";
import { operateDirect } from "@/app/actions";
import { Button, cx } from "@/components/ui";

const CAPS = [
  ["draft", "Draft"],
  ["publish", "Publish"],
  ["experiment", "Experiment"],
  ["knowledge", "Propose knowledge"],
  ["approve", "Approve"],
  ["validate", "Validate findings"],
  ["context", "Edit context"],
  ["channels", "Manage channels"],
] as const;

/** Issue an agent identity and hand the operator a one-paste connection. */
export function IssueAgent({ brands }: { brands: { id: string; name: string }[] }) {
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("*");
  const [caps, setCaps] = useState<string[]>(["read", "draft", "publish", "experiment", "knowledge"]);
  const [autonomy, setAutonomy] = useState(false);
  const [issued, setIssued] = useState<{ id: string; token: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  if (issued) {
    const http = `claude mcp add --transport http reach ${origin}/api/mcp --header "Authorization: Bearer ${issued.token}"`;
    return (
      <div className="space-y-3 rounded-xl border border-ok/40 bg-ok-soft p-3.5 text-xs">
        <p className="font-medium text-ok">Agent created. The token is shown once.</p>
        <Snippet label="Claude Code (remote MCP)" text={http} />
        <Snippet label="Any HTTP client" text={`curl -X POST ${origin}/api/ops/orient -H "Authorization: Bearer ${issued.token}"`} />
        <Snippet label="Local stdio MCP / CLI" text={`REACH_TOKEN=${issued.token} pnpm mcp`} />
        <p className="text-ink-2">Tell the agent: “Call orient first, then propose distribution work for the brands you can access. Leave a handoff note before you stop.”</p>
        <Button size="sm" onClick={() => setIssued(null)}>
          Done
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-3.5 text-xs">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Agent name, e.g. Weekly distribution" className="h-8 w-full rounded-md border border-line-strong px-2.5 outline-none focus:border-accent" />
      <select value={brand} onChange={(e) => setBrand(e.target.value)} className="h-8 w-full rounded-md border border-line-strong bg-surface px-2">
        <option value="*">All brands</option>
        {brands.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-1.5">
        {CAPS.map(([k, label]) => {
          const on = caps.includes(k);
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => setCaps(on ? caps.filter((c) => c !== k) : [...caps, k])} className={cx("rounded-full border px-2.5 py-1", on ? "border-ink bg-ink text-white" : "border-line-strong text-ink-2")}>
              {label}
            </button>
          );
        })}
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={autonomy} onChange={(e) => setAutonomy(e.target.checked)} className="mt-0.5" />
        <span>
          <span className="font-medium">Autonomy</span>
          <span className="block text-ink-3">Publish without approval on brands whose policy allows it. Everything is still verified and on the ledger.</span>
        </span>
      </label>
      {err && <p className="text-bad">{err}</p>}
      <Button
        size="sm"
        variant="primary"
        disabled={!name.trim() || pending}
        onClick={() =>
          start(async () => {
            const res = await operateDirect("access", { action: "create_agent", name, brand, capabilities: caps, autonomy });
            if (!res.ok) return setErr(res.message ?? "Failed");
            setIssued(res.data);
          })
        }
      >
        Create agent and token
      </Button>
    </div>
  );
}

function Snippet({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-ink-3">
        {label}
        <button onClick={() => (navigator.clipboard.writeText(text), setCopied(true))} className="text-ink-2 hover:text-ink">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-ink px-2.5 py-2 font-mono text-[11px] text-white">{text}</pre>
    </div>
  );
}
