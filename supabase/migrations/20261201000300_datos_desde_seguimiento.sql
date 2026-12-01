-- La pareja pone sus fotos, el programa del día y la fecha límite en su página de seguimiento
-- (decidido por Luis el 1/12/2026): nada por WhatsApp, todo va solo a su web.
--
-- · Antes de que Luis cree su web, se guarda en el pedido (orders.couple_input y fotos con order_id)
--   y la pareja lo ve al momento en su vista previa. Al crear la web desde el pedido, pasa sola a la
--   boda (trigger orders_input_to_wedding).
-- · Con la web ya creada y sin publicar, entra en su borrador y Luis tiene una tarea para mandarles
--   la versión nueva. Ya publicada, el programa y la fecha se cambian desde su panel, como hasta ahora.
-- · Las fotos se suben directamente a Storage con una URL firmada que da /api/pedido (la pareja no
--   tiene sesión); /api/pedido las apunta aquí. Hasta 20 por pareja. Solo borran las que subieron ellos.
--
-- Cambia:
--   · orders.couple_input                  {schedule, schedule_at, show_schedule, rsvp_deadline, deadline_at}
--   · wedding_assets.order_id y .source    fotos de antes de tener boda; quién las subió (equipo o pareja)
--   · app.apply_wedding_photos / app.apply_couple_input   lo pasan al config de la boda
--   · api_tracking                         también devuelve photos, photo_limit y data
--   · api_tracking_data, api_tracking_photo_slot/_add/_delete/_cover   lo que hace la pareja
--   · panel_reservation_order              el panel crea el pedido de una reserva para mandarles el enlace
--   · app.automation_items                 «Faltan las fotos» cuenta también las subidas al pedido
--   · Textos de «Qué necesitamos» y «Faltan las fotos»: subidlas en vuestra página (solo si Luis no los cambió)

alter table public.orders add column if not exists couple_input jsonb not null default '{}'::jsonb;
comment on column public.orders.couple_input is 'Lo que la pareja pone en su seguimiento: programa (schedule), fecha límite (rsvp_deadline) y cuándo. Pasa a su boda al crearla.';

alter table public.wedding_assets alter column wedding_id drop not null;
alter table public.wedding_assets add column if not exists order_id uuid references public.orders(id) on delete set null;
alter table public.wedding_assets add column if not exists source text not null default 'equipo';
alter table public.wedding_assets drop constraint if exists wedding_assets_source_check;
alter table public.wedding_assets add constraint wedding_assets_source_check check (source in ('equipo', 'pareja'));
create index if not exists wedding_assets_order_idx on public.wedding_assets (order_id, sort) where order_id is not null;
comment on column public.wedding_assets.order_id is 'Pedido desde cuyo seguimiento la subió la pareja (antes de tener boda, wedding_id es null).';

