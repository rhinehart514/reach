import { ReachError } from "../errors";
import { PLATFORMS, checkContent, composeText, type PlatformSpec } from "../platforms/registry";
import type { Ctx } from "../registry";
import type { Tx } from "../db";

export interface BrandRow {
  id: string;
  name: string;
  context: BrandContext;
  context_version: number;
  policy: BrandPolicy;
  created_at: Date;
  updated_at: Date;
}

export interface BrandContext {
  summary?: string;
  voice?: string;
  audience?: string;
  positioning?: string;
  products?: { name: string; url?: string; facts?: string[] }[];
  objectives?: string[];
  constraints?: string[];
  banned_phrases?: string[];
  facts?: string[];
  [k: string]: unknown;
}

export interface BrandPolicy {
  /** 'always': every publication needs human approval. 'autonomy': principals with autonomy may schedule directly. */
  approval?: "always" | "autonomy";
  max_per_channel_per_day?: number;
  default_utm?: boolean;
}

export interface ChannelRow {
  id: string;
  brand_id: string;
  platform: string;
  handle: string;
  display_name: string | null;
  credentials: string | null;
  status: string;
  health: Record<string, unknown>;
  settings: Record<string, unknown>;
  created_at: Date;
}

export interface PubRow {
  id: string;
  brand_id: string;
  channel_id: string;
  family_id: string;
  state: string;
  body: string;
  media: { uri: string; alt?: string }[];
  link_url: string | null;
  link_code: string | null;
  intent: string | null;
  tags: string[];
  experiment_id: string | null;
  arm: string | null;
  scheduled_for: Date | null;
  published_at: Date | null;
  external_id: string | null;
  external_url: string | null;
  attempts: number;
  lease_until: Date | null;
  last_error: Record<string, unknown> | null;
  approved_by: string | null;
  basis: string[];
  revision: number;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export async function getBrand(sql: Tx, id: string): Promise<BrandRow> {
  const [b] = await sql<BrandRow[]>`select * from brands where id = ${id}`;
  if (!b) throw new ReachError("NOT_FOUND", `No brand '${id}'.`, ["Call `orient` to list brands you can access."]);
  return b;
}

export async function getChannel(sql: Tx, id: string): Promise<ChannelRow> {
  const [c] = await sql<ChannelRow[]>`select * from channels where id = ${id}`;
  if (!c) throw new ReachError("NOT_FOUND", `No channel '${id}'.`, ["Call `get` with the brand id to list its channels."]);
  return c;
}

export async function getPub(sql: Tx, id: string, lock = false): Promise<PubRow> {
  const [p] = lock
    ? await sql<PubRow[]>`select * from publications where id = ${id} for update`
    : await sql<PubRow[]>`select * from publications where id = ${id}`;
  if (!p) throw new ReachError("NOT_FOUND", `No publication '${id}'.`, ["Use `search` with kind 'publications' to find it."]);
  return p;
}

export function platformOf(platform: string): PlatformSpec {
  return PLATFORMS[platform as keyof typeof PLATFORMS];
}

export function assertReadable(ctx: Ctx, brandId: string) {
  const brands = ctx.readableBrands();
  if (brands && !brands.includes(brandId))
    throw new ReachError("FORBIDDEN", `No access to brand '${brandId}'.`, ["Call `orient` to see the brands you can access."]);
}

export function publicChannel(c: ChannelRow) {
  const spec = platformOf(c.platform);
  return {
    id: c.id,
    brand_id: c.brand_id,
    platform: c.platform,
    handle: c.handle,
    display_name: c.display_name,
    status: c.status,
    integration: spec?.integration,
    health: c.health,
    cadence_target_per_week: (c.settings.cadence_per_week as number | undefined) ?? null,
    limits: spec ? { max_chars: spec.maxChars, count_by: spec.countBy, max_images: spec.maxImages, link_card: spec.linkCard } : null,
    metrics_available: spec?.metrics ?? [],
  };
}

/** Destination with UTM tags, so downstream analytics can attribute visits to this exact publication. */
export function trackedUrl(pub: { id: string; link_url: string | null; brand_id: string; link_code: string | null }, platform: string) {
  if (!pub.link_url) return null;
  const base = process.env.REACH_PUBLIC_URL;
  if (pub.link_code && base && !/localhost|127\.0\.0\.1/.test(base)) return `${base.replace(/\/$/, "")}/l/${pub.link_code}`;
  try {
    const u = new URL(pub.link_url);
    if (!u.searchParams.has("utm_source")) {
      u.searchParams.set("utm_source", platform);
      u.searchParams.set("utm_medium", "social");
      u.searchParams.set("utm_campaign", pub.brand_id);
      u.searchParams.set("utm_content", pub.id);
    }
    return u.toString();
  } catch {
    return pub.link_url;
  }
}

/** Banned phrases and platform limits: hard checks that block scheduling. */
export function contentIssues(brand: BrandRow, channel: ChannelRow, p: { body: string; link_url?: string | null; media?: unknown[] }) {
  const spec = platformOf(channel.platform);
  const issues = spec ? checkContent(spec, { ...p, link_url: p.link_url ? trackedUrl({ id: "pub_00000000000000000", link_url: p.link_url, brand_id: brand.id, link_code: null }, channel.platform) : null }) : [];
  for (const phrase of brand.context.banned_phrases ?? []) {
    if (phrase && p.body.toLowerCase().includes(phrase.toLowerCase()))
      issues.push({ level: "error", message: `Contains banned phrase "${phrase}" (brand constraint).` });
  }
  return issues;
}

export function outboundText(pub: PubRow, platform: string) {
  return composeText(pub.body, trackedUrl(pub, platform));
}

export function clip(s: string | null | undefined, n = 160) {
  if (!s) return s ?? null;
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
