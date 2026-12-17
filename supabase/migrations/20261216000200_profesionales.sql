-- Programa para profesionales de bodas (fincas, wedding planners, fotógrafos…), diciembre de 2026.
--
-- Cada profesional tiene un código (p. ej. MASIAROURE). La pareja llega con el enlace
-- www.weddingwebstudio.es/studio/?ref=MASIAROURE (o el QR de su tarjeta), o escribe el código al
-- reservar. Ese código se guarda en su contacto y en su pedido, y según el acuerdo con el profesional:
--
--   · comision  La pareja tiene un descuento (10 € por defecto) y el profesional se lleva una comisión
--               (15 € por defecto) por cada web pagada, cuando ya no se puede devolver (14 días después
--               del pago por defecto). Los importes por defecto están en el ajuste «profesionales» y
--               cada profesional puede tener los suyos.
--   · pack      Wedding planners que compran un pack (p. ej. 10 webs). Sus parejas tienen incluida la
--               tarifa del pack (included_tier): si eligen otra más cara, pagan solo la diferencia.
--               Cuenta las webs usadas; sin webs libres, el código ya no descuenta nada.
--   · finca     Fincas con la cuota anual: sus parejas tienen incluida la tarifa (included_tier) hasta
--               valid_until. Sin comisión.
--
-- El descuento es una línea del pedido (order_lines.partner_discount) que se recalcula sola mientras
-- el pedido no está pagado: al crear el pedido, al cambiar de tarifa o al poner o quitar el código.
-- Nunca deja el pedido en negativo. Con el pedido pagado ya no se toca.
--
-- Cambia:
--   · public.partners                         los profesionales y su acuerdo (solo el equipo).
--   · leads.partner_id, leads.partner_code     quién les recomendó y el código tal cual llegó.
--   · orders.partner_id, partner_commission_cents, partner_paid_at   comisión del pedido y cuándo se pagó.
--   · order_lines.partner_discount             la línea de descuento del profesional.
--   · ajuste «profesionales»                   descuento, comisión y días de espera por defecto.
--   · app.keep_as_is                           igual que antes, sin bajar nunca de 0 €.
--   · api_partner_code(código)                 para el escaparate: a quién pertenece y qué ventaja da.
--   · api_partner_attach(código, lead, pedido) servidor: guarda el código en el contacto y su pedido.
--   · api_tracking_partner(pedido, código)     servidor: la pareja pone el código desde su página.
--   · panel_partners() / panel_partner_orders(id) / panel_partner_paid(pedidos, sí/no)   el panel.

-- ── Tablas ────────────────────────────────────────────────────

create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{3,20}$'),
  name text not null check (length(btrim(name)) between 2 and 120),
  kind text not null default 'otro' check (kind in (
    'finca', 'planner', 'fotografo', 'video', 'floristeria', 'musica', 'maquillaje', 'invitaciones', 'otro')),
  contact_name text,
  email text,
  phone text,
  instagram text,
  website text,
  city text,
  deal text not null default 'comision' check (deal in ('comision', 'pack', 'finca')),
  discount_cents integer check (discount_cents between 0 and 100000),
  commission_cents integer check (commission_cents between 0 and 100000),
  included_tier text,
  credits integer check (credits >= 0),
  valid_until date,
  deal_price_cents integer check (deal_price_cents >= 0),
  show_name boolean not null default true,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.partners is 'Profesionales que recomiendan WeddingWebs (fincas, planners, fotógrafos…) y su acuerdo.';
comment on column public.partners.code is 'Código en mayúsculas, sin espacios. Va en el enlace ?ref= y en el QR.';
comment on column public.partners.deal is 'comision: descuento a la pareja y comisión al profesional · pack: webs prepagadas · finca: cuota anual.';
comment on column public.partners.discount_cents is 'Descuento a la pareja (céntimos, IVA incluido). Vacío = el del ajuste «profesionales».';
comment on column public.partners.commission_cents is 'Comisión por web pagada (céntimos). Vacío = la del ajuste «profesionales».';
comment on column public.partners.included_tier is 'pack y finca: código de la tarifa incluida (tal-cual, con-cambios…).';
comment on column public.partners.credits is 'pack: cuántas webs incluye.';
comment on column public.partners.valid_until is 'finca (y pack si caduca): hasta cuándo vale el acuerdo.';
comment on column public.partners.show_name is 'Si la pareja ve el nombre del profesional al usar su código.';
drop trigger if exists partners_updated_at on public.partners;
create trigger partners_updated_at before update on public.partners
  for each row execute function app.set_updated_at();
