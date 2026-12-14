import { Suspense } from "react";
import { me, read } from "@/lib/reach";
import { Rail } from "@/components/patterns/rail";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const principal = await me();
  const o = await read<{ brands: { id: string; name: string; awaiting_approval: number; failed: number; channels: string[] }[]; attention: { priority: string }[] }>("orient");
  const needs = o.brands.reduce((s, b) => s + b.awaiting_approval + b.failed, 0);
  return (
    <div className="flex min-h-dvh">
      <Suspense>
        <Rail
          brands={o.brands.map((b) => ({ id: b.id, name: b.name, alert: b.awaiting_approval + b.failed, simulated: b.channels.every((c) => c.includes("[simulated]")) }))}
          inboxCount={needs}
          user={principal.name}
        />
      </Suspense>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
