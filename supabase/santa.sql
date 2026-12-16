-- Secret Santa (the family New Year draw at /santa/). Safe to run again: the
-- workflow "Set up Supabase" runs it on every change to this folder.
--
-- The draw is one random circle: everyone gives to the next person in it, so
-- nobody gets themselves, everybody gets exactly one gift, and no two people
-- just swap gifts. The circle is made at the first draw and kept until the
-- admin starts again. Each person can see only their own receiver: the first
-- draw hands their device a secret token, and only that token shows it again.
--
-- The tables have no policies, so the site can't read them directly; it can
-- only call the functions below.

create table if not exists public.santa_people (
  name text primary key,
  sort int not null
);

create table if not exists public.santa_pairs (
  giver text primary key references public.santa_people on delete cascade,
  receiver text not null references public.santa_people on delete cascade,
  token uuid,
  drawn_at timestamptz
);

alter table public.santa_people enable row level security;
alter table public.santa_pairs enable row level security;
revoke all on public.santa_people, public.santa_pairs from anon, authenticated;

-- ---------- The participants: change this list to change who takes part ----------
-- A changed list starts the draw again at the next draw.

with list(name, sort) as (
  values
    ('Айбек', 1),
    ('Айжан', 2),
    ('Гульбаршын', 3),
    ('Бауыржан', 4),
    ('Айгерим', 5),
    ('Болат', 6),
    ('Меруерт', 7),
    ('Нурай', 8)
), gone as (
  delete from public.santa_people p where not exists (select 1 from list l where l.name = p.name)
)
insert into public.santa_people (name, sort)
select name, sort from list
on conflict (name) do update set sort = excluded.sort;

-- ---------- Who is the admin (the vocab site's admin account) ----------

create or replace function public.santa_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select is_admin from public.profiles where id = (select auth.uid())), false);
$$;

-- ---------- The list for the start screen: names and who has drawn already ----------

create or replace function public.santa_people()
returns table (name text, drawn boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.name, coalesce(s.drawn_at is not null, false)
  from public.santa_people p
  left join public.santa_pairs s on s.giver = p.name
  order by p.sort, p.name;
$$;

-- ---------- Draw (or show again) the receiver for one person ----------
-- Returns {status: 'ok', receiver, token} or {status: 'taken'} when that person
-- already drew on another device, or {status: 'unknown'} for a name not in the list.

create or replace function public.santa_draw(p_name text, p_token uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  people int;
  pairs int;
  row_ public.santa_pairs;
begin
  -- One draw at a time, so two phones can't make two circles at once.
  perform pg_advisory_xact_lock(hashtext('secret-santa'));

  if not exists (select 1 from public.santa_people where name = p_name) then
    return jsonb_build_object('status', 'unknown');
  end if;

  select count(*) into people from public.santa_people;
  select count(*) into pairs from public.santa_pairs;
  if pairs <> people
     or exists (select 1 from public.santa_people p where not exists (select 1 from public.santa_pairs s where s.giver = p.name)) then
    -- No circle yet (or the list changed): make a new one.
    delete from public.santa_pairs where true;  -- "where true": Supabase refuses a DELETE without WHERE from the API
    with circle as (
      select name, row_number() over (order by random()) as pos, count(*) over () as n
      from public.santa_people
    )
    insert into public.santa_pairs (giver, receiver)
    select a.name, b.name
    from circle a
    join circle b on b.pos = a.pos % a.n + 1;
  end if;

  select * into row_ from public.santa_pairs where giver = p_name for update;

  if row_.drawn_at is null then
    update public.santa_pairs
    set drawn_at = now(), token = gen_random_uuid()
    where giver = p_name
    returning * into row_;
  elsif p_token is distinct from row_.token then
    return jsonb_build_object('status', 'taken');
  end if;

  return jsonb_build_object('status', 'ok', 'receiver', row_.receiver, 'token', row_.token);
end;
$$;

-- ---------- Start again (admin only): forget the circle and every draw ----------

create or replace function public.santa_reset()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.santa_is_admin() then
    raise exception 'Only the admin can start the draw again.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('secret-santa'));
  delete from public.santa_pairs where true;  -- "where true": Supabase refuses a DELETE without WHERE from the API
end;
$$;

revoke all on function public.santa_is_admin(), public.santa_people(), public.santa_draw(text, uuid), public.santa_reset() from public;
grant execute on function public.santa_is_admin(), public.santa_people(), public.santa_draw(text, uuid) to anon, authenticated;
grant execute on function public.santa_reset() to authenticated;