create or replace function app.partners_normalize() returns trigger
language plpgsql as $$
begin
  new.code := upper(regexp_replace(coalesce(new.code, ''), '[^A-Za-z0-9]', '', 'g'));
  new.name := btrim(new.name);
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  new.instagram := nullif(regexp_replace(btrim(coalesce(new.instagram, '')), '^@', ''), '');
  return new;
end $$;
drop trigger if exists partners_normalize on public.partners;
create trigger partners_normalize before insert or update on public.partners
  for each row execute function app.partners_normalize();

alter table public.partners enable row level security;
drop policy if exists partners_select on public.partners;
drop policy if exists partners_insert on public.partners;
drop policy if exists partners_update on public.partners;
drop policy if exists partners_delete on public.partners;
create policy partners_select on public.partners for select to authenticated using (app.is_staff());
create policy partners_insert on public.partners for insert to authenticated with check (app.is_staff());
create policy partners_update on public.partners for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy partners_delete on public.partners for delete to authenticated using (app.is_admin());
grant select, insert, update, delete on public.partners to authenticated;
grant all on public.partners to service_role;

alter table public.leads add column if not exists partner_id uuid references public.partners(id) on delete set null;
alter table public.leads add column if not exists partner_code text;
comment on column public.leads.partner_id is 'Profesional que les recomendó (por su código).';
comment on column public.leads.partner_code is 'El código tal cual llegó (enlace o escrito), aunque no exista.';
create index if not exists leads_partner_idx on public.leads (partner_id) where partner_id is not null;

alter table public.orders add column if not exists partner_id uuid references public.partners(id) on delete set null;
alter table public.orders add column if not exists partner_commission_cents integer not null default 0;
alter table public.orders add column if not exists partner_paid_at timestamptz;
comment on column public.orders.partner_id is 'Profesional que les recomendó: descuento en el pedido y, si toca, comisión.';
comment on column public.orders.partner_commission_cents is 'Comisión para el profesional por este pedido (0 en packs y fincas).';
comment on column public.orders.partner_paid_at is 'Cuándo se le pagó la comisión al profesional.';
create index if not exists orders_partner_idx on public.orders (partner_id) where partner_id is not null;

alter table public.order_lines add column if not exists partner_discount boolean not null default false;
comment on column public.order_lines.partner_discount is 'Línea de descuento del profesional (se recalcula sola mientras no está pagado).';

insert into public.settings (key, value, description) values ('profesionales',
  '{"descuento_cents": 1000, "comision_cents": 1500, "dias_espera": 14}'::jsonb,
  'Programa de profesionales: descuento para la pareja y comisión por web pagada (céntimos, IVA incluido) y días desde el pago hasta que la comisión se puede pagar.')
on conflict (key) do nothing;

-- ── Lo que da un código ───────────────────────────────────────

create or replace function app.partner_by_code(p_code text) returns public.partners
language sql stable security definer set search_path = '' as $$
  select p.* from public.partners p
   where p.active and p.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;
revoke execute on function app.partner_by_code(text) from public, anon, authenticated;

-- Webs ya usadas de un pack (pedidos no cancelados con su descuento), sin contar uno.
create or replace function app.partner_used(p_partner uuid, p_except uuid default null) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.orders o
   where o.partner_id = p_partner and o.id is distinct from p_except
     and o.status not in ('cancelado', 'reembolsado', 'borrador')
     and exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.partner_discount)
$$;
revoke execute on function app.partner_used(uuid, uuid) from public, anon, authenticated;

