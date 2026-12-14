"use client";
import { useState, useTransition } from "react";
import { operateDirect } from "@/app/actions";
import { Button } from "@/components/ui";

const LABEL: Record<string, string> = {
  summary: "Summary",
  voice: "Voice",
  audience: "Audience",
  positioning: "Positioning",
  objectives: "Objectives",
  constraints: "Constraints",
  banned_phrases: "Banned phrases",
  facts: "Facts",
  products: "Products",
};

/** Inline edit of one context section. Lists edit as one item per line; products as JSON. */
export function ContextEditor({ brand, section, value }: { brand: string; section: string; value: unknown }) {
  const isList = Array.isArray(value) && value.every((v) => typeof v === "string");
  const isJson = value !== null && typeof value === "object" && !isList;
  const toText = () => (isList ? (value as string[]).join("\n") : isJson ? JSON.stringify(value, null, 2) : ((value as string) ?? ""));
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(toText);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const listish = isList || section === "constraints" || section === "banned_phrases" || section === "objectives" || section === "facts";

  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 px-4 py-3">
      <div className="pt-0.5 text-xs font-medium text-ink-3">{LABEL[section] ?? section}</div>
      {editing ? (
        <div className="space-y-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(10, text.split("\n").length + 1)} className="w-full rounded-md border border-line-strong px-2.5 py-1.5 text-[13px] outline-none focus:border-accent" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this change (recorded as a decision)" className="h-8 w-full rounded-md border border-line-strong px-2.5 text-xs outline-none focus:border-accent" />
          {err && <p className="text-xs text-bad">{err}</p>}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={pending || reason.trim().length < 3}
              onClick={() =>
                start(async () => {
                  let next: unknown = text.trim() || null;
                  if (listish && next) next = text.split("\n").map((s) => s.trim()).filter(Boolean);
                  if (isJson && next) {
                    try {
                      next = JSON.parse(text);
                    } catch {
                      return setErr("Not valid JSON.");
                    }
                  }
                  const res = await operateDirect("upsert_brand", { id: brand, context: { [section]: next }, reason });
                  if (!res.ok) return setErr(res.message ?? "Failed");
                  setEditing(false);
                  setReason("");
                })
              }
            >
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => (setEditing(false), setText(toText()))}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <button onClick={() => setEditing(true)} className="group text-left">
          {value === null || value === "" ? (
            <span className="text-ink-4">Add {LABEL[section]?.toLowerCase() ?? section}</span>
          ) : isList ? (
            <ul className="space-y-0.5">
              {(value as string[]).map((v) => (
                <li key={v} className="text-ink-2">
                  {v}
                </li>
              ))}
            </ul>
          ) : isJson ? (
            <ul className="space-y-1">
              {(value as { name: string; facts?: string[] }[]).map((p) => (
                <li key={p.name} className="text-ink-2">
                  <span className="font-medium text-ink">{p.name}</span> {p.facts?.join(" · ")}
                </li>
              ))}
            </ul>
          ) : (
            <span className="leading-relaxed text-ink-2">{value as string}</span>
          )}
          <span className="ml-2 text-2xs text-ink-4 opacity-0 group-hover:opacity-100">Edit</span>
        </button>
      )}
    </div>
  );
}
