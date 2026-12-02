-- Run this in the Supabase SQL editor (Dashboard → SQL Editor). Safe to run more than once.
-- Direct RFA (an RFA started without a PR) and the RFA signatory matrix. Adds columns only; deletes nothing.

begin;

-- 1. PRs created behind a Direct RFA (hidden from the PR list and PR reports)
alter table purchase_requests add column if not exists is_direct boolean not null default false;

-- 2. Vendors registered by staff from an RFA (awarded once until fully accredited)
alter table vendors add column if not exists registered_via_rfa boolean not null default false;
alter table vendors add column if not exists registered_by uuid references profiles(id);
alter table vendors add column if not exists registered_at timestamptz;

-- 3. Who approved an RFA (prints as "Reviewed by"), and the NOA number typed for it
alter table rfas add column if not exists approved_by uuid references profiles(id);
alter table rfas add column if not exists approved_at timestamptz;
alter table rfas add column if not exists noa_number text;

-- 4. Direct PR numbers (DPR-2026-0001…), kept separate so the normal PR sequence is not affected
create table if not exists direct_pr_number_counters (
  year        integer primary key,
  last_value  integer not null
);
alter table direct_pr_number_counters enable row level security;

create or replace function next_direct_pr_number()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  y integer := extract(year from now() at time zone 'Asia/Manila');
  n integer;
begin
  if not public.current_user_is_staff() then
    raise exception 'Not allowed';
  end if;
  insert into direct_pr_number_counters (year, last_value) values (y, 1)
  on conflict (year) do update set last_value = direct_pr_number_counters.last_value + 1
  returning last_value into n;
  return 'DPR-' || y || '-' || case when n < 10000 then lpad(n::text, 4, '0') else n::text end;
end;
$$;
revoke all on function next_direct_pr_number() from public;
revoke all on function next_direct_pr_number() from anon;
grant execute on function next_direct_pr_number() to authenticated;

-- 5. Default signatories (editable in Settings → RFA Signatories)
insert into settings (key, value)
select 'rfa_signatories', '{"threshold":500000,"dcHead":{"name":"Charles Perri Hari","title":"AVP, Design and Construction Head"},"financeHead":{"name":"Michele Zabal","title":"Finance Head"},"president":{"name":"Ma. Gilda Alcantara","title":"President"}}'
where not exists (select 1 from settings where key = 'rfa_signatories');

-- 6. Register a vendor from an RFA in one step: vendor + company details + an accreditation link tied to it
--    (all or nothing, so a failure never leaves a half-made vendor behind)
create or replace function register_rfa_vendor(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id   integer;
  v_code text;
  v_tok  text;
  nm     text := trim(coalesce(p->>'company_name', ''));
  em     text := trim(coalesce(p->>'rfq_email', ''));
begin
  if not public.current_user_is_staff() then
    raise exception 'Not allowed';
  end if;
  if nm = '' or em = '' or trim(coalesce(p->>'registered_address', '')) = ''
     or trim(coalesce(p->>'authorized_representative', '')) = '' or trim(coalesce(p->>'representative_title', '')) = '' then
    raise exception 'MISSING: company name, registered address, authorized representative, title and email are required';
  end if;
  if exists (select 1 from vendor_company_info where lower(trim(company_name)) = lower(nm)) then
    raise exception 'DUPLICATE: % is already in the Vendor Directory. Pick it from the list instead.', nm;
  end if;
  if exists (select 1 from vendor_company_info where lower(trim(rfq_email)) = lower(em)) then
    raise exception 'DUPLICATE: a vendor with the email % is already in the Vendor Directory. Pick it from the list instead.', em;
  end if;

  insert into vendors (accreditation_status, profile_id, registered_via_rfa, registered_by, registered_at)
  values ('Draft', null, true, auth.uid(), now())
  returning id into v_id;
  v_code := 'VEN-' || lpad(v_id::text, 6, '0');

  insert into vendor_company_info (vendor_id, company_name, registered_address, authorized_representative, representative_title,
                                   rfq_email, primary_activity, contact_person, contact_position, cell_number)
  values (v_code, nm, trim(p->>'registered_address'), trim(p->>'authorized_representative'), trim(p->>'representative_title'),
          em, trim(coalesce(p->>'primary_activity', '')), trim(coalesce(p->>'contact_person', '')),
          trim(coalesce(p->>'contact_position', '')), trim(coalesce(p->>'cell_number', '')));

  insert into vendor_accreditation_tokens (invited_email, created_by, vendor_id)
  values (em, auth.uid(), v_code)
  returning token::text into v_tok;

  return jsonb_build_object('id', v_id, 'code', v_code, 'token', v_tok);
end;
$$;
revoke all on function register_rfa_vendor(jsonb) from public;
revoke all on function register_rfa_vendor(jsonb) from anon;
grant execute on function register_rfa_vendor(jsonb) to authenticated;

-- 7. The database itself refuses a second award to a vendor registered from an RFA until it is accredited
create or replace function rfas_award_once_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vid text;
  v_ok  boolean;
begin
  if new.status not in ('Approved', 'Completed') or new.awarded_slot is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('Approved', 'Completed') and old.awarded_slot is not distinct from new.awarded_slot then
    return new;
  end if;
  select payment_term_data->>'__vendor_id' into v_vid
    from rfa_vendors where rfa_id = new.id and slot = new.awarded_slot limit 1;
  if v_vid is null or v_vid !~ '^[0-9]+$' then
    return new;
  end if;
  select (registered_via_rfa is not true) or accreditation_status = 'Accredited' into v_ok
    from vendors where id = v_vid::integer;
  if coalesce(v_ok, true) then
    return new;
  end if;
  if exists (
    select 1 from rfas r join rfa_vendors rv on rv.rfa_id = r.id and rv.slot = r.awarded_slot
    where r.id <> new.id and r.status in ('Approved', 'Completed')
      and rv.payment_term_data->>'__vendor_id' = v_vid
  ) then
    raise exception 'AWARD_ONCE: this vendor was registered from an RFA and has already been awarded once. It can be awarded again after its accreditation is complete.';
  end if;
  return new;
end;
$$;
drop trigger if exists rfas_award_once on rfas;
create trigger rfas_award_once before insert or update of status, awarded_slot on rfas
  for each row execute function rfas_award_once_check();

commit;