-- ¿Qué ventaja da hoy este profesional? kind: descuento | incluida | nada.
create or replace function app.partner_offer(p public.partners, p_except_order uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s jsonb := coalesce(app.setting('profesionales'), '{}'::jsonb);
  prod public.products;
begin
  if p.id is null or not p.active then return jsonb_build_object('kind', 'nada'); end if;
  if p.deal = 'comision' then
    return jsonb_build_object('kind', 'descuento',
      'discount_cents', coalesce(p.discount_cents, (s ->> 'descuento_cents')::integer, 0),
      'commission_cents', coalesce(p.commission_cents, (s ->> 'comision_cents')::integer, 0));
  end if;
  if p.valid_until is not null and p.valid_until < (now() at time zone 'Europe/Madrid')::date then
    return jsonb_build_object('kind', 'nada', 'why', 'caducado');
  end if;
  if p.deal = 'pack' and p.credits is not null and app.partner_used(p.id, p_except_order) >= p.credits then
    return jsonb_build_object('kind', 'nada', 'why', 'sin_webs');
  end if;
  select * into prod from public.products where code = p.included_tier and kind = 'plan';
  if prod.id is null then return jsonb_build_object('kind', 'nada', 'why', 'sin_tarifa'); end if;
  return jsonb_build_object('kind', 'incluida', 'tier', prod.code, 'tier_name', prod.name,
    'discount_cents', prod.price_cents, 'commission_cents', 0,
    'left', case when p.deal = 'pack' and p.credits is not null then p.credits - app.partner_used(p.id, p_except_order) end);
end $$;
revoke execute on function app.partner_offer(public.partners, uuid) from public, anon, authenticated;

-- ── El descuento del pedido ───────────────────────────────────

create or replace function app.partner_refresh(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  p public.partners;
  offer jsonb;
  plan public.order_lines;
  plan_prod public.products;
  cents integer := 0;
  label text;
  existing public.order_lines;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null then return; end if;
  -- Pagado (aunque sea en parte), cerrado o cancelado: el descuento y la comisión ya no cambian.
  if o.status <> 'pendiente_pago' or o.paid_cents > 0 then return; end if;
  select * into existing from public.order_lines where order_id = o.id and partner_discount limit 1;
  if o.partner_id is not null then select * into p from public.partners where id = o.partner_id; end if;
  offer := app.partner_offer(p, o.id);

  select ol.* into plan from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position, ol.created_at limit 1;
  select * into plan_prod from public.products where id = plan.product_id;
  if plan.id is not null then
    cents := least(coalesce((offer ->> 'discount_cents')::integer, 0), greatest(plan.total_cents, 0));
  end if;
  label := case
    when offer ->> 'kind' = 'incluida' then 'Incluida por ' || p.name || ' (' || (offer ->> 'tier_name') || ')'
    when p.show_name then 'Descuento: os recomienda ' || p.name
    else 'Descuento: código ' || p.code end;

  if cents > 0 then
    if existing.id is null then
      insert into public.order_lines (order_id, product_id, position, description, quantity, unit_price_cents, vat_rate_bp, partner_discount)
      values (o.id, null, 50, label, 1, -cents, coalesce(plan.vat_rate_bp, 2100), true);
    elsif existing.unit_price_cents <> -cents or existing.description <> label then
      update public.order_lines set unit_price_cents = -cents, description = label, quantity = 1,
             vat_rate_bp = coalesce(plan.vat_rate_bp, existing.vat_rate_bp)
       where id = existing.id;
    end if;
  elsif existing.id is not null then
    delete from public.order_lines where id = existing.id;
  end if;

  update public.orders set partner_commission_cents = case when cents > 0 or offer ->> 'kind' = 'descuento'
                                                           then coalesce((offer ->> 'commission_cents')::integer, 0) else 0 end
   where id = o.id and partner_commission_cents is distinct from
         case when cents > 0 or offer ->> 'kind' = 'descuento' then coalesce((offer ->> 'commission_cents')::integer, 0) else 0 end;
end $$;
revoke execute on function app.partner_refresh(uuid) from public, anon, authenticated;

-- Pedido nuevo: hereda el profesional de su contacto.
create or replace function app.orders_partner_from_lead() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.partner_id is null and new.lead_id is not null then
    select l.partner_id into new.partner_id from public.leads l
      join public.partners p on p.id = l.partner_id and p.active
     where l.id = new.lead_id;
  end if;
  return new;
end $$;
drop trigger if exists orders_partner_from_lead on public.orders;
create trigger orders_partner_from_lead before insert on public.orders
  for each row execute function app.orders_partner_from_lead();

-- Se pone, se cambia o se quita el profesional de un pedido (también desde el panel): se recalcula.
create or replace function app.orders_partner_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.partner_refresh(new.id);
  return null;
end $$;
drop trigger if exists orders_partner_changed on public.orders;
create trigger orders_partner_changed after update of partner_id on public.orders
  for each row when (old.partner_id is distinct from new.partner_id) execute function app.orders_partner_changed();

-- Entra o cambia la línea de la tarifa: se recalcula (la línea de descuento no lo dispara).
create or replace function app.order_lines_partner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.orders o where o.id = new.order_id and o.partner_id is not null)
     or exists (select 1 from public.order_lines ol where ol.order_id = new.order_id and ol.partner_discount) then
    perform app.partner_refresh(new.order_id);
  end if;
  return null;
end $$;
drop trigger if exists order_lines_partner on public.order_lines;
create trigger order_lines_partner after insert or update of product_id, unit_price_cents, quantity on public.order_lines
  for each row when (not new.partner_discount and new.product_id is not null) execute function app.order_lines_partner();

-- «Sin cambios de diseño, pagáis…»: igual que antes, pero nunca por debajo de 0 € (un pack o una
-- finca pueden incluir la Completa entera).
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
    'total_cents', greatest(o.total_cents - ln.total_cents + ln.quantity * price, 0));
