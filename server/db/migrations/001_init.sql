-- ============================================================================
-- ZOOBI 001 — core schema
-- Money is stored in integer minor units (paisa). No floats, ever.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- identity --
create table if not exists users (
  id                 uuid primary key default gen_random_uuid(),
  email              text not null,
  password_hash      text not null,
  name               text not null default '',
  phone              text,
  email_verified_at  timestamptz,
  phone_verified_at  timestamptz,
  mfa_secret         text,
  mfa_enabled        boolean not null default false,
  is_platform_admin  boolean not null default false,
  status             text not null default 'active'
                     check (status in ('active','suspended','deleted')),
  last_login_at      timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index if not exists users_email_uidx on users (lower(email));

create table if not exists profiles (
  user_id     uuid primary key references users(id) on delete cascade,
  display_name text,
  country     text default 'NP',
  timezone    text default 'Asia/Kathmandu',
  avatar_url  text,
  locale      text default 'en',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists sessions (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references users(id) on delete cascade,
  refresh_token_hash text not null,
  user_agent         text,
  ip                 text,
  expires_at         timestamptz not null,
  revoked_at         timestamptz,
  created_at         timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions (user_id);
create unique index if not exists sessions_token_uidx on sessions (refresh_token_hash);

create table if not exists verification_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  kind        text not null check (kind in ('email','phone','password_reset')),
  token_hash  text not null,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists verification_tokens_user_idx on verification_tokens (user_id, kind);

-- --------------------------------------------------------------- merchants --
create table if not exists merchants (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  slug           text not null,
  legal_name     text,
  account_type   text not null default 'business'
                 check (account_type in ('individual','sole_proprietor','business','company','developer','agency')),
  country        text not null default 'NP',
  currency       text not null default 'NPR',
  status         text not null default 'sandbox'
                 check (status in ('sandbox','pending_kyc','under_review','live','suspended','rejected')),
  live_enabled   boolean not null default false,
  fee_bps        integer not null default 200 check (fee_bps between 0 and 10000),
  fee_fixed_minor bigint not null default 0 check (fee_fixed_minor >= 0),
  brand_color    text default '#D9FF65',
  logo_url       text,
  support_email  text,
  website        text,
  settlement_bank jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists merchants_slug_uidx on merchants (lower(slug));

create table if not exists merchant_members (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  role        text not null default 'viewer'
              check (role in ('owner','admin','developer','finance','support','viewer')),
  status      text not null default 'active' check (status in ('active','invited','removed')),
  invited_by  uuid references users(id),
  created_at  timestamptz not null default now()
);
create unique index if not exists merchant_members_uidx on merchant_members (merchant_id, user_id);
create index if not exists merchant_members_user_idx on merchant_members (user_id);

create table if not exists merchant_documents (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id) on delete cascade,
  kind        text not null,
  file_name   text not null,
  file_url    text not null,
  status      text not null default 'pending' check (status in ('pending','accepted','rejected')),
  notes       text,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists merchant_documents_merchant_idx on merchant_documents (merchant_id);

create table if not exists kyc_submissions (
  id                  uuid primary key default gen_random_uuid(),
  merchant_id         uuid not null references merchants(id) on delete cascade,
  account_type        text not null,
  legal_name          text not null,
  pan_vat             text,
  registration_number text,
  address             text,
  city                text,
  payload             jsonb not null default '{}'::jsonb,
  status              text not null default 'draft'
                      check (status in ('draft','submitted','under_review','approved','rejected','more_info')),
  submitted_by        uuid references users(id),
  reviewed_by         uuid references users(id),
  reviewed_at         timestamptz,
  review_notes        text,
  created_at          timestamptz not null default now()
);
create index if not exists kyc_merchant_idx on kyc_submissions (merchant_id, created_at desc);
create index if not exists kyc_status_idx on kyc_submissions (status);

-- ---------------------------------------------------------------- providers --
create table if not exists provider_accounts (
  id                   uuid primary key default gen_random_uuid(),
  merchant_id          uuid not null references merchants(id) on delete cascade,
  provider             text not null,
  mode                 text not null default 'sandbox' check (mode in ('sandbox','live')),
  status               text not null default 'not_configured'
                       check (status in ('not_configured','pending','active','disabled')),
  external_merchant_id text,
  config               jsonb not null default '{}'::jsonb,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index if not exists provider_accounts_uidx on provider_accounts (merchant_id, provider, mode);

create table if not exists provider_credentials (
  id                  uuid primary key default gen_random_uuid(),
  provider_account_id uuid not null references provider_accounts(id) on delete cascade,
  key_name            text not null,
  value_encrypted     text not null,
  rotated_at          timestamptz,
  created_at          timestamptz not null default now()
);
create unique index if not exists provider_credentials_uidx on provider_credentials (provider_account_id, key_name);

-- ---------------------------------------------------------------- customers --
create table if not exists customers (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id) on delete cascade,
  name        text,
  email       text,
  phone       text,
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists customers_merchant_idx on customers (merchant_id, created_at desc);
create unique index if not exists customers_email_uidx on customers (merchant_id, lower(email)) where email is not null;

-- ------------------------------------------------------------------ orders --
create table if not exists orders (
  id           uuid primary key default gen_random_uuid(),
  merchant_id  uuid not null references merchants(id) on delete cascade,
  receipt      text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency     text not null default 'NPR',
  status       text not null default 'created'
               check (status in ('created','attempted','paid','failed','expired','cancelled')),
  description  text,
  customer_id  uuid references customers(id) on delete set null,
  notes        jsonb not null default '{}'::jsonb,
  expires_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists orders_receipt_uidx on orders (merchant_id, receipt);
create index if not exists orders_merchant_idx on orders (merchant_id, created_at desc);
create index if not exists orders_status_idx on orders (merchant_id, status);

create table if not exists payments (
  id                uuid primary key default gen_random_uuid(),
  merchant_id       uuid not null references merchants(id) on delete cascade,
  order_id          uuid references orders(id) on delete set null,
  payment_link_id   uuid,
  provider          text not null,
  provider_payment_id text,
  amount_minor      bigint not null check (amount_minor > 0),
  fee_minor         bigint not null default 0,
  net_minor         bigint not null default 0,
  currency          text not null default 'NPR',
  status            text not null default 'created'
                    check (status in ('created','pending','authorized','captured','failed','cancelled','refunded','partially_refunded')),
  method            text,
  failure_code      text,
  failure_reason    text,
  idempotency_key   text,
  mode              text not null default 'sandbox' check (mode in ('sandbox','live')),
  captured_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists payments_idem_uidx on payments (merchant_id, idempotency_key) where idempotency_key is not null;
create index if not exists payments_merchant_idx on payments (merchant_id, created_at desc);
create index if not exists payments_status_idx on payments (merchant_id, status);
create index if not exists payments_provider_ref_idx on payments (provider, provider_payment_id);

create table if not exists payment_attempts (
  id                 uuid primary key default gen_random_uuid(),
  payment_id         uuid not null references payments(id) on delete cascade,
  provider           text not null,
  provider_reference text,
  status             text not null,
  request            jsonb,
  response           jsonb,
  http_status        integer,
  latency_ms         integer,
  created_at         timestamptz not null default now()
);
create index if not exists payment_attempts_payment_idx on payment_attempts (payment_id, created_at desc);

create table if not exists payment_links (
  id               uuid primary key default gen_random_uuid(),
  merchant_id      uuid not null references merchants(id) on delete cascade,
  short_code       text not null,
  title            text not null,
  description      text,
  amount_minor     bigint check (amount_minor is null or amount_minor > 0),
  currency         text not null default 'NPR',
  status           text not null default 'active' check (status in ('active','paid','expired','cancelled')),
  max_payments     integer not null default 1 check (max_payments > 0),
  payments_count   integer not null default 0,
  customer_fields  jsonb not null default '{"name":true,"email":true,"phone":false}'::jsonb,
  success_message  text,
  expires_at       timestamptz,
  created_at       timestamptz not null default now()
);
create unique index if not exists payment_links_code_uidx on payment_links (short_code);
create index if not exists payment_links_merchant_idx on payment_links (merchant_id, created_at desc);

create table if not exists refunds (
  id                 uuid primary key default gen_random_uuid(),
  merchant_id        uuid not null references merchants(id) on delete cascade,
  payment_id         uuid not null references payments(id) on delete restrict,
  amount_minor       bigint not null check (amount_minor > 0),
  reason             text,
  status             text not null default 'created'
                     check (status in ('created','processing','processed','failed')),
  provider_refund_id text,
  idempotency_key    text,
  created_by         uuid references users(id),
  created_at         timestamptz not null default now(),
  processed_at       timestamptz
);
create unique index if not exists refunds_idem_uidx on refunds (merchant_id, idempotency_key) where idempotency_key is not null;
create index if not exists refunds_payment_idx on refunds (payment_id);
create index if not exists refunds_merchant_idx on refunds (merchant_id, created_at desc);

-- ----------------------------------------------------------------- payouts --
create table if not exists beneficiaries (
  id              uuid primary key default gen_random_uuid(),
  merchant_id     uuid not null references merchants(id) on delete cascade,
  name            text not null,
  type            text not null default 'bank' check (type in ('bank','wallet')),
  account_number  text not null,
  bank_code       text,
  branch          text,
  wallet_provider text,
  status          text not null default 'active' check (status in ('active','archived')),
  created_at      timestamptz not null default now()
);
create index if not exists beneficiaries_merchant_idx on beneficiaries (merchant_id);

create table if not exists payout_batches (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id) on delete cascade,
  total_minor bigint not null default 0,
  count       integer not null default 0,
  status      text not null default 'created' check (status in ('created','processing','completed','failed')),
  created_by  uuid references users(id),
  created_at  timestamptz not null default now()
);

create table if not exists payouts (
  id                uuid primary key default gen_random_uuid(),
  merchant_id       uuid not null references merchants(id) on delete cascade,
  batch_id          uuid references payout_batches(id) on delete set null,
  reference         text not null,
  beneficiary_id    uuid not null references beneficiaries(id) on delete restrict,
  amount_minor      bigint not null check (amount_minor > 0),
  currency          text not null default 'NPR',
  mode              text not null default 'sandbox' check (mode in ('sandbox','live')),
  status            text not null default 'created'
                    check (status in ('created','pending_approval','processing','completed','failed','reversed','cancelled')),
  narration         text,
  approved_by       uuid references users(id),
  approved_at       timestamptz,
  provider_reference text,
  failure_reason    text,
  idempotency_key   text,
  created_by        uuid references users(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists payouts_reference_uidx on payouts (merchant_id, reference);
create unique index if not exists payouts_idem_uidx on payouts (merchant_id, idempotency_key) where idempotency_key is not null;
create index if not exists payouts_merchant_idx on payouts (merchant_id, created_at desc);

-- ------------------------------------------------------------- settlements --
create table if not exists settlements (
  id            uuid primary key default gen_random_uuid(),
  merchant_id   uuid not null references merchants(id) on delete cascade,
  provider      text not null,
  period_start  timestamptz not null,
  period_end    timestamptz not null,
  gross_minor   bigint not null default 0,
  fee_minor     bigint not null default 0,
  net_minor     bigint not null default 0,
  status        text not null default 'pending'
                check (status in ('pending','in_transit','settled','failed')),
  expected_at   timestamptz,
  settled_at    timestamptz,
  bank_reference text,
  created_at    timestamptz not null default now()
);
create index if not exists settlements_merchant_idx on settlements (merchant_id, created_at desc);

-- ------------------------------------------------------------------ ledger --
-- Append-only. Balances are derived. Every mutation carries an auditable event.
create table if not exists ledger_accounts (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid references merchants(id) on delete cascade,
  code        text not null,
  type        text not null check (type in ('asset','liability','revenue','expense','equity')),
  currency    text not null default 'NPR',
  created_at  timestamptz not null default now()
);
create unique index if not exists ledger_accounts_tenant_uidx
  on ledger_accounts (merchant_id, code, currency) where merchant_id is not null;
create unique index if not exists ledger_accounts_platform_uidx
  on ledger_accounts (code, currency) where merchant_id is null;

create table if not exists ledger_transactions (
  id             uuid primary key default gen_random_uuid(),
  merchant_id    uuid references merchants(id) on delete cascade,
  kind           text not null,
  reference_type text,
  reference_id   uuid,
  idempotency_key text,
  description    text,
  created_at     timestamptz not null default now()
);
create unique index if not exists ledger_txn_idem_uidx on ledger_transactions (idempotency_key) where idempotency_key is not null;
create index if not exists ledger_txn_merchant_idx on ledger_transactions (merchant_id, created_at desc);
create index if not exists ledger_txn_ref_idx on ledger_transactions (reference_type, reference_id);

create table if not exists ledger_entries (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references ledger_transactions(id) on delete restrict,
  account_id     uuid not null references ledger_accounts(id) on delete restrict,
  direction      text not null check (direction in ('debit','credit')),
  amount_minor   bigint not null check (amount_minor > 0),
  currency       text not null default 'NPR',
  created_at     timestamptz not null default now()
);
create index if not exists ledger_entries_txn_idx on ledger_entries (transaction_id);
create index if not exists ledger_entries_account_idx on ledger_entries (account_id);

-- Immutability: no updates, no deletes.
create or replace function ledger_entries_immutable() returns trigger as $$
begin
  raise exception 'ledger_entries are append-only';
end;
$$ language plpgsql;

drop trigger if exists ledger_entries_no_update on ledger_entries;
create trigger ledger_entries_no_update before update or delete on ledger_entries
  for each row execute function ledger_entries_immutable();

drop trigger if exists ledger_txn_no_delete on ledger_transactions;
create trigger ledger_txn_no_delete before delete on ledger_transactions
  for each row execute function ledger_entries_immutable();

-- Derived balances. Never written to directly.
create or replace view ledger_balances as
select
  e.account_id,
  a.merchant_id,
  a.code,
  a.type,
  a.currency,
  sum(case when e.direction = 'debit' then e.amount_minor else -e.amount_minor end) as signed_minor,
  sum(case when e.direction = 'credit' then e.amount_minor else -e.amount_minor end) as credit_minor,
  sum(case when e.direction = 'debit' then e.amount_minor else 0 end) as debit_minor,
  count(*) as entry_count
from ledger_entries e
join ledger_accounts a on a.id = e.account_id
group by e.account_id, a.merchant_id, a.code, a.type, a.currency;

-- --------------------------------------------------------- billing objects --
create table if not exists invoices (
  id           uuid primary key default gen_random_uuid(),
  merchant_id  uuid not null references merchants(id) on delete cascade,
  customer_id  uuid references customers(id) on delete set null,
  number       text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency     text not null default 'NPR',
  status       text not null default 'draft'
               check (status in ('draft','sent','paid','void','overdue')),
  due_at       timestamptz,
  line_items   jsonb not null default '[]'::jsonb,
  notes        text,
  created_at   timestamptz not null default now()
);
create unique index if not exists invoices_number_uidx on invoices (merchant_id, number);
create index if not exists invoices_merchant_idx on invoices (merchant_id, created_at desc);

create table if not exists subscriptions (
  id             uuid primary key default gen_random_uuid(),
  merchant_id    uuid not null references merchants(id) on delete cascade,
  customer_id    uuid references customers(id) on delete set null,
  plan_name      text not null,
  amount_minor   bigint not null check (amount_minor > 0),
  interval       text not null default 'month' check (interval in ('day','week','month','year')),
  status         text not null default 'active' check (status in ('active','paused','cancelled','past_due')),
  next_charge_at timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists subscriptions_merchant_idx on subscriptions (merchant_id);

create table if not exists platform_fees (
  id           uuid primary key default gen_random_uuid(),
  merchant_id  uuid not null references merchants(id) on delete cascade,
  payment_id   uuid references payments(id) on delete set null,
  kind         text not null default 'processing' check (kind in ('processing','payout','subscription')),
  amount_minor bigint not null default 0,
  currency     text not null default 'NPR',
  bps          integer,
  created_at   timestamptz not null default now()
);
create index if not exists platform_fees_merchant_idx on platform_fees (merchant_id, created_at desc);

-- ------------------------------------------------------------- developer --
create table if not exists api_keys (
  id           uuid primary key default gen_random_uuid(),
  merchant_id  uuid not null references merchants(id) on delete cascade,
  name         text not null,
  key_prefix   text not null,
  key_hash     text not null,
  mode         text not null default 'test' check (mode in ('test','live')),
  scopes       text[] not null default '{}',
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_by   uuid references users(id),
  created_at   timestamptz not null default now()
);
create unique index if not exists api_keys_hash_uidx on api_keys (key_hash);
create index if not exists api_keys_merchant_idx on api_keys (merchant_id);

create table if not exists webhook_endpoints (
  id               uuid primary key default gen_random_uuid(),
  merchant_id      uuid not null references merchants(id) on delete cascade,
  url              text not null,
  secret_encrypted text not null,
  events           text[] not null default '{}',
  status           text not null default 'active' check (status in ('active','disabled')),
  description      text,
  created_at       timestamptz not null default now()
);
create index if not exists webhook_endpoints_merchant_idx on webhook_endpoints (merchant_id);

create table if not exists webhook_events (
  id               uuid primary key default gen_random_uuid(),
  merchant_id      uuid not null references merchants(id) on delete cascade,
  endpoint_id      uuid not null references webhook_endpoints(id) on delete cascade,
  event_type       text not null,
  payload          jsonb not null,
  status           text not null default 'pending'
                   check (status in ('pending','delivered','failed','dead')),
  attempts         integer not null default 0,
  last_status_code integer,
  last_error       text,
  next_attempt_at  timestamptz not null default now(),
  delivered_at     timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists webhook_events_due_idx on webhook_events (status, next_attempt_at);
create index if not exists webhook_events_merchant_idx on webhook_events (merchant_id, created_at desc);

create table if not exists api_request_logs (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid references merchants(id) on delete cascade,
  api_key_id  uuid references api_keys(id) on delete set null,
  method      text not null,
  path        text not null,
  status_code integer not null,
  latency_ms  integer,
  ip          text,
  created_at  timestamptz not null default now()
);
create index if not exists api_request_logs_merchant_idx on api_request_logs (merchant_id, created_at desc);

create table if not exists idempotency_keys (
  id              uuid primary key default gen_random_uuid(),
  merchant_id     uuid not null references merchants(id) on delete cascade,
  key             text not null,
  endpoint        text not null,
  request_hash    text not null,
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz not null default now()
);
create unique index if not exists idempotency_uidx on idempotency_keys (merchant_id, key, endpoint);

-- ------------------------------------------------- ops / compliance / risk --
create table if not exists audit_logs (
  id            uuid primary key default gen_random_uuid(),
  merchant_id   uuid references merchants(id) on delete set null,
  actor_user_id uuid references users(id) on delete set null,
  actor_type    text not null default 'user' check (actor_type in ('user','admin','api_key','system')),
  action        text not null,
  target_type   text,
  target_id     uuid,
  metadata      jsonb not null default '{}'::jsonb,
  ip            text,
  user_agent    text,
  created_at    timestamptz not null default now()
);
create index if not exists audit_logs_merchant_idx on audit_logs (merchant_id, created_at desc);
create index if not exists audit_logs_action_idx on audit_logs (action, created_at desc);

create table if not exists risk_events (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id) on delete cascade,
  kind        text not null,
  severity    text not null default 'low' check (severity in ('low','medium','high')),
  status      text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists risk_events_merchant_idx on risk_events (merchant_id, created_at desc);
create index if not exists risk_events_status_idx on risk_events (status, severity);

create table if not exists support_tickets (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid references merchants(id) on delete cascade,
  user_id     uuid references users(id) on delete set null,
  subject     text not null,
  body        text not null,
  status      text not null default 'open' check (status in ('open','pending','resolved','closed')),
  priority    text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists support_tickets_merchant_idx on support_tickets (merchant_id, created_at desc);

create table if not exists notifications (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid references merchants(id) on delete cascade,
  user_id     uuid references users(id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);

create table if not exists team_invites (
  id          uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references merchants(id) on delete cascade,
  email       text not null,
  role        text not null default 'viewer',
  token_hash  text not null,
  invited_by  uuid references users(id),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists team_invites_merchant_idx on team_invites (merchant_id);

-- ------------------------------------------------------- platform settings --
create table if not exists platform_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
insert into platform_settings (key, value) values
  ('live_mode_enabled', 'false'::jsonb),
  ('default_fee_bps', '200'::jsonb),
  ('settlement_delay_hours', '48'::jsonb),
  ('payout_approval_threshold_minor', '5000000'::jsonb)
on conflict (key) do nothing;

-- --------------------------------------------------------------------- RLS --
-- Defence in depth. The API sets app.merchant_id per transaction; the app role
-- is a non-owner so these policies apply. The migration/owner role bypasses them
-- by design (it is not exposed to request handling).
do $$
declare t text;
begin
  foreach t in array array[
    'merchant_members','merchant_documents','kyc_submissions','provider_accounts',
    'customers','orders','payments','payment_links','refunds','payouts','beneficiaries',
    'payout_batches','settlements','ledger_accounts','ledger_transactions','invoices',
    'subscriptions','platform_fees','api_keys','webhook_endpoints','webhook_events',
    'audit_logs','risk_events','support_tickets','notifications','team_invites',
    'api_request_logs','idempotency_keys'
  ]
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format($f$
      create policy tenant_isolation on %I
      using (
        coalesce(current_setting('app.is_admin', true), 'off') = 'on'
        or merchant_id::text = coalesce(current_setting('app.merchant_id', true), '')
      )
      with check (
        coalesce(current_setting('app.is_admin', true), 'off') = 'on'
        or merchant_id::text = coalesce(current_setting('app.merchant_id', true), '')
      )
    $f$, t);
  end loop;
end $$;

-- ledger_entries inherit their tenant from the parent transaction.
alter table ledger_entries enable row level security;
drop policy if exists tenant_isolation on ledger_entries;
create policy tenant_isolation on ledger_entries
  using (
    coalesce(current_setting('app.is_admin', true), 'off') = 'on'
    or exists (
      select 1 from ledger_transactions t
      where t.id = ledger_entries.transaction_id
        and t.merchant_id::text = coalesce(current_setting('app.merchant_id', true), '')
    )
  );
