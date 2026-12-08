-- M1 hardening: journal trigger correctness, RPC exposure and policy performance.

create or replace function public.guard_posted_journal_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_entry_id uuid;
  v_status public.journal_status;
begin
  if tg_table_name = 'journal_entries' then
    v_entry_id := old.id;
    v_status := old.status;
  else
    if tg_op = 'DELETE' then
      v_entry_id := old.journal_entry_id;
    else
      v_entry_id := new.journal_entry_id;
    end if;
    select status into v_status
      from public.journal_entries
      where id = v_entry_id;
  end if;

  if v_status = 'posted' then
    raise exception 'Posted journal entries are immutable; create a compensating entry';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.guard_posted_journal_mutation() from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles
  for select to authenticated using (id = (select auth.uid()));
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
drop policy if exists organizations_insert_owner on public.organizations;
create policy organizations_insert_owner on public.organizations
  for insert to authenticated with check (owner_user_id = (select auth.uid()));
