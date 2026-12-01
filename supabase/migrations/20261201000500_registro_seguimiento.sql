-- Registro de su página de seguimiento (pedido por Luis el 1/12/2026): saber si las parejas abren
-- el enlace que les mandamos y qué hacen dentro, para mejorar esa página.
--
-- Dos cosas distintas:
--   · Cuándo abren su página (todas las parejas). Es parte del servicio: saber si les ha llegado el
--     enlace y atenderlas. Lo apunta /api/pedido al abrirla (api_tracking_open): una vez cada 30 min
--     como mucho, con el tipo de dispositivo. Va unido a su pedido y sale en su ficha y en el panel.
--   · Qué tocan dentro (clics, partes que ven, cuánto rato): solo con la analítica aceptada, con el
--     mismo registro que el escaparate (visit_sessions con area = 'seguimiento'). Sin unirlo a su
--     pedido: el aviso de cookies dice que ese número no dice quiénes son.
--
-- Cambia:
--   · orders.page_opens, page_first_opened_at, page_last_opened_at  cuántas veces y cuándo la abren.
--   · orders.page_tracked_from        desde cuándo se apunta (los pedidos de antes no tienen historia).
--   · tracking_opens                  cada vez que la abren (para Panel › Registro por días).
--   · visit_sessions.area             'escaparate' o 'seguimiento'; el resumen del escaparate ya no las mezcla.
--   · api_tracking_open(código, dispositivo)  lo llama /api/pedido al abrir su página.
--   · registro_seguimiento(desde, hasta)      Panel › Registro › «Su página de seguimiento».
--   · api_registro y registro_resumen         con el área (el resto, igual que en 20261130000100).

alter table public.orders add column if not exists page_opens integer not null default 0;
alter table public.orders add column if not exists page_first_opened_at timestamptz;
alter table public.orders add column if not exists page_last_opened_at timestamptz;
-- Los pedidos que ya existían se quedan con la hora de esta migración; los nuevos, con la suya.
alter table public.orders add column if not exists page_tracked_from timestamptz not null default now();
comment on column public.orders.page_opens is 'Veces que la pareja ha abierto su página de seguimiento (una cada 30 min como mucho; el equipo no cuenta).';
comment on column public.orders.page_tracked_from is 'Desde cuándo se apuntan las aperturas de su página. Antes de esa fecha no se sabe.';

create table if not exists public.tracking_opens (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  at timestamptz not null default now(),
  device text
);
create index if not exists tracking_opens_order_idx on public.tracking_opens (order_id, at);
create index if not exists tracking_opens_at_idx on public.tracking_opens (at);
alter table public.tracking_opens enable row level security;
drop policy if exists tracking_opens_select on public.tracking_opens;
create policy tracking_opens_select on public.tracking_opens for select to authenticated using (app.is_staff());
revoke all on public.tracking_opens from anon;
grant select on public.tracking_opens to authenticated;

alter table public.visit_sessions add column if not exists area text not null default 'escaparate';
create index if not exists visit_sessions_area_day_idx on public.visit_sessions (area, day);

