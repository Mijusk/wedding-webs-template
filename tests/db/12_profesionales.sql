-- Pruebas: programa de profesionales (código por profesional, descuento en el pedido, packs de planners,
-- fincas con cuota anual y comisiones en el panel).
begin;
update public.settings set value = jsonb_set(value, '{activo}', 'false') where key = 'lanzamiento';
insert into public.partners (code, name, kind, deal) values ('masia test', 'Masia de Prueba', 'finca', 'comision');
insert into public.partners (code, name, kind, deal, included_tier, credits, deal_price_cents)
  values ('PLANNERTEST', 'Planner de Prueba', 'planner', 'pack', 'con-cambios', 2, 69000);
insert into public.partners (code, name, kind, deal, included_tier, valid_until, deal_price_cents, show_name)
  values ('FINCATEST', 'Finca de Prueba', 'finca', 'finca', 'tal-cual', current_date + 300, 49000, false);
insert into public.partners (code, name, kind, active) values ('APAGADO', 'Ya no colabora', 'fotografo', false);

set local role service_role;
do $$
declare r jsonb; o jsonb; t jsonb; code text; oid uuid; lid uuid; i integer;
begin
  -- El código se escribe como sea (minúsculas, espacios): se guarda y se busca normalizado.
  r := public.api_partner_code(' masia-test ');
  assert (r ->> 'ok')::boolean and r ->> 'code' = 'MASIATEST' and r ->> 'name' = 'Masia de Prueba'
    and (r -> 'offer' ->> 'discount_cents')::integer = 1000 and r -> 'offer' ->> 'commission_cents' is null, 'FALLO: código ' || r::text;
  assert (public.api_partner_code('NOEXISTE') ->> 'error') = 'codigo', 'FALLO: código que no existe';
  assert (public.api_partner_code('APAGADO') ->> 'error') = 'codigo', 'FALLO: profesional desactivado';
  assert public.api_partner_code('FINCATEST') ->> 'name' is null, 'FALLO: la finca no quiere salir con su nombre';

  -- Prueba con el enlace ?ref=: se apunta en su contacto. Luego reservan Completa: 139 € − 10 €.
  r := public.api_submit_lead('{"type":"prueba","phone":"600555301","name":"Bea y Leo","nameA":"Bea","nameB":"Leo","style":"editorial"}');
  lid := (r ->> 'lead_id')::uuid;
  r := public.api_partner_attach('masiatest', lid);
  assert (r ->> 'ok')::boolean and (r ->> 'orders')::integer = 0, 'FALLO: guardar el código ' || r::text;
  assert (select partner_code = 'masiatest' and partner_id is not null from public.leads where id = lid), 'FALLO: código en el contacto';
  r := public.api_submit_lead('{"type":"reserva","phone":"600555301","name":"Bea y Leo","nameA":"Bea","nameB":"Leo","tier":"con-cambios","style":"editorial"}');
  assert (r ->> 'lead_id')::uuid = lid, 'FALLO: mismo contacto';
  o := public.api_reservation_order(lid);
  code := o ->> 'tracking_code'; oid := (o ->> 'order_id')::uuid;
  assert (select total_cents = 12900 and partner_commission_cents = 1500 and partner_id is not null from public.orders where id = oid),
    'FALLO: Completa con código 129 € ' || (select row_to_json(x)::text from public.orders x where id = oid);
  assert (select description = 'Descuento: os recomienda Masia de Prueba' and total_cents = -1000
            from public.order_lines where order_id = oid and partner_discount), 'FALLO: línea de descuento';
  assert exists (select 1 from public.activities where lead_id = lid and title like 'Les recomienda Masia de Prueba%'), 'FALLO: historial';
  -- «Sin cambios de diseño»: Esencial 79 − 10.
  assert (public.api_tracking(code) -> 'keep_as_is' ->> 'total_cents')::integer = 6900, 'FALLO: sin cambios 69 € ' || (public.api_tracking(code) -> 'keep_as_is')::text;
  t := public.api_tracking_tier(code, 'tal-cual');
  assert (t ->> 'total_cents')::integer = 6900, 'FALLO: cambiar a Esencial ' || t::text;
  assert (select count(*) = 1 from public.order_lines where order_id = oid and partner_discount), 'FALLO: un solo descuento';
  perform set_config('t.oid', oid::text, true);

  -- Código escrito al reservar, después de crear el pedido (desde su página): también descuenta.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555302","name":"Ana y Pol","nameA":"Ana","nameB":"Pol","tier":"tal-cual","style":"editorial"}');
  o := public.api_reservation_order((r ->> 'lead_id')::uuid);
  assert (select total_cents = 7900 and partner_id is null from public.orders where id = (o ->> 'order_id')::uuid), 'FALLO: sin código 79 €';
  r := public.api_tracking_partner(o ->> 'tracking_code', 'MASIATEST');
  assert (r ->> 'ok')::boolean and (r ->> 'total_cents')::integer = 6900, 'FALLO: código desde su página ' || r::text;
  r := public.api_tracking_partner(o ->> 'tracking_code', 'NOEXISTE');
  assert r ->> 'error' = 'codigo' and (select total_cents = 6900 from public.orders where id = (o ->> 'order_id')::uuid), 'FALLO: código malo no quita el bueno';

  -- Pack de planner (2 webs Completa): las dos primeras a 0 €, la tercera ya no tiene descuento.
  for i in 1..3 loop
    r := public.api_submit_lead(jsonb_build_object('type', 'reserva', 'phone', '60055531' || i, 'name', 'Pack ' || i, 'tier', 'con-cambios', 'style', 'editorial'));
    perform public.api_partner_attach('PLANNERTEST', (r ->> 'lead_id')::uuid);
    o := public.api_reservation_order((r ->> 'lead_id')::uuid);
    assert (select total_cents = case when i < 3 then 0 else 13900 end and partner_commission_cents = 0
              from public.orders where id = (o ->> 'order_id')::uuid),
      'FALLO: pack web ' || i || ' ' || (select total_cents from public.orders where id = (o ->> 'order_id')::uuid);
  end loop;
  -- Una del pack pasa a Atelier (249): paga solo la diferencia (110 €).
  t := public.api_tracking_tier((select tracking_code from public.orders o2 join public.leads l on l.id = o2.lead_id where l.names = 'Pack 1'), 'a-medida');
  assert (t ->> 'total_cents')::integer = 11000, 'FALLO: pack a Atelier paga la diferencia ' || t::text;

  -- Finca con cuota (Esencial incluida, sin su nombre): Completa paga 60 €; sin cambios, 0 €.
  r := public.api_submit_lead('{"type":"reserva","phone":"600555320","name":"Finca uno","tier":"con-cambios","style":"editorial"}');
  perform public.api_partner_attach('FINCATEST', (r ->> 'lead_id')::uuid);
  o := public.api_reservation_order((r ->> 'lead_id')::uuid);
  assert (select total_cents = 6000 from public.orders where id = (o ->> 'order_id')::uuid), 'FALLO: finca Completa 60 €';
  assert (select description = 'Incluida por Finca de Prueba (Esencial)' from public.order_lines
           where order_id = (o ->> 'order_id')::uuid and partner_discount), 'FALLO: texto de la finca';
  assert (public.api_tracking(o ->> 'tracking_code') -> 'keep_as_is' ->> 'total_cents')::integer = 0, 'FALLO: finca sin cambios 0 €';
  raise notice 'OK códigos: descuento, packs de planners y fincas en el pedido';
