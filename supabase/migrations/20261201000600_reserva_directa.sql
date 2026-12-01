-- Reservar y entrar directamente en su página (decidido por Luis el 1/12/2026).
--
-- Antes, una reserva del escaparate solo apuntaba el contacto y Luis les escribía por WhatsApp con su
-- enlace (el panel creaba el pedido al abrir ese mensaje). Ahora, al reservar, el servidor crea su
-- ficha de cliente y su pedido con la tarifa elegida, y el escaparate les lleva a su página de
-- seguimiento: Esencial, directos al pago; Completa y Atelier, a «¿Qué queréis cambiar?».
--
-- Cambia:
--   · app.reservation_order(lead, origen)   crea (o devuelve) el pedido de una reserva. Lo que hacía
--                                            panel_reservation_order, ahora compartido.
--   · panel_reservation_order(lead)          igual que antes (el panel, con «Mandarles su enlace»).
--   · api_reservation_order(lead)            nuevo, solo desde el servidor (/api/lead al reservar).

create or replace function app.reservation_order(p_lead_id uuid, p_auto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  c public.clients;
  o public.orders;
  prod public.products;
begin
  select * into l from public.leads where id = p_lead_id for update;
  if l.id is null then return jsonb_build_object('ok', false, 'error', 'lead'); end if;
  select x.* into o from public.orders x
   where (x.lead_id = l.id or (l.client_id is not null and x.client_id = l.client_id))
     and x.status not in ('cancelado', 'reembolsado', 'borrador')
   order by x.created_at desc limit 1;
  if o.id is not null then
    return jsonb_build_object('ok', true, 'created', false, 'tracking_code', o.tracking_code, 'number', o.number, 'order_id', o.id);
  end if;
  select * into prod from public.products where code = l.tier and kind = 'plan' and active;
  if prod.id is null then return jsonb_build_object('ok', false, 'error', 'tarifa'); end if;

  if l.client_id is not null then select * into c from public.clients where id = l.client_id; end if;
  if c.id is null then
    insert into public.clients (display_name, email, phone)
    values (coalesce(nullif(btrim(l.names), ''), l.email, l.phone), nullif(lower(btrim(coalesce(l.email, ''))), ''), l.phone)
    returning * into c;
    perform app.log_activity('sistema', 'Convertido en cliente' || case when p_auto then ' al reservar' else '' end, null, '{}'::jsonb, l.id, c.id);
  end if;
  update public.leads set client_id = c.id, status = case when status = 'ganado' then status else 'esperando_pago' end where id = l.id;
  update public.weddings set client_id = c.id where lead_id = l.id and client_id is null;

  insert into public.orders (client_id, lead_id, status, source, wedding_id)
  values (c.id, l.id, 'pendiente_pago', 'escaparate',
          (select w.id from public.weddings w where w.lead_id = l.id and w.status <> 'archivada' order by w.created_at desc limit 1))
  returning * into o;
  insert into public.order_lines (order_id, product_id, description, unit_price_cents, vat_rate_bp)
  values (o.id, prod.id, 'Web de boda · ' || prod.name, prod.price_cents, prod.vat_rate_bp);
  select * into o from public.orders where id = o.id;
  perform app.log_activity('reserva',
    case when p_auto then 'Han reservado y ya están en su página: ' else 'Pedido creado para mandarles su enlace: ' end
      || prod.name || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents) || ')',
    null, jsonb_build_object('pedido', o.number), l.id, c.id, o.wedding_id, o.id);
  -- Atelier es «desde»: hay que hablar con ellos del diseño y del precio antes de que paguen.
  if prod.price_is_from then
    perform app.auto_task('tarifa:' || o.id, 'Hablar con ' || app.order_names(o) || ': han reservado ' || prod.name,
      'Han reservado desde el escaparate. El pedido queda en ' || app.eur(o.total_cents)
        || ' (precio desde): si el diseño cuesta más, ajusta la línea del pedido antes de que paguen.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'created', true, 'tracking_code', o.tracking_code, 'number', o.number, 'order_id', o.id);
end $$;
revoke execute on function app.reservation_order(uuid, boolean) from public, anon, authenticated;

create or replace function public.panel_reservation_order(p_lead_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform app.require_staff();
  r := app.reservation_order(p_lead_id, false);
  if r ->> 'error' = 'lead' then raise exception 'Lead no encontrado.'; end if;
  return r;
end $$;
revoke execute on function public.panel_reservation_order(uuid) from public, anon;
grant execute on function public.panel_reservation_order(uuid) to authenticated;

-- Al reservar en el escaparate (/api/lead): solo reservas de verdad, con tarifa.
create or replace function public.api_reservation_order(p_lead_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if not exists (select 1 from public.leads where id = p_lead_id and reserved_at is not null) then
    return jsonb_build_object('ok', false, 'error', 'sin_reserva');
  end if;
  return app.reservation_order(p_lead_id, true);
end $$;
revoke execute on function public.api_reservation_order(uuid) from public, anon, authenticated;
grant execute on function public.api_reservation_order(uuid) to service_role;