-- ── Han abierto su página ──────────────────────────────────
-- Una apertura cada 30 min como mucho (al recargar o volver no se cuenta otra). En su historial
-- (contacto y cliente) sale la primera vez y, después, una vez cada 6 horas como mucho.
create or replace function public.api_tracking_open(p_code text, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  dev text := case when p_device in ('movil', 'tableta', 'ordenador') then p_device end;
  label text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into o from public.orders where tracking_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if o.id is null or o.status = 'borrador' then return jsonb_build_object('ok', false); end if;
  if o.page_last_opened_at > now() - interval '30 minutes' then return jsonb_build_object('ok', true, 'counted', false); end if;

  insert into public.tracking_opens (order_id, device) values (o.id, dev);
  update public.orders set page_opens = page_opens + 1, page_first_opened_at = coalesce(page_first_opened_at, now()),
         page_last_opened_at = now()
   where id = o.id;

  if o.page_last_opened_at is null or o.page_last_opened_at < now() - interval '6 hours' then
    label := case dev when 'movil' then ' (desde el móvil)' when 'tableta' then ' (desde una tableta)' when 'ordenador' then ' (desde el ordenador)' else '' end;
    perform app.log_activity('sistema',
      case when o.page_opens = 0 then 'Han abierto su página por primera vez' else 'Han vuelto a abrir su página' end || label,
      null, jsonb_build_object('pedido', o.number, 'veces', o.page_opens + 1), o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'counted', true);
end $$;
revoke execute on function public.api_tracking_open(text, text) from public, anon, authenticated;
grant execute on function public.api_tracking_open(text, text) to service_role;

-- ── Guardar: como en 20261130000100, y además el área de la visita (la pone /api/registro) ──
create or replace function public.api_registro(p jsonb, p_meta jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid;
  v_vid uuid;
  v jsonb := coalesce(p -> 'visit', '{}'::jsonb);
  a jsonb := p -> 'anon';
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_prev boolean := coalesce((p_meta ->> 'preview')::boolean, false);
  v_n integer := 0;
  v_room integer;
  t text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if coalesce((p_meta ->> 'bot')::boolean, false) then return jsonb_build_object('ok', true, 'bot', true); end if;

  -- Sin la analítica aceptada: solo sumar uno al recuento del día.
  if a is not null then
    insert into public.visit_counts_anon as c (day, preview, consent, source, device, max_step, visits)
    values (v_today, v_prev,
            case when a ->> 'consent' = 'rechazada' then 'rechazada' else 'sin_contestar' end,
            left(coalesce(nullif(a ->> 'source', ''), 'directo'), 40),
            left(coalesce(nullif(p_meta ->> 'device', ''), 'ordenador'), 20),
            least(greatest(coalesce((a ->> 'step')::smallint, 1), 1), 8), 1)
    on conflict (day, preview, consent, source, device, max_step) do update set visits = c.visits + 1;
    return jsonb_build_object('ok', true);
  end if;

  if coalesce(p ->> 'sid', '') !~ t then return jsonb_build_object('ok', false, 'error', 'sid'); end if;
  v_sid := (p ->> 'sid')::uuid;
  if coalesce(p ->> 'vid', '') ~ t then v_vid := (p ->> 'vid')::uuid; end if;

  insert into public.visit_sessions as s (id, visitor_id, day, preview, area, source, utm_source, utm_medium, utm_campaign,
      utm_content, utm_term, click_id, referrer_host, landing_page, device, os, browser, screen, viewport, lang, country,
      visit_number, first_seen)
  values (v_sid, v_vid, v_today, v_prev, case when p_meta ->> 'area' = 'seguimiento' then 'seguimiento' else 'escaparate' end,
      left(coalesce(nullif(v ->> 'source', ''), 'directo'), 40),
      left(v ->> 'utm_source', 120), left(v ->> 'utm_medium', 120), left(v ->> 'utm_campaign', 200),
      left(v ->> 'utm_content', 200), left(v ->> 'utm_term', 200), left(v ->> 'click_id', 10),
      left(v ->> 'referrer_host', 120), left(v ->> 'landing_page', 300),
      left(p_meta ->> 'device', 20), left(p_meta ->> 'os', 20), left(p_meta ->> 'browser', 30),
      left(v ->> 'screen', 20), left(v ->> 'viewport', 20), left(v ->> 'lang', 12), left(p_meta ->> 'country', 4),
      least(greatest(coalesce((v ->> 'visit_number')::integer, 1), 1), 100000),
      case when coalesce(v ->> 'first_seen', '') ~ '^\d{4}-\d{2}-\d{2}$' then (v ->> 'first_seen')::date end)
  on conflict (id) do nothing;

  -- Como mucho 3000 acciones por visita (una pestaña olvidada abierta no llena la base de datos).
  select 3000 - s.events into v_room from public.visit_sessions s where s.id = v_sid;
  if coalesce(v_room, 0) > 0 then
    with e as (
      select x, ord from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) with ordinality as j(x, ord)
       where jsonb_typeof(x) = 'object' and x ->> 'k' in ('pagina', 'clic', 'paso', 'evento', 'seccion', 'capa', 'error', 'salida', 'vuelve', 'consentimiento')
       order by ord limit least(v_room, 100)
    ), ins as (
      insert into public.visit_events (session_id, at, kind, name, page, layer, data)
      select v_sid,
             now() - make_interval(secs => least(greatest(coalesce((x ->> 'ago')::numeric, 0), 0), 86400) / 1000.0),
             x ->> 'k', left(x ->> 'n', 200), left(x ->> 'p', 200), left(x ->> 'l', 40),
             case when jsonb_typeof(x -> 'd') = 'object' and length((x -> 'd')::text) < 2000 then x -> 'd' end
        from e
      returning kind, name, data
    )
    select count(*) into v_n from ins;
  end if;

  update public.visit_sessions s set
    last_at = now(),
    events = s.events + v_n,
    pages = s.pages + (select count(*) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x where x ->> 'k' = 'pagina'),
    clicks = s.clicks + (select count(*) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x where x ->> 'k' = 'clic'),
    errors = s.errors + (select count(*) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x where x ->> 'k' = 'error'),
    max_step = greatest(s.max_step, coalesce((select max(app.registro_step(x ->> 'n'))
                 from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x where x ->> 'k' = 'paso'), 1),
                 coalesce((select max(((x -> 'd') ->> 'paso')::smallint) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x
                   where x ->> 'n' = 'hasta_ahora' and (x -> 'd' ->> 'paso') ~ '^[1-8]$'), 1)),
    lead = s.lead or exists (select 1 from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x where x ->> 'n' in ('movil_dejado', 'lead_prueba')),
    reserva = s.reserva or exists (select 1 from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) x where x ->> 'n' in ('reserva_desde_web', 'reserva_enviada')),
    last_event = coalesce((select left(coalesce(x ->> 'n', x ->> 'k'), 140) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) with ordinality j(x, o)
                   where x ->> 'k' in ('paso', 'evento', 'clic', 'capa', 'error') order by o desc limit 1), s.last_event),
    active_seconds = greatest(s.active_seconds, least(coalesce((p ->> 'active')::integer, 0), 86400))
  where s.id = v_sid;

  -- Limpieza de vez en cuando: más de 400 días fuera.
  if random() < 0.005 then
    delete from public.visit_sessions where day < v_today - 400;
    delete from public.visit_counts_anon where day < v_today - 400;
  end if;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $$;

