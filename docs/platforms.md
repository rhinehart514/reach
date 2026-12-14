# Platforms

What Reach can actually do on each network, checked against the platforms' current documentation on 2026-12-14. The same facts live in code in `src/core/platforms/registry.ts`, which is what `platforms` returns to agents and what the Connect screen shows. A network is listed as live only when publish, read-back verification, removal and metrics all work end to end.

| Network | In Reach | How you connect | Cost | Metrics Reach reads | What matters |
|---|---|---|---|---|---|
| Bluesky | **Live** | Handle and an app password. No app review. | Free | likes, reposts, replies, quotes; clicks through Reach links | Reach derives the record key from the publication id before sending, so a retried publish cannot create a second post. Links and mentions are sent as facets with byte offsets; link cards come from the page's Open Graph tags. Metrics come from the public `getPosts` read. |
| Mastodon | **Live** | Instance URL and an access token with `write:statuses`. No review. | Free | favourites, boosts, replies; clicks | Every publish sends `Idempotency-Key` set to the publication id. The server honours it for one hour. |
| Sandbox | Simulated | None | Free | Synthetic | A local network with hidden effects, fatigue, noise and injected failures, for rehearsal and evaluation. Its outcomes are kept apart from real evidence and labelled everywhere. |
| X | Not built (next) | OAuth 2.0 with PKCE. No review. | $0.015 per post, $0.20 per post containing a URL, $0.005 per post read | likes, reposts, replies, quotes, impressions | The cheapest real reach after Bluesky and Mastodon. A link post costs 13 times a text post, so budget them. |
| LinkedIn | Not built | Personal accounts: self-serve `w_member_social`. Company pages: Community Management API, which is vetted and takes weeks. | Free | None for personal posts | Personal-post metrics are closed to new apps, and tokens last 60 days without refresh unless you are a partner. Posting without being able to measure goes against Reach's model. |
| Threads | Not built | Meta app. Your own accounts can post as app testers without App Review. | Free | views, likes, replies, reposts, quotes | Long-lived tokens last 60 days and must be refreshed. |
| Instagram | Not built | Instagram Login with a professional account. Testers need no review. | Free | views, likes, comments, saves | Media is required (JPEG only), and publishing takes two steps: create a container, then publish it. |
| Facebook Pages | Not built | Page token with `pages_manage_posts` | Free | media views, reactions, comments, shares | Page impression metrics were deprecated in November 2025. |
| YouTube | Not built | Google OAuth | Free within quota | views, likes, comments | Video only. Unaudited projects may be forced to private uploads; test this before relying on it. |
| TikTok | **Blocked** | Requires an audit | Free | None | TikTok's content-sharing guidelines name internal upload utilities as unacceptable, which is exactly this use. |
| Pinterest | **Blocked** | Trial access creates sandbox pins only. Standard access needs a video demo review. | Free | impressions, saves, clicks | Blocked until Standard access is approved. |
| Reddit | **Blocked** | Approval under the Responsible Builder Policy, in force since November 2025 | Free if approved | None | Blocked until approved. |

Reach never offers an action it cannot perform. Connecting a network that is not built or is blocked fails with `PLATFORM_UNSUPPORTED` and the reason above. The Connect screen shows only live networks.

## Sources

- Bluesky: [post record and facets](https://github.com/bluesky-social/bsky-docs/blob/main/docs/advanced-guides/posts.md), [lexicons](https://github.com/bluesky-social/bsky/tree/main/lexicons/app/bsky), [rate limits](https://docs.bsky.app/docs/advanced-guides/rate-limits)
- Mastodon: [statuses](https://docs.joinmastodon.org/methods/statuses/), [media](https://docs.joinmastodon.org/methods/media/), [rate limits](https://docs.joinmastodon.org/api/rate-limits/)
- X: [create post](https://docs.x.com/x-api/posts/create-post), [pricing](https://docs.x.com/x-api/getting-started/pricing), [rate limits](https://docs.x.com/x-api/fundamentals/rate-limits), [metrics](https://docs.x.com/x-api/fundamentals/metrics)
- LinkedIn: [share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin), [Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api), [Community Management overview](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview), [refresh tokens](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens)
- Threads: [overview](https://developers.facebook.com/docs/threads/overview), [get started](https://developers.facebook.com/docs/threads/get-started), [long-lived tokens](https://developers.facebook.com/docs/threads/get-started/long-lived-tokens), [insights](https://developers.facebook.com/docs/threads/insights)
- Instagram: [content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing)
- Facebook Pages: [posts](https://developers.facebook.com/docs/pages-api/posts), [deprecated metrics](https://developers.facebook.com/documentation/pages-api/platforminsights/page/deprecated-metrics)
- YouTube: [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert), [quota and audits](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits)
- TikTok: [content posting API](https://developers.tiktok.com/doc/content-posting-api-get-started), [content sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines), [token management](https://developers.tiktok.com/doc/oauth-user-access-token-management)
- Pinterest: [access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/)
- Reddit: [2026 API changes](https://www.cpomagazine.com/digital/reddits-2026-api-changes-what-enterprise-data-and-privacy-teams-need-to-know/)

## Transport vendors (for the long tail)

Zernio and Ayrshare sell one API across many networks, with MCP servers. They would cover LinkedIn, Meta and TikTok faster than direct builds, and the review and audit problems become theirs. The cost is a dependency and a margin on every post, and their idempotency and read-back guarantees must be checked before Reach can promise exactly-once publishing through them. Adapters are one interface (`verifyCredentials`, `publish`, `find`, `fetch`, `remove`), so a vendor adapter would slot in beside the direct ones.