end $$;
grant execute on function app.keep_as_is(public.orders) to service_role;

-- ── Escaparate y servidor ─────────────────────────────────────

-- Lo que ve la pareja al llegar con un código (sin datos de contacto del profesional).
create or replace function public.api_partner_code(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.partners;
  offer jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  p := app.partner_by_code(p_code);
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'codigo'); end if;
  offer := app.partner_offer(p);
  return jsonb_build_object('ok', true, 'code', p.code, 'name', case when p.show_name then p.name end, 'kind', p.kind,
    'offer', offer - 'commission_cents' - 'left');
end $$;
revoke execute on function public.api_partner_code(text) from public, anon, authenticated;
grant execute on function public.api_partner_code(text) to service_role;

-- Guarda el código en el contacto y en sus pedidos sin pagar. Un código que no existe se apunta
-- igual en el contacto (partner_code) para que Luis lo vea, pero no da nada.
create or replace function public.api_partner_attach(p_code text, p_lead_id uuid default null, p_order_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.partners;
  lid uuid := p_lead_id;
  raw text := left(btrim(coalesce(p_code, '')), 40);
  changed integer := 0;
  o public.orders;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if raw = '' then return jsonb_build_object('ok', false, 'error', 'codigo'); end if;
  if lid is null and p_order_id is not null then select lead_id into lid from public.orders where id = p_order_id; end if;
  p := app.partner_by_code(raw);
  if lid is not null then
    update public.leads set partner_code = raw, partner_id = coalesce(p.id, partner_id) where id = lid;
  end if;
  if p.id is null then return jsonb_build_object('ok', false, 'error', 'codigo'); end if;
  for o in select * from public.orders x
            where (x.id = p_order_id or (lid is not null and x.lead_id = lid))
              and x.status = 'pendiente_pago' and x.paid_cents = 0 and x.partner_id is distinct from p.id
  loop
    update public.orders set partner_id = p.id where id = o.id;
    changed := changed + 1;
  end loop;
  if lid is not null and not exists (select 1 from public.activities a where a.lead_id = lid and a.kind = 'sistema'
                                       and a.meta ->> 'profesional' = p.code) then
    perform app.log_activity('sistema', 'Les recomienda ' || p.name || ' (código ' || p.code || ')', null,
      jsonb_build_object('profesional', p.code), lid);
  end if;
  return jsonb_build_object('ok', true, 'code', p.code, 'name', case when p.show_name then p.name end, 'orders', changed);
end $$;
revoke execute on function public.api_partner_attach(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.api_partner_attach(text, uuid, uuid) to service_role;

-- Desde su página de seguimiento, antes de pagar: «¿Os ha recomendado alguien?».
create or replace function public.api_tracking_partner(p_code text, p_partner_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  r jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  if o.status <> 'pendiente_pago' or o.paid_cents > 0 then return jsonb_build_object('ok', false, 'error', 'pagado'); end if;
  r := public.api_partner_attach(p_partner_code, o.lead_id, o.id);
  select * into o from public.orders where id = o.id;
  return r || jsonb_build_object('total_cents', o.total_cents);
end $$;
revoke execute on function public.api_tracking_partner(text, text) from public, anon, authenticated;
grant execute on function public.api_tracking_partner(text, text) to service_role;

-- ── Panel ─────────────────────────────────────────────────────

-- Cuándo se puede pagar la comisión de un pedido (null: aún no hay nada que pagar).
create or replace function app.partner_due_at(o public.orders) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when o.partner_commission_cents > 0 and o.status in ('pagado', 'en_produccion', 'entregado') and o.paid_at is not null
              then o.paid_at + make_interval(days => coalesce((app.setting('profesionales') ->> 'dias_espera')::integer, 14)) end
$$;
revoke execute on function app.partner_due_at(public.orders) from public, anon, authenticated;

create or replace function public.panel_partners() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_staff();
  return coalesce((select jsonb_agg(x order by x ->> 'name') from (
    select to_jsonb(p) || jsonb_build_object(
      'leads', (select count(*) from public.leads l where l.partner_id = p.id),
      'orders', (select count(*) from public.orders o where o.partner_id = p.id and o.status not in ('cancelado', 'reembolsado', 'borrador')),
      'paid', (select count(*) from public.orders o where o.partner_id = p.id and o.status in ('pagado', 'en_produccion', 'entregado')),
      'used', app.partner_used(p.id),
      'owed_cents', (select coalesce(sum(o.partner_commission_cents), 0) from public.orders o
                      where o.partner_id = p.id and o.partner_paid_at is null and app.partner_due_at(o) <= now()),
      'waiting_cents', (select coalesce(sum(o.partner_commission_cents), 0) from public.orders o
                         where o.partner_id = p.id and o.partner_paid_at is null and app.partner_due_at(o) > now()),
      'paid_cents', (select coalesce(sum(o.partner_commission_cents), 0) from public.orders o
                      where o.partner_id = p.id and o.partner_paid_at is not null),
      'offer', app.partner_offer(p)) as x
    from public.partners p) t), '[]'::jsonb);
end $$;
revoke execute on function public.panel_partners() from public, anon;
grant execute on function public.panel_partners() to authenticated;

create or replace function public.panel_partner_orders(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', o.id, 'number', o.number, 'status', o.status, 'names', app.order_names(o), 'client_id', o.client_id,
      'lead_id', o.lead_id, 'wedding_id', o.wedding_id, 'total_cents', o.total_cents, 'paid_at', o.paid_at,
      'created_at', o.created_at, 'commission_cents', o.partner_commission_cents, 'due_at', app.partner_due_at(o),
      'partner_paid_at', o.partner_paid_at,
      'discount_cents', (select -coalesce(sum(ol.total_cents), 0) from public.order_lines ol where ol.order_id = o.id and ol.partner_discount))
      order by o.created_at desc)
    from public.orders o where o.partner_id = p_partner), '[]'::jsonb);
end $$;
revoke execute on function public.panel_partner_orders(uuid) from public, anon;
grant execute on function public.panel_partner_orders(uuid) to authenticated;

-- Marcar (o desmarcar) comisiones como pagadas. Solo el dueño y los administradores.
create or replace function public.panel_partner_paid(p_orders uuid[], p_paid boolean default true) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not app.is_admin() then raise exception 'Solo el dueño o un administrador.' using errcode = '42501'; end if;
  update public.orders o set partner_paid_at = case when p_paid then now() end
   where o.id = any(p_orders) and o.partner_id is not null
     and (not p_paid or (o.partner_paid_at is null and app.partner_due_at(o) is not null));
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.panel_partner_paid(uuid[], boolean) from public, anon;
grant execute on function public.panel_partner_paid(uuid[], boolean) to authenticated;
