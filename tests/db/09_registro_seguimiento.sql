-- Pruebas: cuándo abren su página de seguimiento (todas las parejas) y el registro de lo que tocan
-- dentro (con la analítica aceptada), separado del escaparate.
begin;

set local role service_role;
do $$
declare r jsonb;
begin
  r := public.api_submit_lead('{"type":"reserva","phone":"600555001","name":"Nora y Leo","nameA":"Nora","nameB":"Leo",
    "tier":"con-cambios","style":"editorial","weddingDate":"2027-06-12 18:00",
    "wedding":{"template":"editorial","theme":"editorial","sections":["hero","details","rsvp"]}}');
  perform set_config('t.lid', r ->> 'lead_id', true);
end $$;
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$
declare r jsonb;
begin
  r := public.panel_reservation_order(current_setting('t.lid')::uuid);
  perform set_config('t.code', r ->> 'tracking_code', true);
  perform set_config('t.oid', r ->> 'order_id', true);
end $$;
reset role;

set local role service_role;
do $$
declare code text := current_setting('t.code'); oid uuid := current_setting('t.oid')::uuid; r jsonb;
begin
  assert (select page_opens = 0 and page_last_opened_at is null and page_tracked_from <= created_at + interval '1 minute' from public.orders where id = oid),
    'FALLO: pedido nuevo sin aperturas';

  -- La primera vez: cuenta y sale en su historial.
  r := public.api_tracking_open(substr(code, 1, 4) || '-' || substr(code, 5), 'movil');
  assert (r ->> 'counted')::boolean, 'FALLO: primera apertura ' || r::text;
  assert (select page_opens = 1 and page_first_opened_at is not null and page_last_opened_at is not null from public.orders where id = oid), 'FALLO: contador';
  assert (select count(*) = 1 from public.tracking_opens where order_id = oid and device = 'movil'), 'FALLO: apertura guardada';
  assert exists (select 1 from public.activities where order_id = oid and title = 'Han abierto su página por primera vez (desde el móvil)'), 'FALLO: historial';

  -- Al recargar enseguida no cuenta otra vez.
  r := public.api_tracking_open(code, 'movil');
  assert not (r ->> 'counted')::boolean, 'FALLO: recargar cuenta';
  assert (select page_opens = 1 from public.orders where id = oid), 'FALLO: recargar suma';

  -- Horas después: cuenta y vuelve a salir en el historial.
  update public.orders set page_last_opened_at = now() - interval '7 hours' where id = oid;
  r := public.api_tracking_open(code, 'ordenador');
  assert (r ->> 'counted')::boolean and (select page_opens = 2 from public.orders where id = oid), 'FALLO: segunda apertura';
  assert exists (select 1 from public.activities where order_id = oid and title = 'Han vuelto a abrir su página (desde el ordenador)'), 'FALLO: historial al volver';

  -- A los 40 minutos cuenta, pero no llena el historial.
  update public.orders set page_last_opened_at = now() - interval '40 minutes' where id = oid;
  r := public.api_tracking_open(code, 'nada-raro');
  assert (r ->> 'counted')::boolean and (select page_opens = 3 from public.orders where id = oid), 'FALLO: tercera apertura';
  assert (select count(*) = 2 from public.activities where order_id = oid and title like '% su página%'), 'FALLO: historial lleno';
  assert (select device is null from public.tracking_opens where order_id = oid order by id desc limit 1), 'FALLO: dispositivo raro';

  assert not (public.api_tracking_open('ZZZZZZZZ', 'movil') ->> 'ok')::boolean, 'FALLO: código que no existe';
  raise notice 'OK aperturas: cuenta una cada 30 min, sale en su historial la primera vez y cada 6 h';

  -- Una visita a su página con la analítica aceptada: área «seguimiento».
  r := public.api_registro(jsonb_build_object('v', 1, 'sid', '9a9a9a9a-0000-4000-8000-000000000001', 'vid', '9a9a9a9a-0000-4000-8000-000000000002',
         'active', 95, 'visit', jsonb_build_object('source', 'directo', 'landing_page', '/seguimiento'),
         'events', jsonb_build_array(
           jsonb_build_object('k', 'pagina', 'n', '/seguimiento', 'p', '/seguimiento', 'ago', 9000),
           jsonb_build_object('k', 'seccion', 'n', 'cambios', 'p', '/seguimiento', 'ago', 8000),
           jsonb_build_object('k', 'seccion', 'n', 'tarifa', 'p', '/seguimiento', 'ago', 7000),
           jsonb_build_object('k', 'clic', 'n', 'Me la quedo', 'p', '/seguimiento', 'd', jsonb_build_object('zona', 'me-la-quedo'), 'ago', 6000),
           jsonb_build_object('k', 'clic', 'n', 'div (vacío)', 'p', '/seguimiento', 'd', jsonb_build_object('zona', 'su-web', 'muerto', 1), 'ago', 5000),
           jsonb_build_object('k', 'evento', 'n', 'seg_me_la_quedo', 'p', '/seguimiento', 'ago', 4000))),
       '{"area":"seguimiento","device":"movil","browser":"Safari"}');
  assert (r ->> 'ok')::boolean, 'FALLO: registro ' || r::text;
  assert (select area = 'seguimiento' from public.visit_sessions where id = '9a9a9a9a-0000-4000-8000-000000000001'), 'FALLO: área';
  -- Y una del escaparate, para ver que no se mezclan.
  r := public.api_registro('{"v":1,"sid":"9a9a9a9a-0000-4000-8000-000000000003","events":[{"k":"pagina","n":"/studio/","p":"/studio/","ago":10}]}', '{"device":"movil"}');
  assert (select area = 'escaparate' from public.visit_sessions where id = '9a9a9a9a-0000-4000-8000-000000000003'), 'FALLO: área del escaparate';
