-- «Me la quedo» sin cambios = Esencial (decidido por Luis el 1/12/2026).
--
-- Si una pareja reservó Completa (139 €) pero se queda la web sin pedir ningún cambio de diseño, paga
-- Esencial (79 €). Si pide cambios (una ronda o dos), sigue siendo Completa. Solo antes de pagar: lo ya
-- pagado no se toca. Corregir datos y erratas, o escribirnos, no cuenta como cambio; un cambio que Luis
-- marca «No se hará» tampoco.
--
-- Cambia:
--   · app.keep_as_is(pedido)   si toca, a qué tarifa y precio pasa al quedársela así.
--   · api_tracking             también devuelve keep_as_is, para enseñar los dos precios.
--   · api_tracking_approve     al quedársela sin cambios, cambia la línea del pedido a Esencial (el total
--                              se recalcula solo). Sin versión todavía, «Me la quedo» es quedársela tal
--                              cual la probaron en el escaparate.

create or replace function app.keep_as_is(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  ln public.order_lines;
  cur public.products;
  cheap public.products;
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
  if cheap.id is null or cheap.price_cents >= ln.unit_price_cents then return null; end if;
  return jsonb_build_object('line_id', ln.id, 'product_id', cheap.id, 'code', cheap.code, 'name', cheap.name,
    'price_cents', cheap.price_cents, 'vat_rate_bp', cheap.vat_rate_bp, 'from', cur.name,
    'total_cents', o.total_cents - ln.total_cents + ln.quantity * cheap.price_cents);
end $$;
grant execute on function app.keep_as_is(public.orders) to service_role;

create or replace function public.api_tracking(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
  l public.leads;
  w public.weddings;
  p public.products;
  seller jsonb := coalesce(app.setting('vendedor'), '{}'::jsonb);
  manual jsonb := coalesce(app.setting('cobro_manual'), '{}'::jsonb);
  used integer;
  k jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return null; end if;
  k := app.keep_as_is(o);
  select * into l from public.leads where id = o.lead_id;
  select * into w from public.weddings where id = o.wedding_id;
  select pr.* into p from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  select count(distinct proposal_id) into used from public.change_requests
   where order_id = o.id and kind = 'cambio' and proposal_id is not null and status <> 'descartado';

  return jsonb_build_object(
    'code', o.tracking_code, 'number', o.number, 'status', o.status, 'created_at', o.created_at,
    'paid_at', o.paid_at, 'promised_delivery_at', o.promised_delivery_at, 'delivered_at', o.delivered_at,
    'approved_at', o.approved_at, 'total_cents', o.total_cents, 'paid_cents', o.paid_cents,
    'payable', o.status = 'pendiente_pago' and o.total_cents > o.paid_cents,
    -- Completa sin cambios de diseño pedidos: si se la quedan así, pagan Esencial.
    'keep_as_is', case when k is null then null else jsonb_build_object('code', k ->> 'code', 'name', k ->> 'name',
      'from', k ->> 'from', 'total_cents', (k ->> 'total_cents')::integer) end,
    -- Bizum y transferencia: solo si queda algo por pagar.
    'manual_payment', case when o.status = 'pendiente_pago' and o.total_cents > o.paid_cents then
      nullif(jsonb_strip_nulls(jsonb_build_object('bizum', nullif(btrim(manual ->> 'bizum'), ''),
        'iban', nullif(btrim(manual ->> 'iban'), ''), 'titular', nullif(btrim(manual ->> 'titular'), ''))), '{}'::jsonb) end,
    'names', app.order_names(o),
    'plan', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name, 'includes', p.includes) end,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('description', x.description, 'quantity', x.quantity,
                                                           'total_cents', x.total_cents) order by x.position), '[]'::jsonb)
                from public.order_lines x where x.order_id = o.id),
    'style', l.style, 'template', coalesce(w.template, l.trial_config ->> 'template'),
    'theme', coalesce(w.config ->> 'theme', l.trial_config ->> 'theme'),
    'sections', coalesce(w.config -> 'sections', l.trial_config -> 'sections', l.sections, '[]'::jsonb),
    'wedding_date', coalesce(w.wedding_date, l.wedding_date),
    -- Lo que probaron en el escaparate (sin fotos) y sus datos: para verla antes de la primera propuesta.
    'trial', l.trial_config,
    'couple', jsonb_strip_nulls(jsonb_build_object(
      'a', nullif(btrim(coalesce(l.partner_a, '')), ''), 'b', nullif(btrim(coalesce(l.partner_b, '')), ''),
      'date', coalesce(w.wedding_date, l.wedding_date), 'time', to_char(l.wedding_time, 'HH24:MI'),
      'venue', l.venue, 'city', l.city)),
    'web', case when w.id is null then null else jsonb_build_object('slug', w.slug, 'status', w.status,
              'published', w.status in ('publicada', 'archivada') and w.published_version_id is not null) end,
    'proposals', (select coalesce(jsonb_agg(jsonb_build_object('number', x.number, 'sent_at', x.sent_at, 'note', x.note,
                                                               'approved_at', x.approved_at) order by x.number), '[]'::jsonb)
                    from public.wedding_proposals x where x.wedding_id = o.wedding_id),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('created_at', r.created_at, 'kind', r.kind, 'message', r.message,
                                                              'status', r.status, 'reply', r.reply,
                                                              'proposal', (select x.number from public.wedding_proposals x where x.id = r.proposal_id),
                                                              'resolved_in', (select x.number from public.wedding_proposals x where x.id = r.resolved_in_proposal_id))
                                           order by r.created_at), '[]'::jsonb)
                   from public.change_requests r where r.order_id = o.id),
    'rounds', jsonb_build_object('included', p.revision_rounds, 'used', used),
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', i.full_number, 'issued_at', i.issued_at,
                                                              'total_cents', i.total_cents, 'kind', i.kind, 'status', i.status)
                                           order by i.issued_at), '[]'::jsonb)
                   from public.invoices i where i.order_id = o.id and i.status <> 'borrador'),
    'couple_panel', exists (select 1 from public.couple_users cu where cu.wedding_id = o.wedding_id)
                    and coalesce(w.status in ('publicada', 'archivada'), false),
    'contact', jsonb_strip_nulls(jsonb_build_object('nombre', nullif(seller ->> 'nombre', ''), 'email', nullif(seller ->> 'email', ''),
                                                    'telefono', nullif(seller ->> 'telefono', '')))
  );
