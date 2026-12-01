-- Cambiar de tarifa desde el seguimiento (decidido por Luis el 1/12/2026).
--
-- Hasta que pagan, la pareja se mueve cuando quiera entre Esencial, Completa y Atelier desde su página.
-- Si pulsaron «Me la quedo» (y pasó a Esencial) y luego quieren cambios, vuelven a la Completa con un
-- botón: se reabre la revisión y pueden pedir cambios otra vez.
--
-- Reglas:
--   · Solo antes de pagar (pedido pendiente de pago y nada pagado) y con la web sin publicar.
--   · A una tarifa sin rondas (Esencial) solo si no han pedido cambios de diseño (los «No se hará» no cuentan).
--   · A una tarifa con menos rondas, solo si no han usado más de las que tiene.
--   · Pasar a una tarifa con cambios reabre la revisión: quita el «Me la quedo» y la tarea de cobrar y publicar.
--   · Atelier es «desde»: se pone su precio base y Luis tiene una tarea para hablar con ellos.
--
-- Cambia:
--   · app.tracking_tiers(pedido)       las tarifas que pueden elegir, la suya y por qué no alguna.
--   · api_tracking_tiers(código)       lo mismo para su página (la API lo añade a lo que devuelve).
--   · api_tracking_tier(código, tarifa) el cambio: la línea del pedido (el total se recalcula solo) y el lead.

create or replace function app.tracking_tiers(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cur public.products;
  used integer;
  any_change boolean;
  locked text;
begin
  if o.id is null then return null; end if;
  select pr.* into cur from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  locked := case
    when o.status in ('cancelado', 'reembolsado', 'borrador') then 'cerrado'
    when o.status <> 'pendiente_pago' or o.paid_cents > 0 then 'pagado'
    when exists (select 1 from public.weddings w where w.id = o.wedding_id and w.status in ('publicada', 'archivada')) then 'publicada'
    when cur.id is null then 'sin_tarifa' end;
  select count(distinct r.proposal_id) into used from public.change_requests r
   where r.order_id = o.id and r.kind = 'cambio' and r.proposal_id is not null and r.status <> 'descartado';
  any_change := exists (select 1 from public.change_requests r where r.order_id = o.id and r.kind = 'cambio' and r.status <> 'descartado');
  return jsonb_build_object('current', cur.code, 'locked', locked, 'used', used,
    'options', coalesce((select jsonb_agg(jsonb_build_object(
        'code', p.code, 'name', p.name, 'price_cents', p.price_cents, 'from', p.price_is_from,
        'rounds', p.revision_rounds, 'includes', p.includes, 'current', p.id = cur.id,
        'blocked', case when p.id = cur.id then null
                        when p.revision_rounds = 0 and any_change then 'cambios'
                        when p.revision_rounds is not null and used > p.revision_rounds then 'rondas' end)
        order by p.sort, p.price_cents)
      from public.products p where p.kind = 'plan' and (p.active or p.id = cur.id)), '[]'::jsonb));
end $$;
grant execute on function app.tracking_tiers(public.orders) to service_role;

create or replace function public.api_tracking_tiers(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return app.tracking_tiers(app.order_by_code(p_code));
end $$;

create or replace function public.api_tracking_tier(p_code text, p_tier text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  t jsonb;
  opt jsonb;
  prod public.products;
  cur public.products;
  ln public.order_lines;
  pr public.wedding_proposals;
  reopened boolean := false;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into o from public.orders where id = o.id for update;
  t := app.tracking_tiers(o);
  if t ->> 'locked' is not null then return jsonb_build_object('ok', false, 'error', t ->> 'locked'); end if;
  select * into prod from public.products where code = p_tier and kind = 'plan' and active;
  if prod.id is null then return jsonb_build_object('ok', false, 'error', 'tarifa'); end if;
  if prod.code = t ->> 'current' then
    return jsonb_build_object('ok', true, 'repetido', true, 'to', prod.name, 'total_cents', o.total_cents);
  end if;
  select x.value into opt from jsonb_array_elements(t -> 'options') x where x.value ->> 'code' = prod.code;
  if opt ->> 'blocked' is not null then return jsonb_build_object('ok', false, 'error', opt ->> 'blocked'); end if;

  select ol.* into ln from public.order_lines ol join public.products p on p.id = ol.product_id
   where ol.order_id = o.id and p.kind = 'plan' order by ol.position limit 1;
  select * into cur from public.products where id = ln.product_id;
  update public.order_lines set product_id = prod.id, description = 'Web de boda · ' || prod.name,
         unit_price_cents = prod.price_cents, vat_rate_bp = prod.vat_rate_bp
   where id = ln.id;

  -- A una tarifa con cambios: si ya habían dicho «Me la quedo», vuelven a revisar y pueden pedir cambios.
  if prod.revision_rounds is distinct from 0 then
    select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
    if o.approved_at is not null or pr.approved_at is not null then
      update public.orders set approved_at = null where id = o.id;
      if pr.approved_at is not null then update public.wedding_proposals set approved_at = null where id = pr.id; end if;
      perform app.close_auto_task('publicar:' || o.id);
      reopened := true;
    end if;
  end if;
  update public.leads set tier = prod.code where id = o.lead_id;

  select * into o from public.orders where id = o.id;
  nm := app.order_names(o);
  perform app.log_activity('reserva', 'Cambian de tarifa desde su página: de ' || cur.name || ' a ' || prod.name
      || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents) || ')'
      || case when reopened then '. Quitan el «Me la quedo» para pedir cambios' else '' end,
    null, jsonb_build_object('de', cur.code, 'a', prod.code), o.lead_id, o.client_id, o.wedding_id, o.id);
  if prod.price_is_from then
    perform app.auto_task('tarifa:' || o.id, 'Hablar con ' || nm || ': han elegido ' || prod.name,
      'Lo han elegido desde su página de seguimiento. El pedido queda en ' || app.eur(o.total_cents)
        || ' (precio desde): si el diseño cuesta más, ajusta la línea del pedido antes de que paguen.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  else
    perform app.close_auto_task('tarifa:' || o.id);
  end if;
  return jsonb_build_object('ok', true, 'from', cur.name, 'to', prod.name, 'from_price', prod.price_is_from,
    'rounds', prod.revision_rounds, 'reopened', reopened, 'total_cents', o.total_cents, 'names', nm,
    'number', o.number, 'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;

grant execute on function public.api_tracking_tiers(text) to service_role;
grant execute on function public.api_tracking_tier(text, text) to service_role;
revoke execute on function public.api_tracking_tiers(text) from public, anon, authenticated;
revoke execute on function public.api_tracking_tier(text, text) from public, anon, authenticated;
