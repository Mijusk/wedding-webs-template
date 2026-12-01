-- Cambios antes de pagar (decidido por Luis el 1/12/2026).
--
-- En la página de seguimiento la pareja ve su web en grande, pide cambios y, cuando le gusta, pulsa
-- «Me la quedo» y paga. Antes de pagar puede pedir tantas rondas de cambios de diseño como incluya
-- su tarifa (Esencial 0, Completa 2, Atelier 3); corregir datos y erratas nunca cuenta. La web no se
-- publica hasta que pagan: si aprueban sin haber pagado, la tarea de Luis dice «Cobrar antes de publicar».
--
-- Sin cambios en tablas. Cambia:
--   · api_tracking          también devuelve su prueba del escaparate (trial) y sus datos básicos
--                           (couple), para enseñar su web antes de la primera propuesta y en otros estilos.
--   · api_tracking_request  acepta peticiones con el pedido pendiente de pago (con el mismo límite de rondas).
--   · api_tracking_approve  si no han pagado, la tarea es cobrar primero y luego publicar.
--   · Completa: 2 rondas si no tenía número (vacío = sin límite, y ahora se puede pedir sin pagar).
--   · change_requests.kind admite «consulta»: una pregunta desde «Escribidnos» (no es un cambio ni cuenta).
--   · Lo que piden antes de que exista su web pasa a su boda cuando Luis la crea desde el pedido.
--   · Ajuste «cobro_manual» (Panel › Ajustes): Bizum y transferencia. Mientras no esté Stripe, es como
--     pagan; el seguimiento los enseña solo a quien tiene algo pendiente de pagar. Luis apunta el pago
--     en la ficha del cliente («Apuntar un pago»). Nunca en el código: el repositorio es público.

update public.products set revision_rounds = 2 where code = 'con-cambios' and revision_rounds is null;

insert into public.settings (key, value, description) values
  ('cobro_manual', jsonb_build_object('bizum', '', 'iban', '', 'titular', ''),
   'Cobro sin tarjeta: Bizum (teléfono) y transferencia (IBAN y titular). Se enseña en el seguimiento a quien tiene algo pendiente de pagar.')
on conflict (key) do nothing;

alter table public.change_requests drop constraint if exists change_requests_kind_check;
alter table public.change_requests add constraint change_requests_kind_check check (kind in ('correccion', 'cambio', 'consulta'));
comment on column public.change_requests.kind is 'correccion: erratas y datos (siempre incluido). cambio: de diseño (cuenta como ronda). consulta: una pregunta (no cuenta).';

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
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return null; end if;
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

