/**
 * Rehearsal portfolio: three simulated brands on the sandbox network with ~10 weeks of history.
 * Everything here is labelled simulated. It exists so humans and agents can rehearse,
 * and so the evaluation harness has a realistic, repeatable world. Real brands are added with
 * `upsert_brand` + `connect_channel` and are never mixed with this data in intelligence.
 */
import { db } from "../src/core/db";
import { migrate } from "../src/core/migrate";
import { hash, newId, newToken } from "../src/core/ids";
import { sandboxOutcome } from "../src/core/platforms/adapters";

type Template = { body: string; tags: string[]; link?: string };

const BRANDS = [
  {
    id: "northwind",
    name: "Northwind Ledger",
    context: {
      summary: "Accounting API for vertical SaaS: embedded ledgers, reconciliation and payouts.",
      voice: "Precise, unhurried, engineer-to-engineer. Concrete numbers over adjectives. No hype.",
      audience: "Staff engineers and CTOs at vertical SaaS companies (10–200 engineers) who are building money movement.",
      positioning: "The ledger you'd build if you had two years and a team of accountants. Double-entry, immutable, auditable by default.",
      products: [
        { name: "Ledger API", url: "https://northwind.example/ledger", facts: ["Double-entry, immutable journal", "p99 write latency 38ms", "SOC 2 Type II"] },
        { name: "Reconcile", url: "https://northwind.example/reconcile", facts: ["Matches bank lines to journal entries", "Supports 40+ banks via Plaid and direct feeds"] },
      ],
      objectives: ["Developer signups for the sandbox (primary)", "Establish authority on ledger design"],
      constraints: ["Never claim regulatory approval or licensing.", "No customer names without written approval.", "Do not compare to named competitors."],
      banned_phrases: ["revolutionary", "game-changer", "bank-grade"],
      facts: ["Founded 2023", "Customers process $2.1B/year through the ledger"],
    },
    policy: { approval: "autonomy", max_per_channel_per_day: 3 },
    channels: [
      { handle: "northwind.dev", followers: 4200, effects: { question: 1.1, link: 0.75, tags: { "ledger-design": 1.6, "incident-story": 1.45, "launch": 0.85, "hiring": 0.6, "benchmark": 1.25 }, peak_hour_utc: 15 }, fatigue: 0.9, cadence: 5 },
      { handle: "northwind-eng", followers: 1300, effects: { question: 1.3, link: 0.8, tags: { "ledger-design": 1.4, "incident-story": 1.7, "launch": 0.9, "hiring": 0.7, "benchmark": 1.1 }, peak_hour_utc: 14 }, fatigue: 0.92, cadence: 3 },
    ],
    templates: [
      { body: "Every ledger bug we've seen in the wild comes from one shortcut: mutating a balance instead of appending an entry. Append-only isn't a style choice. It's the audit trail.", tags: ["ledger-design"] },
      { body: "Why double-entry? Because every movement of money has two sides, and if your schema can't express both, your reconciliation job will invent the missing one.", tags: ["ledger-design"] },
      { body: "Postmortem: a retry storm wrote 1,412 duplicate payout entries in a staging ledger. Idempotency keys caught all of them. Here's the 9-line pattern we now require.", tags: ["incident-story"] },
      { body: "We replayed 14 months of journal entries against a new rounding rule. 3 accounts drifted by a cent. That cent is why ledgers must be replayable.", tags: ["incident-story", "ledger-design"] },
      { body: "Benchmarked our write path again: p99 38ms at 4k entries/sec, single region. Numbers and methodology below.", tags: ["benchmark"], link: "https://northwind.example/blog/benchmarks" },
      { body: "Reconcile now matches bank lines across 40+ banks. Unmatched lines land in one queue with the reason attached.", tags: ["launch"], link: "https://northwind.example/reconcile" },
      { body: "We're hiring a staff engineer to work on the journal. Rust, Postgres, and a taste for invariants.", tags: ["hiring"], link: "https://northwind.example/jobs" },
      { body: "How do you model a refund that crosses a month-end close? We've seen four answers in customer code. Only one survives an audit.", tags: ["ledger-design"] },
      { body: "What's the worst reconciliation bug you've shipped? Ours involved timezones and a bank that posts at 23:59 local.", tags: ["incident-story"] },
      { body: "New: balance snapshots at any point in time, computed from the journal, not stored. Ask the ledger what it believed last Tuesday.", tags: ["launch", "ledger-design"], link: "https://northwind.example/changelog" },
      { body: "A ledger invariant worth testing on every deploy: the sum of all entries is zero. If it isn't, stop the deploy.", tags: ["ledger-design"] },
      { body: "We load-tested payouts until something broke. It was DNS. Full write-up of the other 11 things that held.", tags: ["incident-story", "benchmark"] },
    ] as Template[],
  },
  {
    id: "fieldnote",
    name: "Fieldnote",
    context: {
      summary: "Voice-first field research app for UX researchers: record, transcribe, tag insights on the go.",
      voice: "Warm, curious, practical. Speaks like a researcher who has done 500 interviews. Short sentences.",
      audience: "UX researchers and product designers at mid-size companies; research ops leads.",
      positioning: "Field research without the laptop. Capture in the moment, synthesize the same day.",
      products: [{ name: "Fieldnote app", url: "https://fieldnote.example", facts: ["iOS and Android", "Transcribes 38 languages", "Tags insights while recording"] }],
      objectives: ["Trial starts", "Grow the research-ops community"],
      constraints: ["Never share participant data or quotes without consent language.", "No medical or legal claims."],
      banned_phrases: ["AI-powered", "unlock insights"],
      facts: ["12,000 researchers use Fieldnote monthly"],
    },
    policy: { approval: "always", max_per_channel_per_day: 2 },
    channels: [
      { handle: "fieldnote.app", followers: 2600, effects: { question: 1.7, link: 0.7, tags: { "interview-craft": 1.5, "research-ops": 1.2, "product": 0.8, "template": 1.35 }, peak_hour_utc: 13 }, fatigue: 0.86, cadence: 4 },
      { handle: "fieldnote-social", followers: 900, effects: { question: 1.5, link: 0.85, tags: { "interview-craft": 1.3, "research-ops": 1.4, "product": 0.85, "template": 1.5 }, peak_hour_utc: 17 }, fatigue: 0.9, cadence: 2 },
    ],
    templates: [
      { body: "The best follow-up question in any interview: \"What happened next?\" It turns opinions back into stories.", tags: ["interview-craft"] },
      { body: "Stop asking \"Would you use this?\" Ask \"Tell me about the last time you tried to do this.\" Past behaviour beats predicted behaviour.", tags: ["interview-craft"] },
      { body: "What's one interview habit you had to unlearn?", tags: ["interview-craft"] },
      { body: "Research ops checklist for a 10-person team: consent template, incentive tracker, one shared tag taxonomy. Free template below.", tags: ["research-ops", "template"], link: "https://fieldnote.example/templates/ops" },
      { body: "New in Fieldnote: tag an insight mid-sentence and it lands in your synthesis board with the timestamp.", tags: ["product"], link: "https://fieldnote.example/changelog" },
      { body: "A synthesis template we use after every 5 interviews: surprises, contradictions, quotes worth stealing. Copy it.", tags: ["template"], link: "https://fieldnote.example/templates/synthesis" },
      { body: "How many interviews before you trust a pattern? We usually stop at the third time we can predict the answer.", tags: ["interview-craft", "research-ops"] },
      { body: "Fieldnote now transcribes 38 languages offline. Interviews in a basement with no signal finally work.", tags: ["product"] },
      { body: "Research repositories die when tagging is optional. Make three tags mandatory and leave the rest free.", tags: ["research-ops"] },
      { body: "Silence is a question. Count to five before you fill it.", tags: ["interview-craft"] },
    ] as Template[],
  },
  {
    id: "kiln",
    name: "Kiln Coffee",
    context: {
      summary: "Direct-to-consumer specialty coffee roaster shipping single-origin beans within 48h of roasting.",
      voice: "Plainspoken and sensory. Talk about taste, farms and brewing; never pretentious.",
      audience: "Home brewers who own a burr grinder; gift buyers in Q4.",
      positioning: "Roasted Tuesday, at your door Thursday.",
      products: [{ name: "Subscription", url: "https://kiln.example/subscribe", facts: ["Ships within 48h of roast", "Pause anytime"] }],
      objectives: ["Subscription starts", "Q4 gift sales"],
      constraints: ["No health claims about caffeine.", "Farm names only with partner approval."],
      banned_phrases: ["best coffee in the world"],
      facts: ["Roasts in small batches of 12kg"],
    },
    policy: { approval: "always" },
    channels: [{ handle: "kiln.coffee", followers: 3100, effects: { question: 1.2, link: 0.9, tags: { "brew-guide": 1.5, "origin-story": 1.2, "promo": 0.65, "behind-the-scenes": 1.3 }, peak_hour_utc: 12 }, fatigue: 0.85, cadence: 4 }],
    templates: [
      { body: "Pour-over too bitter? Grind one step coarser before you change anything else.", tags: ["brew-guide"] },
      { body: "This week's Ethiopian lot tastes like stone fruit and black tea at 93°C. At 96°C it turns to dark chocolate.", tags: ["origin-story", "brew-guide"] },
      { body: "Roast day. 12kg at a time, cupped before it ships.", tags: ["behind-the-scenes"] },
      { body: "Holiday gift boxes are live: three origins, a tasting card, ships in 48h.", tags: ["promo"], link: "https://kiln.example/gifts" },
      { body: "What's your ratio? We brew 1:16 and argue about it daily.", tags: ["brew-guide"] },
      { body: "Why we roast on Tuesdays: beans need 2–4 days to rest. Thursday delivery lands right in the window.", tags: ["behind-the-scenes"] },
      { body: "20% off your first subscription box this week.", tags: ["promo"], link: "https://kiln.example/subscribe" },
      { body: "Bloom for 45 seconds. It's not ritual — CO2 is pushing water away from the grounds.", tags: ["brew-guide"] },
    ] as Template[],
  },
];

