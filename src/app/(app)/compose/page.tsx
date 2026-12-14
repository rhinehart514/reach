import { read } from "@/lib/reach";
import { PageHeader } from "@/components/ui";
import { Composer, type ComposeBrand } from "./composer";

export default async function ComposePage({ searchParams }: PageProps<"/compose">) {
  const sp = await searchParams;
  const o = await read<{ brands: { id: string }[] }>("orient");
  const brands: ComposeBrand[] = await Promise.all(
    o.brands.map(async (b) => {
      const g = await read("get", { id: b.id });
      return {
        id: g.id,
        name: g.name,
        voice: g.context.voice ?? "",
        banned: g.context.banned_phrases ?? [],
        approval: g.policy.approval,
        channels: g.channels.map((c: any) => ({ id: c.id, platform: c.platform, handle: c.handle, status: c.status, simulated: c.platform === "sandbox" })),
        topTags: (g.performance_90d.top_tags ?? []).map((t: any) => ({ key: t.key, lift: t.median_lift, n: t.n })),
      };
    }),
  );
  return (
    <>
      <PageHeader title="New publication" meta="Write once, render per channel. Checks run as you type." />
      <Composer brands={brands} initialBrand={typeof sp.b === "string" ? sp.b : brands[0]?.id} />
    </>
  );
}