create or replace function public.api_tracking_request(p_code text, p_kind text, p_message text, p_proposal integer default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  pr public.wedding_proposals;
  rounds integer;
  used integer;
  msg text := btrim(coalesce(p_message, ''));
  r public.change_requests;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  -- Antes de pagar también (pendiente de pago): el límite de rondas de su tarifa es el mismo.
  if o.status not in ('pendiente_pago', 'pagado', 'en_produccion', 'entregado') then
    return jsonb_build_object('ok', false, 'error', 'no_pagado');
  end if;
  if p_kind not in ('correccion', 'cambio', 'consulta') then return jsonb_build_object('ok', false, 'error', 'tipo'); end if;
  if length(msg) < 3 or length(msg) > 4000 then return jsonb_build_object('ok', false, 'error', 'mensaje'); end if;

  if p_proposal is not null then
    select * into pr from public.wedding_proposals where wedding_id = o.wedding_id and number = p_proposal;
    if pr.id is null then return jsonb_build_object('ok', false, 'error', 'propuesta'); end if;
  else
    select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
  end if;

  if p_kind = 'cambio' and pr.id is not null then
    select pp.revision_rounds into rounds from public.order_lines ol join public.products pp on pp.id = ol.product_id
     where ol.order_id = o.id and pp.kind = 'plan' order by ol.position limit 1;
    select count(distinct proposal_id) into used from public.change_requests
     where order_id = o.id and kind = 'cambio' and proposal_id is not null and status <> 'descartado';
    -- Varios mensajes sobre la misma propuesta son la misma ronda.
    if rounds is not null and used >= rounds and not exists (
         select 1 from public.change_requests where order_id = o.id and proposal_id = pr.id and kind = 'cambio' and status <> 'descartado') then
      return jsonb_build_object('ok', false, 'error', 'sin_rondas', 'rounds', rounds, 'used', used);
    end if;
  end if;

  insert into public.change_requests (order_id, wedding_id, proposal_id, kind, message)
  values (o.id, o.wedding_id, pr.id, p_kind, msg) returning * into r;
  nm := app.order_names(o);
  perform app.log_activity('nota', case p_kind when 'cambio' then 'Han pedido cambios' when 'consulta' then 'Os han escrito'
    else 'Han pedido una corrección' end
    || case when pr.id is not null then ' (propuesta ' || pr.number || ')' else '' end
    || case when o.status = 'pendiente_pago' then ', aún sin pagar' else '' end, left(msg, 1000), '{}'::jsonb,
    o.lead_id, o.client_id, o.wedding_id, o.id);
  if p_kind = 'consulta' then
    perform app.auto_task('consulta:' || r.id, 'Contestar a ' || nm || ': os han escrito desde su seguimiento', left(msg, 500),
      now(), o.lead_id, o.client_id, o.wedding_id, o.id);
  else
    perform app.auto_task('cambios:' || o.id, 'Cambios pedidos por ' || nm,
      case when o.wedding_id is null then 'Aún no tienen web: ' || left(msg, 450) else 'Están en su boda › Propuestas y cambios.' end,
      now(), o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'id', r.id, 'kind', r.kind, 'number', o.number, 'names', nm,
    'proposal', pr.number, 'wedding_id', o.wedding_id, 'client_id', o.client_id, 'paid', o.status <> 'pendiente_pago');
end $$;

create or replace function public.api_tracking_approve(p_code text, p_proposal integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  pr public.wedding_proposals;
  nm text;
  unpaid boolean;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  if o.status in ('cancelado', 'reembolsado', 'borrador') then return jsonb_build_object('ok', false, 'error', 'cerrado'); end if;
  unpaid := o.status = 'pendiente_pago' and o.total_cents > o.paid_cents;
  select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
  if pr.id is null or pr.number <> p_proposal then return jsonb_build_object('ok', false, 'error', 'propuesta'); end if;
  if pr.approved_at is not null then
    return jsonb_build_object('ok', true, 'repetido', true, 'proposal', pr.number, 'paid', not unpaid);
  end if;
  update public.wedding_proposals set approved_at = now() where id = pr.id;
  update public.orders set approved_at = now() where id = o.id;
  nm := app.order_names(o);
  perform app.log_activity('boda', 'Han aprobado la propuesta ' || pr.number || case when unpaid then ' («Me la quedo», aún sin pagar)' else '' end,
    null, '{}'::jsonb, o.lead_id, o.client_id, o.wedding_id, o.id);
  perform app.close_auto_task('cambios:' || o.id);
  if unpaid then
    perform app.auto_task('publicar:' || o.id, 'Cobrar a ' || nm || ' y publicar: se quedan la propuesta ' || pr.number,
      'Han pulsado «Me la quedo» y van a pagar desde su página de seguimiento. No publiques hasta que el pedido esté pagado.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  else
    perform app.auto_task('publicar:' || o.id, 'Publicar la web de ' || nm || ': han aprobado la propuesta ' || pr.number,
      'Revisa que el borrador sea el de la propuesta aprobada y pulsa Publicar.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'proposal', pr.number, 'number', o.number, 'names', nm,
    'wedding_id', o.wedding_id, 'client_id', o.client_id, 'paid', not unpaid);
end $$;

-- Lo que piden antes de que exista su web (sin boda) pasa a su boda cuando Luis la crea desde el
-- pedido: así lo ve en su boda › Propuestas y cambios.
create or replace function app.orders_requests_to_wedding() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.wedding_id is null or (tg_op = 'UPDATE' and new.wedding_id is not distinct from old.wedding_id) then return null; end if;
  update public.change_requests set wedding_id = new.wedding_id where order_id = new.id and wedding_id is null;
  return null;
end $$;
drop trigger if exists orders_requests_to_wedding on public.orders;
create trigger orders_requests_to_wedding after insert or update of wedding_id on public.orders
  for each row execute function app.orders_requests_to_wedding();
