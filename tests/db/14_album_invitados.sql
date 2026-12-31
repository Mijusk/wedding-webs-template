-- Pruebas: álbum de los invitados (QR de las mesas).
begin;

insert into auth.users (id, email) values
  ('c1000000-0000-4000-8000-000000000001', 'album-pareja@ejemplo.es'),
  ('c1000000-0000-4000-8000-000000000002', 'album-otra@ejemplo.es'),
  ('c1000000-0000-4000-8000-000000000003', 'album-luis@ejemplo.es') on conflict do nothing;
insert into public.staff (user_id, email, name, role) values ('c1000000-0000-4000-8000-000000000003', 'album-luis@ejemplo.es', 'Luis', 'owner');
insert into public.weddings (id, slug, template, config, status, features) values
  ('a1000000-0000-4000-8000-000000000001', 'album-uno', 'editorial', jsonb_build_object('event', jsonb_build_object('couple', '["Ana","Leo"]'::jsonb,
     'date', to_char(now() at time zone 'Europe/Madrid', 'YYYY-MM-DD') || 'T18:00:00+02:00'), 'theme', 'editorial'), 'publicada', '{"album_invitados": true}'),
  ('a1000000-0000-4000-8000-000000000002', 'album-dos', 'editorial', jsonb_build_object('event', jsonb_build_object('couple', '["Eva","Pau"]'::jsonb,
     'date', to_char(now() at time zone 'Europe/Madrid', 'YYYY-MM-DD') || 'T18:00:00+02:00')), 'publicada', '{}');
insert into public.couple_users (wedding_id, user_id, email) values
  ('a1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'album-pareja@ejemplo.es'),
  ('a1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', 'album-otra@ejemplo.es');

-- El extra nace desactivado: no se ofrece a nadie todavía.
do $$ begin
  assert (select not active and price_cents = 2900 and features ->> 'album_invitados' = 'true' from public.products where code = 'fotos-invitados'), 'FALLO: producto';
  assert (select count(*) = 200 from (select distinct app.album_code() c from generate_series(1, 200)) x where c ~ '^[A-HJKMNP-Z2-9]{10}$'), 'FALLO: códigos';
  raise notice 'OK álbum: el extra existe y no se ofrece hasta activarlo';
end $$;

-- ── La pareja ve y gestiona solo lo suyo ──
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $$
declare r jsonb; w1 uuid := 'a1000000-0000-4000-8000-000000000001'; w2 uuid := 'a1000000-0000-4000-8000-000000000002'; c text;
begin
  r := public.pareja_album(w1);
  assert (r ->> 'enabled')::boolean and r ->> 'state' = 'abierto' and length(r ->> 'code') = 10, 'FALLO: abrir álbum ' || r::text;
  assert (r ->> 'closes_on')::date = (now() at time zone 'Europe/Madrid')::date + 30, 'FALLO: cierre';
  assert (r ->> 'opens_on')::date = (now() at time zone 'Europe/Madrid')::date - 7, 'FALLO: apertura';
  assert public.pareja_album(w1) ->> 'code' = r ->> 'code', 'FALLO: el código no puede cambiar solo';
  c := r ->> 'code';
  begin perform public.pareja_album(w2); raise exception 'FALLO: ve el álbum de otra pareja';
  exception when insufficient_privilege then null; end;
  begin perform public.pareja_album_lista(w2); raise exception 'FALLO: lista de otra pareja';
  exception when insufficient_privilege then null; end;
  begin perform public.pareja_album_mover(w2, '{}', 'borrar'); raise exception 'FALLO: borra de otra pareja';
  exception when insufficient_privilege then null; end;
  begin perform public.panel_albumes(); raise exception 'FALLO: panel de Luis abierto a una pareja';
  exception when insufficient_privilege then null; end;
  begin perform public.api_album_open(c); raise exception 'FALLO: api_ abierta a una pareja';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.guest_albums) = 0, 'FALLO: la pareja lee la tabla';
  begin perform public.pareja_album_cambiar(w1, '{"quota_gb": 500}'); raise exception 'FALLO: la pareja se da espacio';
  exception when insufficient_privilege then null; end;
  begin perform public.pareja_album_cambiar(w1, '{"code": "X"}'); raise exception 'FALLO: admite cualquier dato';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.pareja_album_cambiar(w1, jsonb_build_object('closes_on', current_date + 800)); raise exception 'FALLO: cierre después del borrado';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  begin perform public.pareja_album_cambiar(w1, jsonb_build_object('opens_on', current_date + 60)); raise exception 'FALLO: abre después de cerrar';
  exception when raise_exception then if sqlerrm like 'FALLO%' then raise; end if; end;
  assert public.pareja_album_cambiar(w1, '{"paused": true}') ->> 'state' = 'pausado', 'FALLO: pausar';
  assert public.pareja_album_cambiar(w1, '{"paused": false}') ->> 'state' = 'abierto', 'FALLO: seguir';
  assert public.pareja_album_cambiar(w1, jsonb_build_object('opens_on', current_date + 5)) ->> 'state' = 'pronto', 'FALLO: pronto';
  assert public.pareja_album_cambiar(w1, '{"probar": true}') ->> 'state' = 'abierto', 'FALLO: probar antes de la fecha';
  assert public.pareja_album_cambiar(w1, '{"probar": false, "opens_on": ""}') ->> 'state' = 'abierto', 'FALLO: volver a las fechas normales';
  -- Mandar las fechas de siempre no las deja fijas: si la boda se aplaza, se mueven con ella.
  perform public.pareja_album_cambiar(w1, jsonb_build_object('opens_on', r ->> 'opens_on', 'closes_on', (r ->> 'closes_on')::date + 3));
  reset role;
  assert (select opens_on is null and closes_on = (r ->> 'closes_on')::date + 3 from public.guest_albums where wedding_id = w1), 'FALLO: fija una fecha que no han cambiado';
  set local role authenticated;
  perform public.pareja_album_cambiar(w1, '{"closes_on": ""}');
  assert public.pareja_album_cambiar(w1, '{"nuevo_codigo": true}') ->> 'code' <> c, 'FALLO: cambiar el QR';
  raise notice 'OK álbum: cada pareja solo lo suyo; pausar, probar, fechas y QR nuevo';
