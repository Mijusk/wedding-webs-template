-- Precio de lanzamiento y descuento por «web de ejemplo» (decidido por Luis el 1/12/2026).
--
-- Las 10 primeras parejas que reservan en diciembre de 2026 pagan Esencial 59 € y Completa 99 € (IVA
-- incluido). Atelier no cambia. Además, si marcan la casilla «Podéis enseñar nuestra web como ejemplo»
-- en su página de seguimiento, 10 € menos. Sin precio tachado: se dice «Precio de lanzamiento».
--
-- «Ejemplo» quiere decir (lo que acordamos con Luis): capturas o vídeo de su web, con sus fotos y su
-- diseño, en la web de WeddingWebs, en Instagram y en anuncios. Nunca invitados, teléfonos, emails ni
-- direcciones; los nombres se cambian por otros inventados salvo que quieran los suyos. Pueden quitarlo
-- cuando quieran: se quita de la web, no se hacen usos nuevos y se borran las publicaciones que pidan.
-- Los 10 € no se devuelven.
--
-- Cambia:
--   · orders.launch, example_at, example_off_at   si el pedido tiene precio de lanzamiento y su permiso.
--   · ajuste «lanzamiento»                         activo, hasta, plazas, precios y descuento (Panel o SQL).
--   · app.launch_state() / app.plan_price()        plazas que quedan y precio de una tarifa en un pedido.
--   · app.reservation_order                        al reservar con plazas, pedido con precio de lanzamiento.
--   · app.keep_as_is, app.tracking_tiers, api_tracking_tier   usan el precio del pedido (lanzamiento o no).
--   · api_products                                 precios de lanzamiento mientras haya plazas.
--   · api_launch()                                 plazas que quedan, para el escaparate.
--   · api_tracking_launch(código)                  precio de lanzamiento y casilla de ejemplo, para su página.
--   · api_tracking_example(código, sí/no)          marcar o quitar la casilla (línea de descuento si no han pagado).

alter table public.orders add column if not exists launch boolean not null default false;
alter table public.orders add column if not exists example_at timestamptz;
alter table public.orders add column if not exists example_off_at timestamptz;
comment on column public.orders.launch is 'Pedido con precio de lanzamiento (cuenta como una de las plazas).';
comment on column public.orders.example_at is 'Cuándo nos dieron permiso para enseñar su web como ejemplo.';
comment on column public.orders.example_off_at is 'Cuándo lo quitaron (si es posterior a example_at, ya no hay permiso).';

alter table public.consents drop constraint if exists consents_purpose_check;
alter table public.consents add constraint consents_purpose_check check (purpose in (
  'contacto_comercial', 'cookies_publicidad', 'cookies_analitica', 'tratamiento_invitados', 'inicio_inmediato',
  'web_ejemplo'));

insert into public.settings (key, value, description) values ('lanzamiento',
  '{"activo": true, "hasta": "2026-12-31T23:59:59+01:00", "plazas": 10,
    "precios": {"tal-cual": 5900, "con-cambios": 9900}, "ejemplo_cents": 1000}'::jsonb,
  'Precio de lanzamiento: plazas, hasta cuándo, precios por tarifa (céntimos, IVA incluido) y descuento por dejarnos enseñar su web como ejemplo.')
on conflict (key) do nothing;

create or replace function app.launch_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s jsonb := coalesce(app.setting('lanzamiento'), '{}'::jsonb);
  plazas integer := coalesce((s ->> 'plazas')::integer, 0);
  hasta timestamptz := nullif(s ->> 'hasta', '')::timestamptz;
  used integer;
begin
  select count(*) into used from public.orders where launch and status not in ('cancelado', 'reembolsado', 'borrador');
  return jsonb_build_object(
    'active', coalesce((s ->> 'activo')::boolean, false) and (hasta is null or now() <= hasta) and used < plazas,
    'plazas', plazas, 'left', greatest(plazas - used, 0), 'hasta', hasta,
    'precios', coalesce(s -> 'precios', '{}'::jsonb), 'ejemplo_cents', coalesce((s ->> 'ejemplo_cents')::integer, 0));
end $$;
revoke execute on function app.launch_state() from public, anon, authenticated;

-- Precio de una tarifa en un pedido: el de lanzamiento si el pedido lo tiene y la tarifa entra.
create or replace function app.plan_price(p public.products, p_launch boolean) returns integer
language sql stable security definer set search_path = '' as $$
  select case when p_launch and (app.setting('lanzamiento') -> 'precios' ->> p.code) is not null
              then (app.setting('lanzamiento') -> 'precios' ->> p.code)::integer
              else p.price_cents end
$$;
revoke execute on function app.plan_price(public.products, boolean) from public, anon, authenticated;

-- ── Reservar: con plazas libres, el pedido entra con precio de lanzamiento ──

