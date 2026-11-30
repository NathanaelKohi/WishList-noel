-- =====================================================================
-- Wishlist de Noël : schéma Supabase (Postgres)
-- À exécuter une fois dans Supabase > SQL Editor (le script peut être relancé sans risque).
--
-- Principes :
--   * plusieurs groupes (« wishlists ») indépendants, chacun avec son organisateur ;
--   * les mots de passe sont gérés par Supabase Auth, jamais par ces tables ;
--   * les clés d'invitation ne sont stockées que sous forme d'empreinte (SHA-256) ;
--   * la confidentialité est appliquée PAR LA BASE (Row Level Security) :
--     une personne ne reçoit jamais les réservations, participations, messages
--     ni idées qui concernent sa propre liste.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 60),
  budget_min  numeric check (budget_min >= 0),
  budget_max  numeric check (budget_max >= 0),
  setup_done  boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups (id) on delete cascade,
  user_id      uuid references auth.users (id) on delete set null,   -- null = invitation pas encore utilisée
  name         text not null check (char_length(name) between 1 and 30),
  email        text not null default '',
  is_admin     boolean not null default false,
  activated_at timestamptz,
  seen         jsonb not null default '{}'::jsonb,                  -- { "<member id>": <date en ms> }
  created_at   timestamptz not null default now(),
  unique (group_id, user_id)
);
create index if not exists members_user_idx on public.members (user_id);

