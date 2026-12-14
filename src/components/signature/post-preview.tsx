import { cx } from "@/components/ui";

/** How the post will look on its platform: the reviewer judges the real artifact, not a text field. */
export function PostPreview({ platform, handle, text, linkUrl, compact }: { platform: string; handle: string; text: string; linkUrl?: string | null; compact?: boolean }) {
  const name = handle.split(".")[0].replace(/[-_]/g, " ");
  const parts = text.split(/(https?:\/\/\S+|#[\p{L}\p{N}_]+)/gu);
  const accent = platform === "mastodon" ? "text-[#6364ff]" : platform === "sandbox" ? "text-sim" : "text-[#1185fe]";
  let host = "";
  try {
    host = linkUrl ? new URL(linkUrl).host : "";
  } catch {}
  return (
    <div className={cx("rounded-lg border border-line bg-surface", compact ? "p-3" : "p-4")}>
      <div className="flex gap-3">
        <div className={cx("flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold uppercase", platform === "sandbox" ? "bg-sim-soft text-sim" : "bg-sunken text-ink-2")}>
          {name.slice(0, 2)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5 text-[13px]">
            <span className="truncate font-semibold capitalize">{name}</span>
            <span className="truncate text-ink-3">@{handle}</span>
            <span className="text-ink-4">· now</span>
          </div>
          <p className="mt-0.5 text-[14px] leading-[1.45] break-words whitespace-pre-wrap text-ink">
            {parts.map((p, i) =>
              /^(https?:\/\/|#)/.test(p) ? (
                <span key={i} className={accent}>
                  {p.startsWith("http") ? p.replace(/^https?:\/\//, "").slice(0, 32) + (p.length > 40 ? "…" : "") : p}
                </span>
              ) : (
                <span key={i}>{p}</span>
              ),
            )}
          </p>
          {linkUrl && (
            <div className="mt-2.5 overflow-hidden rounded-lg border border-line">
              <div className="px-3 py-2">
                <div className="text-2xs text-ink-3">{host}</div>
                <div className="truncate text-xs font-medium">{linkUrl}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