create or replace function app.reservation_order(p_lead_id uuid, p_auto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  c public.clients;
  o public.orders;
  prod public.products;
  launch boolean;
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
  -- Las plazas se cuentan con el bloqueo puesto, para que no se cuelen dos en la última.
  perform pg_advisory_xact_lock(hashtext('lanzamiento'));
  launch := (app.launch_state() ->> 'active')::boolean and (app.launch_state() -> 'precios' ->> prod.code) is not null;

  if l.client_id is not null then select * into c from public.clients where id = l.client_id; end if;
  if c.id is null then
    insert into public.clients (display_name, email, phone)
    values (coalesce(nullif(btrim(l.names), ''), l.email, l.phone), nullif(lower(btrim(coalesce(l.email, ''))), ''), l.phone)
    returning * into c;
    perform app.log_activity('sistema', 'Convertido en cliente' || case when p_auto then ' al reservar' else '' end, null, '{}'::jsonb, l.id, c.id);
  end if;
  update public.leads set client_id = c.id, status = case when status = 'ganado' then status else 'esperando_pago' end where id = l.id;
  update public.weddings set client_id = c.id where lead_id = l.id and client_id is null;

  insert into public.orders (client_id, lead_id, status, source, wedding_id, launch)
  values (c.id, l.id, 'pendiente_pago', 'escaparate',
          (select w.id from public.weddings w where w.lead_id = l.id and w.status <> 'archivada' order by w.created_at desc limit 1),
          launch)
  returning * into o;
  insert into public.order_lines (order_id, product_id, description, unit_price_cents, vat_rate_bp)
  values (o.id, prod.id, 'Web de boda · ' || prod.name, app.plan_price(prod, launch), prod.vat_rate_bp);
  select * into o from public.orders where id = o.id;
  perform app.log_activity('reserva',
    case when p_auto then 'Han reservado y ya están en su página: ' else 'Pedido creado para mandarles su enlace: ' end
      || prod.name || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents)
      || case when launch then ', precio de lanzamiento' else '' end || ')',
    null, jsonb_build_object('pedido', o.number, 'lanzamiento', launch), l.id, c.id, o.wedding_id, o.id);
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

-- ── Los precios de su pedido: los de lanzamiento si lo tienen ──

create or replace function app.keep_as_is(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  ln public.order_lines;
  cur public.products;
  cheap public.products;
  price integer;
begin
  if o.id is null or o.status <> 'pendiente_pago' or o.paid_cents > 0 then return null; end if;
  select ol.* into ln from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  if ln.id is null then return null; end if;
  select * into cur from public.products where id = ln.product_id;
  if cur.code is distinct from 'con-cambios' then return null; end if;
  if exists (select 1 from public.change_requests r
              where r.order_id = o.id and r.kind = 'cambio' and r.status <> 'descartado') then
    return null;
  end if;
  select * into cheap from public.products where code = 'tal-cual' and active;
  price := app.plan_price(cheap, o.launch);
  if cheap.id is null or price >= ln.unit_price_cents then return null; end if;
  return jsonb_build_object('line_id', ln.id, 'product_id', cheap.id, 'code', cheap.code, 'name', cheap.name,
    'price_cents', price, 'vat_rate_bp', cheap.vat_rate_bp, 'from', cur.name,
    'total_cents', o.total_cents - ln.total_cents + ln.quantity * price);
end $$;
grant execute on function app.keep_as_is(public.orders) to service_role;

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
        'code', p.code, 'name', p.name, 'price_cents', app.plan_price(p, o.launch), 'from', p.price_is_from,
        'launch', app.plan_price(p, o.launch) <> p.price_cents,
        'rounds', p.revision_rounds, 'includes', p.includes, 'current', p.id = cur.id,
        'blocked', case when p.id = cur.id then null
                        when p.revision_rounds = 0 and any_change then 'cambios'
                        when p.revision_rounds is not null and used > p.revision_rounds then 'rondas' end)
        order by p.sort, p.price_cents)
      from public.products p where p.kind = 'plan' and (p.active or p.id = cur.id)), '[]'::jsonb));
end $$;
grant execute on function app.tracking_tiers(public.orders) to service_role;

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
         unit_price_cents = app.plan_price(prod, o.launch), vat_rate_bp = prod.vat_rate_bp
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

-- ── Escaparate: precios de lanzamiento mientras queden plazas ──

create or replace function public.api_products() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  st jsonb;
begin
  if not app.is_service() then return '[]'::jsonb; end if;
  st := app.launch_state();
  return coalesce((select jsonb_agg(jsonb_build_object(
    'code', p.code, 'name', p.name, 'description', p.description,
    'price_cents', app.plan_price(p, (st ->> 'active')::boolean),
    'launch', (st ->> 'active')::boolean and (st -> 'precios' ->> p.code) is not null,
    'price_is_from', p.price_is_from, 'includes', p.includes, 'kind', p.kind,
    'online_checkout', p.online_checkout and not p.price_is_from, 'revision_rounds', p.revision_rounds) order by p.sort)
    from public.products p where p.active), '[]'::jsonb);
end $$;

create or replace function public.api_launch() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  st := app.launch_state();
  return jsonb_build_object('active', st -> 'active', 'left', st -> 'left', 'plazas', st -> 'plazas',
    'hasta', st -> 'hasta', 'ejemplo_cents', st -> 'ejemplo_cents');
