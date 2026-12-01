-- Pruebas: la pareja pone sus fotos, el programa del día y la fecha límite desde su seguimiento y
-- todo pasa solo a su web; el panel crea el pedido de una reserva para mandarles el enlace.
begin;
-- Precios normales (sin el de lanzamiento): lo prueba 11_precio_lanzamiento.sql.
update public.settings set value = jsonb_set(value, '{activo}', 'false') where key = 'lanzamiento';

-- Una reserva del escaparate (sin pedido todavía), con la web que probaron.
set local role service_role;
do $$
declare r jsonb;
begin
  r := public.api_submit_lead('{"type":"reserva","phone":"600333001","name":"Alba y Bruno","nameA":"Alba","nameB":"Bruno",
    "tier":"con-cambios","style":"editorial","weddingDate":"2027-06-12 18:00",
    "wedding":{"template":"editorial","theme":"editorial","sections":["hero","details","rsvp"],
               "schedule":[{"time":"18:00","label":"Ceremonia"},{"time":"21:00","label":"Cena"}],"rsvp":{"deadline":"2027-05-01"}}}');
  assert (r ->> 'ok')::boolean, 'FALLO: reserva ' || r::text;
  perform set_config('t.lid', r ->> 'lead_id', true);
  r := public.api_submit_lead('{"type":"reserva","phone":"600333002","name":"Sin Tarifa"}');
  perform set_config('t.lid2', r ->> 'lead_id', true);
end $$;
reset role;

-- El panel: «Reserva recibida» con el enlace dentro. Crea el pedido una vez y luego devuelve el mismo.
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$
declare r jsonb; r2 jsonb; lid uuid := current_setting('t.lid')::uuid; o public.orders;
begin
  r := public.panel_reservation_order(lid);
  assert (r ->> 'ok')::boolean and (r ->> 'created')::boolean and r ->> 'tracking_code' ~ '^[2-9A-HJKMNP-Z]{8}$', 'FALLO: crear pedido ' || r::text;
  r2 := public.panel_reservation_order(lid);
  assert not (r2 ->> 'created')::boolean and r2 ->> 'tracking_code' = r ->> 'tracking_code', 'FALLO: segundo pedido ' || r2::text;
  select * into o from public.orders where id = (r ->> 'order_id')::uuid;
  assert o.status = 'pendiente_pago' and o.total_cents = 13900 and o.lead_id = lid, 'FALLO: pedido de la reserva';
  assert (select client_id = o.client_id and status = 'esperando_pago' from public.leads where id = lid), 'FALLO: lead sin cliente';
  assert public.panel_reservation_order(current_setting('t.lid2')::uuid) ->> 'error' = 'tarifa', 'FALLO: reserva sin tarifa';
  perform set_config('t.code', r ->> 'tracking_code', true);
  perform set_config('t.oid', r ->> 'order_id', true);
  raise notice 'OK reserva recibida: el panel crea su pedido (139 €) una sola vez y da su enlace';
end $$;
reset role;

-- La pareja, sin web todavía: programa, fecha límite y fotos en su pedido.
set local role service_role;
do $$
declare
  code text := current_setting('t.code'); oid uuid := current_setting('t.oid')::uuid;
  r jsonb; t jsonb; ids uuid[] := '{}'; i integer;
  p text;