-- Clés d'invitation : aucune règle d'accès, seules les fonctions ci-dessous peuvent les lire.
create table if not exists public.invites (
  member_id  uuid primary key references public.members (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  key_hash   text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.wishes (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups (id) on delete cascade,
  owner_id    uuid not null references public.members (id) on delete cascade,
  added_by    uuid references public.members (id) on delete cascade,  -- null = souhait de la personne ; sinon idée cachée
  title       text not null check (char_length(title) between 1 and 120),
  url         text not null default '',
  price       numeric check (price >= 0),
  image       text not null default '' check (char_length(image) <= 400000),
  note        text not null default '' check (char_length(note) <= 500),
  priority    smallint not null default 2 check (priority between 1 and 3),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz
);
create index if not exists wishes_group_idx on public.wishes (group_id);

create table if not exists public.pledges (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  wish_id    uuid not null references public.wishes (id) on delete cascade,
  member_id  uuid not null references public.members (id) on delete cascade,
  kind       text not null check (kind in ('full', 'part')),
  amount     numeric check (amount >= 0),
  bought     boolean not null default false,
  created_at timestamptz not null default now(),
  unique (wish_id, member_id)
);
create index if not exists pledges_group_idx on public.pledges (group_id);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  wish_id    uuid not null references public.wishes (id) on delete cascade,
  member_id  uuid not null references public.members (id) on delete cascade,
  text       text not null check (char_length(text) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists comments_group_idx on public.comments (group_id);

-- ---------------------------------------------------------------------
-- Fonctions d'aide (security definer : elles contournent la RLS pour éviter les boucles)
-- ---------------------------------------------------------------------
create or replace function public.my_member_id(gid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.members where group_id = gid and user_id = auth.uid() limit 1
$$;

create or replace function public.is_group_admin(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where group_id = gid and user_id = auth.uid() and is_admin)
$$;

create or replace function public.wish_owner(wid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select owner_id from public.wishes where id = wid
$$;

create or replace function public.normalize_key(k text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(k, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

create or replace function public.hash_key(k text)
returns text language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest('invite:' || public.normalize_key(k), 'sha256'), 'hex')
$$;

-- 12 caractères aléatoires (générateur cryptographique), sans 0/O ni 1/I/L : « K7QM-4XRT-9BWD »
create or replace function public.new_invite_key()
returns text language plpgsql volatile set search_path = public, extensions as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(12);
  k text := '';
begin
  for i in 0..11 loop
    k := k || substr(alphabet, (get_byte(b, i) % 31) + 1, 1);
  end loop;
  return substr(k, 1, 4) || '-' || substr(k, 5, 4) || '-' || substr(k, 9, 4);
end $$;

-- ---------------------------------------------------------------------
-- Déclencheurs : cohérence des données
-- ---------------------------------------------------------------------
create or replace function public.wishes_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.owner_id <> old.owner_id or new.added_by is distinct from old.added_by) then
    raise exception 'Le propriétaire d''un souhait ne peut pas changer';
  end if;
  select group_id into new.group_id from public.members where id = new.owner_id;
  if new.added_by is not null and not exists (
    select 1 from public.members where id = new.added_by and group_id = new.group_id) then
    raise exception 'Participant inconnu dans ce groupe';
  end if;
  if tg_op = 'INSERT' then
    select coalesce(max(sort_order), 0) + 1 into new.sort_order
      from public.wishes where owner_id = new.owner_id and added_by is not distinct from new.added_by;
    new.created_at := now();
    new.updated_at := null;
  elsif (new.title, new.url, new.price, new.image, new.note, new.priority)
        is distinct from (old.title, old.url, old.price, old.image, old.note, old.priority) then
    new.updated_at := now();   -- un simple reclassement ne compte pas comme « modifié »
  end if;
  return new;
end $$;
drop trigger if exists wishes_before_write on public.wishes;
create trigger wishes_before_write before insert or update on public.wishes
  for each row execute function public.wishes_before_write();

-- Une seule personne peut « s'en occuper » ; pas de participation si c'est déjà réservé (et inversement).
create or replace function public.pledges_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare w record;
begin
  select id, group_id, owner_id into w from public.wishes where id = new.wish_id for update;
  if w.id is null then raise exception 'Souhait introuvable'; end if;
  new.group_id := w.group_id;
  if new.member_id = w.owner_id then raise exception 'On ne peut pas réserver son propre souhait'; end if;
  if exists (select 1 from public.pledges p where p.wish_id = new.wish_id and p.member_id <> new.member_id
             and (new.kind = 'full' or p.kind = 'full')) then
    raise exception 'deja_reserve';
  end if;
  return new;
end $$;
drop trigger if exists pledges_before_write on public.pledges;
create trigger pledges_before_write before insert or update on public.pledges
  for each row execute function public.pledges_before_write();

create or replace function public.comments_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select group_id into new.group_id from public.wishes where id = new.wish_id;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists comments_before_insert on public.comments;
create trigger comments_before_insert before insert on public.comments
  for each row execute function public.comments_before_insert();

-- ---------------------------------------------------------------------
-- Règles d'accès (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.groups   enable row level security;
alter table public.members  enable row level security;
alter table public.invites  enable row level security;
alter table public.wishes   enable row level security;
alter table public.pledges  enable row level security;
alter table public.comments enable row level security;

-- Groupes : visibles par leurs membres, modifiables par l'organisateur.
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to authenticated
  using (public.my_member_id(id) is not null);
drop policy if exists groups_update on public.groups;
create policy groups_update on public.groups for update to authenticated
  using (public.is_group_admin(id)) with check (public.is_group_admin(id));

-- Membres : visibles par les membres du même groupe. Les modifications passent par les fonctions.
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated
  using (public.my_member_id(group_id) is not null);

-- Souhaits : tout le groupe les voit, SAUF les idées que les autres ont ajoutées sur ma liste.
drop policy if exists wishes_select on public.wishes;
create policy wishes_select on public.wishes for select to authenticated
  using (public.my_member_id(group_id) is not null
         and not (owner_id = public.my_member_id(group_id) and added_by is not null));
drop policy if exists wishes_insert on public.wishes;
create policy wishes_insert on public.wishes for insert to authenticated
  with check (
    (owner_id = public.my_member_id(group_id) and added_by is null)
    or (added_by = public.my_member_id(group_id) and owner_id <> added_by));
drop policy if exists wishes_update on public.wishes;
create policy wishes_update on public.wishes for update to authenticated
  using ((owner_id = public.my_member_id(group_id) and added_by is null) or added_by = public.my_member_id(group_id))
  with check ((owner_id = public.my_member_id(group_id) and added_by is null) or added_by = public.my_member_id(group_id));
drop policy if exists wishes_delete on public.wishes;
create policy wishes_delete on public.wishes for delete to authenticated
  using ((owner_id = public.my_member_id(group_id) and added_by is null) or added_by = public.my_member_id(group_id));

-- Réservations : jamais visibles par la personne qui reçoit le cadeau.
drop policy if exists pledges_select on public.pledges;
create policy pledges_select on public.pledges for select to authenticated
  using (public.my_member_id(group_id) is not null
         and public.wish_owner(wish_id) <> public.my_member_id(group_id));
drop policy if exists pledges_insert on public.pledges;
create policy pledges_insert on public.pledges for insert to authenticated
  with check (member_id = public.my_member_id(group_id) and public.wish_owner(wish_id) <> member_id);
drop policy if exists pledges_update on public.pledges;
create policy pledges_update on public.pledges for update to authenticated
  using (member_id = public.my_member_id(group_id))
  with check (member_id = public.my_member_id(group_id) and public.wish_owner(wish_id) <> member_id);
drop policy if exists pledges_delete on public.pledges;
create policy pledges_delete on public.pledges for delete to authenticated
  using (member_id = public.my_member_id(group_id));

-- Messages secrets : idem.
drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (public.my_member_id(group_id) is not null
         and public.wish_owner(wish_id) <> public.my_member_id(group_id));
drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments for insert to authenticated
  with check (member_id = public.my_member_id(group_id) and public.wish_owner(wish_id) <> member_id);
drop policy if exists comments_delete on public.comments;
create policy comments_delete on public.comments for delete to authenticated
  using (member_id = public.my_member_id(group_id));

-- Droits de base : rien pour les visiteurs anonymes, sauf la vérification d'une clé.
revoke all on public.groups, public.members, public.invites, public.wishes, public.pledges, public.comments from anon;
revoke all on public.invites from authenticated;
grant select, update on public.groups to authenticated;
grant select on public.members to authenticated;
grant select, insert, update, delete on public.wishes, public.pledges, public.comments to authenticated;

-- ---------------------------------------------------------------------
-- Fonctions appelées par le site
-- ---------------------------------------------------------------------

-- Crée une wishlist ; la personne connectée en devient l'organisatrice.
create or replace function public.create_group(p_title text, p_budget_min numeric, p_budget_max numeric, p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare g uuid; m uuid; mail text;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select email into mail from auth.users where id = auth.uid();
  insert into public.groups (title, budget_min, budget_max) values (trim(p_title), p_budget_min, p_budget_max) returning id into g;
  insert into public.members (group_id, user_id, name, email, is_admin, activated_at)
    values (g, auth.uid(), trim(p_name), coalesce(mail, ''), true, now()) returning id into m;
  return json_build_object('group_id', g, 'member_id', m);
end $$;

-- L'organisateur ajoute une personne (sans compte pour l'instant).
create or replace function public.add_member(p_group uuid, p_name text, p_email text)
returns uuid language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  if not public.is_group_admin(p_group) then raise exception 'Réservé à l''organisateur'; end if;
  insert into public.members (group_id, name, email) values (p_group, trim(p_name), lower(trim(coalesce(p_email, ''))))
    returning id into m;
  return m;
end $$;

-- Nouvelle clé d'invitation. La clé en clair n'est renvoyée qu'une fois.
-- Si la personne avait déjà un accès, il est retiré : elle devra utiliser la nouvelle clé.
create or replace function public.issue_invite(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare g uuid; k text;
begin
  select group_id into g from public.members where id = p_member;
  if g is null or not public.is_group_admin(g) then raise exception 'Réservé à l''organisateur'; end if;
  if p_member = public.my_member_id(g) then raise exception 'Impossible pour soi-même'; end if;
  k := public.new_invite_key();
  update public.members set user_id = null, activated_at = null where id = p_member;
  insert into public.invites (member_id, group_id, key_hash) values (p_member, g, public.hash_key(k))
    on conflict (member_id) do update set key_hash = excluded.key_hash, created_at = now();
  return k;
end $$;

-- Vérifie une clé sans la consommer (accessible sans être connecté).
create or replace function public.peek_invite(p_key text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('name', m.name, 'email', m.email, 'group_title', g.title,
           'admin_name', (select a.name from public.members a where a.group_id = g.id and a.is_admin limit 1))
  from public.invites i
  join public.members m on m.id = i.member_id
  join public.groups g on g.id = i.group_id
  where length(public.normalize_key(p_key)) >= 8 and i.key_hash = public.hash_key(p_key)
$$;

-- Utilise la clé : relie le compte connecté à la place réservée par l'organisateur.
create or replace function public.redeem_invite(p_key text)
returns json language plpgsql security definer set search_path = public as $$
declare i record; mail text;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select * into i from public.invites where key_hash = public.hash_key(p_key) for update;
  if i.member_id is null then raise exception 'cle_invalide'; end if;
  if exists (select 1 from public.members where group_id = i.group_id and user_id = auth.uid()) then
    raise exception 'deja_membre';
  end if;
  select email into mail from auth.users where id = auth.uid();
  update public.members set user_id = auth.uid(), email = coalesce(mail, email), activated_at = now()
    where id = i.member_id;
  delete from public.invites where member_id = i.member_id;
  return json_build_object('group_id', i.group_id, 'member_id', i.member_id);
end $$;

create or replace function public.remove_member(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  select group_id into g from public.members where id = p_member;
  if g is null or not public.is_group_admin(g) then raise exception 'Réservé à l''organisateur'; end if;
  if p_member = public.my_member_id(g) then raise exception 'Impossible pour soi-même'; end if;
  delete from public.members where id = p_member;
end $$;

-- Mémorise la date à laquelle j'ai vu la liste de quelqu'un (badges « nouveau »).
create or replace function public.mark_seen(p_group uuid, p_owner uuid)
returns void language sql security definer set search_path = public as $$
  update public.members
     set seen = seen || jsonb_build_object(p_owner::text, (extract(epoch from now()) * 1000)::bigint)
   where group_id = p_group and user_id = auth.uid()
$$;

-- Nouveau classement de MES souhaits (glisser-déposer).
create or replace function public.reorder_wishes(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.wishes w set sort_order = x.pos
    from unnest(p_ids) with ordinality as x(id, pos)
   where w.id = x.id and w.added_by is null
     and w.owner_id = public.my_member_id(w.group_id);
end $$;

-- Les wishlists dont je fais partie.
create or replace function public.my_groups()
returns table (group_id uuid, member_id uuid, title text, is_admin boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g.id, m.id, g.title, m.is_admin, g.created_at
    from public.members m join public.groups g on g.id = m.group_id
   where m.user_id = auth.uid()
   order by g.created_at desc
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.peek_invite(text) to anon, authenticated;
grant execute on function
  public.create_group(text, numeric, numeric, text), public.add_member(uuid, text, text),
  public.issue_invite(uuid), public.redeem_invite(text), public.remove_member(uuid),
  public.mark_seen(uuid, uuid), public.reorder_wishes(uuid[]), public.my_groups(),
  public.my_member_id(uuid), public.is_group_admin(uuid), public.wish_owner(uuid)
  to authenticated;

-- ---------------------------------------------------------------------
-- Temps réel : le site se met à jour quand quelqu'un d'autre modifie quelque chose.
-- (Les règles d'accès ci-dessus s'appliquent aussi aux notifications.)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['groups', 'members', 'wishes', 'pledges', 'comments'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