end $$;

-- ── Su página: precio de lanzamiento y casilla «web de ejemplo» ──

create or replace function app.example_state(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cents integer := coalesce((app.setting('lanzamiento') ->> 'ejemplo_cents')::integer, 0);
  unpaid boolean := o.status = 'pendiente_pago' and o.paid_cents = 0;
  plan public.products;
begin
  if o.id is null then return null; end if;
  select pr.* into plan from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  return jsonb_build_object(
    'launch', o.launch and plan.id is not null and app.plan_price(plan, true) <> plan.price_cents
              and exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = plan.id
                            and ol.unit_price_cents = app.plan_price(plan, true)),
    'example', jsonb_build_object(
      -- La casilla sale a quien tiene precio de lanzamiento, o a quien ya nos dio permiso (para poder quitarlo).
      'available', o.status not in ('cancelado', 'reembolsado', 'borrador') and (o.launch or o.example_at is not null),
      'on', o.example_at is not null and (o.example_off_at is null or o.example_off_at < o.example_at),
      'discount_cents', case when o.launch then cents else 0 end,
      'applied', exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id is null
                           and ol.description = 'Descuento: web de ejemplo'),
      'unpaid', unpaid));
end $$;
revoke execute on function app.example_state(public.orders) from public, anon, authenticated;

create or replace function public.api_tracking_launch(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return app.example_state(app.order_by_code(p_code));
end $$;

create or replace function public.api_tracking_example(p_code text, p_on boolean, p_text text default null,
  p_ip text default null, p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  st jsonb;
  was boolean;
  cents integer;
  vat integer;
  has_line boolean;
  v_ip inet;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into o from public.orders where id = o.id for update;
  st := app.example_state(o);
  if not (st -> 'example' ->> 'available')::boolean then return jsonb_build_object('ok', false, 'error', 'no_disponible'); end if;
  was := (st -> 'example' ->> 'on')::boolean;
  if was = p_on then return jsonb_build_object('ok', true, 'repetido', true, 'total_cents', o.total_cents); end if;
  cents := (st -> 'example' ->> 'discount_cents')::integer;
  has_line := (st -> 'example' ->> 'applied')::boolean;
  nm := app.order_names(o);

  if p_on then
    update public.orders set example_at = now(), example_off_at = null where id = o.id;
    -- El descuento solo se puede poner antes de pagar.
    if (st -> 'example' ->> 'unpaid')::boolean and cents > 0 and not has_line then
      select ol.vat_rate_bp into vat from public.order_lines ol join public.products pr on pr.id = ol.product_id
       where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
      insert into public.order_lines (order_id, product_id, position, description, unit_price_cents, vat_rate_bp)
      values (o.id, null, 1, 'Descuento: web de ejemplo', -cents, coalesce(vat, 2100));
    end if;
    perform app.close_auto_task('ejemplo:' || o.id);
  else
    update public.orders set example_off_at = now() where id = o.id;
    -- Si aún no han pagado, el descuento se va con el permiso. Si ya pagaron, no se devuelve.
    if (st -> 'example' ->> 'unpaid')::boolean and has_line then
      delete from public.order_lines where order_id = o.id and product_id is null and description = 'Descuento: web de ejemplo';
    end if;
    perform app.auto_task('ejemplo:' || o.id, 'Dejar de enseñar la web de ' || nm || ' como ejemplo',
      'Han quitado el permiso desde su página. Quítala de la web de WeddingWebs, no la uses en nada nuevo '
        || '(Instagram, anuncios) y, si lo piden, borra lo ya publicado.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;

  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;
  insert into public.consents (lead_id, client_id, email, purpose, granted, text, source, ip, user_agent)
  values (o.lead_id, o.client_id, (select c.email from public.clients c where c.id = o.client_id), 'web_ejemplo', p_on,
          coalesce(nullif(left(btrim(coalesce(p_text, '')), 2000), ''), 'Podéis enseñar nuestra web como ejemplo.'),
          'seguimiento ' || o.number, v_ip, left(p_user_agent, 300));

  select * into o from public.orders where id = o.id;
  perform app.log_activity('reserva',
    case when p_on then 'Nos dejan enseñar su web como ejemplo' else 'Quitan el permiso para enseñar su web como ejemplo' end
      || case when (st -> 'example' ->> 'unpaid')::boolean and cents > 0
              then ' (pedido: ' || app.eur(o.total_cents) || ')' else '' end,
    null, jsonb_build_object('pedido', o.number), o.lead_id, o.client_id, o.wedding_id, o.id);
  return jsonb_build_object('ok', true, 'on', p_on, 'total_cents', o.total_cents, 'names', nm, 'number', o.number,
    'client_id', o.client_id, 'wedding_id', o.wedding_id);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.api_products()', 'public.api_launch()', 'public.api_tracking_launch(text)',
    'public.api_tracking_example(text, boolean, text, text, text)', 'public.api_tracking_tier(text, text)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
