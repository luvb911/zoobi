-- ============================================================================
-- ZOOBI 003 — restricted application role
--
-- The API should never connect as the schema owner: RLS is bypassed for owners.
-- This role is a non-owner, so the policies in 001 actually apply to it.
-- In production point DATABASE_URL at this role (with a password you set).
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'zoobi_app') then
    create role zoobi_app nologin;
  end if;
exception when insufficient_privilege then
  raise notice 'skipping zoobi_app role creation (insufficient privilege)';
end $$;

do $$
begin
  execute 'grant usage on schema public to zoobi_app';
  execute 'grant select, insert, update, delete on all tables in schema public to zoobi_app';
  execute 'grant usage, select on all sequences in schema public to zoobi_app';
  execute 'alter default privileges in schema public grant select, insert, update, delete on tables to zoobi_app';
exception when insufficient_privilege or undefined_object then
  raise notice 'skipping zoobi_app grants';
end $$;
