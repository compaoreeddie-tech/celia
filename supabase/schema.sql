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
-- 7. Codes équipement uniques et rapport public de l'étiquette (QR)
create unique index if not exists docs_code_equipement_unique on public.docs ((data->>'code'))
  where coll = 'expressions' and coalesce(data->>'code', '') <> '';

create or replace function public.rapport_equipement(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'num', d.data->>'num', 'designation', d.data->>'designation', 'code', d.data->>'code',
    'serviceId', d.data->>'serviceId', 'destServiceId', d.data->>'destServiceId', 'lieu', d.data->>'lieu',
    'dateReception', d.data->>'dateReception', 'dafSignedAt', d.data->>'dafSignedAt',
    'acquiredAt', d.data->>'acquiredAt', 'statut', d.data->>'statut',
    'history', (select coalesce(jsonb_agg(jsonb_build_object('step', h->'step', 'at', h->'at', 'kind', h->'kind')), '[]'::jsonb)
                from jsonb_array_elements(case when jsonb_typeof(d.data->'history') = 'array' then d.data->'history' else '[]'::jsonb end) h),
    'services', (select coalesce(jsonb_object_agg(x.id, x.name), '{}'::jsonb) from (
                   select s->>'id' id, s->>'name' name
                   from public.docs c, jsonb_array_elements(case when jsonb_typeof(c.data->'services') = 'array' then c.data->'services' else '[]'::jsonb end) s
                   where c.coll = 'config' and c.id = 'settings'
                   union all
                   select v.id, v.data->>'name' from public.docs v where v.coll = 'services'
                 ) x where x.id is not null and x.name is not null),
    'org', (select c.data->'label'->>'org' from public.docs c where c.coll = 'config' and c.id = 'settings'))
  from public.docs d
  where d.coll = 'expressions' and d.id = p_id and coalesce(d.data->>'code', '') <> '';
$$;
revoke execute on function public.rapport_equipement(text) from public;
grant execute on function public.rapport_equipement(text) to anon, authenticated;

-- 8. QR public : fiche courte pour les visiteurs non connectés (pas d'historique, ni n°, ni dates internes)
create or replace function public.rapport_equipement(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'designation', d.data->>'designation', 'code', d.data->>'code',
    'serviceId', d.data->>'serviceId', 'destServiceId', d.data->>'destServiceId', 'lieu', d.data->>'lieu',
    'acquiredAt', d.data->>'acquiredAt', 'statut', d.data->>'statut',
    'history', case when auth.uid() is null then '[]'::jsonb else
       (select coalesce(jsonb_agg(jsonb_build_object('step', h->'step', 'at', h->'at', 'kind', h->'kind')), '[]'::jsonb)
        from jsonb_array_elements(case when jsonb_typeof(d.data->'history') = 'array' then d.data->'history' else '[]'::jsonb end) h) end,
    'num', case when auth.uid() is null then null else d.data->>'num' end,
    'dateReception', case when auth.uid() is null then null else d.data->>'dateReception' end,
    'dafSignedAt', case when auth.uid() is null then null else d.data->>'dafSignedAt' end,
    'services', (select coalesce(jsonb_object_agg(x.id, x.name), '{}'::jsonb) from (
                   select s->>'id' id, s->>'name' name
                   from public.docs c, jsonb_array_elements(case when jsonb_typeof(c.data->'services') = 'array' then c.data->'services' else '[]'::jsonb end) s
                   where c.coll = 'config' and c.id = 'settings'
                   union all
                   select v.id, v.data->>'name' from public.docs v where v.coll = 'services'
                 ) x where x.id is not null and x.name is not null),
    'org', (select c.data->'label'->>'org' from public.docs c where c.coll = 'config' and c.id = 'settings'))
  from public.docs d
  where d.coll = 'expressions' and d.id = p_id and coalesce(d.data->>'code', '') <> '';
$$;
revoke execute on function public.rapport_equipement(text) from public;
grant execute on function public.rapport_equipement(text) to anon, authenticated;

-- 9. Lecture et écriture des expressions selon le rôle (testé en simulation avant application)
-- Lecture des expressions limitée par rôle
create or replace function public.my_roles() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select data->'users'->(auth.uid()::text)->'roles' from public.docs where coll='config' and id='settings'), '[]'::jsonb);
$$;
create or replace function public.my_service() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select data->'users'->(auth.uid()::text)->>'serviceId' from public.docs where coll='config' and id='settings'), '');
$$;
revoke execute on function public.my_roles(), public.my_service() from public, anon;
grant execute on function public.my_roles(), public.my_service() to authenticated;

drop policy if exists "docs lisibles" on public.docs;
create policy "docs lisibles" on public.docs for select to authenticated using (
  coll <> 'expressions'
  or public.is_admin()
  or public.my_roles() ?| array['gestion','compta','daf','technique']
  or updated_by = auth.uid()
  or (public.my_roles() ? 'demandeur' and public.my_service() <> '' and data->>'serviceId' = public.my_service())
);

drop policy if exists "docs ajout" on public.docs;
create policy "docs ajout" on public.docs for insert to authenticated with check (
  (coll = 'config' and id = 'settings' and public.is_admin())
  or (coll = 'people' and id = auth.uid()::text)
  or coll = 'services'
  or (coll = 'expressions' and (public.is_admin() or jsonb_array_length(public.my_roles()) > 0))
);

drop policy if exists "docs modification" on public.docs;
create policy "docs modification" on public.docs for update to authenticated using (
  (coll = 'config' and id = 'settings' and public.is_admin())
  or (coll = 'people' and id = auth.uid()::text)
  or coll = 'services'
  or (coll = 'expressions' and (public.is_admin() or jsonb_array_length(public.my_roles()) > 0))
);

-- Retour arrière (ne pas exécuter sauf besoin) :
-- drop policy if exists "docs lisibles" on public.docs;
-- create policy "docs lisibles" on public.docs for select to authenticated using (true);
-- drop policy if exists "docs ajout" on public.docs;
-- create policy "docs ajout" on public.docs for insert to authenticated with check (
--   (coll = 'config' and id = 'settings' and public.is_admin()) or (coll = 'people' and id = auth.uid()::text) or coll in ('expressions','services'));
-- drop policy if exists "docs modification" on public.docs;
-- create policy "docs modification" on public.docs for update to authenticated using (
--   (coll = 'config' and id = 'settings' and public.is_admin()) or (coll = 'people' and id = auth.uid()::text) or coll in ('expressions','services'));
