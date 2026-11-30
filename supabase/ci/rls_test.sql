-- Tests des règles de confidentialité, exécutés par GitHub Actions (psql, ON_ERROR_STOP).
-- Chaque vérification qui échoue arrête le script avec un message clair.

\set QUIET on

-- --- Outils de test (créés en superutilisateur) ---
create or replace function public.t_assert(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'ÉCHEC : %', label; end if;
  raise notice 'ok : %', label;
end $$;

create or replace function public.t_expect_error(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok : % (refusé : %)', label, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : % (aurait dû être refusé)', label;
end $$;

create or replace function public.t_as(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false);
$$;

grant execute on function public.t_assert(boolean, text), public.t_expect_error(text, text), public.t_as(uuid)
  to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'camille@test.fr'),
  ('00000000-0000-0000-0000-00000000000b', 'lucas@test.fr'),
  ('00000000-0000-0000-0000-00000000000c', 'ines@test.fr'),
  ('00000000-0000-0000-0000-00000000000d', 'inconnu@test.fr');

\set A '00000000-0000-0000-0000-00000000000a'
\set B '00000000-0000-0000-0000-00000000000b'
\set C '00000000-0000-0000-0000-00000000000c'
\set D '00000000-0000-0000-0000-00000000000d'

set role authenticated;

-- 1. Camille crée la wishlist et invite Lucas et Inès.
select public.t_as(:'A');
select (r->>'group_id') as gid, (r->>'member_id') as m_a from (select public.create_group('Noël test', 30, 60, 'Camille') r) x \gset
select public.add_member(:'gid', 'Lucas', '') as m_b \gset
select public.add_member(:'gid', 'Inès', '') as m_c \gset
select public.issue_invite(:'m_b') as key_b \gset
select public.issue_invite(:'m_c') as key_c \gset
select public.t_assert(:'key_b' ~ '^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$', 'la clé a le bon format');

-- 2. Les clés.
select public.t_as(:'D');
select public.t_assert((public.peek_invite(:'key_b')->>'name') = 'Lucas', 'une clé valide affiche le prénom');
select public.t_assert(public.peek_invite('AAAA-BBBB-CCCC') is null, 'une clé inventée est refusée');
select public.t_as(:'B');
select public.redeem_invite(lower(:'key_b'));
select public.t_expect_error(format('select public.redeem_invite(%L)', :'key_b'), 'une clé ne sert qu''une fois');
select public.t_as(:'C');
select public.redeem_invite(:'key_c');

-- 3. Des souhaits, une réservation, une participation refusée, une idée cachée, un message.
select public.t_as(:'A');
insert into public.wishes (group_id, owner_id, title) values (:'gid', :'m_a', 'Plaid') returning id as w_a \gset
select public.t_as(:'B');
insert into public.wishes (group_id, owner_id, title) values (:'gid', :'m_b', 'Casque') returning id as w_b \gset
insert into public.pledges (group_id, wish_id, member_id, kind, amount) values (:'gid', :'w_a', :'m_b', 'full', 45);
select public.t_expect_error(
  format('insert into public.pledges (group_id, wish_id, member_id, kind) values (%L, %L, %L, %L)', :'gid', :'w_b', :'m_b', 'full'),
  'on ne peut pas réserver son propre souhait');
select public.t_as(:'C');
select public.t_expect_error(
  format('insert into public.pledges (group_id, wish_id, member_id, kind, amount) values (%L, %L, %L, %L, 10)', :'gid', :'w_a', :'m_c', 'part'),
  'pas de participation sur un cadeau déjà réservé');
select public.t_expect_error(
  format('insert into public.pledges (group_id, wish_id, member_id, kind) values (%L, %L, %L, %L)', :'gid', :'w_a', :'m_b', 'part'),
  'on ne peut pas réserver au nom de quelqu''un d''autre');
insert into public.wishes (group_id, owner_id, added_by, title) values (:'gid', :'m_a', :'m_c', 'Idée secrète') returning id as w_idea \gset
insert into public.comments (group_id, wish_id, member_id, text) values (:'gid', :'w_a', :'m_c', 'Bon plan !');

-- 4. LA SURPRISE : Camille ne voit rien de tout ça.
select public.t_as(:'A');
select public.t_assert((select count(*) from public.wishes where id = :'w_a') = 1, 'Camille voit son souhait');
select public.t_assert((select count(*) from public.pledges) = 0, 'Camille ne voit pas les réservations sur sa liste');
select public.t_assert((select count(*) from public.comments) = 0, 'Camille ne voit pas les messages sur sa liste');
select public.t_assert((select count(*) from public.wishes where id = :'w_idea') = 0, 'Camille ne voit pas les idées cachées');

-- 5. Les autres, si.
select public.t_as(:'C');
select public.t_assert((select count(*) from public.pledges where wish_id = :'w_a') = 1, 'Inès voit la réservation de Lucas');
select public.t_assert((select count(*) from public.comments where wish_id = :'w_a') = 1, 'Inès voit le message');
select public.t_as(:'B');
select public.t_assert((select count(*) from public.wishes where id = :'w_idea') = 1, 'Lucas voit l''idée pour Camille');
update public.pledges set bought = true where wish_id = :'w_a' and member_id = :'m_b';
select public.t_assert((select bought from public.pledges where wish_id = :'w_a'), 'Lucas peut marquer comme acheté');

-- 6. Personne ne modifie la liste d'un autre.
update public.wishes set title = 'Piraté' where id = :'w_a';
select public.t_as(:'A');
select public.t_assert((select title from public.wishes where id = :'w_a') = 'Plaid', 'Lucas ne peut pas modifier le souhait de Camille');

-- 7. Les personnes extérieures ne voient rien.
select public.t_as(:'D');
select public.t_assert((select count(*) from public.wishes) = 0, 'une personne extérieure ne voit aucun souhait');
select public.t_assert((select count(*) from public.members) = 0, 'une personne extérieure ne voit aucun participant');
select public.t_assert((select count(*) from public.groups) = 0, 'une personne extérieure ne voit aucun groupe');

-- 8. Seule l'organisatrice gère les invitations.
select public.t_as(:'B');
select public.t_expect_error(format('select public.issue_invite(%L)', :'m_c'), 'Lucas ne peut pas générer de clé');
select public.t_expect_error(format('select public.remove_member(%L)', :'m_c'), 'Lucas ne peut retirer personne');
select public.t_expect_error('select count(*) from public.invites', 'la table des clés est inaccessible');

-- 9. Réinitialiser l'accès retire bien l'ancien accès.
select public.t_as(:'A');
select public.issue_invite(:'m_b') as key_b2 \gset
select public.t_as(:'B');
select public.t_assert((select count(*) from public.wishes) = 0, 'après réinitialisation, Lucas n''a plus accès');
select public.redeem_invite(:'key_b2');
select public.t_assert((select count(*) from public.wishes where id = :'w_b') = 1, 'avec la nouvelle clé, Lucas retrouve sa liste');

-- 10. Nouveautés et classement.
select public.mark_seen(:'gid', :'m_a');
select public.t_assert((select (seen ? :'m_a') from public.members where id = :'m_b'), 'mark_seen enregistre la visite');
insert into public.wishes (group_id, owner_id, title) values (:'gid', :'m_b', 'Livre') returning id as w_b2 \gset
select public.reorder_wishes(array[:'w_b2', :'w_b']::uuid[]);
select public.t_assert((select sort_order from public.wishes where id = :'w_b2') = 1, 'le glisser-déposer enregistre le nouvel ordre');
select public.t_assert((select updated_at is null from public.wishes where id = :'w_b'), 'un reclassement ne compte pas comme une modification');

reset role;
\echo 'Tous les tests de confidentialité sont passés.'
