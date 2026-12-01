-- Pruebas: hasta que pagan, la pareja se mueve entre Esencial, Completa y Atelier desde su seguimiento.
-- Si dijo «Me la quedo» (y pasó a Esencial), volver a la Completa reabre la revisión.
begin;
-- Precios normales (sin el de lanzamiento): lo prueba 11_precio_lanzamiento.sql.
update public.settings set value = jsonb_set(value, '{activo}', 'false') where key = 'lanzamiento';

set local role service_role;
do $$
declare r jsonb;
begin
  r := public.api_submit_lead('{"type":"reserva","phone":"600444001","name":"Carla y Dani","nameA":"Carla","nameB":"Dani",
    "tier":"con-cambios","style":"editorial","weddingDate":"2027-07-03 18:00",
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
declare
  code text := current_setting('t.code'); oid uuid := current_setting('t.oid')::uuid; lid uuid := current_setting('t.lid')::uuid;
  t jsonb; r jsonb;
begin
  t := public.api_tracking_tiers(code);
  assert t ->> 'current' = 'con-cambios' and t ->> 'locked' is null and jsonb_array_length(t -> 'options') = 3
     and (select bool_and(x ->> 'blocked' is null) from jsonb_array_elements(t -> 'options') x)
     and t -> 'options' -> 0 ->> 'code' = 'tal-cual' and (t -> 'options' -> 2 ->> 'from')::boolean,
    'FALLO: las tres tarifas ' || t::text;
  assert public.api_tracking_tiers('ZZZZZZZZ') is null, 'FALLO: código que no existe';

  -- «Me la quedo» sin cambios: pasa a Esencial y queda aprobada, con la tarea de cobrar.
  r := public.api_tracking_approve(code, null);
  assert (r ->> 'ok')::boolean and (r ->> 'total_cents')::int = 7900, 'FALLO: me la quedo ' || r::text;
  assert public.api_tracking_tiers(code) ->> 'current' = 'tal-cual', 'FALLO: ahora es Esencial';

  -- «No, queremos cambios»: vuelve a la Completa, se quita el «Me la quedo» y la tarea de cobrar.
  r := public.api_tracking_tier(code, 'con-cambios');
  assert (r ->> 'ok')::boolean and (r ->> 'reopened')::boolean and (r ->> 'total_cents')::int = 13900 and r ->> 'from' = 'Esencial' and r ->> 'to' = 'Completa',
    'FALLO: volver a la Completa ' || r::text;
  assert (select approved_at is null and total_cents = 13900 from public.orders where id = oid), 'FALLO: el pedido sigue aprobado';
  assert (select description = 'Web de boda · Completa' from public.order_lines where order_id = oid), 'FALLO: línea del pedido';
  assert not exists (select 1 from public.tasks where auto_key = 'publicar:' || oid and status = 'pendiente'), 'FALLO: sigue la tarea de cobrar';
  assert (select tier = 'con-cambios' from public.leads where id = lid), 'FALLO: el contacto no cambia de tarifa';
  assert public.api_tracking(code) -> 'keep_as_is' ->> 'code' = 'tal-cual', 'FALLO: sin cambios vuelve a poder quedársela como Esencial';
  assert (public.api_tracking_tier(code, 'con-cambios') ->> 'repetido')::boolean, 'FALLO: la misma tarifa';
  assert public.api_tracking_tier(code, 'oro') ->> 'error' = 'tarifa', 'FALLO: tarifa que no existe';
  assert exists (select 1 from public.activities where order_id = oid and title like 'Cambian de tarifa desde su página: de Esencial a Completa%'), 'FALLO: actividad';
  raise notice 'OK «Me la quedo» y luego «queremos cambios»: vuelve a la Completa (139 €) y a revisar';

  -- Con un cambio de diseño pedido, ya no pueden pasar a Esencial.
  assert (public.api_tracking_request(code, 'cambio', 'El color, más clarito') ->> 'ok')::boolean, 'FALLO: pedir un cambio';
  t := public.api_tracking_tiers(code);
  assert (select x ->> 'blocked' from jsonb_array_elements(t -> 'options') x where x ->> 'code' = 'tal-cual') = 'cambios', 'FALLO: Esencial bloqueada ' || t::text;
  assert public.api_tracking_tier(code, 'tal-cual') ->> 'error' = 'cambios', 'FALLO: pasar a Esencial con cambios';

  -- Atelier: precio desde y tarea para Luis; al volver, se cierra.
  r := public.api_tracking_tier(code, 'a-medida');
  assert (r ->> 'ok')::boolean and not (r ->> 'reopened')::boolean and (r ->> 'from_price')::boolean and (r ->> 'total_cents')::int = 24900,
    'FALLO: pasar a Atelier ' || r::text;
  assert exists (select 1 from public.tasks where auto_key = 'tarifa:' || oid and status = 'pendiente'), 'FALLO: tarea de Atelier';
  assert (public.api_tracking_tier(code, 'con-cambios') ->> 'ok')::boolean, 'FALLO: de Atelier a Completa';
  assert not exists (select 1 from public.tasks where auto_key = 'tarifa:' || oid and status = 'pendiente'), 'FALLO: sigue la tarea de Atelier';
  raise notice 'OK Atelier: precio desde, tarea para Luis; con cambios pedidos ya no se puede pasar a Esencial';
end $$;
reset role;

-- Con rondas usadas: a una tarifa con menos rondas, no.
do $$
declare oid uuid := current_setting('t.oid')::uuid; wid uuid; i integer; pid uuid;
begin
  insert into public.weddings (slug, template, config, lead_id, client_id)
  values ('carla-y-dani', 'editorial', '{"event":{"couple":["Carla","Dani"]},"sections":["hero"]}', current_setting('t.lid')::uuid,
          (select client_id from public.orders where id = oid))
  returning id into wid;
  update public.orders set wedding_id = wid where id = oid;
  for i in 1..3 loop
    insert into public.wedding_proposals (wedding_id, order_id, number, template, config) values (wid, oid, i, 'editorial', '{}') returning id into pid;
    insert into public.change_requests (order_id, wedding_id, proposal_id, kind, message) values (oid, wid, pid, 'cambio', 'Cambio ' || i);
  end loop;
  update public.wedding_proposals set approved_at = now() where wedding_id = wid and number = 3;
  update public.orders set approved_at = now() where id = oid;
  perform set_config('t.wid', wid::text, true);
end $$;

set local role service_role;
do $$
declare code text := current_setting('t.code'); oid uuid := current_setting('t.oid')::uuid; t jsonb; r jsonb;
begin
  -- (3 rondas usadas en Completa: solo se puede en los datos de prueba, pero vale para la regla.)
  t := public.api_tracking_tiers(code);
  assert (t ->> 'used')::int = 3, 'FALLO: rondas usadas ' || t::text;
  r := public.api_tracking_tier(code, 'a-medida');
  assert (r ->> 'ok')::boolean and (r ->> 'reopened')::boolean, 'FALLO: a Atelier con la versión aprobada ' || r::text;
  assert (select approved_at is null from public.wedding_proposals where wedding_id = current_setting('t.wid')::uuid and number = 3), 'FALLO: la versión sigue aprobada';
  t := public.api_tracking_tiers(code);
  assert (select x ->> 'blocked' from jsonb_array_elements(t -> 'options') x where x ->> 'code' = 'con-cambios') = 'rondas', 'FALLO: Completa bloqueada ' || t::text;
  assert public.api_tracking_tier(code, 'con-cambios') ->> 'error' = 'rondas', 'FALLO: bajar con rondas usadas';
  raise notice 'OK rondas: con 3 rondas usadas no se baja a la Completa (2); subir a Atelier reabre la versión aprobada';
end $$;
reset role;

-- Pagado o publicado: ya no se cambia desde aquí.
update public.orders set paid_cents = 1000 where id = current_setting('t.oid')::uuid;
set local role service_role;
do $$
declare code text := current_setting('t.code');
begin
  assert public.api_tracking_tiers(code) ->> 'locked' = 'pagado', 'FALLO: pagado bloquea';
  assert public.api_tracking_tier(code, 'con-cambios') ->> 'error' = 'pagado', 'FALLO: cambiar pagado';
end $$;
reset role;
update public.orders set paid_cents = 0 where id = current_setting('t.oid')::uuid;
update public.weddings set status = 'publicada' where id = current_setting('t.wid')::uuid;
set local role service_role;
do $$
begin
  assert public.api_tracking_tier(current_setting('t.code'), 'con-cambios') ->> 'error' = 'publicada', 'FALLO: cambiar publicada';
  raise notice 'OK pagado o publicado: la tarifa ya no se cambia desde su página';
end $$;
reset role;

-- Solo el servidor.
set local role anon;
do $$
begin
  begin
    perform public.api_tracking_tier(current_setting('t.code'), 'tal-cual');
    raise exception 'FALLO: anon cambia la tarifa';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.api_tracking_tiers(current_setting('t.code'));
    raise exception 'FALLO: anon ve las tarifas';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK permisos: cambiar de tarifa solo desde el servidor';
end $$;
reset role;

rollback;