end $$;

-- Una boda sin el extra no tiene álbum.
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
do $$ begin
  assert public.pareja_album('a1000000-0000-4000-8000-000000000002') = '{"enabled": false}'::jsonb, 'FALLO: álbum sin el extra';
end $$;
reset role;

-- ── Subir ──
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$
declare
  w1 uuid := 'a1000000-0000-4000-8000-000000000001'; c text; r jsonb; f jsonb; u1 text := repeat('a', 43); u2 text := repeat('b', 43); id1 uuid; id2 uuid;
begin
  select code into c from public.guest_albums where wedding_id = w1;
  assert public.api_album_open('NOEXISTE22') ->> 'error' = 'no_existe', 'FALLO: código falso';
  r := public.api_album_open(lower(c));
  assert r ->> 'state' = 'abierto' and r -> 'couple' = '["Ana","Leo"]'::jsonb, 'FALLO: abrir ' || r::text;

  f := '[{"ref":0,"fp":"f1","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":3000000},{"ref":1,"fp":"v1","kind":"video","ext":"mov","mime":"video/quicktime","bytes":90000000,"seconds":59.8}]';
  r := public.api_album_prepare(c, u1, '  Marta  ', f);
  assert r #>> '{files,0,estado}' = 'nueva' and r #>> '{files,1,estado}' = 'nueva', 'FALLO: preparar ' || r::text;
  id1 := (r #>> '{files,0,id}')::uuid; id2 := (r #>> '{files,1,id}')::uuid;
  assert r #>> '{files,0,key}' = 'bodas/' || w1 || '/' || id1 || '.jpg', 'FALLO: ruta';
  assert (select guest_name = 'Marta' and status = 'subiendo' from public.guest_media where id = id1), 'FALLO: nombre';

  -- Se corta y vuelve a elegir los mismos: sigue, no se duplica.
  perform public.api_album_set_upload(id2, 'subida-1');
  assert public.api_album_set_upload(id2, 'subida-2') = 'subida-1', 'FALLO: dos subidas a la vez';
  r := public.api_album_prepare(c, u1, 'Marta', f);
  assert r #>> '{files,1,estado}' = 'sigue' and r #>> '{files,1,upload_id}' = 'subida-1' and (r #>> '{files,1,id}')::uuid = id2, 'FALLO: seguir ' || r::text;
  assert (select count(*) from public.guest_media where wedding_id = w1) = 2, 'FALLO: duplicada';

  -- Lista: la pareja la ve; otra vez el mismo archivo, «ya».
  assert (public.api_album_ready(id1, true) ->> 'ok')::boolean, 'FALLO: lista';
  assert (public.api_album_ready(id1, true) ->> 'ok')::boolean, 'FALLO: confirmar dos veces no es un error';
  assert not (public.api_album_ready(gen_random_uuid(), true) ->> 'ok')::boolean, 'FALLO: confirmar algo que no existe';
  assert public.api_album_prepare(c, u1, 'Marta', f) #>> '{files,0,estado}' = 'ya', 'FALLO: ya subida';
  assert (select count(*) from public.activities where wedding_id = w1 and title like 'Ha llegado la primera foto%') = 1, 'FALLO: historial';

  -- Lo de otro móvil no se toca.
  assert public.api_album_file(c, u2, id1) is null, 'FALLO: ver lo de otro';
  assert not public.api_album_discard(id1, u2), 'FALLO: borrar lo de otro';
  assert public.api_album_file(c, u1, id1) ->> 'status' = 'lista', 'FALLO: ver lo suyo';

  -- Datos que no cuadran: la base los rechaza aunque el servidor se equivocara.
  begin perform public.api_album_prepare(c, u1, 'x', '[{"ref":0,"fp":"g","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":99000000}]');
    raise exception 'FALLO: foto de 99 MB'; exception when check_violation then null; end;
  assert public.api_album_prepare(c, 'corto', 'x', f) ->> 'error' = 'datos', 'FALLO: móvil sin clave';

  -- Quitar algo suyo lo apunta para borrarlo del almacén (con su miniatura).
  assert public.api_album_discard(id2, u1), 'FALLO: quitar lo suyo';
  assert (select count(*) from public.storage_purge where key like 'bodas/' || w1 || '/' || id2 || '%') = 2, 'FALLO: apuntar para borrar';
  assert (select bool_and(not_before > now() + interval '2 hours') from public.storage_purge where key like '%' || id2 || '%'), 'FALLO: a medias, se borra después';
  assert public.api_storage_purge() = '[]'::jsonb, 'FALLO: aún no toca borrar';
  raise notice 'OK álbum: subir, seguir donde se cortó, no duplicar, quitar lo suyo y nada ajeno';
end $$;

-- ── Tope de espacio ──
do $$
declare w1 uuid := 'a1000000-0000-4000-8000-000000000001'; c text; r jsonb; u text := repeat('c', 43);
begin
  update public.guest_albums set quota_bytes = 10000000 where wedding_id = w1 returning code into c; -- ya hay 3 MB
  r := public.api_album_prepare(c, u, null, '[{"ref":0,"fp":"1","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":4000000},{"ref":1,"fp":"2","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":8000000},{"ref":2,"fp":"3","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":1000000}]');
  assert r #>> '{files,0,estado}' = 'nueva' and r #>> '{files,1,estado}' = 'lleno' and r #>> '{files,2,estado}' = 'nueva', 'FALLO: tope ' || r::text;
  assert (r ->> 'alert')::int = 100, 'FALLO: aviso de lleno';
  assert (select count(*) from public.tasks where auto_key = 'album-espacio:' || w1 and status = 'pendiente') = 1, 'FALLO: tarea';
  r := public.api_album_prepare(c, u, null, '[{"ref":0,"fp":"9","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":8000000}]');
  assert r #>> '{files,0,estado}' = 'lleno' and r ->> 'alert' is null, 'FALLO: avisa dos veces';
  -- Si se hace sitio y se vuelve a llenar, vuelve a avisar.
  update public.guest_albums set quota_bytes = 50000000000 where wedding_id = w1;
  r := public.api_album_prepare(c, u, null, '[{"ref":0,"fp":"10","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":1000}]');
  assert r ->> 'alert' is null and (select alert_level from public.guest_albums where wedding_id = w1) = 0, 'FALLO: no rearma el aviso';
  update public.guest_albums set quota_bytes = 9000000 where wedding_id = w1;
  assert (public.api_album_prepare(c, u, null, '[{"ref":0,"fp":"11","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":8000000}]') ->> 'alert')::int = 100, 'FALLO: no avisa la segunda vez';
  update public.guest_albums set quota_bytes = 50000000000 where wedding_id = w1;
  delete from public.guest_media where wedding_id = w1 and status = 'subiendo';
  raise notice 'OK álbum: con lo que ha llegado no se pasa del tope, y avisa cada vez que se llena';
end $$;

-- ── Nadie puede acaparar el sitio diciendo que va a subir mucho ──
do $$
declare w1 uuid := 'a1000000-0000-4000-8000-000000000001'; c text; r jsonb;
  big jsonb := (select jsonb_agg(jsonb_build_object('ref', i, 'fp', 'g' || i, 'kind', 'video', 'ext', 'mp4', 'mime', 'video/mp4', 'bytes', 1000000000)) from generate_series(1, 20) i);
  small jsonb := '[{"ref":0,"fp":"s","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":4000000}]';
begin
  select code into c from public.guest_albums where wedding_id = w1;
  r := public.api_album_prepare(c, repeat('g', 43), null, big, 'wifi-1');
  assert (select count(*) filter (where x ->> 'estado' = 'nueva') = 5 and count(*) filter (where x ->> 'estado' = 'espera') = 15 from jsonb_array_elements(r -> 'files') x), 'FALLO: tope por móvil ' || r::text;
  for i in 1..9 loop -- cambia de clave en cada petición
    r := public.api_album_prepare(c, repeat(i::text, 43), null, big, 'wifi-1');
  end loop;
  assert (select sum(bytes) from public.guest_media where wedding_id = w1 and status = 'subiendo' and conn = 'wifi-1') = 15000000000, 'FALLO: tope por conexión';
  assert public.api_album_prepare(c, repeat('h', 43), null, small, 'datos-2') #>> '{files,0,estado}' = 'nueva', 'FALLO: deja sin sitio a los demás';
  assert not (public.api_album_open(c) ->> 'full')::boolean and (select alert_level from public.guest_albums where wedding_id = w1) = 0, 'FALLO: parece lleno sin haber llegado nada';
  assert public.api_album_prepare(c, repeat('i', 43), null, small, 'wifi-1') #>> '{files,0,estado}' = 'espera', 'FALLO: conexión sin tope';
  update public.guest_media set created_at = now() - interval '91 minutes' where wedding_id = w1 and status = 'subiendo';
  assert public.api_album_prepare(c, repeat('i', 43), null, small, 'wifi-1') #>> '{files,0,estado}' = 'nueva', 'FALLO: no suelta lo abandonado';
  assert (select count(*) from public.guest_media where wedding_id = w1 and status = 'subiendo') = 1, 'FALLO: soltar';
  -- Al terminar no queda la huella de la conexión, y los segundos son los del archivo.
  perform public.api_album_ready((select id from public.guest_media where wedding_id = w1 and status = 'subiendo'), false);
  assert not exists (select 1 from public.guest_media where wedding_id = w1 and conn is not null), 'FALLO: guarda la conexión';
  perform public.api_album_discard(id, uploader) from public.guest_media where wedding_id = w1 and uploader = repeat('i', 43);
  raise notice 'OK álbum: reservar sin subir no deja sin sitio a nadie';
end $$;

-- ── Fechas ──
do $$
declare w1 uuid := 'a1000000-0000-4000-8000-000000000001'; c text; r jsonb; u text := repeat('d', 43); f jsonb := '[{"ref":0,"fp":"k","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":4000000}]';
begin
  select code into c from public.guest_albums where wedding_id = w1;
  perform public.api_album_prepare(c, u, null, f);
  update public.guest_albums set opens_on = current_date - 50, closes_on = current_date - 10 where wedding_id = w1;
  assert public.api_album_open(c) ->> 'state' = 'cerrado', 'FALLO: cerrado';
  assert public.api_album_prepare(c, u, null, f) #>> '{files,0,estado}' = 'sigue', 'FALLO: lo empezado se puede terminar';
  assert public.api_album_prepare(c, u, null, '[{"ref":0,"fp":"k2","kind":"foto","ext":"jpg","mime":"image/jpeg","bytes":4000000}]') #>> '{files,0,estado}' = 'cerrado', 'FALLO: cerrado y sube';
  update public.guest_albums set opens_on = null, closes_on = null where wedding_id = w1;
  update public.weddings set status = 'borrador' where id = w1;
  assert public.api_album_open(c) ->> 'state' = 'sin_activar', 'FALLO: sin publicar';
  update public.guest_albums set test_until = now() + interval '1 hour' where wedding_id = w1;
  assert public.api_album_open(c) ->> 'state' = 'abierto', 'FALLO: probar sin publicar';
  update public.guest_albums set test_until = null where wedding_id = w1;
  update public.weddings set status = 'publicada' where id = w1;
  raise notice 'OK álbum: abre y cierra en su fecha, y lo empezado se termina';
end $$;

-- ── Listado con muchas y papelera ──
insert into public.guest_media (wedding_id, status, kind, ext, mime, key, bytes, uploader, fingerprint, ready_at, taken_at)
select 'a1000000-0000-4000-8000-000000000001', 'lista', 'foto', 'jpg', 'image/jpeg', 'bodas/x/' || i || '.jpg', 1000, repeat('e', 43), 'm' || i,
       now() + (i / 10) * interval '1 second', now() - (i / 7) * interval '1 minute' from generate_series(1, 250) i;
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $$
declare w1 uuid := 'a1000000-0000-4000-8000-000000000001'; r jsonb; seen uuid[]; after jsonb; ord text; n int; ids uuid[];
begin
  foreach ord in array array['llegada', 'hora'] loop
    seen := '{}'; after := null;
    for n in 1..20 loop
      r := public.pareja_album_lista(w1, 'todo', ord, after, 40);
      seen := seen || array(select (x ->> 'id')::uuid from jsonb_array_elements(r -> 'items') x);
      exit when not (r ->> 'more')::boolean;
      after := jsonb_build_object('at', r #>> '{items,-1,at}', 'id', r #>> '{items,-1,id}');
    end loop;
    assert cardinality(seen) = 251 and (select count(distinct x) from unnest(seen) x) = 251, 'FALLO: páginas (' || ord || ') ' || cardinality(seen);
  end loop;
  ids := seen[1:3];
  assert public.pareja_album_mover(w1, ids, 'borrar') = 0, 'FALLO: se borra sin pasar por la papelera';
  assert public.pareja_album_mover(w1, ids, 'papelera') = 3, 'FALLO: papelera';
  assert (public.pareja_album(w1) ->> 'trash')::int = 3 and jsonb_array_length(public.pareja_album_lista(w1, 'papelera') -> 'items') = 3, 'FALLO: contar papelera';
  assert public.pareja_album_mover(w1, ids[1:1], 'restaurar') = 1, 'FALLO: restaurar';
  assert public.pareja_album_mover(w1, ids, 'borrar') = 2, 'FALLO: borrar para siempre';
  -- Todo lo de un móvil, de una vez (son 250 menos las que se han borrado), sin tocar lo de otros.
  r := public.pareja_album_lista(w1, 'todo', 'llegada', null, 200);
  n := (r #>> '{items,0,same}')::int;
  assert n >= 248 and not r::text like '%eeeeeeee%', 'FALLO: cuántas de ese móvil ' || n;
  ids := array[(r #>> '{items,0,id}')::uuid];
  assert public.pareja_album_mover(w1, ids, 'papelera_movil') = n, 'FALLO: quitar todo lo de un móvil';
  assert (public.pareja_album(w1) ->> 'trash')::int = n, 'FALLO: papelera de un móvil';
  assert public.pareja_album_mover(w1, ids, 'restaurar_movil') = n, 'FALLO: recuperar todo lo de un móvil';
  raise notice 'OK álbum: páginas sin repetir ni saltar, papelera y restaurar';
end $$;
reset role;

-- ── Avisos y borrado al año ──
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$
declare w1 uuid := 'a1000000-0000-4000-8000-000000000001'; r jsonb; today date := (now() at time zone 'Europe/Madrid')::date; n bigint;
begin
  delete from public.storage_purge;
  -- La semana antes: recordar el QR, una vez.
  update public.weddings set wedding_date = today + 6 where id = w1;
  r := public.api_album_notices();
  assert jsonb_array_length(r) = 1 and r #>> '{0,kind}' = 'recordar' and r #>> '{0,emails,0}' = 'album-pareja@ejemplo.es', 'FALLO: recordar ' || r::text;
  perform public.api_album_notice_sent(w1, 'recordar');
  assert public.api_album_notices() = '[]'::jsonb, 'FALLO: recuerda dos veces';
  -- La boda se aplaza: se vuelve a recordar, y dice si aún no está abierto.
  update public.weddings set wedding_date = today + 5 where id = w1;
  update public.guest_albums set opens_on = today + 2 where wedding_id = w1;
  assert public.api_album_notices() #>> '{0,open}' = 'false', 'FALLO: dice que ya funciona sin estar abierto';
  update public.guest_albums set opens_on = null where wedding_id = w1;
  perform public.api_album_notice_sent(w1, 'recordar');

  -- Ha llegado la fecha y no se les ha avisado: NO se borra nada y Luis tiene una tarea.
  update public.weddings set wedding_date = today - 400, retire_at = today - 1 where id = w1;
  r := public.api_album_sweep();
  assert (r ->> 'albumes')::int = 0 and (r ->> 'sin_avisar')::int = 1, 'FALLO: borra sin avisar ' || r::text;
  assert exists (select 1 from public.guest_media where wedding_id = w1), 'FALLO: borrado sin avisar';
  assert exists (select 1 from public.tasks where auto_key = 'album-borrar:' || w1 and status = 'pendiente'), 'FALLO: tarea de avisar';
  assert public.api_album_notices() #>> '{0,kind}' = 'borrado', 'FALLO: aviso pendiente';
  perform public.api_album_notice_sent(w1, 'borrado');
  perform public.api_album_sweep();
  assert exists (select 1 from public.guest_media where wedding_id = w1), 'FALLO: borra a los 0 días de avisar';
  update public.guest_albums set purge_notice_at = now() - interval '15 days' where wedding_id = w1;
  select count(*) into n from public.guest_media where wedding_id = w1;
  r := public.api_album_sweep();
  assert (r ->> 'albumes')::int = 1 and not exists (select 1 from public.guest_media where wedding_id = w1), 'FALLO: no borra ' || r::text;
  assert (select count(*) from public.storage_purge) = n * 2, 'FALLO: archivos sin apuntar para borrar';
  assert public.api_album_open((select code from public.guest_albums where wedding_id = w1)) ->> 'state' = 'borrado', 'FALLO: estado borrado';
  assert not exists (select 1 from public.tasks where auto_key = 'album-borrar:' || w1 and status = 'pendiente'), 'FALLO: tarea abierta';
  -- Se amplía la fecha después de avisar: ese aviso ya no vale, ni para borrar ni para dejar de avisar.
  insert into public.guest_media (wedding_id, status, kind, ext, mime, key, bytes, uploader, fingerprint, ready_at)
  values (w1, 'lista', 'foto', 'jpg', 'image/jpeg', 'bodas/z/1.jpg', 10, repeat('y', 43), 'y', now());
  update public.weddings set retire_at = today + 200 where id = w1;
  assert (select purged_at is null and purge_notice_at is null from public.guest_albums where wedding_id = w1), 'FALLO: sigue borrado con fecha nueva';
  update public.guest_albums set purge_notice_at = now() - interval '200 days' where wedding_id = w1;
  update public.weddings set retire_at = today where id = w1;
  assert (public.api_album_sweep() ->> 'albumes')::int = 0, 'FALLO: borra con un aviso de otra fecha';
  assert public.api_album_notices() #>> '{0,kind}' = 'borrado' and (public.api_album_notices() #>> '{0,deletes_on}')::date = today + 14, 'FALLO: no avisa de la fecha de verdad';
  -- Una fecha mal puesta con el álbum vacío no lo da por borrado.
  delete from public.guest_media where wedding_id = w1;
  perform public.api_album_sweep();
  assert (select purged_at is null from public.guest_albums where wedding_id = w1), 'FALLO: vacío y dado por borrado';
  raise notice 'OK álbum: al año se borra solo si se avisó 14 días antes, de esa fecha';
end $$;

-- ── La lista de borrados no olvida nada ──
do $$
declare r jsonb; a bigint; b bigint;
begin
  assert (select bool_and(not_before > now() + interval '2 hours') from public.storage_purge), 'FALLO: se borra con enlaces aún vivos';
  update public.storage_purge set not_before = now() - interval '1 minute';
  r := public.api_storage_purge(5);
  assert jsonb_array_length(r) = 5, 'FALLO: tanda de borrado';
  a := (r #>> '{0,id}')::bigint; b := (r #>> '{1,id}')::bigint;
  perform public.api_storage_purged(array[a], jsonb_build_array(jsonb_build_object('id', b, 'error', 'red')));
  assert not exists (select 1 from public.storage_purge where id = a), 'FALLO: borrado sigue en la lista';
  assert (select tries = 1 and last_error = 'red' and not_before > now() from public.storage_purge where id = b), 'FALLO: reintento';
  -- Borrar la boda entera también apunta sus archivos.
  delete from public.storage_purge;
  insert into public.guest_media (wedding_id, status, kind, ext, mime, key, bytes, uploader, fingerprint)
  values ('a1000000-0000-4000-8000-000000000002', 'lista', 'foto', 'jpg', 'image/jpeg', 'bodas/y/1.jpg', 10, repeat('z', 43), 'z');
  delete from public.weddings where id = 'a1000000-0000-4000-8000-000000000002';
  assert (select count(*) from public.storage_purge where key like 'bodas/y/%') = 2, 'FALLO: boda borrada deja archivos';
  raise notice 'OK álbum: borrar una boda borra sus archivos, y lo que falla se reintenta';
end $$;
reset role;

set local role anon;
do $$ begin
  begin perform 1 from public.guest_media; raise exception 'FALLO: anónimo lee'; exception when insufficient_privilege then null; end;
  begin perform public.pareja_album('a1000000-0000-4000-8000-000000000001'); raise exception 'FALLO: anónimo'; exception when insufficient_privilege then null; end;
  raise notice 'OK álbum: sin sesión no se ve nada';
end $$;
rollback;