end $$;
reset role;

-- Pagado: el descuento ya no se toca; la comisión se puede pagar a los 14 días.
update public.orders set status = 'pagado', paid_cents = total_cents, paid_at = now() - interval '15 days'
 where id = current_setting('t.oid')::uuid;
update public.partners set discount_cents = 2000 where code = 'MASIATEST';
update public.order_lines set quantity = 1 where order_id = current_setting('t.oid')::uuid and not partner_discount;
do $$ begin
  assert (select total_cents = 6900 from public.orders where id = current_setting('t.oid')::uuid), 'FALLO: pagado y recalculado';
end $$;

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$
declare p jsonb; n integer;
begin
  select x into p from jsonb_array_elements(public.panel_partners()) x where x ->> 'code' = 'MASIATEST';
  assert (p ->> 'leads')::integer = 2 and (p ->> 'orders')::integer = 2 and (p ->> 'paid')::integer = 1
     and (p ->> 'owed_cents')::integer = 1500 and (p ->> 'paid_cents')::integer = 0, 'FALLO: resumen del panel ' || p::text;
  select x into p from jsonb_array_elements(public.panel_partners()) x where x ->> 'code' = 'PLANNERTEST';
  assert (p ->> 'used')::integer = 2 and p -> 'offer' ->> 'why' = 'sin_webs', 'FALLO: pack agotado ' || p::text;
  assert jsonb_array_length(public.panel_partner_orders((select id from public.partners where code = 'MASIATEST'))) = 2, 'FALLO: pedidos del profesional';
  n := public.panel_partner_paid(array[current_setting('t.oid')::uuid]);
  assert n = 1 and (select partner_paid_at is not null from public.orders where id = current_setting('t.oid')::uuid), 'FALLO: marcar pagada';
  select x into p from jsonb_array_elements(public.panel_partners()) x where x ->> 'code' = 'MASIATEST';
  assert (p ->> 'owed_cents')::integer = 0 and (p ->> 'paid_cents')::integer = 1500, 'FALLO: comisión pagada';
  -- El equipo ve y crea profesionales; quitar uno no borra sus pedidos.
  insert into public.partners (code, name, kind) values ('NUEVO1', 'Nuevo', 'planner');
  assert exists (select 1 from public.partners where code = 'NUEVO1'), 'FALLO: crear desde el panel';
  raise notice 'OK panel: resumen, pedidos y comisiones pagadas';
end $$;
reset role;

-- Un editor no marca comisiones pagadas.
set local role authenticated;
set local request.jwt.claims to '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}';
do $$
begin
  begin
    perform public.panel_partner_paid(array[current_setting('t.oid')::uuid], false);
    raise exception 'FALLO: un editor marca comisiones';
  exception when insufficient_privilege then raise notice 'OK solo el dueño marca comisiones';
  end;
end $$;
reset role;

set local role anon;
do $$
begin
  begin
    perform public.api_partner_code('MASIATEST');
    raise exception 'FALLO: anon lee códigos';
  exception when insufficient_privilege then raise notice 'OK anon no puede';
  end;
  assert not exists (select 1 from public.partners), 'FALLO: anon ve profesionales';
exception when insufficient_privilege then raise notice 'OK anon no ve la tabla';
end $$;
reset role;

rollback;
