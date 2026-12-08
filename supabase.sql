-- Таблицы для расширения «Pathfinder 2e — Pathbuilder» (Owlbear Rodeo).
-- Supabase → SQL Editor → вставьте весь файл → Run.

create table if not exists characters (
  campaign   text not null,
  id         text not null,
  name       text,
  rec        jsonb,          -- запись персонажа: владелец, сводка, прогресс, свободный архетип
  build      jsonb,          -- полный экспорт Pathbuilder
  build_v    bigint,
  updated_at timestamptz default now(),
  primary key (campaign, id)
);

create table if not exists versions (
  campaign   text not null,
  char_id    text not null,
  v          bigint not null,
  by_name    text,
  build      jsonb,
  created_at timestamptz default now(),
  primary key (campaign, char_id, v)
);

create table if not exists events (
  id       text primary key,
  campaign text not null,
  char_id  text not null,
  t        bigint not null,
  kind     text,             -- build | state | roll
  by_name  text,
  session  text,
  text     text,
  data     jsonb
);
create index if not exists events_char_t on events (campaign, char_id, t desc);

-- Доступ для расширения: читать, добавлять и изменять. Удалять через расширение нельзя.
alter table characters enable row level security;
alter table versions   enable row level security;
alter table events     enable row level security;

drop policy if exists "ext read"   on characters;
drop policy if exists "ext insert" on characters;
drop policy if exists "ext update" on characters;
create policy "ext read"   on characters for select to anon using (true);
create policy "ext insert" on characters for insert to anon with check (true);
create policy "ext update" on characters for update to anon using (true) with check (true);

drop policy if exists "ext read"   on versions;
drop policy if exists "ext insert" on versions;
drop policy if exists "ext update" on versions;
create policy "ext read"   on versions for select to anon using (true);
create policy "ext insert" on versions for insert to anon with check (true);
create policy "ext update" on versions for update to anon using (true) with check (true);

drop policy if exists "ext read"   on events;
drop policy if exists "ext insert" on events;
create policy "ext read"   on events for select to anon using (true);
create policy "ext insert" on events for insert to anon with check (true);

grant usage on schema public to anon;
grant select, insert, update on characters, versions to anon;
grant select, insert on events to anon;

-- ============================================================================
-- Удаление данных (с версии 1.4): только ГМ, по паролю.
-- Пароль хранится в закрытой таблице, игроки прочитать его не могут.
-- Задаётся из расширения (вкладка ⚙). Забыли пароль — выполните: delete from pf2_admin;
-- ============================================================================

create table if not exists pf2_admin (
  id       int primary key default 1 check (id = 1),
  password text not null
);
alter table pf2_admin enable row level security;
revoke all on pf2_admin from anon, authenticated;

create or replace function pf2_admin_status() returns boolean
language sql security definer set search_path = public as $$
  select exists (select 1 from pf2_admin)
$$;

create or replace function pf2_check(admin_password text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pf2_admin where password = admin_password) then
    raise exception 'Неверный пароль ГМ';
  end if;
end $$;

create or replace function pf2_verify(admin_password text) returns boolean
language sql security definer set search_path = public as $$
  select exists (select 1 from pf2_admin where password = admin_password)
$$;

create or replace function pf2_set_admin_password(new_password text, old_password text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(coalesce(new_password, '')) < 4 then
    raise exception 'Пароль слишком короткий (минимум 4 символа)';
  end if;
  if exists (select 1 from pf2_admin) then
    perform pf2_check(old_password);
    update pf2_admin set password = new_password where id = 1;
  else
    insert into pf2_admin (id, password) values (1, new_password);
  end if;
end $$;

create or replace function pf2_delete_character(admin_password text, p_campaign text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pf2_check(admin_password);
  delete from events     where campaign = p_campaign and char_id = p_id;
  delete from versions   where campaign = p_campaign and char_id = p_id;
  delete from characters where campaign = p_campaign and id = p_id;
end $$;

create or replace function pf2_clear_history(
  admin_password text, p_campaign text,
  p_char_id text default null, p_session text default null, p_kind text default null
) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform pf2_check(admin_password);
  delete from events
   where campaign = p_campaign
     and (p_char_id is null or char_id = p_char_id)
     and (p_session is null or session = p_session)
     and (p_kind    is null or kind    = p_kind);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function pf2_check(text) from public, anon, authenticated;
grant execute on function pf2_admin_status() to anon;
grant execute on function pf2_verify(text) to anon;
grant execute on function pf2_set_admin_password(text, text) to anon;
grant execute on function pf2_delete_character(text, text, text) to anon;
grant execute on function pf2_clear_history(text, text, text, text, text) to anon;
