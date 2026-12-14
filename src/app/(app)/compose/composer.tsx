"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PLATFORMS, checkContent, textLength, composeText } from "@/core/platforms/registry";
import { PostPreview } from "@/components/signature/post-preview";
import { Button, Tag, cx } from "@/components/ui";
import { operateDirect } from "@/app/actions";

export type ComposeBrand = {
  id: string;
  name: string;
  voice: string;
  banned: string[];
  approval: string;
  channels: { id: string; platform: string; handle: string; status: string; simulated: boolean }[];
  topTags: { key: string; lift: number; n: number }[];
};

export function Composer({ brands, initialBrand }: { brands: ComposeBrand[]; initialBrand?: string }) {
  const router = useRouter();
  const [brandId, setBrandId] = useState(initialBrand ?? brands[0]?.id);
  const brand = brands.find((b) => b.id === brandId) ?? brands[0];
  const [selected, setSelected] = useState<string[]>(brand?.channels.filter((c) => c.status === "active").map((c) => c.id) ?? []);
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [intent, setIntent] = useState("");
  const [tags, setTags] = useState("");
  const [when, setWhen] = useState("");
  const [error, setError] = useState<{ message?: string; recovery?: string[] } | null>(null);
  const [pending, start] = useTransition();

  const channels = brand?.channels.filter((c) => selected.includes(c.id)) ?? [];
  const checks = useMemo(
    () =>
      channels.map((c) => {
        const spec = PLATFORMS[c.platform as keyof typeof PLATFORMS];
        const issues = checkContent(spec, { body, link_url: link || null });
        for (const p of brand.banned) if (p && body.toLowerCase().includes(p.toLowerCase())) issues.push({ level: "error", message: `Banned phrase “${p}”` });
        return { c, spec, issues, len: textLength(spec, composeText(body, link || null)) };
      }),
    [channels, body, link, brand],
  );
  const blocked = !body.trim() || channels.length === 0 || checks.some((x) => x.issues.some((i) => i.level === "error"));

  function save(submit: boolean) {
    setError(null);
    start(async () => {
      const tagList = tags.split(/[\s,]+/).map((t) => t.replace(/^#/, "").toLowerCase()).filter(Boolean);
      const res = await operateDirect("draft", {
        brand: brand.id,
        channels: selected,
        body,
        ...(link ? { link_url: link } : {}),
        ...(intent ? { intent } : {}),
        ...(tagList.length ? { tags: tagList } : {}),
      });
      if (!res.ok) return setError(res);
      const ids: string[] = res.data.publications.map((p: { id: string }) => p.id);
      if (submit) {
        for (const id of ids) {
          const r = await operateDirect("transition", { id, action: "submit", ...(when ? { at: new Date(when).toISOString() } : {}) });
          if (!r.ok) return setError(r);
        }
      }
      router.push(ids.length === 1 ? `/publications?id=${ids[0]}` : `/publications?state=${submit ? "scheduled" : "draft"}`);
    });
  }

  if (!brand) return <p className="p-6 text-ink-3">No brands yet. Create one with upsert_brand.</p>;

  return (
    <div className="grid gap-8 px-6 py-6 lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs font-medium text-ink-2">Brand</span>
            <select
              value={brand.id}
              onChange={(e) => {
                const b = brands.find((x) => x.id === e.target.value)!;
                setBrandId(b.id);
                setSelected(b.channels.filter((c) => c.status === "active").map((c) => c.id));
              }}
              className="mt-1 h-8 w-full rounded-md border border-line-strong bg-surface px-2"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-ink-2">When</span>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="mt-1 h-8 w-full rounded-md border border-line-strong bg-surface px-2" />
          </label>
        </div>
        <fieldset>
          <legend className="text-xs font-medium text-ink-2">Channels</legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {brand.channels.map((c) => {
              const on = selected.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelected(on ? selected.filter((x) => x !== c.id) : [...selected, c.id])}
                  className={cx("flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs", on ? "border-ink bg-ink text-white" : "border-line-strong bg-surface text-ink-2 hover:border-ink-3")}
                >
                  {c.handle}
                  {c.simulated && <span className={cx("size-1.5 rounded-full", on ? "bg-white/70" : "bg-sim")} />}
                  {c.status !== "active" && <span className="text-warn">· {c.status}</span>}
                </button>
              );
            })}
          </div>
        </fieldset>
        <label className="block">
          <span className="text-xs font-medium text-ink-2">Post</span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            placeholder={brand.voice ? `Voice: ${brand.voice}` : "Write the post"}
            className="mt-1 w-full resize-y rounded-md border border-line-strong bg-surface px-3 py-2 text-[14px] leading-relaxed outline-none focus:border-accent"
          />
          <div className="mt-1 flex flex-wrap gap-3 text-2xs text-ink-3 tabular">
            {checks.map(({ c, spec, len }) => (
              <span key={c.id} className={cx(!!spec.maxChars && len > spec.maxChars && "font-medium text-bad")}>
                {c.handle} {len}/{spec.maxChars}
              </span>
            ))}
          </div>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs font-medium text-ink-2">Link</span>
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" className="mt-1 h-8 w-full rounded-md border border-line-strong bg-surface px-2.5 outline-none focus:border-accent" />
            <span className="text-2xs text-ink-3">Tagged with UTM so conversions attribute back.</span>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-ink-2">Tags</span>
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="topic, format" className="mt-1 h-8 w-full rounded-md border border-line-strong bg-surface px-2.5 outline-none focus:border-accent" />
            {brand.topTags.length > 0 && (
              <span className="mt-1 flex flex-wrap gap-1">
                {brand.topTags.slice(0, 4).map((t) => (
                  <button key={t.key} type="button" onClick={() => setTags((v) => (v ? `${v}, ${t.key}` : t.key))} title={`${t.lift}× median over ${t.n} posts`}>
                    <Tag tone="ok">
                      {t.key} {t.lift}×
                    </Tag>
                  </button>
                ))}
              </span>
            )}
          </label>
        </div>
        <label className="block">
          <span className="text-xs font-medium text-ink-2">Why this post</span>
          <input value={intent} onChange={(e) => setIntent(e.target.value)} placeholder="The outcome it should produce" className="mt-1 h-8 w-full rounded-md border border-line-strong bg-surface px-2.5 outline-none focus:border-accent" />
        </label>
        {error && (
          <div role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-xs text-bad">
            {error.message}
            {error.recovery?.map((r) => (
              <span key={r} className="block text-ink-2">
                {r}
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 border-t border-line pt-4">
          <Button variant="primary" disabled={blocked || pending} onClick={() => save(true)}>
            {pending ? "Saving…" : brand.approval === "autonomy" ? (when ? "Schedule" : "Publish now") : "Submit for approval"}
          </Button>
          <Button disabled={!body.trim() || channels.length === 0 || pending} onClick={() => save(false)}>
            Save draft
          </Button>
          <span className="ml-auto text-2xs text-ink-3">{brand.approval === "autonomy" ? "You publish directly; it is verified on the platform." : "This brand requires approval for every post."}</span>
        </div>
      </div>
      <div className="min-w-0 space-y-4">
        {checks.length === 0 && <p className="text-ink-3">Pick a channel to see the preview.</p>}
        {checks.map(({ c, issues }) => (
          <div key={c.id}>
            <div className="mb-1.5 flex items-center gap-2 text-xs text-ink-3">
              <span className="font-medium text-ink-2">{c.handle}</span>
              {c.simulated ? <Tag tone="sim">simulated</Tag> : <span>{c.platform}</span>}
              {issues.length === 0 && body.trim() && <span className="text-ok">Ready</span>}
            </div>
            <PostPreview platform={c.platform} handle={c.handle} text={composeText(body || " ", link || null)} linkUrl={link || null} />
            {issues.map((i, k) => (
              <p key={k} className={cx("mt-1 text-xs", i.level === "error" ? "text-bad" : "text-warn")}>
                {i.message}
              </p>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
