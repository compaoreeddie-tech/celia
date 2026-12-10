-- CELIA : schéma Supabase (à exécuter une fois dans SQL Editor)

-- 1. Profils des utilisateurs
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- Le premier compte créé devient administrateur
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email, is_admin)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
          new.email,
          not exists (select 1 from public.profiles where is_admin));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Documents de l'application (paramètres, expressions, services, personnes)
create table if not exists public.docs (
  coll text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (coll, id)
);
alter table public.docs enable row level security;
alter table public.docs replica identity full;

-- Administrateur : compte admin du profil, ou rôle admin attribué dans les paramètres
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
      or coalesce((select (data->'users'->(auth.uid()::text)->'roles') ? 'admin'
                   from public.docs where coll='config' and id='settings'), false);
$$;

-- Accès API (au cas où l'accès automatique est désactivé sur le projet)
grant usage on schema public to anon, authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.docs to authenticated;

-- 3. Règles d'accès
drop policy if exists "profils lisibles" on public.profiles;
create policy "profils lisibles" on public.profiles for select to authenticated using (true);
drop policy if exists "profil modifiable par soi" on public.profiles;
create policy "profil modifiable par soi" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and is_admin = (select p.is_admin from public.profiles p where p.id = auth.uid()));

drop policy if exists "docs lisibles" on public.docs;
create policy "docs lisibles" on public.docs for select to authenticated using (true);

drop policy if exists "docs ajout" on public.docs;
create policy "docs ajout" on public.docs for insert to authenticated
  with check (
    (coll = 'config' and id = 'settings' and public.is_admin())
    or (coll = 'people' and id = auth.uid()::text)
    or coll in ('expressions','services')
  );

drop policy if exists "docs modification" on public.docs;
create policy "docs modification" on public.docs for update to authenticated
  using (
    (coll = 'config' and id = 'settings' and public.is_admin())
    or (coll = 'people' and id = auth.uid()::text)
    or coll in ('expressions','services')
  );

drop policy if exists "docs suppression" on public.docs;
create policy "docs suppression" on public.docs for delete to authenticated
  using (public.is_admin() and coll in ('expressions','services'));

-- 4. Compteurs sans doublon (numéros EB et codes équipement)
create table if not exists public.counters (key text primary key, value bigint not null default 0);
alter table public.counters enable row level security;
create or replace function public.bump_counter(k text, n int) returns bigint
language plpgsql security definer set search_path = public as $$
declare start bigint;
begin
  if auth.uid() is null then raise exception 'non connecté'; end if;
  insert into public.counters(key, value) values (k, n)
    on conflict (key) do update set value = public.counters.value + n
    returning value - n into start;
  return start;
end $$;
create or replace function public.reset_counters() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'réservé à l''administrateur'; end if;
  delete from public.counters where true;
end $$;
grant execute on function public.bump_counter(text,int), public.reset_counters() to authenticated;
-- Lecture des compteurs pour la sauvegarde (administrateur seulement)
create or replace function public.lire_compteurs() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return coalesce((select jsonb_object_agg(key, value) from public.counters), '{}'::jsonb);
end $$;
revoke execute on function public.lire_compteurs() from public, anon;
grant execute on function public.lire_compteurs() to authenticated;

-- 5. Temps réel
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- 6. Stockage des PDF (privé)
insert into storage.buckets (id, name, public) values ('pdfs','pdfs', false)
  on conflict (id) do nothing;
drop policy if exists "pdf lecture" on storage.objects;
create policy "pdf lecture" on storage.objects for select to authenticated using (bucket_id = 'pdfs');
drop policy if exists "pdf envoi" on storage.objects;
create policy "pdf envoi" on storage.objects for insert to authenticated with check (bucket_id = 'pdfs');
