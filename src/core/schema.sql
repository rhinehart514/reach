-- Reach schema. One ledger (events) records every consequential operation.
-- Domain tables hold current state; the ledger holds how it got there.

create or replace function similarity_key(t text) returns text language sql immutable as $$
  select regexp_replace(lower(t), '[^a-z0-9]+', '', 'g')
$$;
create or replace function tags_text(t text[]) returns text language sql immutable as $$
  select array_to_string(t, ' ')
$$;

create table if not exists principals (
  id          text primary key,
  kind        text not null check (kind in ('human','agent','system')),
  name        text not null,
  token_hash  text unique,
  model       text,
  created_by  text,
  created_at  timestamptz not null default now(),
  disabled_at timestamptz
);

create table if not exists grants (
  id           text primary key,
  principal_id text not null references principals(id),
  brand_id     text,                       -- null = every brand
  capabilities text[] not null,
  autonomy     boolean not null default false, -- may schedule without human approval (if brand policy allows)
  created_by   text,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz
);
create index if not exists grants_principal on grants(principal_id) where revoked_at is null;

create table if not exists brands (
  id              text primary key,
  name            text not null,
  context         jsonb not null default '{}',
  context_version int not null default 1,
  policy          jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists channels (
  id           text primary key,
  brand_id     text not null references brands(id),
  platform     text not null,
  handle       text not null,
  display_name text,
  credentials  text,                       -- AES-GCM ciphertext, never returned
  status       text not null default 'active' check (status in ('active','paused','degraded','disconnected')),
  health       jsonb not null default '{}',
  settings     jsonb not null default '{}',
  created_at   timestamptz not null default now(),
  unique (platform, handle)
);

create table if not exists assets (
  id         text primary key,
  brand_id   text not null references brands(id),
  kind       text not null check (kind in ('image','video','snippet','link')),
  uri        text,
  alt        text,
  title      text not null,
  body       text,
  meta       jsonb not null default '{}',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists experiments (
  id           text primary key,
  brand_id     text not null references brands(id),
  title        text not null,
  hypothesis   text not null,
  variable     text not null,
  arms         text[] not null,
  metric       text not null default 'engagements',
  horizon_hours int not null default 24,
  min_per_arm  int not null default 3,
  prediction   text,
  status       text not null default 'running' check (status in ('running','concluded','abandoned')),
  result       jsonb,
  conclusion   text,
  created_by   text not null,
  created_at   timestamptz not null default now(),
  concluded_at timestamptz
);

create table if not exists publications (
  id            text primary key,
  brand_id      text not null references brands(id),
  channel_id    text not null references channels(id),
  family_id     text not null,             -- one idea rendered for several channels
  state         text not null check (state in ('draft','pending_approval','scheduled','publishing','published','verified','failed','cancelled','removed')),
  body          text not null,
  media         jsonb not null default '[]',
  link_url      text,
  link_code     text,
  intent        text,
  tags          text[] not null default '{}',
  experiment_id text references experiments(id),
  arm           text,
  scheduled_for timestamptz,
  published_at  timestamptz,
  external_id   text,
  external_url  text,
  attempts      int not null default 0,
  lease_until   timestamptz,
  last_error    jsonb,
  approved_by   text,
  revision      int not null default 1,
  created_by    text not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  search        tsvector generated always as (to_tsvector('english', coalesce(body,'') || ' ' || coalesce(intent,'') || ' ' || tags_text(tags))) stored
);
create index if not exists pub_due on publications(scheduled_for) where state in ('scheduled','publishing');
create index if not exists pub_brand on publications(brand_id, created_at desc);
create index if not exists pub_channel on publications(channel_id, published_at desc);
create index if not exists pub_tags on publications using gin(tags);
create index if not exists pub_search on publications using gin(search);
create index if not exists pub_family on publications(family_id);

create table if not exists measurements (
  id             bigserial primary key,
  publication_id text not null references publications(id),
  taken_at       timestamptz not null default now(),
  age_hours      numeric not null,
  metrics        jsonb not null,
  source         text not null
);
create index if not exists meas_pub on measurements(publication_id, taken_at desc);

create table if not exists predictions (
  id             text primary key,
  publication_id text not null references publications(id),
  principal_id   text not null references principals(id),
  metric         text not null,
  horizon_hours  int not null,
  expected       numeric not null,
  low            numeric not null,
  high           numeric not null,
  rationale      text,
  baseline       numeric,                  -- channel median at prediction time: the naive forecast we must beat
  created_at     timestamptz not null default now(),
  resolved_at    timestamptz,
  actual         numeric,
  within         boolean,
  log_error      numeric,
  baseline_log_error numeric
);
create index if not exists pred_open on predictions(publication_id) where resolved_at is null;

create table if not exists claims (
  id           text primary key,
  brand_id     text references brands(id), -- null = portfolio-wide
  statement    text not null,
  status       text not null check (status in ('observation','hypothesis','finding','refuted','retired')),
  evidence     jsonb not null default '[]',
  tags         text[] not null default '{}',
  created_by   text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  reviewed_by  text,
  reviewed_at  timestamptz,
  review_note  text,
  search       tsvector generated always as (to_tsvector('english', statement || ' ' || tags_text(tags))) stored
);
create index if not exists claims_search on claims using gin(search);

create table if not exists notes (
  id         text primary key,
  brand_id   text references brands(id),
  kind       text not null check (kind in ('handoff','decision','note')),
  body       text not null,
  open_loops text[] not null default '{}',
  refs       jsonb not null default '[]',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists clicks (
  id        bigserial primary key,
  link_code text not null,
  publication_id text not null,
  at        timestamptz not null default now(),
  referrer  text
);
create index if not exists clicks_pub on clicks(publication_id);

create table if not exists conversions (
  id             bigserial primary key,
  brand_id       text not null references brands(id),
  publication_id text references publications(id),
  kind           text not null,
  value          numeric not null default 0,
  external_ref   text not null,
  at             timestamptz not null default now(),
  unique (brand_id, external_ref)
);

create table if not exists events (
  id              bigserial primary key,
  at              timestamptz not null default now(),
  principal_id    text not null,
  op              text not null,
  brand_id        text,
  subject         text,
  outcome         text not null check (outcome in ('ok','error','denied')),
  error_code      text,
  summary         text not null,
  data            jsonb not null default '{}',
  idempotency_key text,
  request_hash    text,
  response        jsonb,
  duration_ms     int
);
create unique index if not exists events_idem on events(principal_id, op, idempotency_key) where idempotency_key is not null and outcome = 'ok';
create index if not exists events_at on events(at desc);
create index if not exists events_subject on events(subject, at desc);
create index if not exists events_brand on events(brand_id, at desc);

-- The sandbox platform: a local, clearly-labelled simulated network for evaluation and rehearsal.
create table if not exists sandbox_posts (
  id          text primary key,
  channel_id  text not null,
  body        text not null,
  link_url    text,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- Findings a publication relies on: what the author believed would make it work.
alter table publications add column if not exists basis text[] not null default '{}';
