/**
 * What each platform can actually do, verified against official docs on 2026-12-14
 * (see docs/platforms.md). `integration` says what Reach implements today; nothing
 * here claims a capability that the adapter does not perform.
 */
export type PlatformId =
  | "bluesky"
  | "mastodon"
  | "sandbox"
  | "x"
  | "linkedin"
  | "threads"
  | "instagram"
  | "facebook"
  | "youtube"
  | "tiktok"
  | "pinterest"
  | "reddit";

export interface PlatformSpec {
  id: PlatformId;
  name: string;
  integration: "live" | "simulated" | "not_built" | "blocked";
  maxChars: number | null;
  countBy: "graphemes" | "chars";
  maxImages: number;
  linkCard: boolean;
  nativeScheduling: boolean;
  canDelete: boolean;
  canEdit: boolean;
  metrics: string[];
  verify: string;
  auth: string;
  credentialFields?: { key: string; label: string; secret: boolean; hint?: string }[];
  cost: string;
  limits: string;
  notes: string;
}

export const PLATFORMS: Record<PlatformId, PlatformSpec> = {
  bluesky: {
    id: "bluesky",
    name: "Bluesky",
    integration: "live",
    maxChars: 300,
    countBy: "graphemes",
    maxImages: 4,
    linkCard: true,
    nativeScheduling: false,
    canDelete: true,
    canEdit: false,
    metrics: ["likes", "reposts", "replies", "quotes", "clicks"],
    verify: "Public read of the post URI via public.api.bsky.app (no auth).",
    auth: "Handle + app password (Settings → Privacy → App passwords). No app review.",
    credentialFields: [
      { key: "identifier", label: "Handle", secret: false, hint: "brand.bsky.social" },
      { key: "password", label: "App password", secret: true, hint: "xxxx-xxxx-xxxx-xxxx" },
    ],
    cost: "Free",
    limits: "5,000 points/hour per account (a post costs 3). 300 logins/day — Reach caches sessions.",
    notes: "Reach assigns the record key before publishing, so a retried publish can never create a duplicate post.",
  },
  mastodon: {
    id: "mastodon",
    name: "Mastodon",
    integration: "live",
    maxChars: 500,
    countBy: "chars",
    maxImages: 4,
    linkCard: true,
    nativeScheduling: true,
    canDelete: true,
    canEdit: true,
    metrics: ["likes", "reposts", "replies", "clicks"],
    verify: "Public GET /api/v1/statuses/:id on the instance.",
    auth: "Instance URL + access token with write:statuses (Preferences → Development). No app review.",
    credentialFields: [
      { key: "instance", label: "Instance URL", secret: false, hint: "https://mastodon.social" },
      { key: "token", label: "Access token", secret: true },
    ],
    cost: "Free",
    limits: "300 requests / 5 min per account. Character limit varies by instance (default 500).",
    notes: "Publishes send Idempotency-Key = publication id (honoured for 1 hour).",
  },
  sandbox: {
    id: "sandbox",
    name: "Sandbox",
    integration: "simulated",
    maxChars: 500,
    countBy: "chars",
    maxImages: 4,
    linkCard: true,
    nativeScheduling: false,
    canDelete: true,
    canEdit: false,
    metrics: ["likes", "reposts", "replies", "clicks"],
    verify: "Reads the post back from the local simulated network.",
    auth: "None. A local simulated network for rehearsal and evaluation; its outcomes are synthetic and excluded from portfolio intelligence.",
    cost: "Free",
    limits: "None",
    notes: "Never mixed with real evidence: claims citing sandbox publications are marked simulated.",
  },
  x: {
    id: "x",
    name: "X",
    integration: "not_built",
    maxChars: 280,
    countBy: "chars",
    maxImages: 4,
    linkCard: true,
    nativeScheduling: false,
    canDelete: true,
    canEdit: true,
    metrics: ["likes", "reposts", "replies", "quotes", "impressions"],
    verify: "GET /2/tweets/:id",
    auth: "OAuth 2.0 PKCE (tweet.write, tweet.read, users.read, offline.access). No review; pay-per-use.",
    cost: "$0.015 per post; $0.20 per post containing a URL; $0.005 per post read.",
    limits: "100 posts / 15 min per user; 10,000/day per app.",
    notes: "Next adapter to build. Budget link posts: they cost 13× a text post.",
  },
  linkedin: {
    id: "linkedin",
    name: "LinkedIn",
    integration: "not_built",
    maxChars: 3000,
    countBy: "chars",
    maxImages: 9,
    linkCard: true,
    nativeScheduling: false,
    canDelete: true,
    canEdit: true,
    metrics: [],
    verify: "GET /rest/posts/{urn}",
    auth: "Personal: self-serve w_member_social. Company pages: Community Management API (vetted, weeks).",
    cost: "Free",
    limits: "150 requests/day per member.",
    notes: "Personal-post metrics are closed to new apps; tokens expire every 60 days with no refresh for non-partners.",
  },
  threads: {
    id: "threads",
    name: "Threads",
    integration: "not_built",
    maxChars: 500,
    countBy: "chars",
    maxImages: 20,
    linkCard: true,
    nativeScheduling: false,
    canDelete: true,
    canEdit: false,
    metrics: ["views", "likes", "replies", "reposts", "quotes"],
    verify: "GET /{media-id}",
    auth: "Meta app; our own accounts can post as app testers without App Review.",
    cost: "Free",
    limits: "250 posts / 24h per profile.",
    notes: "60-day long-lived tokens must be refreshed.",
  },
  instagram: {
    id: "instagram",
    name: "Instagram",
    integration: "not_built",
    maxChars: 2200,
    countBy: "chars",
    maxImages: 20,
    linkCard: false,
    nativeScheduling: false,
    canDelete: false,
    canEdit: false,
    metrics: ["views", "likes", "comments", "saves"],
    verify: "GET /{media-id}",
    auth: "Instagram Login, professional account; testers without review.",
    cost: "Free",
    limits: "50–100 publishes / 24h (check content_publishing_limit).",
    notes: "Media required; JPEG only; two-step container publish.",
  },
  facebook: {
    id: "facebook",
    name: "Facebook Pages",
    integration: "not_built",
    maxChars: 63206,
    countBy: "chars",
    maxImages: 10,
    linkCard: true,
    nativeScheduling: true,
    canDelete: true,
    canEdit: true,
    metrics: ["media_views", "reactions", "comments", "shares"],
    verify: "GET /{post-id}",
    auth: "Page token with pages_manage_posts.",
    cost: "Free",
    limits: "Business-use-case limits.",
    notes: "Impression metrics deprecated Nov 2025.",
  },
  youtube: {
    id: "youtube",
    name: "YouTube",
    integration: "not_built",
    maxChars: 5000,
    countBy: "chars",
    maxImages: 0,
    linkCard: false,
    nativeScheduling: true,
    canDelete: true,
    canEdit: true,
    metrics: ["views", "likes", "comments"],
    verify: "videos.list?id=",
    auth: "Google OAuth; unaudited projects may be forced to private uploads.",
    cost: "Free (quota)",
    limits: "100 uploads/day per project.",
    notes: "Video only. Test the private-upload lock before relying on it.",
  },
  tiktok: {
    id: "tiktok",
    name: "TikTok",
    integration: "blocked",
    maxChars: 2200,
    countBy: "chars",
    maxImages: 35,
    linkCard: false,
    nativeScheduling: false,
    canDelete: false,
    canEdit: false,
    metrics: [],
    verify: "—",
    auth: "Requires audit; TikTok's guidelines name internal upload utilities as unacceptable.",
    cost: "Free",
    limits: "Unaudited: private-only, 5 users / 24h.",
    notes: "Blocked by platform policy for this use case.",
  },
  pinterest: {
    id: "pinterest",
    name: "Pinterest",
    integration: "blocked",
    maxChars: 500,
    countBy: "chars",
    maxImages: 1,
    linkCard: false,
    nativeScheduling: false,
    canDelete: true,
    canEdit: true,
    metrics: ["impressions", "saves", "clicks"],
    verify: "GET /v5/pins/{id}",
    auth: "Trial access creates sandbox pins only; Standard access needs a video demo review.",
    cost: "Free",
    limits: "Trial 1,000 req/day.",
    notes: "Blocked until Standard access is approved.",
  },
  reddit: {
    id: "reddit",
    name: "Reddit",
    integration: "blocked",
    maxChars: 40000,
    countBy: "chars",
    maxImages: 20,
    linkCard: true,
    nativeScheduling: false,
    canDelete: true,
    canEdit: true,
    metrics: [],
    verify: "—",
    auth: "Responsible Builder Policy approval required since Nov 2025.",
    cost: "Free if approved",
    limits: "—",
    notes: "Blocked until approved.",
  },
};

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

