-- Keep the profile phone in sync with Supabase Auth phone identities.
-- Phone numbers are stored in E.164 format by Supabase Auth.

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.phone, '')
  )
  on conflict (id) do update
    set phone = excluded.phone,
        full_name = coalesce(public.profiles.full_name, excluded.full_name),
        updated_at = now();
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_meuruca on auth.users;
create trigger on_auth_user_created_meuruca
  after insert or update of phone on auth.users
  for each row execute function public.handle_new_auth_user();
