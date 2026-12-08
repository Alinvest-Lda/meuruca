-- M1 hardening: ledger posting is a trusted server-only operation.
create or replace function private.post_journal_entry(p_entry_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.journal_entries%rowtype;
  v_lines integer;
  v_debits numeric(18,2);
  v_credits numeric(18,2);
begin
  select * into v_entry
  from public.journal_entries
  where id = p_entry_id
  for update;

  if not found then raise exception 'Journal entry not found'; end if;
  if v_entry.status <> 'draft' then raise exception 'Only draft entries can be posted'; end if;

  if current_setting('request.jwt.claim.role', true) <> 'service_role' then
    raise exception 'Journal posting must be performed by the trusted backend';
  end if;

  select count(*), coalesce(sum(debit),0), coalesce(sum(credit),0)
    into v_lines, v_debits, v_credits
  from public.journal_lines where journal_entry_id = p_entry_id;

  if v_lines < 2 then raise exception 'A journal entry needs at least two lines'; end if;
  if v_debits <= 0 or v_debits <> v_credits then
    raise exception 'Journal entry is not balanced';
  end if;

  update public.journal_entries
    set status = 'posted', posted_at = now()
    where id = p_entry_id;
end;
$$;
revoke all on function private.post_journal_entry(uuid) from public, anon, authenticated;
grant execute on function private.post_journal_entry(uuid) to service_role;
drop function public.post_journal_entry(uuid);
