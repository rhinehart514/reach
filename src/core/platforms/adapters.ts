import { db } from "../db";
import { hash } from "../ids";
import type { PlatformId } from "./registry";

/** A platform failure, classified so the publisher knows whether retrying can help. */
export class PlatformError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "rate_limit" | "transient" | "rejected" | "not_found",
    public status?: number,
  ) {
    super(message);
  }
  get retryable() {
    return this.kind === "transient" || this.kind === "rate_limit";
  }
}

export interface ChannelCtx {
  id: string;
  handle: string;
  settings: Record<string, unknown>;
  creds: Record<string, string> | null;
}

export interface OutboundPost {
  id: string; // publication id — the idempotency anchor
  text: string;
  link_url: string | null;
  media: { uri: string; alt?: string }[];
  created_at: Date;
}

export interface Remote {
  external_id: string;
  external_url: string;
}

export interface Fetched {
  exists: boolean;
  text?: string;
  metrics: Record<string, number>;
}

export interface Adapter {
  verifyCredentials(ch: ChannelCtx): Promise<{ account_id: string; handle: string; display_name?: string }>;
  publish(ch: ChannelCtx, post: OutboundPost): Promise<Remote>;
  /** After an interrupted publish: did the post land anyway? */
  find(ch: ChannelCtx, post: OutboundPost): Promise<Remote | null>;
  fetch(ch: ChannelCtx, external_id: string): Promise<Fetched>;
  remove(ch: ChannelCtx, external_id: string): Promise<void>;
}

async function http(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 15000) });
  } catch (e) {
    throw new PlatformError(`Network error: ${(e as Error).message}`, "transient");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const msg =
      (body && typeof body === "object" && ("message" in body || "error" in body)
        ? String((body as Record<string, unknown>).message ?? (body as Record<string, unknown>).error)
        : text.slice(0, 200)) || res.statusText;
    const kind =
      res.status === 401 || res.status === 403
        ? "auth"
        : res.status === 429
          ? "rate_limit"
          : res.status === 404
            ? "not_found"
            : res.status >= 500
              ? "transient"
              : "rejected";
    throw new PlatformError(`${res.status} ${msg}`, kind, res.status);
  }
  return body as Record<string, unknown>;
}

// ───────────────────────────── Bluesky ─────────────────────────────

const BSKY = "https://bsky.social/xrpc";
const BSKY_PUBLIC = "https://public.api.bsky.app/xrpc";
const sessions = new Map<string, { did: string; jwt: string; at: number }>();
const TID_CHARS = "234567abcdefghijklmnopqrstuvwxyz";

/** A deterministic AT Protocol record key (TID) derived from the publication, so retries target the same record. */
export function tidFor(post: { id: string; created_at: Date }): string {
  const micros = BigInt(post.created_at.getTime()) * 1000n + BigInt(parseInt(hash(post.id).slice(0, 3), 16) % 1000);
  const clock = BigInt(parseInt(hash(post.id).slice(3, 6), 16) % 1024);
  let v = (micros << 10n) | clock;
  let s = "";
  for (let i = 0; i < 13; i++) {
    s = TID_CHARS[Number(v & 31n)] + s;
    v >>= 5n;
  }
  return s;
}