end $$;
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  s jsonb; g jsonb;
begin
  s := public.registro_resumen(today, today);
  assert (s -> 'totals' ->> 'visits')::int = (select count(*) from public.visit_sessions where area = 'escaparate' and day = today and not preview),
    'FALLO: el resumen del escaparate mezcla su página ' || (s -> 'totals')::text;
  assert not exists (select 1 from jsonb_array_elements(s -> 'top_clicks') x where x ->> 'label' = 'Me la quedo'), 'FALLO: clics de su página en el escaparate';

  g := public.registro_seguimiento(today, today);
  assert (g -> 'totals' ->> 'visits')::int = 1 and (g -> 'totals' ->> 'clicks')::int = 2, 'FALLO: visitas de su página ' || (g -> 'totals')::text;
  assert (g -> 'opens' ->> 'times')::int >= 3 and (g -> 'opens' ->> 'orders')::int >= 1, 'FALLO: aperturas ' || (g -> 'opens')::text;
  assert exists (select 1 from jsonb_array_elements(g -> 'couples') x where x ->> 'names' = 'Nora y Leo' and (x ->> 'opens')::int = 3
                   and x ->> 'tier' = 'Completa' and x ->> 'devices' like '%movil%'), 'FALLO: pareja ' || (g -> 'couples')::text;
  assert exists (select 1 from jsonb_array_elements(g -> 'zones') x where x ->> 'zone' = 'cambios' and (x ->> 'seen')::int = 1 and (x ->> 'clicked')::int = 0), 'FALLO: partes vistas sin tocar';
  assert exists (select 1 from jsonb_array_elements(g -> 'zones') x where x ->> 'zone' = 'me-la-quedo' and (x ->> 'clicked')::int = 1), 'FALLO: partes tocadas';
  assert exists (select 1 from jsonb_array_elements(g -> 'bad_clicks') x where x ->> 'zone' = 'su-web'), 'FALLO: clics sin efecto';
  assert exists (select 1 from jsonb_array_elements(g -> 'events') x where x ->> 'name' = 'seg_me_la_quedo'), 'FALLO: eventos';
  assert (select count(*) >= 1 from public.tracking_opens), 'FALLO: el equipo no ve las aperturas';
  raise notice 'OK registro de su página: aparte del escaparate, con lo que ven y lo que tocan';
end $$;
reset role;

-- Solo el servidor apunta aperturas; solo los administradores leen el registro.
set local role anon;
do $$
begin
  begin
    perform public.api_tracking_open(current_setting('t.code'), 'movil');
    raise exception 'FALLO: anon apunta aperturas';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.registro_seguimiento(current_date, current_date);
    raise exception 'FALLO: anon lee el registro';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK permisos: aperturas solo desde el servidor';
end $$;
reset role;

rollback;
