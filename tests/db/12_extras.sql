-- Pruebas: extras opcionales del pedido (invitación con QR, dominio propio, segundo idioma, entrega en 24 h).
begin;
update public.settings set value = jsonb_set(value, '{activo}', 'false') where key = 'lanzamiento';

set local role service_role;
do $$
declare r jsonb; o jsonb; tc text; oid uuid; lid uuid;
begin
  -- El escaparate recibe los extras activos, con su precio.
  assert (select count(*) = 4 from jsonb_array_elements(public.api_products()) x where x ->> 'kind' = 'extra'), 'FALLO: 4 extras';
  assert (select (x ->> 'price_cents')::integer = 1500 from jsonb_array_elements(public.api_products()) x
           where x ->> 'code' = 'invitacion-qr'), 'FALLO: precio invitación';

  -- Reserva Completa (139 €) y, después, sus extras (como hace /api/lead): solo añade.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555301","name":"Ana y Leo","nameA":"Ana","nameB":"Leo","tier":"con-cambios","style":"editorial"}');
  lid := (r ->> 'lead_id')::uuid;
  o := public.api_reservation_order(lid);
  tc := o ->> 'tracking_code'; oid := (o ->> 'order_id')::uuid;
  r := public.api_tracking_extras(tc, array['invitacion-qr', 'dominio-propio', 'no-existe'], true);
  assert (r ->> 'ok')::boolean and (r ->> 'total_cents')::integer = 13900 + 1500 + 2500, 'FALLO: reserva con extras ' || r::text;
  assert (select count(*) = 2 from public.order_lines where order_id = oid and description like 'Extra · %'), 'FALLO: 2 líneas';
  assert exists (select 1 from public.activities where order_id = oid and title like 'Añaden extras: %'), 'FALLO: actividad';
  -- Repetir no duplica; solo añadir no quita.
  r := public.api_tracking_extras(tc, array['invitacion-qr'], true);
  assert (r ->> 'total_cents')::integer = 17900, 'FALLO: duplicado o quitado ' || r::text;

  -- Desde su página: dejar exactamente estos (quita dominio, añade entrega en 24 h).
  r := public.api_tracking_extras(tc, array['invitacion-qr', 'entrega-24h']);
  assert (r ->> 'total_cents')::integer = 13900 + 1500 + 2900, 'FALLO: cambiar extras ' || r::text;
  assert (select bool_and((x ->> 'on')::boolean = (x ->> 'code' in ('invitacion-qr', 'entrega-24h')))
            from jsonb_array_elements(r -> 'options') x), 'FALLO: estado ' || r::text;
  -- Leer sin cambiar.
  r := public.api_tracking_extras(tc);
  assert (r ->> 'editable')::boolean and (r ->> 'total_cents')::integer = 18300, 'FALLO: leer';

  -- Cambiar de tarifa no toca los extras; «Me la quedo» sin cambios (Esencial) tampoco.
  perform public.api_tracking_tier(tc, 'tal-cual');
  assert (select total_cents = 7900 + 1500 + 2900 from public.orders where id = oid), 'FALLO: tarifa con extras';

  -- Un extra desactivado ya no se ofrece, pero si lo llevan se sigue viendo.
  update public.products set active = false where code = 'entrega-24h';
  r := public.api_tracking_extras(tc);
  assert exists (select 1 from jsonb_array_elements(r -> 'options') x where x ->> 'code' = 'entrega-24h' and (x ->> 'on')::boolean), 'FALLO: desactivado que llevan';
  r := public.api_tracking_extras(tc, array['entrega-24h', 'invitacion-qr']);
  assert (r ->> 'total_cents')::integer = 7900 + 1500 + 2900, 'FALLO: se quita uno desactivado que mantienen ' || r::text;
  r := public.api_tracking_extras(tc, array['invitacion-qr']);
  r := public.api_tracking_extras(tc, array['entrega-24h', 'invitacion-qr']);
  assert (r ->> 'total_cents')::integer = 7900 + 1500, 'FALLO: se ha vuelto a añadir uno desactivado ' || r::text;
  assert not exists (select 1 from jsonb_array_elements(r -> 'options') x where x ->> 'code' = 'entrega-24h'), 'FALLO: se ofrece desactivado';
  update public.products set active = true where code = 'entrega-24h';

  -- Pagado: ya no se cambian.
  update public.orders set status = 'pagado', paid_cents = total_cents, paid_at = now() where id = oid;
  r := public.api_tracking_extras(tc, array['dominio-propio']);
  assert r ->> 'error' = 'pagado', 'FALLO: pagado ' || r::text;
  assert not (public.api_tracking_extras(tc) ->> 'editable')::boolean, 'FALLO: editable pagado';
  assert public.api_tracking_extras('ZZZZZZZZ') ->> 'error' = 'no_existe', 'FALLO: código';
  raise notice 'OK extras: al reservar, desde su página, con cambio de tarifa y cerrados al pagar';
end $$;
reset role;

set local role anon;
do $$
begin
  begin
    perform public.api_tracking_extras('ZZZZZZZZ');
    raise exception 'FALLO: anon ha podido llamar a api_tracking_extras';
  exception when insufficient_privilege then null;
  end;
  raise notice 'OK anon no puede';
end $$;
rollback;