async function bskySession(ch: ChannelCtx, fresh = false) {
  const cached = sessions.get(ch.id);
  if (cached && !fresh && Date.now() - cached.at < 60 * 60 * 1000) return cached;
  if (!ch.creds?.identifier || !ch.creds?.password) throw new PlatformError("Missing Bluesky credentials", "auth");
  const r = await http(`${BSKY}/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: ch.creds.identifier, password: ch.creds.password }),
  });
  const s = { did: String(r.did), jwt: String(r.accessJwt), at: Date.now() };
  sessions.set(ch.id, s);
  return s;
}

function utf8Facets(text: string) {
  const enc = new TextEncoder();
  const facets: unknown[] = [];
  const re = /(https?:\/\/[^\s)]+)|(?<=^|\s)#([\p{L}\p{N}_]+)/gu;
  for (const m of text.matchAll(re)) {
    const start = enc.encode(text.slice(0, m.index)).length;
    const end = start + enc.encode(m[0]).length;
    if (m[1]) facets.push({ index: { byteStart: start, byteEnd: end }, features: [{ $type: "app.bsky.richtext.facet#link", uri: m[1] }] });
    else facets.push({ index: { byteStart: start, byteEnd: end }, features: [{ $type: "app.bsky.richtext.facet#tag", tag: m[2] }] });
  }
  return facets;
}

async function ogCard(url: string) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { "user-agent": "ReachBot/1.0" } });
    const html = (await res.text()).slice(0, 200_000);
    const pick = (p: string) =>
      html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)`, "i"))?.[1];
    return {
      uri: url,
      title: pick("og:title") ?? html.match(/<title>([^<]*)/i)?.[1] ?? url,
      description: pick("og:description") ?? pick("description") ?? "",
    };
  } catch {
    return { uri: url, title: url, description: "" };
  }
}

