-- Pruebas: «sin contestar» (15/12/2026). Una reserva pasa sola a «Esperando pago», pero tiene que salir
-- en «Por contestar» y en el resumen de las 8:00 hasta que alguien del equipo les escribe.
begin;
set local role service_role;
do $$
declare r jsonb; lid uuid; nid uuid; w jsonb;
begin
  r := public.api_submit_lead('{"type":"reserva","phone":"600777101","name":"Najwa y Marc","nameA":"Najwa","nameB":"Marc","tier":"tal-cual","style":"editorial"}');
  lid := (r ->> 'lead_id')::uuid;
  perform public.api_reservation_order(lid);
  assert (select status = 'esperando_pago' from public.leads where id = lid), 'FALLO: la reserva no pasó a esperando pago';
  assert app.lead_sin_contestar(lid), 'FALLO: reserva recién hecha cuenta como contestada';

  r := public.api_submit_lead('{"type":"prueba","phone":"600777102","name":"Eva y Teo","nameA":"Eva","nameB":"Teo","style":"editorial"}');
  nid := (r ->> 'lead_id')::uuid;
  assert app.lead_sin_contestar(nid), 'FALLO: prueba nueva cuenta como contestada';

  w := public.api_leads_waiting(now() - interval '1 hour');
  assert w @> jsonb_build_array(jsonb_build_object('id', lid, 'reserva', true)), 'FALLO: la reserva no sale en el resumen de las 8:00 ' || w::text;
  assert w @> jsonb_build_array(jsonb_build_object('id', nid, 'reserva', false)), 'FALLO: la prueba no sale en el resumen de las 8:00';

  -- Luis pulsa «Escribir por WhatsApp» en el aviso: sale de las dos listas.
  perform public.api_lead_write(lid, true);
  assert not app.lead_sin_contestar(lid), 'FALLO: después del WhatsApp sigue sin contestar';
  assert not public.api_leads_waiting(now() - interval '1 hour') @> jsonb_build_array(jsonb_build_object('id', lid)), 'FALLO: sigue en el resumen';
  perform set_config('t.nid', nid::text, true);
  perform set_config('t.lid', lid::text, true);
  raise notice 'OK una reserva sale sin contestar hasta el primer WhatsApp (resumen de las 8:00 incluido)';
end $$;
reset role;

-- El Inicio del panel (dueño): la prueba nueva sí, la reserva ya contestada no.
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$
declare d jsonb := public.dashboard_summary();
begin
  assert d -> 'leads_nuevos' @> jsonb_build_array(jsonb_build_object('id', current_setting('t.nid'))), 'FALLO: Inicio sin la prueba nueva';
  assert not d -> 'leads_nuevos' @> jsonb_build_array(jsonb_build_object('id', current_setting('t.lid'))), 'FALLO: Inicio con la reserva ya contestada';
  -- Un cambio de estado hecho por Luis también cuenta como contestada.
  update public.leads set status = 'contactado' where id = current_setting('t.nid')::uuid;
  assert not app.lead_sin_contestar(current_setting('t.nid')::uuid), 'FALLO: tras cambiar el estado sigue sin contestar';
  raise notice 'OK «Por contestar» del panel usa la misma regla';
end $$;
reset role;

-- Una pareja (o cualquiera sin ser del equipo) no puede preguntar por leads.
set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
do $$
begin
  assert not app.lead_sin_contestar((select id from public.leads limit 1)), 'FALLO: una pareja ve el estado de un lead';
  raise notice 'OK solo el equipo y el servidor';
end $$;
reset role;
rollback;
