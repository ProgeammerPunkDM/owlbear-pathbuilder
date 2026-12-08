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