end $$;

create or replace function public.api_tracking_approve(p_code text, p_proposal integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  pr public.wedding_proposals;
  nm text;
  unpaid boolean;
  k jsonb;
  what text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  if o.status in ('cancelado', 'reembolsado', 'borrador') then return jsonb_build_object('ok', false, 'error', 'cerrado'); end if;
  unpaid := o.status = 'pendiente_pago' and o.total_cents > o.paid_cents;
  select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
  k := app.keep_as_is(o);

  if pr.id is null then
    -- Aún sin versión: «Me la quedo» es quedársela tal cual la probaron. Solo así baja de precio; si no
    -- toca (ya es Esencial, o han pedido cambios), la página los lleva a pagar sin pasar por aquí.
    if p_proposal is not null then return jsonb_build_object('ok', false, 'error', 'propuesta'); end if;
    if o.approved_at is not null then
      return jsonb_build_object('ok', true, 'repetido', true, 'proposal', null, 'paid', not unpaid);
    end if;
    if k is null then return jsonb_build_object('ok', false, 'error', 'propuesta'); end if;
  else
    if pr.number <> p_proposal then return jsonb_build_object('ok', false, 'error', 'propuesta'); end if;
    if pr.approved_at is not null then
      return jsonb_build_object('ok', true, 'repetido', true, 'proposal', pr.number, 'paid', not unpaid);
    end if;
    update public.wedding_proposals set approved_at = now() where id = pr.id;
  end if;

  -- Sin cambios de diseño: pasa a Esencial (el total del pedido se recalcula con la línea).
  if k is not null then
    update public.order_lines set product_id = (k ->> 'product_id')::uuid, description = 'Web de boda · ' || (k ->> 'name'),
           unit_price_cents = (k ->> 'price_cents')::integer, vat_rate_bp = (k ->> 'vat_rate_bp')::integer
     where id = (k ->> 'line_id')::uuid;
  end if;
  update public.orders set approved_at = now() where id = o.id;
  select * into o from public.orders where id = o.id;
  nm := app.order_names(o);
  what := case when pr.id is null then 'tal cual la probaron' else 'la propuesta ' || pr.number end;

  perform app.log_activity('boda', 'Se quedan ' || what
    || case when k is not null then ' sin cambios: de ' || (k ->> 'from') || ' a ' || (k ->> 'name') || ' (' || app.eur(o.total_cents) || ')' else '' end
    || case when unpaid then ', aún sin pagar' else '' end,
    null, '{}'::jsonb, o.lead_id, o.client_id, o.wedding_id, o.id);
  perform app.close_auto_task('cambios:' || o.id);
  if unpaid then
    perform app.auto_task('publicar:' || o.id,
      'Cobrar a ' || nm || ' (' || app.eur(o.total_cents) || ') y publicar: se quedan ' || what,
      case when k is not null then 'Sin cambios de diseño: pasan de ' || (k ->> 'from') || ' a ' || (k ->> 'name') || '. ' else '' end
        || 'Van a pagar desde su página de seguimiento. No publiques hasta que el pedido esté pagado.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  else
    perform app.auto_task('publicar:' || o.id, 'Publicar la web de ' || nm || ': han aprobado ' || what,
      'Revisa que el borrador sea el de la propuesta aprobada y pulsa Publicar.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'proposal', pr.number, 'number', o.number, 'names', nm,
    'wedding_id', o.wedding_id, 'client_id', o.client_id, 'paid', not unpaid,
    'repriced', case when k is null then null else jsonb_build_object('from', k ->> 'from', 'to', k ->> 'name') end,
    'total_cents', o.total_cents);
end $$;
