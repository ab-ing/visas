-- Tests de supabase/schema.sql : saisie fusionnée (visas_suivi_maj), signature, journal, droits.
-- Chaque vérification lève une exception en cas d'écart : psql -v ON_ERROR_STOP=1 s'arrête.
\set QUIET on
create or replace function pg_temp.verifie(ok boolean, msg text) returns void language plpgsql as
  $$ begin if not coalesce(ok, false) then raise exception 'ÉCHEC : %', msg; end if; raise notice 'OK  %', msg; end $$;
delete from public.visas_suivi where projet = 'essai';

-- Anne coche le plan et écrit un commentaire
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"anne@exemple.ch"}', true);
select 1 from public.visas_suivi_maj('essai', '[{"cle":"ESSAI-1-01","patch":{"m":1,"n":"voir armature","t":"a"},"efface":["x","p"]}]');
commit;
select pg_temp.verifie((select etat = '{"m":1,"n":"voir armature","t":"a"}' and maj_par = 'anne@exemple.ch'
  from public.visas_suivi where projet = 'essai' and cle = 'ESSAI-1-01'), 'première saisie créée et signée');

-- Marc, avec une version périmée, ne change que le responsable
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"marc@exemple.ch"}', true);
select 1 from public.visas_suivi_maj('essai', '[{"cle":"ESSAI-1-01","patch":{"w":"Marc","t":"b"},"efface":[]}]');
commit;
select pg_temp.verifie((select etat = '{"m":1,"n":"voir armature","t":"b","w":"Marc"}' and maj_par = 'marc@exemple.ch'
  from public.visas_suivi where projet = 'essai' and cle = 'ESSAI-1-01'), 'les deux saisies se cumulent');

-- Marc décoche (groupe m/x/p) et touche un second plan dans le même envoi
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"marc@exemple.ch"}', true);
select 1 from public.visas_suivi_maj('essai', '[{"cle":"ESSAI-1-01","patch":{"m":1,"x":1},"efface":["p"]},{"cle":"ESSAI-2-01","patch":{"w":"Anne"}}]');
select 1 from public.visas_suivi_maj('essai', '[{"cle":"ESSAI-1-01","patch":{},"efface":["w"]}]');
commit;
select pg_temp.verifie((select etat = '{"m":1,"n":"voir armature","t":"b","x":1}' from public.visas_suivi where projet = 'essai' and cle = 'ESSAI-1-01'),
  'coche remplacée, champ effacé, commentaire gardé');
select pg_temp.verifie((select etat = '{"w":"Anne"}' from public.visas_suivi where projet = 'essai' and cle = 'ESSAI-2-01'), 'second plan du même envoi');
select pg_temp.verifie((select count(*) = 5 from public.visas_suivi_journal where projet = 'essai'), 'journal : une ligne par saisie');

-- Valeurs renvoyées : heure du serveur et auteur
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"anne@exemple.ch"}', true);
select pg_temp.verifie((select maj_le is not null and maj_par = 'anne@exemple.ch'
  from public.visas_suivi_maj('essai', '[{"cle":"ESSAI-3-01","patch":{"n":"x"}}]')), 'la fonction renvoie maj_le et maj_par');
rollback;

-- Entrées refusées
begin;
set local role authenticated;
do $$ begin
  perform public.visas_suivi_maj('essai', '{"pas":"un tableau"}');
  raise exception 'ÉCHEC : un objet a été accepté';
exception when raise_exception then
  if sqlerrm like 'ÉCHEC%' then raise; end if;
end $$;
do $$ begin
  perform public.visas_suivi_maj('essai', '[{"cle":"x","patch":{}}]');
  raise exception 'ÉCHEC : clé trop courte acceptée';
exception when check_violation then null;
end $$;
rollback;
select pg_temp.verifie(true, 'entrées invalides refusées');

-- Droits : anon n'appelle pas la fonction, authenticated n'écrit pas le journal
set role anon;
do $$ begin
  perform public.visas_suivi_maj('essai', '[]');
  raise exception 'ÉCHEC : anon a pu appeler visas_suivi_maj';
exception when insufficient_privilege then null;
end $$;
reset role;
set role authenticated;
do $$ begin
  insert into public.visas_suivi_journal (projet, cle) values ('essai', 'xxx');
  raise exception 'ÉCHEC : le journal est modifiable';
exception when insufficient_privilege then null;
end $$;
reset role;
select pg_temp.verifie(true, 'droits anon et journal');
select pg_temp.verifie((select count(*) = 1 from public.visas_projets where id = 'essai'), 'projet d''essai présent');