export function textLength(platform: PlatformSpec, text: string): number {
  if (platform.countBy === "graphemes") return [...segmenter.segment(text)].length;
  return [...text].length;
}

export interface ContentIssue {
  level: "error" | "warning";
  message: string;
}

/** Platform-native validation: the same check runs in the composer, the API and the publisher. */
export function checkContent(
  platform: PlatformSpec,
  content: { body: string; link_url?: string | null; media?: unknown[] },
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const full = composeText(content.body, content.link_url ?? null);
  const len = textLength(platform, full);
  if (!content.body.trim()) issues.push({ level: "error", message: "Body is empty." });
  if (platform.maxChars && len > platform.maxChars)
    issues.push({
      level: "error",
      message: `${len}/${platform.maxChars} ${platform.countBy} on ${platform.name} (link included). Cut ${len - platform.maxChars}.`,
    });
  const media = content.media ?? [];
  if (media.length > platform.maxImages)
    issues.push({ level: "error", message: `${platform.name} accepts at most ${platform.maxImages} images.` });
  if (platform.id === "instagram" && media.length === 0)
    issues.push({ level: "error", message: "Instagram requires media." });
  if (content.link_url && platform.id === "x")
    issues.push({ level: "warning", message: "X charges $0.20 for posts containing a URL." });
  return issues;
}

/** The text actually sent: the body, plus the tracked link on its own line when the body does not already contain it. */
export function composeText(body: string, link: string | null): string {
  if (!link || body.includes(link)) return body;
  return `${body.trimEnd()}\n\n${link}`;
}
