export function rel(d: string | Date | null | undefined, now = Date.now()): string {
  if (!d) return "—";
  const t = new Date(d).getTime();
  const s = Math.round((t - now) / 1000);
  const a = Math.abs(s);
  const fut = s > 0;
  const f = (n: number, u: string) => (fut ? `in ${n}${u}` : `${n}${u} ago`);
  if (a < 45) return fut ? "in a moment" : "just now";
  if (a < 3600) return f(Math.round(a / 60), "m");
  if (a < 86400) return f(Math.round(a / 3600), "h");
  if (a < 86400 * 14) return f(Math.round(a / 86400), "d");
  return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function clock(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
}

export function day(d: string | Date) {
  return new Date(d).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

export function num(n: number | null | undefined, d = 0) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
}

export function lift(x: number) {
  return `${x.toFixed(2)}×`;
}

export const STATE_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Needs approval",
  scheduled: "Scheduled",
  publishing: "Publishing",
  published: "Published",
  verified: "Live",
  failed: "Failed",
  cancelled: "Cancelled",
  removed: "Removed",
};

const TRAIT: Record<string, string> = {
  ends_with_question: "Ends with a question",
  statement: "Ends with a statement",
  has_link: "Has a link",
  no_link: "No link",
  "short(<120)": "Short (under 120 chars)",
  "medium(120-240)": "Medium (120 to 240 chars)",
  "long(240+)": "Long (240+ chars)",
};

/** Human label for an analysis key: format traits, posting windows and topic tags. */
export function trait(key: string) {
  if (TRAIT[key]) return TRAIT[key];
  const w = key.match(/^(\d\d)-(\d\d) UTC$/);
  if (w) return `Posted ${Number(w[1])}:00 to ${Number(w[2])}:00 UTC`;
  return key.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** Absolute, unambiguous date-time used in tables. */
export function stamp(d: string | Date | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