-- ── El resumen del escaparate: como en 20261130000100, sin las visitas a su página de seguimiento ──
create or replace function public.registro_resumen(p_desde date, p_hasta date, p_previews boolean default false)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
begin
  if not app.is_admin() then raise exception 'Solo para administradores del panel.' using errcode = '42501'; end if;
  with _rs as materialized (
    select * from public.visit_sessions s where s.area = 'escaparate' and s.day between p_desde and p_hasta and (p_previews or not s.preview)
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'visits', count(*),
        'visitors', count(distinct coalesce(visitor_id, id)),
        'returning', count(*) filter (where visit_number > 1),
        'bounces', count(*) filter (where pages <= 1 and clicks = 0 and max_step = 1),
        'avg_active', coalesce(round(avg(active_seconds)), 0),
        'median_active', coalesce(percentile_cont(0.5) within group (order by active_seconds), 0),
        'pages_per_visit', coalesce(round(avg(pages)::numeric, 1), 0),
        'leads', count(*) filter (where lead),
        'reservas', count(*) filter (where reserva),
        'with_errors', count(*) filter (where errors > 0)) from _rs),
    'anon', (select coalesce(jsonb_object_agg(consent, n), '{}'::jsonb) from (
        select consent, sum(visits) as n from public.visit_counts_anon c
         where c.day between p_desde and p_hasta and (p_previews or not c.preview) group by consent) x),
    'funnel', (select coalesce(jsonb_agg(jsonb_build_object('step', st, 'visits',
        (select count(*) from _rs where max_step >= st)) order by st), '[]'::jsonb) from generate_series(1, 8) st),
    'anon_funnel', (select coalesce(jsonb_agg(jsonb_build_object('step', st, 'visits',
        (select coalesce(sum(visits), 0) from public.visit_counts_anon c
          where c.day between p_desde and p_hasta and (p_previews or not c.preview) and c.max_step >= st)) order by st), '[]'::jsonb)
        from generate_series(1, 8) st),
    'by_day', (select coalesce(jsonb_agg(d order by d ->> 'day'), '[]'::jsonb) from (
        select jsonb_build_object('day', dd::date,
          'visits', count(s.id), 'ads', count(s.id) filter (where s.source in ('meta_ads', 'google_ads')),
          'probar', count(s.id) filter (where s.max_step >= 2), 'nombres', count(s.id) filter (where s.max_step >= 3),
          'estilo', count(s.id) filter (where s.max_step >= 4), 'movil_visto', count(s.id) filter (where s.max_step >= 5),
          'leads', count(s.id) filter (where s.lead), 'me_la_quedo', count(s.id) filter (where s.max_step >= 7),
          'reservas', count(s.id) filter (where s.reserva), 'errors', count(s.id) filter (where s.errors > 0),
          'avg_active', coalesce(round(avg(s.active_seconds)), 0),
          'anon', (select coalesce(sum(c.visits), 0) from public.visit_counts_anon c where c.day = dd::date and (p_previews or not c.preview))) as d
          from generate_series(p_desde, least(p_hasta, (now() at time zone 'Europe/Madrid')::date), interval '1 day') dd
          left join _rs s on s.day = dd::date
         group by dd) x),
    'by_source', (select coalesce(jsonb_agg(x order by (x ->> 'visits')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('source', source, 'visits', count(*), 'probar', count(*) filter (where max_step >= 2),
          'leads', count(*) filter (where lead), 'reservas', count(*) filter (where reserva),
          'avg_active', coalesce(round(avg(active_seconds)), 0)) as x from _rs group by source) y),
    'by_ad', (select coalesce(jsonb_agg(x order by (x ->> 'visits')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('campaign', utm_campaign, 'content', utm_content, 'visits', count(*),
          'probar', count(*) filter (where max_step >= 2), 'leads', count(*) filter (where lead),
          'reservas', count(*) filter (where reserva)) as x
          from _rs where utm_campaign is not null or utm_content is not null group by utm_campaign, utm_content) y),
    'by_device', (select coalesce(jsonb_agg(x order by (x ->> 'visits')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('device', device, 'browser', browser, 'visits', count(*),
          'probar', count(*) filter (where max_step >= 2), 'leads', count(*) filter (where lead),
          'errors', count(*) filter (where errors > 0)) as x from _rs group by device, browser) y),
    'by_hour', (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'visits', n, 'leads', l) order by h), '[]'::jsonb) from (
        select extract(hour from started_at at time zone 'Europe/Madrid')::int as h, count(*) as n, count(*) filter (where lead) as l
          from _rs group by 1) y),
    'exits', (select coalesce(jsonb_agg(jsonb_build_object('step', max_step, 'visits', n, 'last_event', le) order by max_step), '[]'::jsonb) from (
        select max_step, count(*) as n, mode() within group (order by last_event) as le
          from _rs where max_step >= 2 and not reserva group by max_step) y),
    'sections', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'visits', n) order by n desc), '[]'::jsonb) from (
        select e.name, count(distinct e.session_id) as n from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'seccion' group by e.name) y),
    'top_clicks', (select coalesce(jsonb_agg(jsonb_build_object('label', name, 'zone', zone, 'clicks', n, 'visits', v) order by n desc), '[]'::jsonb) from (
        select e.name, coalesce(e.layer, '') || coalesce(' · ' || (e.data ->> 'zona'), '') as zone, count(*) as n, count(distinct e.session_id) as v
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'clic' group by 1, 2 order by 3 desc limit 30) y),
    'bad_clicks', (select coalesce(jsonb_agg(jsonb_build_object('label', name, 'zone', zone, 'kind', k, 'clicks', n, 'visits', v) order by n desc), '[]'::jsonb) from (
        select e.name, coalesce(e.layer, '') || coalesce(' · ' || (e.data ->> 'zona'), '') as zone,
               case when e.data ? 'rabia' then 'rabia' else 'muerto' end as k, count(*) as n, count(distinct e.session_id) as v
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'clic' and (e.data ? 'rabia' or e.data ? 'muerto') group by 1, 2, 3 order by 4 desc limit 20) y),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'times', n, 'visits', v) order by n desc), '[]'::jsonb) from (
        select e.name, count(*) as n, count(distinct e.session_id) as v
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind in ('paso', 'evento') and e.name <> 'carga' group by 1 order by 2 desc limit 60) y),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'times', n, 'visits', v, 'browsers', b) order by n desc), '[]'::jsonb) from (
        select e.name, count(*) as n, count(distinct e.session_id) as v, string_agg(distinct s.browser, ', ') as b
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'error' group by 1 order by 2 desc limit 30) y)
  ) into r;
  return r;