begin
  t := public.api_tracking(code);
  assert t -> 'data' -> 'schedule' -> 0 ->> 'label' = 'Ceremonia' and t -> 'data' ->> 'schedule_at' is null
     and (t -> 'data' ->> 'editable')::boolean and not (t -> 'data' ->> 'in_web')::boolean
     and t -> 'data' ->> 'rsvp_deadline' = '2027-05-01' and jsonb_array_length(t -> 'photos') = 0 and (t ->> 'photo_limit')::int = 20,
    'FALLO: datos de la prueba ' || (t -> 'data')::text;

  assert public.api_tracking_data(code, '{"schedule":[{"time":"25:00","label":"Mal"}]}') ->> 'error' = 'programa', 'FALLO: hora mala';
  assert public.api_tracking_data(code, '{"schedule":[{"time":"18:00","label":" "}]}') ->> 'error' = 'programa', 'FALLO: momento sin nombre';
  assert public.api_tracking_data(code, jsonb_build_object('schedule', (select jsonb_agg(jsonb_build_object('time', '18:00', 'label', 'x')) from generate_series(1, 21))))
    ->> 'error' = 'programa', 'FALLO: más de 20 momentos';
  r := public.api_tracking_data(code, '{"schedule":[{"time":"17:30","label":" Ceremonia ","place":"Iglesia de San Juan"},{"time":"20:00","label":"Banquete","place":""}],"show_schedule":true}');
  assert (r ->> 'ok')::boolean and not (r ->> 'in_web')::boolean, 'FALLO: guardar programa ' || r::text;

  assert public.api_tracking_data(code, '{"rsvp_deadline":"2027-07-01"}') ->> 'error' = 'fecha_despues', 'FALLO: fecha después de la boda';
  assert public.api_tracking_data(code, '{"rsvp_deadline":"2020-01-01"}') ->> 'error' = 'fecha_pasada', 'FALLO: fecha pasada';
  assert public.api_tracking_data(code, '{"rsvp_deadline":"mañana"}') ->> 'error' = 'fecha', 'FALLO: fecha no válida';
  assert (public.api_tracking_data(code, '{"rsvp_deadline":"2027-05-20"}') ->> 'ok')::boolean, 'FALLO: guardar fecha';

  t := public.api_tracking(code);
  assert t -> 'data' -> 'schedule' = '[{"time":"17:30","label":"Ceremonia","place":"Iglesia de San Juan"},{"time":"20:00","label":"Banquete"}]'::jsonb
     and t -> 'data' ->> 'rsvp_deadline' = '2027-05-20' and t -> 'data' ->> 'schedule_at' is not null
     and (t -> 'data' ->> 'show_schedule')::boolean, 'FALLO: datos guardados ' || (t -> 'data')::text;
  assert t -> 'keep_as_is' ->> 'code' = 'tal-cual', 'FALLO: poner sus datos no es un cambio de diseño';
  raise notice 'OK programa y fecha límite: se validan y se guardan en su pedido (no cuentan como cambio)';

  r := public.api_tracking_photo_slot(code);
  assert r ->> 'folder' = 'pedidos/' || oid, 'FALLO: carpeta de las fotos ' || r::text;
  assert public.api_tracking_photo_add(code, 'pedidos/' || gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', 'https://x/a.jpg') ->> 'error' = 'ruta',
    'FALLO: foto en la carpeta de otro pedido';
  assert public.api_tracking_photo_add(code, 'pedidos/' || oid || '/../x.jpg', 'https://x/a.jpg') ->> 'error' = 'ruta', 'FALLO: ruta con ..';
  for i in 1..20 loop
    p := 'pedidos/' || oid || '/' || gen_random_uuid() || '.jpg';
    r := public.api_tracking_photo_add(code, p, 'https://fotos.example/' || p, jsonb_build_object('width', 2560, 'height', 1707, 'bytes', 900000, 'mime', 'image/jpeg', 'name', 'IMG_' || i || '.jpg'));
    assert (r ->> 'ok')::boolean, 'FALLO: subir foto ' || i || ' ' || r::text;
    ids := ids || (r ->> 'id')::uuid;
  end loop;
  assert public.api_tracking_photo_slot(code) ->> 'error' = 'limite', 'FALLO: límite de 20 (antes)';
  assert public.api_tracking_photo_add(code, 'pedidos/' || oid || '/' || gen_random_uuid() || '.jpg', 'https://x/b.jpg') ->> 'error' = 'limite', 'FALLO: límite de 20';
  r := public.api_tracking_photo_cover(code, ids[3]);
  assert (r -> 'photos' -> 0 ->> 'id')::uuid = ids[3] and (r -> 'photos' -> 1 ->> 'id')::uuid = ids[1], 'FALLO: portada ' || (r -> 'photos' -> 0)::text;
  for i in 4..20 loop
    r := public.api_tracking_photo_delete(code, ids[i]);
    assert (r ->> 'ok')::boolean and (r ->> 'remove_file')::boolean, 'FALLO: quitar foto ' || r::text;
  end loop;
  assert jsonb_array_length(r -> 'photos') = 3 and (r -> 'photos' -> 0 ->> 'mine')::boolean, 'FALLO: fotos que quedan';
  assert public.api_tracking_photo_delete(code, gen_random_uuid()) ->> 'error' = 'foto', 'FALLO: quitar una foto que no es suya';
  raise notice 'OK fotos: en su carpeta, hasta 20, portada y quitar las suyas';
end $$;
reset role;

-- Luis crea su web desde el pedido: lo que pusieron pasa solo a la boda.
do $$
declare
  oid uuid := current_setting('t.oid')::uuid; wid uuid; c jsonb; urls text[];
begin
  insert into public.weddings (slug, template, config, lead_id, client_id)
  values ('alba-y-bruno', 'editorial', '{"locale":"es","event":{"couple":["Alba","Bruno"],"date":"2027-06-12T18:00:00+02:00","photo":"assets/ejemplo.jpg","photoFocus":"30% 40%"},
    "venue":{"name":"Finca"},"rsvp":{"deadline":"2027-05-01","endpoint":""},"copy":{},"sections":["hero","details","rsvp"],
    "schedule":[{"time":"18:00","label":"Ceremonia"}],"gallery":["assets/g1.jpg"],"story":{"chapters":[{"meta":"a","text":"b","photo":"assets/c1.jpg"},{"meta":"c","text":"d","photo":"assets/c2.jpg"},{"meta":"e","text":"f","photo":"assets/c3.jpg"}]}}',
    current_setting('t.lid')::uuid, (select client_id from public.orders where id = oid))
  returning id into wid;
  update public.orders set wedding_id = wid where id = oid;
  perform set_config('t.wid', wid::text, true);

  select config into c from public.weddings where id = wid;
  select array_agg(url order by sort, created_at) into urls from public.wedding_assets where order_id = oid;
  assert (select count(*) from public.wedding_assets where order_id = oid and wedding_id = wid) = 3, 'FALLO: fotos a la boda';
  assert c #>> '{event,photo}' = urls[1] and c #>> '{event,photoFocus}' = '50% 50%' and c -> 'gallery' = to_jsonb(urls[2:3]), 'FALLO: fotos en el config ' || c::text;
  assert c #>> '{story,chapters,0,photo}' = urls[2] and c #>> '{story,chapters,1,photo}' = urls[3] and not (c #> '{story,chapters,2}') ? 'photo',
    'FALLO: fotos de los capítulos ' || (c -> 'story')::text;
  assert c -> 'schedule' = '[{"time":"17:30","label":"Ceremonia","place":"Iglesia de San Juan"},{"time":"20:00","label":"Banquete"}]'::jsonb, 'FALLO: programa a la boda';
  assert c -> 'sections' = '["hero","details","schedule","rsvp"]'::jsonb, 'FALLO: sección del programa ' || (c -> 'sections')::text;
  assert c #>> '{rsvp,deadline}' = '2027-05-20' and c #>> '{rsvp,endpoint}' = '', 'FALLO: fecha límite a la boda';
  raise notice 'OK al crear su web desde el pedido, sus fotos, su programa y su fecha límite ya están dentro';
