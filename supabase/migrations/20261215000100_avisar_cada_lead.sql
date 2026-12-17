-- Que ninguna pareja se quede sin contestar (15/12/2026).
--
-- La reserva de Najwa y Marc (7/12) sí mandó su aviso por email, pero nadie lo vio: llegó solo al Gmail
-- del negocio, y como al reservar el contacto pasa directo a «Esperando pago», no salió en «Por contestar»
-- del panel ni en el resumen de las 8:00 (los dos miraban solo el estado «Nuevo»).
--
-- Ahora «sin contestar» es: Nuevo, o Esperando pago (una reserva) de los últimos 30 días, sin nada hecho
-- por el equipo todavía: ningún WhatsApp, llamada ni cambio apuntado por alguien del equipo en su historial
-- (ni en el de su ficha de cliente). En cuanto Luis le escribe (desde el aviso o desde el panel), sale de la lista.
--   · app.lead_sin_contestar(lead)   esa regla, en un solo sitio.
--   · dashboard_summary()            «Por contestar» del Inicio del panel usa la regla.
--   · api_leads_waiting(desde)       el resumen de las 8:00 también (necesita antes 20261213000100_respuesta_rapida.sql).

create or replace function app.lead_sin_contestar(p_lead_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.leads l
     where l.id = p_lead_id and l.anonymized_at is null and (app.is_staff() or app.is_service())
       and (l.status = 'nuevo' or (l.status = 'esperando_pago' and l.created_at > now() - interval '30 days'))
       and not exists (
         select 1 from public.activities a
          where (a.lead_id = l.id or (l.client_id is not null and a.client_id = l.client_id))
            and (a.actor_id is not null or a.kind in ('whatsapp', 'llamada'))))
$$;
comment on function app.lead_sin_contestar(uuid) is 'Pareja nueva o con reserva a la que nadie del equipo ha escrito todavía.';
revoke execute on function app.lead_sin_contestar(uuid) from public, anon;
grant execute on function app.lead_sin_contestar(uuid) to authenticated, service_role;

create or replace function public.dashboard_summary() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
begin
  perform app.require_staff();
  return jsonb_build_object(
    'leads_nuevos', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
        select l.id, l.names, l.email, l.phone, l.source, l.style, l.tier, l.wedding_date, l.created_at, l.trials, l.status
          from public.leads l where l.status in ('nuevo', 'esperando_pago') and app.lead_sin_contestar(l.id)
         order by l.created_at desc limit 20) x),
    'leads_nuevos_total', (select count(*) from public.leads l where l.status in ('nuevo', 'esperando_pago') and app.lead_sin_contestar(l.id)),
    'proximas_acciones', (select coalesce(jsonb_agg(x order by x.next_action_at), '[]'::jsonb) from (
        select l.id, l.names, l.status, l.next_action, l.next_action_at from public.leads l
         where l.status not in ('ganado', 'perdido') and l.next_action_at is not null
           and (l.next_action_at at time zone 'Europe/Madrid')::date <= today + 1
         order by l.next_action_at limit 20) x),
    'tareas', (select coalesce(jsonb_agg(x order by x.due_at nulls last), '[]'::jsonb) from (
        select t.id, t.title, t.due_at, t.lead_id, t.client_id, t.wedding_id,
               coalesce(l.names, c.display_name, w.slug) as about
          from public.tasks t
          left join public.leads l on l.id = t.lead_id
          left join public.clients c on c.id = t.client_id
          left join public.weddings w on w.id = t.wedding_id
         where t.status = 'pendiente' and (t.due_at is null or (t.due_at at time zone 'Europe/Madrid')::date <= today)
         order by t.due_at nulls last limit 30) x),
    'bodas_por_entregar', (select coalesce(jsonb_agg(x order by x.promised_delivery_at nulls last), '[]'::jsonb) from (
        select o.id, o.number, o.status, o.promised_delivery_at, o.wedding_id, c.display_name
          from public.orders o left join public.clients c on c.id = o.client_id
         where o.status in ('pagado', 'en_produccion') order by o.promised_delivery_at nulls last limit 20) x),
    'pagos_recientes', (select coalesce(jsonb_agg(x order by x.paid_at desc), '[]'::jsonb) from (
        select p.id, p.amount_cents, p.provider, p.paid_at, o.number, c.display_name
          from public.payments p join public.orders o on o.id = p.order_id
          left join public.clients c on c.id = o.client_id
         where p.status = 'pagado' and p.paid_at > now() - interval '14 days' order by p.paid_at desc limit 10) x),
    'bodas_semana', (select coalesce(jsonb_agg(x order by x.wedding_date), '[]'::jsonb) from (
        select w.id, w.slug, w.status, w.wedding_date, w.config #> '{event,couple}' as couple, w.config #>> '{venue,name}' as venue
          from public.weddings w where w.wedding_date between today and today + 7 order by w.wedding_date) x),
    'embudo', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (
        select l.status, count(*) as n from public.leads l group by l.status) s),
    'respuestas_semana', (select count(*) from public.rsvp_responses r where r.created_at > now() - interval '7 days')
  );
end $$;
revoke execute on function public.dashboard_summary() from public, anon;
grant execute on function public.dashboard_summary() to authenticated, service_role;

create or replace function public.api_leads_waiting(p_since timestamptz)
returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'names', l.names, 'phone', l.phone,
           'wedding_when', l.wedding_when, 'created_at', l.created_at, 'reserva', l.status = 'esperando_pago')
           order by l.created_at), '[]'::jsonb)
    from public.leads l
   where app.is_service() and l.status in ('nuevo', 'esperando_pago') and l.phone is not null
     and l.created_at >= p_since and app.lead_sin_contestar(l.id)
$$;
revoke execute on function public.api_leads_waiting(timestamptz) from public, anon, authenticated;
grant execute on function public.api_leads_waiting(timestamptz) to service_role;