end $$;

-- ── Leer: Panel › Registro › «Su página de seguimiento» ──────────
-- Quién la abre y cuándo (todas las parejas, con su nombre: es su ficha de cliente) y qué tocan
-- dentro (solo las visitas con la analítica aceptada, sin saber de quién son).
create or replace function public.registro_seguimiento(p_desde date, p_hasta date, p_previews boolean default false)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
begin
  if not app.is_admin() then raise exception 'Solo para administradores del panel.' using errcode = '42501'; end if;
  with _rs as materialized (
    select * from public.visit_sessions s
     where s.area = 'seguimiento' and s.day between p_desde and p_hasta and (p_previews or not s.preview)
  ), _op as materialized (
    select t.* from public.tracking_opens t where (t.at at time zone 'Europe/Madrid')::date between p_desde and p_hasta
  )
  select jsonb_build_object(
    'opens', (select jsonb_build_object('times', count(*), 'orders', count(distinct order_id)) from _op),
    'couples', (select coalesce(jsonb_agg(x order by x ->> 'last_at' desc), '[]'::jsonb) from (
        select jsonb_build_object('order_id', o.id, 'number', o.number, 'client_id', o.client_id, 'names', c.display_name,
          'status', o.status, 'tier', (select pr.name from public.order_lines ol join public.products pr on pr.id = ol.product_id
                                        where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1),
          'opens', count(t.id), 'opens_total', o.page_opens, 'first_at', o.page_first_opened_at, 'last_at', max(t.at),
          'devices', string_agg(distinct t.device, ', ')) as x
          from _op t join public.orders o on o.id = t.order_id left join public.clients c on c.id = o.client_id
         group by o.id, c.display_name) y),
    -- Pedidos vivos de los últimos 60 días que nunca han abierto su página (desde que se apunta).
    'never', (select coalesce(jsonb_agg(jsonb_build_object('order_id', o.id, 'number', o.number, 'client_id', o.client_id,
          'names', c.display_name, 'created_at', o.created_at, 'known', o.page_tracked_from <= o.created_at + interval '1 minute')
          order by o.created_at desc), '[]'::jsonb)
        from public.orders o left join public.clients c on c.id = o.client_id
       where o.page_opens = 0 and o.status not in ('cancelado', 'reembolsado', 'borrador', 'entregado')
         and o.created_at < now() - interval '1 hour' and o.created_at > now() - interval '60 days'
         and not exists (select 1 from public.weddings w where w.id = o.wedding_id and w.status in ('publicada', 'archivada'))),
    'totals', (select jsonb_build_object(
        'visits', count(*),
        'visitors', count(distinct coalesce(visitor_id, id)),
        'avg_active', coalesce(round(avg(active_seconds)), 0),
        'median_active', coalesce(percentile_cont(0.5) within group (order by active_seconds), 0),
        'clicks', coalesce(sum(clicks), 0),
        'with_errors', count(*) filter (where errors > 0)) from _rs),
    'by_device', (select coalesce(jsonb_agg(x order by (x ->> 'visits')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('device', device, 'browser', browser, 'visits', count(*),
          'avg_active', coalesce(round(avg(active_seconds)), 0), 'errors', count(*) filter (where errors > 0)) as x
          from _rs group by device, browser) y),
    -- Cada parte de su página: cuántas visitas la ven y cuántas pulsan algo en ella.
    'zones', (select coalesce(jsonb_agg(jsonb_build_object('zone', z, 'seen', seen, 'clicked', clicked)), '[]'::jsonb) from (
        select z, count(distinct session_id) filter (where kind = 'seccion') as seen,
               count(distinct session_id) filter (where kind = 'clic') as clicked
          from (select e.session_id, e.kind, case when e.kind = 'seccion' then e.name else e.data ->> 'zona' end as z
                  from public.visit_events e join _rs s on s.id = e.session_id
                 where e.kind in ('seccion', 'clic')) q
         where z is not null group by z) y),
    'top_clicks', (select coalesce(jsonb_agg(jsonb_build_object('label', name, 'zone', zone, 'clicks', n, 'visits', v) order by n desc), '[]'::jsonb) from (
        select e.name, coalesce(e.data ->> 'zona', '') as zone, count(*) as n, count(distinct e.session_id) as v
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'clic' group by 1, 2 order by 3 desc limit 30) y),
    'bad_clicks', (select coalesce(jsonb_agg(jsonb_build_object('label', name, 'zone', zone, 'kind', k, 'clicks', n, 'visits', v) order by n desc), '[]'::jsonb) from (
        select e.name, coalesce(e.data ->> 'zona', '') as zone,
               case when e.data ? 'rabia' then 'rabia' else 'muerto' end as k, count(*) as n, count(distinct e.session_id) as v
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'clic' and (e.data ? 'rabia' or e.data ? 'muerto') group by 1, 2, 3 order by 4 desc limit 20) y),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'times', n, 'visits', v) order by n desc), '[]'::jsonb) from (
        select e.name, count(*) as n, count(distinct e.session_id) as v
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind in ('paso', 'evento') and e.name <> 'carga' group by 1 order by 2 desc limit 40) y),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'times', n, 'visits', v, 'browsers', b) order by n desc), '[]'::jsonb) from (
        select e.name, count(*) as n, count(distinct e.session_id) as v, string_agg(distinct s.browser, ', ') as b
          from public.visit_events e join _rs s on s.id = e.session_id
         where e.kind = 'error' group by 1 order by 2 desc limit 30) y)
  ) into r;
  return r;
end $$;
revoke execute on function public.registro_seguimiento(date, date, boolean) from public, anon;
grant execute on function public.registro_seguimiento(date, date, boolean) to authenticated, service_role;
