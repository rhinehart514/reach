# Discovery: directions, abstractions and the floor

This is the discovery pass that came before the build (2026-12-14). A research agent surveyed the market and current platform APIs, wrote seven directions and judged the usual social-tool abstractions. Its text is kept as written below, apart from removed arrow characters. The section after it records where the build followed the recommendation and where it deliberately did not.

## What was built, against this recommendation

- **Followed:** bets (a publication plus a numeric forecast scored against the channel's own median), claims with evidence and a gate, and the append-only ledger as the base for audit, handoff and observability. The `orient` cold-start packet, approval as a policy per brand with autonomy earned per grant, and a review screen instead of a composer-first product.
- **Merged:** "artifact" and "bet" are not separate tables. A publication family (one idea drafted to several channels) plays the artifact role, and a publication plus its prediction is the bet. One fewer noun, and nothing the operations needed was lost.
- **Not followed: "buy the transport".** The brief said to prefer one real, verified publication over ten simulated integrations. Bluesky and Mastodon are free, need no app review and are built directly. X, LinkedIn and Meta stay unbuilt rather than half-built. Choosing a transport vendor such as Zernio for the long tail is still open.
- **Not built yet:** direction D (attention as capital) appears only as cadence, underuse and fatigue signals. Direction E (conversations) is not started. Direction F (state an intent, the system decides) waits until forecasts have earned trust on real data.

---

I recommend building a **bet ledger**: an append-only distribution log where every publish is a pre-registered prediction, and every lesson is a claim that must link to the bets that prove it. Buy the publishing transport. Build the brain.

The whole market has commoditized "an agent can schedule a post": Buffer, Hootsuite, Sprout, Publer, Typefully, Postiz, Mixpost, Zernio and Ayrshare all ship MCP servers now. Nobody ships "an agent can make a falsifiable call, get scored on it, and leave evidence-backed knowledge for the next agent." That gap is the product.

## 1. Recommendation: the converged system

**Smallest set of primitives:** six nouns plus one log.

| Primitive | What it is | Replaces |
|---|---|---|
| **Brand** | Voice, positioning, audiences, banned claims, links to product context. A policy at this level is inherited by its channels. | Workspace |
| **Channel** | One account on one platform, with its own rolling baseline distribution and its own autonomy policy. | "Social profile" plus seats |
| **Artifact** | A platform-agnostic idea or message (claim, hook, asset). It is versioned and has renditions per channel. | The post as the unit of thought |
| **Bet** | Intent (artifact × channel set × time window) plus a hypothesis, a pre-registered metric and a **numeric prediction** (a range at T+48h and T+7d). It also records the claims it relies on and the allocation reason. Publishing is a state change on a bet. | Queue item, campaign, experiment |
| **Observation** | A metric snapshot taken at fixed horizons, normalized against the channel baseline. It also holds downstream conversions joined through tracked links or UTMs from PostHog or the warehouse. | The analytics dashboard |
| **Claim** | A scoped statement ("contrarian hooks beat listicles on B2B LinkedIn for founder accounts"). It carries evidence links to bets and observations, an effect size, n, scope, expiry, and a supersedes/contradicts edge. Every one has to be falsifiable. | Playbooks, brand docs, "insights" |
| **Ledger** | An append-only event log of every action by any actor (agent, model, human), with provenance and rationale. Observability, audit and handoff are all views over it. | Activity feed, approval history |

**How the pieces fit together**
- **Context:** an `orient(scope)` call compiles a compact packet: brand, channel baselines, top live claims, open bets, recent ledger events and pending decisions. This is the cold start for any agent.
- **Content:** artifacts and their renditions.
- **Distribution:** bets moving through propose to (policy gate) to scheduled to published to verified. Verification means a read-back from the platform plus a link check.
- **Experimentation:** a design is just a group of bets sharing a hypothesis.
- **Attribution:** observations joined on link IDs.
- **Evaluation:** predictions scored against observations.
- **Learning:** claims.
- **Observability:** the ledger.

**Agent interface:** about 8 tools built around outcomes, not endpoints: `orient`, `search`, `propose_bet`, `publish`, `observe`, `assert_claim`, `request_decision`, `query` (a code-mode escape hatch over the ledger). Long procedures go in skills. This follows Amplitude's published lessons: their 96 one-per-endpoint tools ate 57% of a 200K context window; they collapsed cohort tools 9 to 1 and chart tools 16 to 4, and stopped relying on agents to chain calls in the right order. It also follows Anthropic's code-execution-with-MCP pattern.

**Human UI:** four views and no composer.
1. A **decision inbox**: exceptions only — policy breaches, high-stakes bets, contradicted claims.
2. A **bet board**: predicted vs actual, colored by how surprising the result was.
3. A **claims library**: evidence trail, confidence, what's about to expire.
4. A **portfolio map**: 20+ brands × channels, showing residual vs baseline, fatigue and allocation.

The calendar survives only as a filter on the bet board.

**Where the compounding intelligence comes from** (no synthetic scores):
1. **Calibration.** Every bet carries a prediction. Score it against the observation (interval coverage, or log-error vs baseline). Each agent, model, prompt and skill builds a track record. Over time you know which agent to trust on which channel, and prediction ranges tighten as evidence piles up.
2. **Baselines and residuals.** Each channel has a rolling distribution of outcome per impression and per follower, by format and time of day. Learning comes from *residuals* (actual minus this channel's expected), not raw likes. That is what makes a 2K-follower account comparable with a 200K one.
3. **Claims that need evidence links.** A claim without at least N linked bets is labeled a hypothesis, and it expires unless re-confirmed. A contradicting bet automatically flags it. This is the anti-slop mechanism: agents cannot write vibes into memory.
4. **Fatigue detection.** For each topic, hook type or format per channel, track how the residual decays over successive exposures. Decay becomes a measured claim ("topic X: −18% residual per repeat within 14 days"), which then constrains allocation.
5. **Replication across the portfolio.** 20+ companies and 100+ accounts are a natural multi-site study. Pool claims hierarchically (brand to category to portfolio). A result that replicates across brands gets promoted; one that doesn't is marked local. No single-brand tool can do this. It is the real moat.
6. **Honest experiment designs for organic social.** True audience randomization is mostly impossible, so use:
  - switchback / time-randomized slots
  - matched pairs across sibling accounts
  - the platforms' own native tests where they exist (YouTube thumbnail Test &amp; Compare, Instagram Trial Reels)
  - many small, cheap bets pooled together

  Power is low per bet; the edge comes from volume plus pooling.

**Build vs buy:**
- **Transport (buy):** Zernio (about 50 MCP tools, first 2 accounts free, $6/account after that) or Ayrshare ($149/mo+, 33 tools). Self-host Postiz (AGPL) if you want control.
- **Event ingestion:** keep it close to PostHog so attribution joins are cheap.
- **Build:** bets, claims, baselines, calibration, policy and the UI.

**Main risks:**
- Platform API metric gaps and lags, especially X pricing and LinkedIn personal-profile analytics. This is an assumption to verify per platform before committing.
- Prediction becoming ritual if nobody looks at calibration.
- Low statistical power leading to overclaiming. Enforce minimum n and expiry on claims.

## 2. Product directions

| Direction | Core abstraction | Agents do | Humans do | What compounds | Risks |
|---|---|---|---|---|---|
| **A. Distribution operating log** | Append-only event ledger | Act, then narrate the rationale into the log | Audit and replay; search "why" | Provenance, full replayability | Log is not learning; turns into a noisy feed with no synthesis |
| **B. Every post is a bet** | Bet with a numeric prediction | Predict, publish, score themselves | Set stakes and risk tolerance, read calibration | Calibration per agent/model; tighter priors | Prediction theater; low power per bet |
| **C. Claims with evidence** | Claim graph linked to evidence | Assert, cite, retire, reconcile contradictions | Adjudicate contested claims, set scope | Institutional knowledge that survives agent turnover | Can't generate evidence on its own; drifts into a wiki |
| **D. Attention as capital** | Budget of slots and attention per brand/channel; allocation | Rebalance output toward the highest marginal residual; detect fatigue | Set portfolio objectives (awareness vs pipeline per company) | Marginal-return curves per channel | Optimizes measurable proxies; starves long-horizon brand building |
| **E. Conversation-native** | Thread/relationship, not broadcast: replies, DMs, quote chains, communities | Monitor, triage and draft replies; nurture relationships | Approve voice-sensitive replies; own key relationships | Relationship graph; reply to conversion evidence | Highest reputational risk; platform API limits on DMs/comments |
| **F. Intent to system decides** | Intent ("get 5 founder demos from X this month") | Decompose into bets, choose when and where, retry | State intent and constraints only | An intent to outcome map | Opaque; humans lose the model of what's happening; hard to debug |
| **G. Simulated audience first** (included to be rejected) | Synthetic audience panels that score content before publishing | Iterate drafts against the simulated audience | Trust the score | Nothing real. Synthetic scores don't calibrate against reality unless they are themselves bets. | Goodhart's law plus self-deception. Use only as a source of predictions to be scored, never as ground truth. |

The recommendation fuses **B as the engine, C as the memory, A as the substrate, and D as the portfolio view**. E is a later extension: replies become bets too. F becomes the top-level interface once calibration earns autonomy; it is policy-gated per channel.

## 3. Conventional abstractions: which survive

| Abstraction | Verdict | Replace with |
|---|---|---|
| **Post** | Demoted. It survives as the *publication record* (a rendition plus a platform ID). | Artifact to rendition to bet. The idea is what learns, not the post. |
| **Calendar** | Demoted to a view. Calendar-first planning assumes humans hand-place slots. | Bets with time *windows*; the scheduler picks the slot. Show a time × residual heatmap, not a grid. |
| **Queue** | Killed. A FIFO of slots is a human-labor artifact. | Intents and bets ordered by expected value and policy |
| **Campaign** | Demoted to a tag. It is a human time-box with no hypothesis. | A hypothesis family (a group of bets) with a pre-declared success metric |
| **Workspace / seats** | Killed. Seat-based tenancy assumes humans are the workers. | One portfolio tenant with Brand to Channel policy inheritance. Agents are first-class actors with identity, scopes, budgets and a track record. |
| **Composer** | Killed for humans. | A review diff: artifact, prediction, cited claims and risk tier, approved inline |
| **Approval workflow** | Replaced. | Risk-tiered autonomy per channel, earned through calibration. Humans see exceptions only. |
| **Analytics dashboard** | Replaced. | Predicted vs actual, residuals and claims. Raw metric charts are a drill-down. |
| **Brand guidelines doc** | Absorbed. | Brand policy (hard rules) plus claims (empirical voice findings) |

## 4. Floor survey (late 2026)

| Product | Key capabilities / agent surface | Architectural assumptions | Limitations |
|---|---|---|---|
| **Buffer** | GraphQL API (public beta Feb 2026). Remote MCP at mcp.buffer.com: channels, queue, drafts, scheduling, ideas, post analytics; ~20 tools plus 2 generic GraphQL escape tools. OAuth; free tier included. | Post as atom; queue/slot-first; per-channel; human composer | Free tier: 1 key, 250 requests/day. Only aggregated post metrics. No hypotheses, no memory, no cross-brand learning. |
| **Hootsuite** | "Wisdom" agent (June 2026) absorbed OwlyGPT and Yeti. MCP connectors into Claude, ChatGPT, Gemini and Copilot; listening data | Enterprise seats; listening-centric; agent inside the suite | Closed, expensive; agent orchestrates their tools, not yours |
| **Sprout Social** | Trellis agent (Nov 2025). Remote MCP: analytics, inbox, listening, draft creation | Seat-based enterprise; inbox and reporting first | MCP writes are drafts; humans in the loop by design |
| **Later** | Visual Instagram/TikTok planner, influencer/creator side | Visual calendar/grid first; creator workflows | No confirmed native MCP (competitor-sourced, unverified) |
| **Typefully** | API v2 (Dec 2025), MCP, Agent Skill. Queue endpoints (Apr 2026) let agents find and reorder slots. | Writer-first: drafts and threads for X/LinkedIn/Threads | Narrow platform set; thin analytics; no experiment model |
| **Hypefury** | Evergreen recycling, auto-plugs, X growth automations | Engagement-hack automation around a queue | No documented public API (a third-party index scores it 0/20 on API) |
| **Publer** | MCP (Business plan), broad network coverage | Calendar plus workspace seats | MCP is paywalled; standard post atom |
| **Postiz** | Open source (AGPL). MCP built in (/mcp, OAuth; 13 tools hosted); agent integrations | A self-hostable Buffer clone | Comments unsupported over MCP; you run your own platform apps and keep them approved |
| **Mixpost** | Self-hosted Laravel; MCP (~30 tools) incl. best-time and analytics | Own-your-data, workspace model | MCP needs Pro ($299 one-time); you operate the infrastructure |
| **Zernio (formerly Late)** | Unified API for 18 platforms: scheduling, analytics, inbox, ads. Every endpoint is also an MCP tool (~50); Claude Code plugin | Developer transport; post atom | A pipe, not a brain. Tool sprawl (one tool per endpoint). |
| **Ayrshare** | Unified API for 14+ networks; MCP (33 tools): posting, history, analytics, comments, DMs, multi-profile | Profile-key multi-tenancy for SaaS builders | $149/mo+; API key only (personal claude.ai connectors can't authenticate) |
| **Other social MCPs** | Metricool (incl. ads), Blotato, Post Bridge, Outstand, Upload-Post (22 networks), Post for Me (2-tool code mode) | All publish-and-fetch pipes | None model intent, prediction or knowledge |
| **Statsig** | Flags, experiments, CUPED, warehouse-native. OpenAI bought it (Sep 2025, ~$1.1B); Amplitude took over the brand and customers (May 2026). | Randomized units, exposure logging | Assumes you control assignment, which organic social doesn't give you |
| **Eppo** (Datadog, 2025) | Warehouse-native experiments, metric governance | The metric is defined once in SQL; analysis is pre-registered | Same assignment assumption |
| **GrowthBook** | Open-source, warehouse-native, Bayesian/frequentist | Bring-your-own warehouse | Same assumption. Steal its **pre-registered metric definitions**. |
| **PostHog** | Product analytics, flags, experiments, data warehouse; free MCP plus CLI; "product context layer" | Events are the substrate; everything is a view over them | Not social-aware. Use it as the attribution sink. |
| **Amplitude** | Agents (open beta 2026); "headless" MCP + CLI + service accounts on every plan | Charts and cohorts as objects | Its MCP lessons matter more than its product here |
| **Linear Insights** (from memory, not re-checked) | Analytics as slices of the same work objects, inline | No separate BI surface; views over the primary objects | Steal this: analytics lives on the bet, not in a dashboard |
| **MCP design practice 2026** | Few outcome tools, progressive discovery, code mode, skills for long instructions, read-back verification, measure task completion and recovery rate | Context is scarce; agents mis-chain calls | Security: code mode needs sandboxing (NSA MCP guidance, May 2026) |
| **Agent memory** (Anthropic memory tool, Letta, mem0 — from memory, not re-checked) | File- or record-based persistent memory across sessions | Memory = stored text recalled by similarity | Unverified text compounds error. Your claims-with-evidence-and-expiry design is the fix. |

**Facts vs inference:**
- Rows marked "from memory" and the Later MCP status were not verified this session.
- Tool counts come from vendor and competitor roundups (Upload-Post's list, endpoints checked 23 Oct 2026) and conflict across sources.
- Everything in sections 1–3 is my synthesis.

**Decision that's yours:** pick the transport.
- **Zernio:** cheapest per account and broadest coverage, but you're dependent on a vendor.
- **Self-hosted Postiz:** you own it, but you take on the platform app reviews and maintenance.
- **Ayrshare:** most mature inbox and comments support, but the highest cost.

My pick is Zernio for v1, behind a thin adapter so you can swap it out.

**Sources:**
- Buffer: [MCP docs](https://developers.buffer.com/guides/integrations/mcp), [API announcement](https://buffer.com/resources/buffer-api-is-here/)
- Zernio: [site](https://zernio.com/), [social media MCP post](https://zernio.com/blog/social-media-mcp)
- [Ayrshare MCP](https://www.ayrshare.com/docs/additional/mcp-action-server)
- [Postiz repo](https://github.com/gitroomhq/postiz-app)
- Typefully: [agent API changelog](https://typefully.com/changelog/api-improvements-for-ai-and-agents-137), [AI agents page](https://typefully.com/ai-agents.md)
- [Hootsuite Wisdom](https://www.hootsuite.com/newsroom/press-releases/hootsuite-rebuilds-for-ai-era-introducing-wisdom)
- [Sprout Trellis](https://sproutsocial.com/insights/press/sprout-social-unveils-trellis-its-ai-agent-that-turns-social-data-into-instant-enterprise-intelligence/)
- [Publer MCP](https://publer.com/blog/publer-mcp/)
- [Upload-Post MCP roundup (Oct 2026)](https://www.upload-post.com/best-social-media-mcp-servers/)
- [Hypefury agent-ready index](https://www.xpay.sh/agent-ready-index/hypefury/)
- Experimentation market: [Convert: Statsig moves to Amplitude](https://convert.com/blog/a-b-testing/statsig-moves-to-amplitude/), [Convert: 2026 acquisitions](https://www.convert.com/blog/a-b-testing/state-of-ab-testing-tools-2026/)
- Amplitude: [MCP consolidation lessons](https://amplitude.com/blog/lessons-from-consolidating-our-mcp-server), [headless Amplitude](https://amplitude.com/blog/headless-amplitude)
- [PostHog vs Amplitude](https://posthog.com/compare/posthog-vs-amplitude.md)
- [Anthropic: code execution with MCP](https://www.anthropic.com/news/code-execution-with-mcp)