end $$;

-- Con la web creada: entra en el borrador y Luis tiene la tarea de mandar la versión nueva.
set local role service_role;
do $$
declare
  code text := current_setting('t.code'); oid uuid := current_setting('t.oid')::uuid; wid uuid := current_setting('t.wid')::uuid;
  r jsonb; t jsonb; c jsonb; p text; first_url text;
begin
  assert (public.api_tracking_data(code, '{"rsvp_deadline":"2027-05-25"}') ->> 'in_web')::boolean, 'FALLO: fecha con web';
  select config into c from public.weddings where id = wid;
  assert c #>> '{rsvp,deadline}' = '2027-05-25' and c -> 'schedule' -> 0 ->> 'time' = '17:30', 'FALLO: fecha al borrador ' || c::text;
  assert exists (select 1 from public.tasks where auto_key = 'datos:' || oid and status = 'pendiente'), 'FALLO: tarea de datos nuevos';

  r := public.api_tracking_photo_slot(code);
  assert r ->> 'folder' = 'weddings/' || wid, 'FALLO: carpeta con boda ' || r::text;
  p := 'weddings/' || wid || '/' || gen_random_uuid() || '.webp';
  r := public.api_tracking_photo_add(code, p, 'https://fotos.example/' || p, '{"mime":"image/webp"}');
  assert (r ->> 'ok')::boolean and jsonb_array_length(r -> 'photos') = 4, 'FALLO: foto con boda ' || r::text;
  select config into c from public.weddings where id = wid;
  assert c -> 'gallery' ->> 2 = 'https://fotos.example/' || p, 'FALLO: la foto nueva no está en la galería ' || (c -> 'gallery')::text;

  -- Una foto que ya salió en una versión que les mandamos no se borra de Storage.
  t := public.api_tracking(code);
  first_url := t -> 'photos' -> 0 ->> 'url';
  insert into public.wedding_proposals (wedding_id, order_id, number, template, config) select wid, oid, 1, template, config from public.weddings where id = wid;
  r := public.api_tracking_photo_delete(code, (t -> 'photos' -> 0 ->> 'id')::uuid);
  assert (r ->> 'ok')::boolean and not (r ->> 'remove_file')::boolean, 'FALLO: borrar una foto usada en una versión ' || r::text;
  select config into c from public.weddings where id = wid;
  assert c #>> '{event,photo}' <> first_url, 'FALLO: la portada borrada sigue en el borrador';
  raise notice 'OK con su web creada: fotos y fecha entran en el borrador y Luis tiene la tarea de mandar la versión nueva';
end $$;
reset role;

-- Publicada: el programa y la fecha se cambian desde su panel, no desde aquí.
update public.weddings set status = 'publicada' where id = current_setting('t.wid')::uuid;
set local role service_role;
do $$
declare code text := current_setting('t.code');
begin
  assert public.api_tracking_data(code, '{"rsvp_deadline":"2027-05-26"}') ->> 'error' = 'publicada', 'FALLO: datos con la web publicada';
  assert public.api_tracking_photo_slot(code) ->> 'error' = 'publicada', 'FALLO: fotos con la web publicada';
  assert not (public.api_tracking(code) -> 'data' ->> 'editable')::boolean, 'FALLO: editable con la web publicada';
  raise notice 'OK con la web publicada se cambia desde su panel';
end $$;
reset role;

-- Permisos: solo el servidor; el pedido de la reserva, solo el equipo.
set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
do $$
begin
  begin
    perform public.api_tracking_data(current_setting('t.code'), '{}');
    raise exception 'FALLO: la pareja llama a api_tracking_data';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.panel_reservation_order(current_setting('t.lid')::uuid);
    raise exception 'FALLO: la pareja crea pedidos';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK permisos: los datos de la pareja pasan por el servidor';
end $$;
reset role;

rollback;