export async function seed() {
  await migrate();
  const sql = db();
  const [existing] = await sql`select count(*)::int as n from brands`;
  if (existing.n > 0) {
    console.log("Database already has brands; seed skipped. (Use a fresh database for rehearsal.)");
    return;
  }
  const r = (s: string) => parseInt(hash(s).slice(0, 8), 16) / 0xffffffff;

  // An agent with history, so calibration and the ledger have real shape.
  const agentId = "agt_rehearsal";
  const agentToken = newToken();
  await sql`insert into principals (id, kind, name, model, token_hash) values (${agentId}, 'agent', 'Distribution agent', 'claude-opus-5-5', ${hash(agentToken)}) on conflict do nothing`;
  await sql`insert into grants (id, principal_id, brand_id, capabilities, autonomy) values
    (${newId("grt")}, ${agentId}, 'northwind', ${["read", "draft", "publish", "experiment", "knowledge"]}, true),
    (${newId("grt")}, ${agentId}, 'fieldnote', ${["read", "draft", "publish", "experiment", "knowledge"]}, false),
    (${newId("grt")}, ${agentId}, 'kiln', ${["read", "draft", "knowledge"]}, false)`;

  for (const b of BRANDS) {
    await sql`insert into brands (id, name, context, policy, created_at) values (${b.id}, ${b.name}, ${sql.json(b.context as never)}, ${sql.json(b.policy as never)}, now() - interval '80 days')`;
    await sql`insert into notes (id, brand_id, kind, body, created_by, created_at) values (${newId("nte")}, ${b.id}, 'decision', 'Brand created for rehearsal on the simulated network.', 'usr_owner', now() - interval '80 days')`;
    for (const c of b.channels) {
      const chId = newId("chn");
      await sql`insert into channels (id, brand_id, platform, handle, health, settings, created_at)
        values (${chId}, ${b.id}, 'sandbox', ${c.handle}, ${sql.json({ ok: true, last_check_at: new Date().toISOString() } as never)},
        ${sql.json({ cadence_per_week: c.cadence, sim: { followers: c.followers, effects: c.effects, fatigue: c.fatigue } } as never)}, now() - interval '80 days')`;
      const ch = { id: chId, handle: c.handle, settings: { sim: { followers: c.followers, effects: c.effects, fatigue: c.fatigue } }, creds: null };
      // ~10 weeks of history at roughly the channel cadence
      const total = Math.round(c.cadence * 10);
      for (let k = 0; k < total; k++) {
        const daysAgo = 70 - (k * 70) / total - r(`${chId}${k}d`) * 1.5 + 1.2;
        const hour = Math.floor(r(`${chId}${k}h`) * 14) + 8;
        const at = new Date(Date.now() - daysAgo * 864e5);
        at.setUTCHours(hour, Math.floor(r(`${chId}${k}m`) * 60), 0, 0);
        if (at.getTime() > Date.now() - 2 * 3.6e6) continue;
        const t = b.templates[Math.floor(r(`${chId}${k}t`) * b.templates.length)];
        const body = k > b.templates.length ? `${t.body}${k % 3 === 0 ? "" : k % 3 === 1 ? " (" + ["notes from this week", "worth repeating", "a reminder"][k % 3] + ")" : ""}` : t.body;
        const id = newId("pub");
        await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, link_url, link_code, intent, tags, published_at, scheduled_for, external_id, external_url, created_by, created_at, approved_by)
          values (${id}, ${b.id}, ${chId}, ${newId("fam")}, 'verified', ${body}, ${t.link ?? null}, ${t.link ? id.slice(-7) : null},
                  ${"Grow " + b.context.objectives[0].toLowerCase()}, ${t.tags}, ${at}, ${at}, ${id}, ${"sandbox://" + c.handle + "/" + id},
                  ${k % 4 === 0 ? "usr_owner" : agentId}, ${new Date(at.getTime() - 864e5)}, 'usr_owner')`;
        await sql`insert into sandbox_posts (id, channel_id, body, link_url, created_at) values (${id}, ${chId}, ${body}, ${t.link ?? null}, ${at})`;
        const age = (Date.now() - at.getTime()) / 3.6e6;
        for (const h of [1, 24, 72, 168].filter((h) => h <= age)) {
          const m = await sandboxOutcome(ch, id, h);
          if (t.link) (m as Record<string, number>).clicks = Math.round(((m.likes ?? 0) + 3) * 0.4 * r(id + "c"));
          await sql`insert into measurements (publication_id, taken_at, age_hours, metrics, source) values (${id}, ${new Date(at.getTime() + h * 3.6e6)}, ${h}, ${sql.json(m as never)}, 'sandbox')`;
        }
        // The agent predicted on about half its posts; its forecasts are noisy but informed.
        if (k % 2 === 1 && age > 24) {
          const m = await sandboxOutcome(ch, id, 24);
          const actual = (m.likes ?? 0) + (m.reposts ?? 0) + (m.replies ?? 0);
          const expected = Math.max(1, Math.round(actual * (0.6 + r(id + "p") * 0.9)));
          const base = c.followers * 0.012 * 0.63;
          const le = Math.abs(Math.log((actual + 1) / (expected + 1)));
          const ble = Math.abs(Math.log((actual + 1) / (base + 1)));
          const low = Math.round(expected * 0.6);
          const high = Math.round(expected * 1.5);
          await sql`insert into predictions (id, publication_id, principal_id, metric, horizon_hours, expected, low, high, rationale, baseline, created_at, resolved_at, actual, within, log_error, baseline_log_error)
            values (${newId("prd")}, ${id}, ${agentId}, 'engagements', 24, ${expected}, ${low}, ${high}, 'Tag lift × channel median', ${base}, ${new Date(at.getTime() - 3.6e6)}, ${new Date(at.getTime() + 24 * 3.6e6)},
                    ${actual}, ${actual >= low && actual <= high}, ${le}, ${ble})`;
        }
        if (t.link && r(id + "v") > 0.55)
          await sql`insert into conversions (brand_id, publication_id, kind, value, external_ref, at) values (${b.id}, ${id}, ${b.id === "kiln" ? "purchase" : "signup"}, ${b.id === "kiln" ? 38 : 0}, ${"seed-" + id}, ${new Date(at.getTime() + 5 * 3.6e6)})`;
      }
    }
  }

  // Live work in flight
  const chans = await sql<{ id: string; brand_id: string; handle: string }[]>`select id, brand_id, handle from channels`;
  const ch = (h: string) => chans.find((c) => c.handle === h)!;
  const pending = [
    { c: "fieldnote.app", body: "Your next interview: ask about the workaround, not the wish. Workarounds are where the budget is.", tags: ["interview-craft"], by: agentId },
    { c: "kiln.coffee", body: "Gift boxes ship until Dec 19. Three origins, a tasting card, roasted the week it leaves.", tags: ["promo"], by: agentId, link: "https://kiln.example/gifts" },
    { c: "fieldnote-social", body: "Research ops leads: what's the one field in your participant tracker you'd never give up?", tags: ["research-ops"], by: agentId },
  ];
  for (const p of pending) {
    const c = ch(p.c);
    const id = newId("pub");
    await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, link_url, link_code, tags, intent, created_by, scheduled_for)
      values (${id}, ${c.brand_id}, ${c.id}, ${newId("fam")}, 'pending_approval', ${p.body}, ${p.link ?? null}, ${p.link ? id.slice(-7) : null}, ${p.tags}, 'Drive engagement from practitioners', ${p.by}, now() + interval '20 hours')`;
    await sql`insert into events (principal_id, op, brand_id, subject, outcome, summary, at) values (${p.by}, 'transition', ${c.brand_id}, ${id}, 'ok', ${"submit " + id + " → pending_approval"}, now() - interval '3 hours')`;
  }
  const scheduled = [
    { c: "northwind.dev", body: "Append-only ledgers make one question trivial: what did we believe on the 31st? Snapshots are just queries.", tags: ["ledger-design"], in: 5 },
    { c: "northwind-eng", body: "Incident review: a bank posted the same line twice with different IDs. How Reconcile flagged it in 4 minutes.", tags: ["incident-story"], in: 26 },
    { c: "northwind.dev", body: "We published our ledger invariants as a test suite. Run it against your own schema.", tags: ["ledger-design", "launch"], in: 50, link: "https://northwind.example/invariants" },
  ];
  for (const s of scheduled) {
    const c = ch(s.c);
    const id = newId("pub");
    await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, link_url, link_code, tags, intent, created_by, approved_by, scheduled_for)
      values (${id}, ${c.brand_id}, ${c.id}, ${newId("fam")}, 'scheduled', ${s.body}, ${s.link ?? null}, ${s.link ? id.slice(-7) : null}, ${s.tags}, 'Developer signups', ${agentId}, ${agentId}, now() + make_interval(hours => ${s.in}))`;
    await sql`insert into predictions (id, publication_id, principal_id, metric, horizon_hours, expected, low, high, rationale, baseline)
      values (${newId("prd")}, ${id}, ${agentId}, 'engagements', 24, 58, 35, 90, 'ledger-design lift ~1.5× on a 35 median', 35)`;
  }
  {
    const c = ch("northwind-eng");
    const id = newId("pub");
    await sql`insert into publications (id, brand_id, channel_id, family_id, state, body, tags, created_by, approved_by, attempts, last_error, scheduled_for)
      values (${id}, 'northwind', ${c.id}, ${newId("fam")}, 'failed', 'Rate limits are a contract. We publish ours, with the reasoning behind each number.', ${["ledger-design"]}, ${agentId}, ${agentId}, 5,
      ${sql.json({ message: "503 Upstream unavailable (simulated)", kind: "transient", attempt: 5 } as never)}, now() - interval '2 hours')`;
    await sql`insert into events (principal_id, op, brand_id, subject, outcome, error_code, summary, at) values ('sys_worker', 'publish', 'northwind', ${id}, 'error', 'PLATFORM_ERROR', 'Failed permanently (transient): 503 Upstream unavailable (simulated)', now() - interval '90 minutes')`;
  }
  // A running experiment with a few publications already measured
  const expId = newId("exp");
  await sql`insert into experiments (id, brand_id, title, hypothesis, variable, arms, metric, horizon_hours, min_per_arm, prediction, created_by, created_at)
    values (${expId}, 'fieldnote', 'Question endings vs statements', 'Posts that end with a direct question earn more engagement than equivalent statements on Fieldnote channels.',
    'Ending: direct question vs declarative statement (same topic, same slot)', ${["question", "statement"]}, 'engagements', 24, 4, 'question ≥ 1.3× statement', ${agentId}, now() - interval '9 days')`;
  const expPubs = await sql<{ id: string; body: string }[]>`select id, body from publications where brand_id = 'fieldnote' and published_at > now() - interval '9 days' order by published_at limit 6`;
  for (const p of expPubs) await sql`update publications set experiment_id = ${expId}, arm = ${/\?\s*$|\?\s/.test(p.body) ? "question" : "statement"} where id = ${p.id}`;

  // Knowledge at different levels of evidence
  const nwPubs = await sql<{ id: string }[]>`select id from publications where brand_id = 'northwind' and 'incident-story' = any(tags) and state = 'verified' limit 6`;
  await sql`insert into claims (id, brand_id, statement, status, evidence, tags, created_by, reviewed_by, reviewed_at, review_note, created_at) values
    (${newId("clm")}, 'northwind', 'Incident write-ups with concrete numbers outperform launch announcements on Northwind channels.', 'finding',
     ${sql.json(nwPubs.map((p) => ({ type: "publication", id: p.id })) as never)}, ${["incident-story", "launch"]}, ${agentId}, 'usr_owner', now() - interval '12 days', 'Consistent across both channels over 6+ posts.', now() - interval '20 days'),
    (${newId("clm")}, 'kiln', 'Promotional posts underperform brewing guidance by roughly half.', 'hypothesis', '[]', ${["promo", "brew-guide"]}, ${agentId}, null, null, null, now() - interval '6 days'),
    (${newId("clm")}, null, 'Links in the post body reduce engagement on Bluesky-style networks; put the link in a reply or the card.', 'observation', '[]', ${["link"]}, ${agentId}, null, null, null, now() - interval '3 days')`;

  await sql`insert into notes (id, brand_id, kind, body, open_loops, created_by, created_at) values
    (${newId("nte")}, 'fieldnote', 'handoff', 'Ran the weekly pass for Fieldnote and Northwind. Queued 3 Northwind posts under autonomy (ledger-design heavy, per finding). Started the question-vs-statement experiment on Fieldnote; 6 of 8 needed posts are measured. Kiln gift post is waiting for approval.',
     ${["Fieldnote experiment needs 2 more statement-arm posts", "Northwind-eng failed publish needs a retry decision", "Kiln promo hypothesis untested"]}, ${agentId}, now() - interval '4 hours')`;

  // A ledger with texture: denied and duplicate attempts are part of the record.
  await sql`insert into events (principal_id, op, brand_id, outcome, error_code, summary, at) values
    (${agentId}, 'transition', 'kiln', 'denied', 'FORBIDDEN', 'Distribution agent lacks ''publish'' on brand ''kiln''.', now() - interval '5 hours'),
    (${agentId}, 'draft', 'northwind', 'error', 'DUPLICATE', 'Same content already exists on sandbox:northwind.dev', now() - interval '6 hours')`;

  console.log(JSON.stringify({ seeded: BRANDS.map((b) => b.id), agent: agentId, agent_token: agentToken }));
}
