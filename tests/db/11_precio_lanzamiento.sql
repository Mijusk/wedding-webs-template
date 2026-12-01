-- Pruebas: precio de lanzamiento (plazas) y descuento por dejar enseñar su web como ejemplo.
begin;
update public.settings set value = '{"activo": true, "hasta": "2999-12-31T23:59:59+01:00", "plazas": 10,
  "precios": {"tal-cual": 5900, "con-cambios": 9900}, "ejemplo_cents": 1000}'::jsonb where key = 'lanzamiento';
-- Las plazas se cuentan sobre los pedidos de lanzamiento que ya haya (ninguno en la base de pruebas).
update public.orders set launch = false;

set local role service_role;
do $$
declare r jsonb; o jsonb; e jsonb; t jsonb; code text; oid uuid; lid uuid; n integer;
begin
  -- El escaparate ve los precios de lanzamiento y las plazas.
  assert (select (x ->> 'price_cents')::integer = 5900 and (x ->> 'launch')::boolean
            from jsonb_array_elements(public.api_products()) x where x ->> 'code' = 'tal-cual'), 'FALLO: escaparate 59 €';
  assert (select (x ->> 'price_cents')::integer = 24900 and not (x ->> 'launch')::boolean
            from jsonb_array_elements(public.api_products()) x where x ->> 'code' = 'a-medida'), 'FALLO: Atelier sin cambios';
  assert (public.api_launch() ->> 'left')::integer = 10, 'FALLO: 10 plazas ' || public.api_launch()::text;

  -- Reserva Esencial con plaza: 59 €.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555201","name":"Lía y Tom","nameA":"Lía","nameB":"Tom","tier":"tal-cual","style":"editorial"}');
  lid := (r ->> 'lead_id')::uuid;
  o := public.api_reservation_order(lid);
  code := o ->> 'tracking_code'; oid := (o ->> 'order_id')::uuid;
  assert (select launch and total_cents = 5900 from public.orders where id = oid), 'FALLO: pedido 59 €';
  assert (public.api_launch() ->> 'left')::integer = 9, 'FALLO: quedan 9';
  e := public.api_tracking_launch(code);
  assert (e ->> 'launch')::boolean and (e -> 'example' ->> 'available')::boolean and not (e -> 'example' ->> 'on')::boolean
    and (e -> 'example' ->> 'discount_cents')::integer = 1000, 'FALLO: estado ' || e::text;

  -- Casilla de ejemplo: 10 € menos, con su consentimiento apuntado.
  r := public.api_tracking_example(code, true, 'Podéis enseñar nuestra web como ejemplo.', '1.2.3.4', 'test');
  assert (r ->> 'ok')::boolean and (r ->> 'total_cents')::integer = 4900, 'FALLO: ejemplo 49 € ' || r::text;
  assert (select count(*) = 1 from public.consents where purpose = 'web_ejemplo' and granted and source like 'seguimiento %'), 'FALLO: consentimiento';
  r := public.api_tracking_example(code, true);
  assert (r ->> 'repetido')::boolean and (select total_cents = 4900 from public.orders where id = oid), 'FALLO: doble descuento';

  -- Pasar a Completa: 99 € de lanzamiento, menos el ejemplo.
  t := public.api_tracking_tier(code, 'con-cambios');
  assert (t ->> 'total_cents')::integer = 8900, 'FALLO: Completa lanzamiento ' || t::text;
  assert (select (x ->> 'price_cents')::integer = 9900 and (x ->> 'launch')::boolean
            from jsonb_array_elements(app.tracking_tiers((select x from public.orders x where id = oid)) -> 'options') x
           where x ->> 'code' = 'con-cambios'), 'FALLO: opciones con lanzamiento';
  -- Completa sin cambios = Esencial de lanzamiento.
  assert (app.keep_as_is((select x from public.orders x where id = oid)) ->> 'total_cents')::integer = 4900, 'FALLO: me la quedo de lanzamiento';

  -- Quitar el permiso antes de pagar: vuelve el precio y Luis tiene la tarea.
  r := public.api_tracking_example(code, false);
  assert (r ->> 'total_cents')::integer = 9900, 'FALLO: quitar ejemplo ' || r::text;
  assert exists (select 1 from public.tasks where auto_key = 'ejemplo:' || oid and status = 'pendiente'), 'FALLO: tarea de quitarla';
  assert not (public.api_tracking_launch(code) -> 'example' ->> 'on')::boolean, 'FALLO: sigue marcada';
  -- Volver a darlo cierra la tarea.
  perform public.api_tracking_example(code, true);
  assert not exists (select 1 from public.tasks where auto_key = 'ejemplo:' || oid and status = 'pendiente'), 'FALLO: tarea sigue';

  -- Ya pagado: el permiso se puede quitar, pero el descuento se queda (no se devuelve ni se cobra).
  update public.orders set status = 'pagado', paid_cents = total_cents, paid_at = now() where id = oid;
  r := public.api_tracking_example(code, false);
  assert (r ->> 'ok')::boolean and (r ->> 'total_cents')::integer = 8900, 'FALLO: pagado ' || r::text;

  -- Atelier no tiene precio de lanzamiento ni ocupa plaza.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555202","name":"Ana y Leo","nameA":"Ana","nameB":"Leo","tier":"a-medida","style":"editorial"}');
  o := public.api_reservation_order((r ->> 'lead_id')::uuid);
  assert (select not launch and total_cents = 24900 from public.orders where id = (o ->> 'order_id')::uuid), 'FALLO: Atelier';
  r := public.api_tracking_example(o ->> 'tracking_code', true);
  assert r ->> 'error' = 'no_disponible', 'FALLO: Atelier sin casilla ' || r::text;

  -- Sin plazas: precio normal.
  n := 0;
  update public.settings set value = jsonb_set(value, '{plazas}', '1') where key = 'lanzamiento';
  assert not (public.api_launch() ->> 'active')::boolean, 'FALLO: sigue activo sin plazas';
  r := public.api_submit_lead('{"type":"reserva","phone":"600555203","name":"Eva y Max","nameA":"Eva","nameB":"Max","tier":"tal-cual","style":"editorial"}');
  o := public.api_reservation_order((r ->> 'lead_id')::uuid);
  assert (select not launch and total_cents = 7900 from public.orders where id = (o ->> 'order_id')::uuid), 'FALLO: sin plazas 79 €';
  assert (public.api_tracking_launch(o ->> 'tracking_code') -> 'example' ->> 'available') = 'false', 'FALLO: casilla sin lanzamiento';
  raise notice 'OK precio de lanzamiento, plazas y descuento por ejemplo';
end $$;
reset role;

-- Nadie de fuera puede tocarlo.
set local role anon;
do $$
begin
  begin
    perform public.api_tracking_example('XXXXXXXX', true);
    raise exception 'FALLO: anon puede marcar el ejemplo';
  exception when insufficient_privilege then raise notice 'OK anon no puede';
  end;
end $$;
reset role;

rollback;
