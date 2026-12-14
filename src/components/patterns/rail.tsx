"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cx } from "@/components/ui";
import { logout } from "@/app/actions";

const NAV = [
  { href: "/", label: "Inbox", key: "g i" },
  { href: "/publications", label: "Publications", key: "g p" },
  { href: "/learning", label: "Learning", key: "g l" },
  { href: "/brands", label: "Brands", key: "g b" },
  { href: "/agents", label: "Agents & ledger", key: "g a" },
];

export function Rail({ brands, inboxCount, user }: { brands: { id: string; name: string; alert: number; simulated: boolean }[]; inboxCount: number; user: string }) {
  const path = usePathname();
  const sp = useSearchParams();
  const scope = sp.get("b");
  const withScope = (href: string, b: string | null = scope) => (b ? `${href}?b=${b}` : href);
  // Brand scope applies to the current section; on a brand page it switches brand pages.
  const section = path.startsWith("/brands") ? "/brands" : path.startsWith("/compose") ? "/compose" : path;
  const scoped = (b: string | null) => (section === "/brands" ? (b ? `/brands/${b}` : "/brands") : b ? `${section}?b=${b}` : section);
  return (
    <aside className="sticky top-0 flex h-dvh w-56 shrink-0 flex-col border-r border-line bg-canvas max-md:hidden">
      <div className="flex h-14 items-center gap-2 px-4">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
          <circle cx="4" cy="14" r="2.5" fill="currentColor" />
          <path d="M4 8.5a5.5 5.5 0 0 1 5.5 5.5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path d="M4 3a11 11 0 0 1 11 11" stroke="var(--color-accent)" strokeWidth="2" fill="none" strokeLinecap="round" />
        </svg>
        <span className="text-[15px] font-semibold tracking-tight">Reach</span>
      </div>
      <div className="px-3">
        <Link
          href={withScope("/compose")}
          className="flex h-8 items-center justify-between rounded-md bg-ink px-3 text-[13px] font-medium text-white hover:bg-ink-2"
        >
          New publication <kbd className="font-mono text-2xs text-ink-4">C</kbd>
        </Link>
      </div>
      <nav className="mt-4 space-y-px px-2">
        {NAV.map((n) => {
          const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={withScope(n.href)}
              className={cx("flex h-8 items-center justify-between rounded-md px-2.5 text-[13px]", active ? "bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-sunken")}
            >
              {n.label}
              {n.href === "/" && inboxCount > 0 && <span className="rounded-full bg-warn-soft px-1.5 text-2xs font-semibold text-warn tabular">{inboxCount}</span>}
            </Link>
          );
        })}
      </nav>
      <div className="mt-6 px-4 pb-1.5 text-2xs font-semibold tracking-wide text-ink-3 uppercase">Brands</div>
      <div className="min-h-0 flex-1 space-y-px overflow-y-auto px-2">
        <Link href={scoped(null)} className={cx("flex h-7 items-center rounded-md px-2.5 text-[13px]", !scope ? "font-medium text-ink" : "text-ink-2 hover:bg-sunken")}>
          All brands
        </Link>
        {brands.map((b) => (
          <Link
            key={b.id}
            href={scoped(b.id)}
            className={cx("flex h-7 items-center justify-between gap-2 rounded-md px-2.5 text-[13px]", (scope === b.id || path === `/brands/${b.id}`) ? "bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-sunken")}
          >
            <span className="truncate">{b.name}</span>
            <span className="flex items-center gap-1">
              {b.simulated && <span className="size-1.5 rounded-full bg-sim" title="Simulated channels only" />}
              {b.alert > 0 && <span className="text-2xs text-warn tabular">{b.alert}</span>}
            </span>
          </Link>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-line px-4 py-3">
        <span className="truncate text-xs text-ink-2">{user}</span>
        <form action={logout}>
          <button className="text-xs text-ink-3 hover:text-ink">Sign out</button>
        </form>
      </div>
    </aside>
  );
}
