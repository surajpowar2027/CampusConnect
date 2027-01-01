-- Run once in the Supabase SQL editor to make registration capacity atomic.
-- The existing (user_id, event_id) unique constraint should also be enabled.
-- This app has no authentication. These policies deliberately allow anonymous
-- event and registration writes; the organizer_id supplied by the client is not
-- an authorization boundary.
grant usage on schema public to anon;
grant insert, update, delete on public.events to anon;
grant insert, delete on public.registrations to anon;

drop policy if exists campusconnect_anon_event_insert on public.events;
create policy campusconnect_anon_event_insert on public.events
  for insert to anon with check (true);
drop policy if exists campusconnect_anon_event_update on public.events;
create policy campusconnect_anon_event_update on public.events
  for update to anon using (true) with check (true);
drop policy if exists campusconnect_anon_event_delete on public.events;
create policy campusconnect_anon_event_delete on public.events
  for delete to anon using (true);

drop policy if exists campusconnect_anon_registration_insert on public.registrations;
create policy campusconnect_anon_registration_insert on public.registrations
  for insert to anon with check (true);
drop policy if exists campusconnect_anon_registration_delete on public.registrations;
create policy campusconnect_anon_registration_delete on public.registrations
  for delete to anon using (true);

create unique index if not exists registrations_user_event_unique
  on public.registrations (user_id, event_id);

create or replace function public.register_for_event(p_user_id uuid, p_event_id uuid)
returns public.registrations
language plpgsql
security invoker
set search_path = public
as $$
declare
  e public.events%rowtype;
  r public.registrations%rowtype;
  current_count bigint;
begin
  select * into e from public.events where id = p_event_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Event not found'; end if;
  if lower(coalesce(e.status::text, 'open')) in ('closed', 'completed') then
    raise exception using errcode = 'P0001', message = 'Event is closed';
  end if;
  select count(*) into current_count from public.registrations where event_id = p_event_id;
  if e.capacity is not null and current_count >= e.capacity then
    raise exception using errcode = 'P0001', message = 'Event is full';
  end if;
  insert into public.registrations(user_id, event_id) values (p_user_id, p_event_id) returning * into r;
  if e.capacity is not null and current_count + 1 >= e.capacity then
    update public.events set status = 'Full' where id = p_event_id;
  end if;
  return r;
end;
$$;

create or replace function public.cancel_registration(p_registration_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  registration_event_id uuid;
  e public.events%rowtype;
  current_count bigint;
begin
  select event_id into registration_event_id
    from public.registrations where id = p_registration_id;
  if not found then raise exception using errcode = 'P0002', message = 'Registration not found'; end if;

  select * into e from public.events where id = registration_event_id for update;
  delete from public.registrations where id = p_registration_id;
  if not found then raise exception using errcode = 'P0002', message = 'Registration not found'; end if;

  select count(*) into current_count
    from public.registrations where event_id = registration_event_id;
  if lower(coalesce(e.status::text, 'open')) = 'full'
     and (e.capacity is null or current_count < e.capacity) then
    update public.events set status = 'Open' where id = registration_event_id;
  end if;
  return true;
end;
$$;

grant execute on function public.register_for_event(uuid, uuid) to anon;
grant execute on function public.cancel_registration(uuid) to anon;
