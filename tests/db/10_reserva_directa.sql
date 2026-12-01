-- Pruebas: al reservar en el escaparate se crea su ficha y su pedido (api_reservation_order), y el
-- panel sigue pudiendo crearlo (panel_reservation_order) sin duplicar.
begin;
-- Precios normales (sin el de lanzamiento): lo prueba 11_precio_lanzamiento.sql.
update public.settings set value = jsonb_set(value, '{activo}', 'false') where key = 'lanzamiento';

set local role service_role;
do $$
declare r jsonb; o jsonb; again jsonb; lid uuid;
begin
  -- Una prueba sin reservar no crea pedido.
  r := public.api_submit_lead('{"type":"prueba","phone":"600555101","name":"Eva y Teo","nameA":"Eva","nameB":"Teo","style":"editorial"}');
  o := public.api_reservation_order((r ->> 'lead_id')::uuid);
  assert o ->> 'error' = 'sin_reserva', 'FALLO: una prueba no crea pedido ' || o::text;

  -- Reserva Esencial: ficha, pedido con su tarifa y su código.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555102","name":"Sara y Dani","nameA":"Sara","nameB":"Dani",
    "tier":"tal-cual","style":"editorial","wedding":{"template":"editorial","theme":"editorial","sections":["hero"]}}');
  lid := (r ->> 'lead_id')::uuid;
  o := public.api_reservation_order(lid);
  assert (o ->> 'ok')::boolean and (o ->> 'created')::boolean and o ->> 'tracking_code' ~ '^[2-9A-HJKMNP-Z]{8}$', 'FALLO: pedido de la reserva ' || o::text;
  assert (select l.client_id is not null and l.status = 'esperando_pago' from public.leads l where l.id = lid), 'FALLO: lead convertido';
  assert (select x.status = 'pendiente_pago' and x.total_cents = 7900 and x.client_id = (select client_id from public.leads where id = lid)
            from public.orders x where x.id = (o ->> 'order_id')::uuid), 'FALLO: pedido Esencial 79 €';
  assert exists (select 1 from public.activities where order_id = (o ->> 'order_id')::uuid and title like 'Han reservado y ya están en su página: Esencial%'),
    'FALLO: historial de la reserva';
  assert public.api_tracking(o ->> 'tracking_code') is not null, 'FALLO: su página no se abre';

  -- Volver a reservar (o el panel después) no crea otro pedido.
  again := public.api_reservation_order(lid);
  assert not (again ->> 'created')::boolean and again ->> 'order_id' = o ->> 'order_id', 'FALLO: segundo pedido ' || again::text;
  assert (select count(*) = 1 from public.orders where lead_id = lid), 'FALLO: pedidos duplicados';
  perform set_config('t.lid', lid::text, true);
  perform set_config('t.oid', o ->> 'order_id', true);

  -- Atelier: deja a Luis la tarea de hablar con ellos.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555103","name":"Ana y Jon","nameA":"Ana","nameB":"Jon","tier":"a-medida","style":"editorial"}');
  o := public.api_reservation_order((r ->> 'lead_id')::uuid);
  assert exists (select 1 from public.tasks where order_id = (o ->> 'order_id')::uuid and title like 'Hablar con % han reservado Atelier'),
    'FALLO: tarea de Atelier';
  raise notice 'OK reserva directa: pedido, sin duplicar y Atelier';
end $$;
reset role;

-- El panel devuelve el mismo pedido.
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$
declare r jsonb;
begin
  r := public.panel_reservation_order(current_setting('t.lid')::uuid);
  assert not (r ->> 'created')::boolean and r ->> 'order_id' = current_setting('t.oid'), 'FALLO: panel duplica ' || r::text;
  raise notice 'OK panel_reservation_order sigue igual';
end $$;
reset role;

-- Nadie de fuera puede llamarlo.
set local role anon;
do $$
begin
  begin
    perform public.api_reservation_order(current_setting('t.lid')::uuid);
    raise exception 'FALLO: anon puede crear pedidos';
  exception when insufficient_privilege then raise notice 'OK anon no puede';
  end;
end $$;
reset role;

rollback;
