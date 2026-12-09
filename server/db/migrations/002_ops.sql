-- ============================================================================
-- ZOOBI 002 — operational columns, triggers, helper functions
-- ============================================================================

alter table payments add column if not exists settlement_id uuid references settlements(id) on delete set null;
create index if not exists payments_settlement_idx on payments (merchant_id, settlement_id);

-- updated_at maintenance
create or replace function touch_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql;

do $$
declare t text;
begin
  foreach t in array array['users','merchants','orders','payments','payouts','support_tickets','provider_accounts']
  loop
    execute format('drop trigger if exists %I_touch on %I', t, t);
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
  end loop;
end $$;

-- Human-readable merchant slug uniqueness is case-insensitive (see 001).
-- Short, unguessable payment link codes.
create or replace function zoobi_short_code(len int default 8) returns text as $$
declare alphabet text := '23456789abcdefghjkmnpqrstuvwxyz';
        out text := '';
        i int;
begin
  for i in 1..len loop
    out := out || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return out;
end;
$$ language plpgsql;

-- Fast reporting: captured payments by day.
create index if not exists payments_captured_idx on payments (merchant_id, captured_at)
  where status in ('captured','partially_refunded','refunded');
create index if not exists ledger_entries_account_dir_idx on ledger_entries (account_id, direction);
