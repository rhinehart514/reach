import Link from "next/link";
import { read } from "@/lib/reach";
import { Empty, PageHeader, PlatformMark, Tag } from "@/components/ui";

export default async function Brands() {
  const o = await read("orient");
  const details = await Promise.all(o.brands.map((b: { id: string }) => read("get", { id: b.id })));
  return (
    <>
      <PageHeader title="Brands" meta={`${details.length} brands · ${details.reduce((s, b) => s + b.channels.length, 0)} channels`} />
      <div className="px-6 py-6">
        {details.length === 0 ? (
          <Empty title="No brands yet." hint="Create one with `pnpm reach upsert_brand` or the API." />
        ) : (
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            {details.map((b) => {
              const brief = o.brands.find((x: { id: string }) => x.id === b.id);
              return (
                <Link key={b.id} href={`/brands/${b.id}`} className="grid grid-cols-[minmax(0,16rem)_minmax(0,1fr)_14rem] items-center gap-6 border-b border-line px-5 py-4 last:border-b-0 hover:bg-canvas">
                  <div className="min-w-0">
                    <p className="font-semibold">{b.name}</p>
                    <p className="truncate text-xs text-ink-3">{b.context.summary}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {b.channels.map((c: any) => (
                      <span key={c.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs">
                        <PlatformMark platform={c.platform} />
                        {c.handle}
                        {c.status !== "active" && <Tag tone="bad">{c.status}</Tag>}
                      </span>
                    ))}
                  </div>
                  <div className="text-right text-xs text-ink-3 tabular">
                    <span className="text-ink">{brief.published_7d}</span> published this week · <span className="text-ink">{brief.scheduled}</span> queued
                    <span className="block">{b.policy.approval === "autonomy" ? "Agents with autonomy publish directly" : "Every post needs approval"}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
