-- شب‌چراغ v4
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'همراه شب‌چراغ',
  created_at timestamptz not null default now()
);
create table if not exists public.mission_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mission_code text not null,
  completed_at timestamptz not null default now(),
  unique(user_id, mission_code)
);
create table if not exists public.prizes (
  id uuid primary key default gen_random_uuid(),
  title text not null, description text, image_url text,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.winners (
  id uuid primary key default gen_random_uuid(),
  display_name text not null, prize_title text not null, note text,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.festival_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner')),
  created_at timestamptz not null default now()
);
create table if not exists public.yalda_invite_claims (
  id uuid primary key default gen_random_uuid(),
  inviter_id uuid not null references auth.users(id) on delete cascade,
  visitor_key uuid,
  created_at timestamptz not null default now()
);
-- سازگاری با نسخه قبلی جدول دعوت
alter table public.yalda_invite_claims add column if not exists visitor_key uuid;
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='yalda_invite_claims' and column_name='visitor_id'
  ) then
    alter table public.yalda_invite_claims alter column visitor_id drop not null;
  end if;
end $$;
update public.yalda_invite_claims set visitor_key=gen_random_uuid() where visitor_key is null;
alter table public.yalda_invite_claims alter column visitor_key set not null;
create unique index if not exists yalda_invite_claims_inviter_visitor_key_uidx
on public.yalda_invite_claims(inviter_id,visitor_key);

create or replace function public.is_festival_admin()
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.festival_admins where user_id=auth.uid()); $$;

create or replace function public.create_profile_for_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
 insert into public.profiles(id,display_name)
 values(new.id,coalesce(nullif(new.raw_user_meta_data->>'display_name',''),new.phone,'همراه شب‌چراغ'))
 on conflict(id) do nothing;
 return new;
end;
$$;
drop trigger if exists on_auth_user_created_yalda on auth.users;
create trigger on_auth_user_created_yalda after insert on auth.users
for each row execute procedure public.create_profile_for_new_user();

alter table public.profiles enable row level security;
alter table public.mission_completions enable row level security;
alter table public.prizes enable row level security;
alter table public.winners enable row level security;
alter table public.festival_admins enable row level security;
alter table public.yalda_invite_claims enable row level security;

drop policy if exists "profile read own or admin" on public.profiles;
create policy "profile read own or admin" on public.profiles for select to authenticated using(id=auth.uid() or public.is_festival_admin());
drop policy if exists "profile update own" on public.profiles;
create policy "profile update own" on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());

drop policy if exists "mission read own or admin" on public.mission_completions;
create policy "mission read own or admin" on public.mission_completions for select to authenticated using(user_id=auth.uid() or public.is_festival_admin());
drop policy if exists "mission insert own" on public.mission_completions;
create policy "mission insert own" on public.mission_completions for insert to authenticated with check(user_id=auth.uid() and mission_code in ('yalda_letter','yalda_invite_3'));
drop policy if exists "mission admin read" on public.mission_completions;
create policy "mission admin read" on public.mission_completions for all to authenticated using(public.is_festival_admin()) with check(public.is_festival_admin());

drop policy if exists "public read published prizes" on public.prizes;
create policy "public read published prizes" on public.prizes for select to anon,authenticated using(is_published or public.is_festival_admin());
drop policy if exists "admin manage prizes" on public.prizes;
create policy "admin manage prizes" on public.prizes for all to authenticated using(public.is_festival_admin()) with check(public.is_festival_admin());

drop policy if exists "public read published winners" on public.winners;
create policy "public read published winners" on public.winners for select to anon,authenticated using(is_published or public.is_festival_admin());
drop policy if exists "admin manage winners" on public.winners;
create policy "admin manage winners" on public.winners for all to authenticated using(public.is_festival_admin()) with check(public.is_festival_admin());

drop policy if exists "admins read admins" on public.festival_admins;
create policy "admins read admins" on public.festival_admins for select to authenticated using(public.is_festival_admin());

grant usage on schema public to anon,authenticated;
grant select on public.prizes,public.winners to anon,authenticated;
grant select,update on public.profiles to authenticated;
grant select,insert,update on public.mission_completions to authenticated;
drop policy if exists "mission update own" on public.mission_completions;
create policy "mission update own" on public.mission_completions for update to authenticated
using(user_id=auth.uid()) with check(user_id=auth.uid());
grant select,insert,update,delete on public.prizes,public.winners to authenticated;
grant select on public.festival_admins to authenticated;
grant execute on function public.is_festival_admin() to authenticated;

create or replace function public.get_my_invite_count()
returns integer language sql stable security definer set search_path=public
as $$ select count(*)::integer from public.yalda_invite_claims where inviter_id=auth.uid(); $$;

create or replace function public.claim_yalda_invite(p_inviter_id uuid,p_visitor_key uuid)
returns text language plpgsql security definer set search_path=public
as $$
declare v_count integer; v_user uuid:=auth.uid();
begin
 if p_inviter_id is null or p_visitor_key is null then return 'invalid'; end if;
 if v_user is not null and v_user=p_inviter_id then return 'self'; end if;
 perform 1 from public.profiles where id=p_inviter_id for update;
 if not found then return 'invalid'; end if;
 if exists(select 1 from public.yalda_invite_claims where inviter_id=p_inviter_id and visitor_key=p_visitor_key) then return 'duplicate'; end if;
 select count(*)::integer into v_count from public.yalda_invite_claims where inviter_id=p_inviter_id;
 if v_count>=3 then return 'full'; end if;
 insert into public.yalda_invite_claims(inviter_id,visitor_key) values(p_inviter_id,p_visitor_key)
 on conflict(inviter_id,visitor_key) do nothing;
 select count(*)::integer into v_count from public.yalda_invite_claims where inviter_id=p_inviter_id;
 if v_count>=3 then
   insert into public.mission_completions(user_id,mission_code) values(p_inviter_id,'yalda_invite_3')
   on conflict(user_id,mission_code) do nothing;
 end if;
 return 'ok';
end;
$$;
grant execute on function public.get_my_invite_count() to authenticated;
grant execute on function public.claim_yalda_invite(uuid,uuid) to anon,authenticated;

-- بعد از ثبت‌نام مالک با شماره موبایل، شماره را جایگزین کن و این بلوک را از حالت توضیح خارج کن:
-- DO $$
-- DECLARE v_owner uuid;
-- BEGIN
--   SELECT id INTO v_owner FROM auth.users WHERE phone='+989121234567' LIMIT 1;
--   IF v_owner IS NULL THEN RAISE EXCEPTION 'شماره مالک پیدا نشد؛ ابتدا در سایت ثبت‌نام کن.'; END IF;
--   DELETE FROM public.festival_admins;
--   INSERT INTO public.festival_admins(user_id,role) VALUES(v_owner,'owner');
-- END $$;