-- Las fotos de la boda en su config, como el editor del panel (applyPhotos): la 1.ª es la portada;
-- las demás, la galería y las fotos de los capítulos. Sin fotos no se toca nada.
create or replace function app.apply_wedding_photos(p_wedding_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb;
  urls text[];
  n integer;
  chapters jsonb := '[]'::jsonb;
  ch jsonb;
  i integer := 0;
begin
  select array_agg(a.url order by a.sort, a.created_at) into urls from public.wedding_assets a
   where a.wedding_id = p_wedding_id and a.kind = 'foto';
  n := coalesce(array_length(urls, 1), 0);
  if n = 0 then return; end if;
  select config into cfg from public.weddings where id = p_wedding_id for update;
  if cfg is null then return; end if;
  if cfg #>> '{event,photo}' is distinct from urls[1] then
    cfg := jsonb_set(cfg, '{event}', coalesce(cfg -> 'event', '{}'::jsonb) || jsonb_build_object('photo', urls[1], 'photoFocus', '50% 50%'));
  end if;
  if cfg ? 'gallery' or n > 1 then cfg := jsonb_set(cfg, '{gallery}', to_jsonb(urls[2:n])); end if;
  if jsonb_typeof(cfg #> '{story,chapters}') = 'array' then
    for ch in select * from jsonb_array_elements(cfg #> '{story,chapters}') loop
      i := i + 1;
      chapters := chapters || jsonb_build_array(case when i < n then (ch - 'photoFocus') || jsonb_build_object('photo', urls[i + 1]) else ch - 'photo' end);
    end loop;
    cfg := jsonb_set(cfg, '{story,chapters}', chapters);
  end if;
  update public.weddings set config = cfg where id = p_wedding_id and config is distinct from cfg;
end $$;

-- El programa y la fecha límite de la pareja en el config de su boda. p_input lleva solo lo que toca
-- poner (lo que acaban de guardar, o todo al crear la boda). Si escribieron un programa y su web no lo
-- enseñaba, se enciende la sección en su sitio.
create or replace function app.apply_couple_input(p_wedding_id uuid, p_input jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb;
  secs jsonb;
  outs jsonb := '[]'::jsonb;
  s text;
  added boolean := false;
  canon text[] := array['hero', 'card', 'details', 'travel', 'story', 'liturgy', 'gallery', 'schedule', 'dresscode', 'gifts', 'closing', 'rsvp'];
begin
  if p_input is null or p_input = '{}'::jsonb then return; end if;
  select config into cfg from public.weddings where id = p_wedding_id for update;
  if cfg is null then return; end if;
  if jsonb_typeof(p_input -> 'schedule') = 'array' then
    cfg := jsonb_set(cfg, '{schedule}', p_input -> 'schedule');
    secs := coalesce(cfg -> 'sections', '[]'::jsonb);
    if coalesce((p_input ->> 'show_schedule')::boolean, false) and jsonb_array_length(p_input -> 'schedule') > 0
       and jsonb_typeof(secs) = 'array' and not secs ? 'schedule' then
      for s in select jsonb_array_elements_text(secs) loop
        if not added and coalesce(array_position(canon, s), 0) > array_position(canon, 'schedule') then
          outs := outs || '["schedule"]'::jsonb;
          added := true;
        end if;
        outs := outs || to_jsonb(s);
      end loop;
      if not added then outs := outs || '["schedule"]'::jsonb; end if;
      cfg := jsonb_set(cfg, '{sections}', outs);
    end if;
  end if;
  if coalesce(p_input ->> 'rsvp_deadline', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    cfg := jsonb_set(cfg, '{rsvp}', coalesce(cfg -> 'rsvp', '{}'::jsonb) || jsonb_build_object('deadline', p_input ->> 'rsvp_deadline'));
  end if;
  update public.weddings set config = cfg where id = p_wedding_id and config is distinct from cfg;
end $$;

-- Al crear la boda desde el pedido (o enlazarlos), lo que la pareja ya puso pasa a la boda.
create or replace function app.orders_input_to_wedding() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base integer;
begin
  if new.wedding_id is null or (tg_op = 'UPDATE' and new.wedding_id is not distinct from old.wedding_id) then return null; end if;
  select coalesce(max(sort) + 1, 0) into base from public.wedding_assets where wedding_id = new.wedding_id;
  update public.wedding_assets set wedding_id = new.wedding_id, sort = base + sort where order_id = new.id and wedding_id is null;
  if found then perform app.apply_wedding_photos(new.wedding_id); end if;
  perform app.apply_couple_input(new.wedding_id, new.couple_input);
  return null;
end $$;
drop trigger if exists orders_input_to_wedding on public.orders;
create trigger orders_input_to_wedding after insert or update of wedding_id on public.orders
  for each row execute function app.orders_input_to_wedding();

-- Las fotos que ve la pareja en su seguimiento: las de su pedido y las de su boda.
create or replace function app.tracking_photos(o public.orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'url', a.url, 'width', a.width, 'height', a.height,
                                               'mine', a.source = 'pareja') order by a.sort, a.created_at), '[]'::jsonb)
    from public.wedding_assets a
   where a.kind = 'foto' and (a.order_id = o.id or (o.wedding_id is not null and a.wedding_id = o.wedding_id))
$$;

-- Si la pareja puede poner sus datos: pedido vivo y web sin publicar (publicada, desde su panel).
create or replace function app.tracking_can_edit(o public.orders) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when o.id is null then 'no_existe'
    when o.status not in ('pendiente_pago', 'pagado', 'en_produccion', 'entregado') then 'cerrado'
    when exists (select 1 from public.weddings w where w.id = o.wedding_id and w.status in ('publicada', 'archivada')) then 'publicada'
    else null end
$$;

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
    -- Sus fotos, su programa y su fecha límite: lo que ponen ellos aquí (con boda, lo que tiene su borrador).
    'photos', app.tracking_photos(o),
    'photo_limit', 20,
    'data', jsonb_build_object(
      'schedule', case when w.id is not null then w.config -> 'schedule'
                       else coalesce(o.couple_input -> 'schedule', l.trial_config -> 'schedule') end,
      'rsvp_deadline', case when w.id is not null then nullif(w.config #>> '{rsvp,deadline}', '')
                            else coalesce(o.couple_input ->> 'rsvp_deadline', nullif(l.trial_config #>> '{rsvp,deadline}', '')) end,
      'schedule_at', o.couple_input ->> 'schedule_at', 'deadline_at', o.couple_input ->> 'deadline_at',
      'show_schedule', coalesce((o.couple_input ->> 'show_schedule')::boolean, false),
      'in_web', w.id is not null,
      'editable', app.tracking_can_edit(o) is null),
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

-- Con su web ya creada, Luis ve en una tarea que tiene datos nuevos para mandarles la versión siguiente.
create or replace function app.tracking_data_task(o public.orders) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if o.wedding_id is null then return; end if;
  perform app.auto_task('datos:' || o.id, app.order_names(o) || ' han puesto datos o fotos en su web',
    'Ya están en el borrador de su web (fotos, programa o fecha límite). Revísalo y mándales la versión nueva.',
    now(), o.lead_id, o.client_id, o.wedding_id, o.id);
end $$;

-- El programa del día y la fecha límite. p_patch: {schedule: [...], show_schedule: bool} y/o
-- {rsvp_deadline: 'AAAA-MM-DD'}.
create or replace function public.api_tracking_data(p_code text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  l public.leads;
  w public.weddings;
  err text;
  item jsonb;
  clean jsonb := '[]'::jsonb;
  part jsonb := '{}'::jsonb;
  dl date;
  wd date;
  what text[] := '{}';
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  err := app.tracking_can_edit(o);
  if err is not null then return jsonb_build_object('ok', false, 'error', err); end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then return jsonb_build_object('ok', false, 'error', 'datos'); end if;
  select * into o from public.orders where id = o.id for update;
  select * into l from public.leads where id = o.lead_id;
  select * into w from public.weddings where id = o.wedding_id;

  if p_patch ? 'schedule' then
    if jsonb_typeof(p_patch -> 'schedule') <> 'array' or jsonb_array_length(p_patch -> 'schedule') > 20 then
      return jsonb_build_object('ok', false, 'error', 'programa');
    end if;
    for item in select * from jsonb_array_elements(p_patch -> 'schedule') loop
      if jsonb_typeof(item) <> 'object' or coalesce(item ->> 'time', '') !~ '^([01]\d|2[0-3]):[0-5]\d$'
         or length(btrim(coalesce(item ->> 'label', ''))) not between 1 and 80
         or length(btrim(coalesce(item ->> 'place', ''))) > 120
         or coalesce(item ->> 'tone', 'day') not in ('day', 'dusk', 'blue', 'night') then
        return jsonb_build_object('ok', false, 'error', 'programa');
      end if;
      clean := clean || jsonb_build_array(jsonb_build_object('time', item ->> 'time', 'label', btrim(item ->> 'label'))
        || case when btrim(coalesce(item ->> 'place', '')) <> '' then jsonb_build_object('place', btrim(item ->> 'place')) else '{}'::jsonb end
        || case when item ? 'tone' then jsonb_build_object('tone', item ->> 'tone') else '{}'::jsonb end);
    end loop;
    part := part || jsonb_build_object('schedule', clean, 'schedule_at', now())
      || case when coalesce((p_patch ->> 'show_schedule')::boolean, false) then '{"show_schedule": true}'::jsonb else '{}'::jsonb end;
    what := array_append(what, 'el programa');
  end if;

  if p_patch ? 'rsvp_deadline' then
    begin dl := (p_patch ->> 'rsvp_deadline')::date;
    exception when others then return jsonb_build_object('ok', false, 'error', 'fecha');
    end;
    if dl is null then return jsonb_build_object('ok', false, 'error', 'fecha'); end if;
    wd := coalesce(w.wedding_date, l.wedding_date);
    if wd is not null and dl > wd then return jsonb_build_object('ok', false, 'error', 'fecha_despues'); end if;
    if dl < (now() at time zone 'Europe/Madrid')::date then return jsonb_build_object('ok', false, 'error', 'fecha_pasada'); end if;
    part := part || jsonb_build_object('rsvp_deadline', to_char(dl, 'YYYY-MM-DD'), 'deadline_at', now());
    what := array_append(what, 'la fecha límite');
  end if;
  if cardinality(what) = 0 then return jsonb_build_object('ok', false, 'error', 'datos'); end if;

  update public.orders set couple_input = couple_input || part where id = o.id returning * into o;
  if w.id is not null then
    perform app.apply_couple_input(w.id, part);
    perform app.tracking_data_task(o);
  end if;
  perform app.log_activity('nota', 'Han puesto ' || array_to_string(what, ' y ') || ' en su página de seguimiento', null,
    '{}'::jsonb, o.lead_id, o.client_id, o.wedding_id, o.id);
  return jsonb_build_object('ok', true, 'in_web', w.id is not null);
end $$;

-- Antes de subir una foto: si caben más y en qué carpeta va (la URL firmada la pide /api/pedido).
create or replace function public.api_tracking_photo_slot(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
  err text;
  n integer;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  err := app.tracking_can_edit(o);
  if err is not null then return jsonb_build_object('ok', false, 'error', err); end if;
  select count(*) into n from public.wedding_assets a
   where a.kind = 'foto' and a.source = 'pareja' and (a.order_id = o.id or (o.wedding_id is not null and a.wedding_id = o.wedding_id));
  if n >= 20 then return jsonb_build_object('ok', false, 'error', 'limite', 'limit', 20); end if;
  return jsonb_build_object('ok', true, 'folder', case when o.wedding_id is null then 'pedidos/' || o.id else 'weddings/' || o.wedding_id end,
    'count', n, 'limit', 20);
end $$;

-- Ya subida: se apunta y, con boda, entra en su borrador.
create or replace function public.api_tracking_photo_add(p_code text, p_path text, p_url text, p_meta jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  err text;
  n integer;
  a public.wedding_assets;
  m jsonb := coalesce(p_meta, '{}'::jsonb);
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  err := app.tracking_can_edit(o);
  if err is not null then return jsonb_build_object('ok', false, 'error', err); end if;
  select * into o from public.orders where id = o.id for update;
  if coalesce(p_path, '') !~ ('^(pedidos/' || o.id || '|weddings/' || coalesce(o.wedding_id::text, '-') || ')/[0-9a-f-]{36}\.(jpg|webp)$') then
    return jsonb_build_object('ok', false, 'error', 'ruta');
  end if;
  select count(*) into n from public.wedding_assets x
   where x.kind = 'foto' and x.source = 'pareja' and (x.order_id = o.id or (o.wedding_id is not null and x.wedding_id = o.wedding_id));
  if n >= 20 then return jsonb_build_object('ok', false, 'error', 'limite', 'limit', 20); end if;
  insert into public.wedding_assets (wedding_id, order_id, bucket, path, url, kind, width, height, bytes, mime, sort, original_name, note, source)
  values (o.wedding_id, o.id, 'wedding-assets', p_path, p_url, 'foto',
    case when (m ->> 'width') ~ '^\d{1,5}$' then (m ->> 'width')::integer end,
    case when (m ->> 'height') ~ '^\d{1,5}$' then (m ->> 'height')::integer end,
    case when (m ->> 'bytes') ~ '^\d{1,9}$' then (m ->> 'bytes')::integer end,
    case when m ->> 'mime' in ('image/jpeg', 'image/webp') then m ->> 'mime' end,
    (select coalesce(max(x.sort) + 1, 0) from public.wedding_assets x
      where x.kind = 'foto' and (x.order_id = o.id or (o.wedding_id is not null and x.wedding_id = o.wedding_id))),
    left(m ->> 'name', 200), 'Subida por la pareja desde su seguimiento', 'pareja')
  on conflict (bucket, path) do nothing
  returning * into a;
  if a.id is not null and o.wedding_id is not null then
    perform app.apply_wedding_photos(o.wedding_id);
    perform app.tracking_data_task(o);
  end if;
  return jsonb_build_object('ok', true, 'id', a.id, 'photos', app.tracking_photos(o));
end $$;

-- Quitar una foto que subieron ellos. remove_file: si el archivo ya no lo usa nada (ni su web, ni
-- una versión que les mandamos), /api/pedido lo borra de Storage.
create or replace function public.api_tracking_photo_delete(p_code text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  err text;
  a public.wedding_assets;
  used boolean := false;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  err := app.tracking_can_edit(o);
  if err is not null then return jsonb_build_object('ok', false, 'error', err); end if;
  select * into a from public.wedding_assets x
   where x.id = p_id and x.kind = 'foto' and x.source = 'pareja'
     and (x.order_id = o.id or (o.wedding_id is not null and x.wedding_id = o.wedding_id));
  if a.id is null then return jsonb_build_object('ok', false, 'error', 'foto'); end if;
  delete from public.wedding_assets where id = a.id;
  if o.wedding_id is not null then
    perform app.apply_wedding_photos(o.wedding_id);
    used := exists (select 1 from public.weddings x where x.id = o.wedding_id and strpos(x.config::text, a.url) > 0)
         or exists (select 1 from public.wedding_proposals x where x.wedding_id = o.wedding_id and strpos(x.config::text, a.url) > 0)
         or exists (select 1 from public.wedding_versions x where x.wedding_id = o.wedding_id and strpos(x.config::text, a.url) > 0);
    perform app.tracking_data_task(o);
  end if;
  return jsonb_build_object('ok', true, 'bucket', a.bucket, 'path', a.path, 'remove_file', not used, 'photos', app.tracking_photos(o));
end $$;

-- Esta de portada: pasa la primera y las demás siguen en su orden.
create or replace function public.api_tracking_photo_cover(p_code text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  err text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  err := app.tracking_can_edit(o);
  if err is not null then return jsonb_build_object('ok', false, 'error', err); end if;
  if not exists (select 1 from public.wedding_assets x where x.id = p_id and x.kind = 'foto'
                  and (x.order_id = o.id or (o.wedding_id is not null and x.wedding_id = o.wedding_id))) then
    return jsonb_build_object('ok', false, 'error', 'foto');
  end if;
  update public.wedding_assets x set sort = r.n
    from (select y.id, row_number() over (order by (y.id = p_id) desc, y.sort, y.created_at) - 1 as n
            from public.wedding_assets y
           where y.kind = 'foto' and (y.order_id = o.id or (o.wedding_id is not null and y.wedding_id = o.wedding_id))) r
   where x.id = r.id and x.sort is distinct from r.n;
  if o.wedding_id is not null then
    perform app.apply_wedding_photos(o.wedding_id);
    perform app.tracking_data_task(o);
  end if;
  return jsonb_build_object('ok', true, 'photos', app.tracking_photos(o));
end $$;

grant execute on function public.api_tracking_data(text, jsonb) to service_role;
grant execute on function public.api_tracking_photo_slot(text) to service_role;
grant execute on function public.api_tracking_photo_add(text, text, text, jsonb) to service_role;
grant execute on function public.api_tracking_photo_delete(text, uuid) to service_role;
grant execute on function public.api_tracking_photo_cover(text, uuid) to service_role;
revoke execute on function public.api_tracking_data(text, jsonb) from public, anon, authenticated;
revoke execute on function public.api_tracking_photo_slot(text) from public, anon, authenticated;
revoke execute on function public.api_tracking_photo_add(text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.api_tracking_photo_delete(text, uuid) from public, anon, authenticated;
revoke execute on function public.api_tracking_photo_cover(text, uuid) from public, anon, authenticated;

-- «Reserva recibida»: para mandarles su enlace hace falta su pedido. Si una reserva del escaparate aún
-- no lo tiene, el panel lo crea aquí (con la tarifa que reservaron) y devuelve su código.
create or replace function public.panel_reservation_order(p_lead_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  c public.clients;
  o public.orders;
  prod public.products;
begin
  perform app.require_staff();
  select * into l from public.leads where id = p_lead_id for update;
  if l.id is null then raise exception 'Lead no encontrado.'; end if;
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
    perform app.log_activity('sistema', 'Convertido en cliente', null, '{}'::jsonb, l.id, c.id);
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
  perform app.log_activity('reserva', 'Pedido creado para mandarles su enlace: ' || prod.name || ' (' || app.eur(o.total_cents) || ')',
    null, jsonb_build_object('pedido', o.number), l.id, c.id, o.wedding_id, o.id);
  return jsonb_build_object('ok', true, 'created', true, 'tracking_code', o.tracking_code, 'number', o.number, 'order_id', o.id);
end $$;
revoke execute on function public.panel_reservation_order(uuid) from public, anon;
grant execute on function public.panel_reservation_order(uuid) to authenticated;

-- Textos por defecto de los emails que pedían las fotos por email: ahora se suben en su página.
-- Solo si Luis no los ha cambiado (los dos están apagados hasta que los revise).
update public.automations set body = E'Para empezar necesitamos vuestras fotos (las originales, mejor en JPG), el programa del día y hasta qué fecha pueden confirmar los invitados. Lo ponéis todo en vuestra página de seguimiento, también desde el móvil, y va directo a vuestra web. Si queréis cambiar algo, pedídnoslo ahí mismo.'
 where code = 'pago_bienvenida'
   and body = E'Para empezar necesitamos:\n· Vuestras fotos: de 3 a 10, las originales (las que se mandan por WhatsApp pierden calidad). Contestad a este email con ellas o con un enlace de WeTransfer o Google Drive.\n· Si queréis cambiar algún dato (horario, lugar, textos), decídnoslo en vuestra página de seguimiento.';
update public.automations set body = E'¡Hola, {nombres}!\n\nPara terminar vuestra web nos faltan vuestras fotos. Subidlas en vuestra página de seguimiento, también desde el móvil: las originales, mejor en JPG (las de WhatsApp pierden calidad). Van directas a vuestra web.\n\nEn cuanto las tengamos, os mandamos la propuesta.',
       button_label = 'Subir nuestras fotos'
 where code = 'faltan_fotos'
   and body = E'¡Hola, {nombres}!\n\nPara terminar vuestra web nos faltan vuestras fotos. Mandadnos de 3 a 10, las originales (las de WhatsApp pierden calidad): contestad a este email con ellas o con un enlace de WeTransfer o Google Drive.\n\nEn cuanto las tengamos, os mandamos la propuesta.';

-- «Faltan las fotos»: cuentan también las que subieron a su pedido antes de tener boda (igual que antes en lo demás).
create or replace function app.automation_items(p_code text default null, p_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  a public.automations;
  out jsonb := '[]'::jsonb;
  today date := (now() at time zone 'Europe/Madrid')::date;
  seller jsonb := coalesce(app.setting('vendedor'), '{}'::jsonb);
  reviews jsonb := coalesce(app.setting('resenas'), '{}'::jsonb);
  desde text := (select replace(app.eur(min(p.price_cents)), ',00 €', ' €') from public.products p where p.active and p.kind = 'plan');
  item jsonb;
begin
  for a in select * from public.automations x where x.enabled and x.kind = 'email' and (p_code is null or x.code = p_code) order by x.sort loop
    item := jsonb_build_object('automation_id', a.id, 'code', a.code, 'subject', a.subject, 'body', a.body,
      'button_label', a.button_label, 'commercial', a.commercial, 'reply_to', nullif(seller ->> 'email', ''));

    if a.code in ('lead_bienvenida', 'lead_recordatorio_1', 'lead_recordatorio_2') then
      out := out || coalesce((select jsonb_agg(item || jsonb_build_object(
          'key', 'lead:' || l.id, 'email', lower(l.email), 'lead_id', l.id, 'client_id', l.client_id,
          'link', jsonb_build_object('type', 'prueba', 'token', l.preview_token),
          'vars', jsonb_build_object('nombres', app.lead_names(l), 'estilo', l.style, 'precio_desde', desde)))
        from public.leads l
        where l.email ~ '^\S+@\S+\.\S+$' and l.anonymized_at is null and app.lead_consents(l)
          and (p_id is null or l.id = p_id)
          and case a.code when 'lead_bienvenida' then l.source = 'prueba' and l.trials > 0 and l.created_at > now() - interval '2 days'
                          else l.status in ('nuevo', 'contactado') and l.client_id is null end
          and app.due(a, l.created_at + make_interval(days => coalesce(a.delay_days, 0)))
          and not app.opted_out(l.email)
          and not exists (select 1 from public.automation_runs r where r.automation_id = a.id and r.dedupe_key = 'lead:' || l.id)
      ), '[]'::jsonb);

    elsif a.code = 'pago_pendiente' then
      out := out || coalesce((select jsonb_agg(item || jsonb_build_object(
          'key', 'pedido:' || o.id, 'email', lower(c.email), 'lead_id', o.lead_id, 'client_id', o.client_id, 'order_id', o.id,
          'link', jsonb_build_object('type', 'seguimiento', 'code', o.tracking_code),
          'vars', jsonb_build_object('nombres', c.display_name, 'importe', app.eur(o.total_cents - o.paid_cents),
            'plan', (select string_agg(ol.description, ', ' order by ol.position) from public.order_lines ol where ol.order_id = o.id))))
        from public.orders o join public.clients c on c.id = o.client_id
        where o.source = 'escaparate' and o.status = 'pendiente_pago' and o.paid_cents = 0
          and c.email ~ '^\S+@\S+\.\S+$' and c.anonymized_at is null and (p_id is null or o.id = p_id)
          and app.due(a, o.created_at + make_interval(days => coalesce(a.delay_days, 0)))
          and not app.opted_out(c.email)
          and not exists (select 1 from public.automation_runs r where r.automation_id = a.id and r.dedupe_key = 'pedido:' || o.id)
      ), '[]'::jsonb);

    elsif a.code = 'faltan_fotos' then
      out := out || coalesce((select jsonb_agg(item || jsonb_build_object(
          'key', 'pedido:' || o.id, 'email', lower(c.email), 'client_id', o.client_id, 'order_id', o.id, 'wedding_id', o.wedding_id,
          'link', jsonb_build_object('type', 'seguimiento', 'code', o.tracking_code),
          'vars', jsonb_build_object('nombres', app.order_names(o))))
        from public.orders o join public.clients c on c.id = o.client_id
        where o.status in ('pagado', 'en_produccion') and o.paid_at is not null
          and c.email ~ '^\S+@\S+\.\S+$' and c.anonymized_at is null and (p_id is null or o.id = p_id)
          and not exists (select 1 from public.wedding_assets wa where (wa.wedding_id = o.wedding_id or wa.order_id = o.id) and wa.kind = 'foto')
          and app.due(a, o.paid_at + make_interval(days => coalesce(a.delay_days, 0)))
          and not exists (select 1 from public.automation_runs r where r.automation_id = a.id and r.dedupe_key = 'pedido:' || o.id)
      ), '[]'::jsonb);

    elsif a.code in ('web_publicada', 'rsvp_cerrado', 'resena', 'retirada_aviso') then
      out := out || coalesce((select jsonb_agg(item || jsonb_build_object(
          'key', 'boda:' || w.id || ':' || e.email, 'email', e.email, 'wedding_id', w.id, 'client_id', w.client_id,
          'link', jsonb_build_object('type', case a.code when 'rsvp_cerrado' then 'panel' else 'web' end, 'slug', w.slug),
          'vars', jsonb_build_object('nombres', app.wedding_names(w), 'fecha_retirada', app.fecha_larga(w.retire_at),
            'resumen', case when a.code = 'rsvp_cerrado' then (
              select (s ->> 'personas') || ' personas vienen (' || (s ->> 'adultos') || ' adultos y ' || (s ->> 'ninos') || ' niños), '
                     || (s ->> 'no') || ' no vienen' || case when (s ->> 'grupos')::int > 0 then ' y ' || (s ->> 'pendientes') || ' grupos no han contestado' else '' end || '.'
              from (select app.rsvp_stats(w.id) as s) st) end,
            'resenas', case when a.code = 'resena' then reviews end)))
        from public.weddings w cross join lateral app.wedding_emails(w) as e(email)
        where (p_id is null or w.id = p_id)
          and (a.code <> 'resena' or not app.opted_out(e.email))
          and case a.code
            -- La primera vez que se publicó (volver a publicar una web antigua no es «ya está publicada»).
            when 'web_publicada' then w.status in ('publicada', 'archivada') and w.published_at is not null
              and app.due(a, (select min(v.created_at) from public.wedding_versions v where v.wedding_id = w.id))
            when 'rsvp_cerrado' then w.status in ('publicada', 'archivada') and w.wedding_date >= today
              and nullif(w.config #>> '{rsvp,deadline}', '') ~ '^\d{4}-\d{2}-\d{2}$'
              and (((w.config #>> '{rsvp,deadline}')::date + coalesce(a.delay_days, 1)) + time '09:00') at time zone 'Europe/Madrid' <= now()
            when 'resena' then w.wedding_date is not null and w.status <> 'retirada'
              and (coalesce(reviews ->> 'google', '') <> '' or coalesce(reviews ->> 'bodas_net', '') <> '')
              and app.due(a, ((w.wedding_date + coalesce(a.delay_days, 1)) + time '10:00') at time zone 'Europe/Madrid')
            else w.status in ('publicada', 'archivada') and w.retire_at > today
              and ((w.retire_at - coalesce(a.delay_days, 30)) + time '09:00') at time zone 'Europe/Madrid' <= now()
          end
          and not exists (select 1 from public.automation_runs r where r.automation_id = a.id and r.dedupe_key = 'boda:' || w.id || ':' || e.email)
      ), '[]'::jsonb);

    elsif a.code = 'rsvp_recordatorio' then
      out := out || coalesce((select jsonb_agg(item || jsonb_build_object(
          'key', 'grupo:' || g.id, 'email', lower(g.email), 'wedding_id', w.id,
          'link', jsonb_build_object('type', 'invitacion', 'slug', w.slug, 'token', g.token),
          'vars', jsonb_build_object('grupo', g.name, 'pareja', app.wedding_names(w),
            'fecha_limite', app.fecha_larga((v.config #>> '{rsvp,deadline}')::date))))
        from public.guest_groups g
        join public.weddings w on w.id = g.wedding_id
        join public.wedding_versions v on v.id = w.published_version_id
        where w.status = 'publicada' and g.token_revoked_at is null and g.email ~ '^\S+@\S+\.\S+$'
          and (p_id is null or w.id = p_id)
          and nullif(v.config #>> '{rsvp,deadline}', '') ~ '^\d{4}-\d{2}-\d{2}$'
          and (v.config #>> '{rsvp,deadline}')::date >= today
          and (((v.config #>> '{rsvp,deadline}')::date - coalesce(a.delay_days, 7)) + time '09:00') at time zone 'Europe/Madrid' <= now()
          and not exists (select 1 from public.rsvp_responses rr where rr.group_id = g.id)
          and not app.opted_out(g.email)
          and not exists (select 1 from public.automation_runs r where r.automation_id = a.id and r.dedupe_key = 'grupo:' || g.id)
      ), '[]'::jsonb);
    end if;
  end loop;
  return out;
end $$;

