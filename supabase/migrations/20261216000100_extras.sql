-- Extras opcionales al reservar (16/12/2026, hilo «Hacer que la oferta gane a las webs gratis»).
--
-- Al reservar (escaparate: «Me la quedo» y el formulario de tarifas) y en su página de seguimiento,
-- antes de pagar, la pareja puede añadir extras con precio cerrado (IVA incluido). Cada extra es una
-- línea de su pedido con un producto kind = 'extra'. Los precios viven en products, como las tarifas:
-- se cambian en Panel › Ajustes › Tarifas (y el escaparate los lee de /api/productos).
--
-- Precios aprobados por Luis el 16/12/2026 (se cambian en el panel):
--   · invitacion-qr    Invitación imprimible con QR        15 €
--   · dominio-propio   Dominio propio (.es, 1 año)          25 €
--   · segundo-idioma   Segundo idioma                      29 €
--   · entrega-24h      Entrega en 24 horas                 29 €
--
-- Cambia:
--   · 4 productos kind = 'extra' (si ya existen con ese código, no se tocan).
--   · app.order_extras(pedido)                       los extras activos y si el pedido los lleva.
--   · api_tracking_extras(código, extras, solo_añadir)  lee (extras = null) o deja el pedido con esos
--                                                      extras. Solo pedidos pendientes de pago y sin
--                                                      nada pagado. solo_añadir = true (al reservar):
--                                                      añade, nunca quita.
--   · precio de Navidad (ajuste «lanzamiento»): hasta el 31 de enero de 2027 o 10 plazas, lo que
--     llegue antes (Luis, 16/12/2026). Solo si sigue con la fecha de diciembre de la primera vez.
-- No toca app.reservation_order ni api_submit_lead: /api/lead llama a esto después de crear el pedido.

insert into public.products (code, name, description, kind, price_cents, price_is_from, includes, sort, active) values
  ('invitacion-qr', 'Invitación imprimible con QR',
   'Una invitación con vuestro diseño y un código QR que lleva a vuestra web, lista para imprimir o mandar por WhatsApp.',
   'extra', 1500, false, '[]', 21, true),
  ('dominio-propio', 'Dominio propio',
   'Vuestra web en una dirección solo vuestra (por ejemplo, luciaymartin.es). Incluye el primer año.',
   'extra', 2500, false, '[]', 22, true),
  ('segundo-idioma', 'Segundo idioma',
   'Toda la web también en otro idioma, para la familia o los amigos de fuera. Cada invitado la abre en el suyo.',
   'extra', 2900, false, '[]', 23, true),
  ('entrega-24h', 'Entrega en 24 horas',
   'Vuestra primera versión en 24 horas desde que tenemos vuestros datos y fotos (días laborables).',
   'extra', 2900, false, '[]', 24, true)
on conflict (code) do nothing;

-- Los extras activos (y los que ya lleva el pedido aunque se hayan desactivado), con si los lleva.
create or replace function app.order_extras(o public.orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', p.code, 'name', p.name, 'description', p.description, 'price_cents',
      coalesce((select ol.unit_price_cents from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id limit 1), p.price_cents),
      'on', exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id))
    order by p.sort, p.price_cents), '[]'::jsonb)
  from public.products p
  where p.kind = 'extra'
    and (p.active or exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id))
$$;
revoke execute on function app.order_extras(public.orders) from public, anon, authenticated;

create or replace function public.api_tracking_extras(p_code text, p_extras text[] default null, p_only_add boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  editable boolean;
  want text[];
  added text[] := '{}';
  removed text[] := '{}';
  p public.products;
  pos integer;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  editable := o.status = 'pendiente_pago' and o.paid_cents = 0;

  if p_extras is not null then
    if not editable then return jsonb_build_object('ok', false, 'error', 'pagado'); end if;
    select * into o from public.orders where id = o.id for update;
    -- Solo códigos de extras activos, o que ya llevan aunque se hayan desactivado (lo demás se ignora).
    select coalesce(array_agg(distinct x.code), '{}') into want
      from public.products x
     where x.kind = 'extra' and x.code = any(p_extras)
       and (x.active or exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = x.id));
    if not p_only_add then
      with gone as (
        delete from public.order_lines ol using public.products x
         where ol.order_id = o.id and ol.product_id = x.id and x.kind = 'extra' and not (x.code = any(want))
        returning x.name)
      select coalesce(array_agg(name), '{}') into removed from gone;
    end if;
    select coalesce(max(position), 0) into pos from public.order_lines where order_id = o.id;
    for p in select * from public.products x where x.code = any(want) order by x.sort loop
      continue when exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id);
      pos := pos + 1;
      insert into public.order_lines (order_id, product_id, position, description, unit_price_cents, vat_rate_bp)
      values (o.id, p.id, pos, 'Extra · ' || p.name, p.price_cents, p.vat_rate_bp);
      added := added || p.name;
    end loop;
    select * into o from public.orders where id = o.id;
    if cardinality(added) > 0 or cardinality(removed) > 0 then
      perform app.log_activity('reserva',
        concat_ws('. ',
          case when cardinality(added) > 0 then 'Añaden extras: ' || array_to_string(added, ', ') end,
          case when cardinality(removed) > 0 then 'Quitan extras: ' || array_to_string(removed, ', ') end)
          || ' (pedido ' || app.eur(o.total_cents) || ')',
        null, jsonb_build_object('añadidos', to_jsonb(added), 'quitados', to_jsonb(removed)),
        o.lead_id, o.client_id, o.wedding_id, o.id);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'editable', editable, 'options', app.order_extras(o),
    'added', to_jsonb(added), 'removed', to_jsonb(removed), 'total_cents', o.total_cents,
    'number', o.number, 'names', app.order_names(o), 'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;
revoke execute on function public.api_tracking_extras(text, text[], boolean) from public, anon, authenticated;
grant execute on function public.api_tracking_extras(text, text[], boolean) to service_role;

-- Precio de Navidad hasta el 31 de enero (decisión 3 del plan de arranque, aprobada por Luis el 16/12/2026).
update public.settings
   set value = jsonb_set(value, '{hasta}', '"2027-01-31T23:59:59+01:00"')
 where key = 'lanzamiento' and value ->> 'hasta' like '2026-12-31%';