const bluesky: Adapter = {
  async verifyCredentials(ch) {
    const s = await bskySession(ch, true);
    const p = await http(`${BSKY_PUBLIC}/app.bsky.actor.getProfile?actor=${s.did}`);
    return { account_id: s.did, handle: String(p.handle), display_name: p.displayName ? String(p.displayName) : undefined };
  },
  async publish(ch, post) {
    const s = await bskySession(ch);
    const rkey = tidFor(post);
    const record: Record<string, unknown> = {
      $type: "app.bsky.feed.post",
      text: post.text,
      createdAt: new Date().toISOString(),
      langs: ["en"],
    };
    const facets = utf8Facets(post.text);
    if (facets.length) record.facets = facets;
    if (post.link_url) record.embed = { $type: "app.bsky.embed.external", external: await ogCard(post.link_url) };
    try {
      const r = await http(`${BSKY}/com.atproto.repo.createRecord`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${s.jwt}` },
        body: JSON.stringify({ repo: s.did, collection: "app.bsky.feed.post", rkey, record }),
      });
      return { external_id: String(r.uri), external_url: `https://bsky.app/profile/${s.did}/post/${rkey}` };
    } catch (e) {
      if (e instanceof PlatformError && e.kind === "auth") sessions.delete(ch.id);
      // The record key already exists: an earlier attempt landed. Treat as success after confirming.
      if (e instanceof PlatformError && e.kind === "rejected") {
        const found = await bluesky.find(ch, post);
        if (found) return found;
      }
      throw e;
    }
  },
  async find(ch, post) {
    const s = await bskySession(ch);
    const rkey = tidFor(post);
    try {
      const r = await http(
        `${BSKY}/com.atproto.repo.getRecord?repo=${s.did}&collection=app.bsky.feed.post&rkey=${rkey}`,
      );
      return { external_id: String(r.uri), external_url: `https://bsky.app/profile/${s.did}/post/${rkey}` };
    } catch (e) {
      if (e instanceof PlatformError && (e.kind === "not_found" || e.kind === "rejected")) return null;
      throw e;
    }
  },
  async fetch(_ch, uri): Promise<Fetched> {
    const r = await http(`${BSKY_PUBLIC}/app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`);
    const p = (r.posts as Record<string, unknown>[])?.[0];
    if (!p) return { exists: false, metrics: {} };
    return {
      exists: true,
      text: String((p.record as Record<string, unknown>)?.text ?? ""),
      metrics: {
        likes: Number(p.likeCount ?? 0),
        reposts: Number(p.repostCount ?? 0),
        replies: Number(p.replyCount ?? 0),
        quotes: Number(p.quoteCount ?? 0),
      },
    };
  },
  async remove(ch, uri) {
    const s = await bskySession(ch);
    const rkey = uri.split("/").pop();
    await http(`${BSKY}/com.atproto.repo.deleteRecord`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${s.jwt}` },
      body: JSON.stringify({ repo: s.did, collection: "app.bsky.feed.post", rkey }),
    });
  },
};

// ───────────────────────────── Mastodon ─────────────────────────────

function mastoBase(ch: ChannelCtx) {
  if (!ch.creds?.instance || !ch.creds?.token) throw new PlatformError("Missing Mastodon credentials", "auth");
  return { base: ch.creds.instance.replace(/\/$/, ""), auth: { authorization: `Bearer ${ch.creds.token}` } };
}

const mastodon: Adapter = {
  async verifyCredentials(ch) {
    const { base, auth } = mastoBase(ch);
    const r = await http(`${base}/api/v1/accounts/verify_credentials`, { headers: auth });
    return { account_id: String(r.id), handle: String(r.acct), display_name: String(r.display_name ?? "") };
  },
  async publish(ch, post) {
    const { base, auth } = mastoBase(ch);
    const r = await http(`${base}/api/v1/statuses`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json", "idempotency-key": post.id },
      body: JSON.stringify({ status: post.text, visibility: "public", language: "en" }),
    });
    return { external_id: String(r.id), external_url: String(r.url) };
  },
  async find(ch, post) {
    const { base, auth } = mastoBase(ch);
    const me = await http(`${base}/api/v1/accounts/verify_credentials`, { headers: auth });
    const list = (await http(`${base}/api/v1/accounts/${me.id}/statuses?limit=40`, { headers: auth })) as unknown as {
      id: string;
      url: string;
      content: string;
    }[];
    const needle = post.text.slice(0, 60).replace(/[<>&]/g, "");
    const hit = list.find((s) => s.content.replace(/<[^>]+>/g, "").includes(needle));
    return hit ? { external_id: hit.id, external_url: hit.url } : null;
  },
  async fetch(ch, id): Promise<Fetched> {
    const { base } = mastoBase(ch);
    try {
      const r = await http(`${base}/api/v1/statuses/${id}`);
      return {
        exists: true,
        text: String(r.content ?? "").replace(/<[^>]+>/g, " "),
        metrics: {
          likes: Number(r.favourites_count ?? 0),
          reposts: Number(r.reblogs_count ?? 0),
          replies: Number(r.replies_count ?? 0),
        },
      };
    } catch (e) {
      if (e instanceof PlatformError && e.kind === "not_found") return { exists: false, metrics: {} };
      throw e;
    }
  },
  async remove(ch, id) {
    const { base, auth } = mastoBase(ch);
    await http(`${base}/api/v1/statuses/${id}`, { method: "DELETE", headers: auth });
  },
};

// ───────────────────────────── Sandbox ─────────────────────────────
// A local simulated network. Each sandbox channel carries hidden "truths" (settings.sim) that
// shape outcomes, so evaluation can test whether agents discover real effects through experiments.

type Sim = {
  followers?: number;
  effects?: { question?: number; link?: number; tags?: Record<string, number>; peak_hour_utc?: number };
  fatigue?: number;
  fail?: "none" | "auth" | "transient_once" | "lost_response_once" | "always_transient";
};

function rng(seed: string) {
  let x = parseInt(hash(seed).slice(0, 8), 16) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 1_000_000) / 1_000_000;
  };
}

async function sandboxOutcome(ch: ChannelCtx, externalId: string, ageHours: number): Promise<Record<string, number>> {
  const sim = (ch.settings.sim ?? {}) as Sim;
  const sql = db();
  const [pub] = await sql<{ body: string; tags: string[]; link_url: string | null; published_at: Date }[]>`
    select body, tags, link_url, coalesce(published_at, now()) as published_at from publications where id = ${externalId}`;
  if (!pub) return {};
  const fx = sim.effects ?? {};
  let mult = 1;
  const isQuestion = /\?\s*$|\?\s/.test(pub.body);
  if (isQuestion) mult *= fx.question ?? 1;
  if (pub.link_url) mult *= fx.link ?? 1;
  for (const t of pub.tags) mult *= fx.tags?.[t] ?? 1;
  if (fx.peak_hour_utc !== undefined) {
    const h = pub.published_at.getUTCHours();
    const d = Math.min(Math.abs(h - fx.peak_hour_utc), 24 - Math.abs(h - fx.peak_hour_utc));
    mult *= 1.35 - Math.min(d, 8) * 0.06;
  }
  if (sim.fatigue && pub.tags.length) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from publications
      where channel_id = ${ch.id} and id <> ${externalId} and tags && ${pub.tags}
        and published_at between ${pub.published_at}::timestamptz - interval '14 days' and ${pub.published_at}::timestamptz`;
    mult *= Math.pow(sim.fatigue, n);
  }
  const r = rng(externalId);
  // log-normal noise (sigma ≈ 0.45) so single posts are noisy, as in reality
  const z = Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());
  const noise = Math.exp(0.45 * z);
  const growth = 1 - Math.exp(-ageHours / 10);
  const total = (sim.followers ?? 2000) * 0.012 * mult * noise * growth;
  const replyShare = isQuestion ? 0.3 : 0.1;
  return {
    likes: Math.round(total * (0.75 - replyShare / 2)),
    reposts: Math.round(total * 0.15),
    replies: Math.round(total * replyShare),
  };
}

const failedOnce = new Set<string>();

const sandbox: Adapter = {
  async verifyCredentials(ch) {
    if ((ch.settings.sim as Sim | undefined)?.fail === "auth") throw new PlatformError("401 Invalid credentials (simulated)", "auth", 401);
    return { account_id: ch.id, handle: ch.handle, display_name: ch.handle };
  },
  async publish(ch, post) {
    const sim = (ch.settings.sim ?? {}) as Sim;
    const once = `${ch.id}:${post.id}`;
    if (sim.fail === "auth") throw new PlatformError("401 Invalid credentials (simulated)", "auth", 401);
    if (sim.fail === "always_transient") throw new PlatformError("503 Upstream unavailable (simulated)", "transient", 503);
    if (sim.fail === "transient_once" && !failedOnce.has(once)) {
      failedOnce.add(once);
      throw new PlatformError("503 Upstream unavailable (simulated)", "transient", 503);
    }
    await db()`insert into sandbox_posts (id, channel_id, body, link_url) values (${post.id}, ${ch.id}, ${post.text}, ${post.link_url})
      on conflict (id) do nothing`;
    if (sim.fail === "lost_response_once" && !failedOnce.has(once)) {
      // The post landed, but the response never came back — the classic duplicate-post trap.
      failedOnce.add(once);
      throw new PlatformError("Network error: socket hang up after write (simulated)", "transient");
    }
    return { external_id: post.id, external_url: `sandbox://${ch.handle}/${post.id}` };
  },
  async find(ch, post) {
    const [row] = await db()`select id from sandbox_posts where id = ${post.id} and deleted_at is null`;
    return row ? { external_id: post.id, external_url: `sandbox://${ch.handle}/${post.id}` } : null;
  },
  async fetch(ch, id): Promise<Fetched> {
    const [row] = await db()<{ body: string; created_at: Date; deleted_at: Date | null }[]>`
      select body, created_at, deleted_at from sandbox_posts where id = ${id}`;
    if (!row || row.deleted_at) return { exists: false, metrics: {} };
    const age = (Date.now() - row.created_at.getTime()) / 3.6e6;
    const simAge = Number((ch.settings.sim as Record<string, unknown>)?.clock_hours ?? 0);
    return { exists: true, text: row.body, metrics: await sandboxOutcome(ch, id, Math.max(age, simAge)) };
  },
  async remove(_ch, id) {
    await db()`update sandbox_posts set deleted_at = now() where id = ${id}`;
  },
};

const ADAPTERS: Partial<Record<PlatformId, Adapter>> = { bluesky, mastodon, sandbox };

export function adapterFor(platform: string): Adapter | undefined {
  return ADAPTERS[platform as PlatformId];
}

export { sandboxOutcome };
