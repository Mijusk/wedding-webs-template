-- «Empezó a pagar y no terminó»: no se manda a las webs que salen a 0 € (23/12/2026).
--
-- Con un código de profesional que incluye la web, el pedido queda a 0 € y pendiente de que la pareja lo
-- confirme. El recordatorio solo miraba que no hubiera nada pagado, así que les decía «el pago no se
-- completó (… 0,00 €)». Ahora solo cuenta si hay algo que pagar. Todo lo demás queda igual.
--
-- Cambia solo app.automation_items (una condición: o.total_cents > 0). No toca datos, no enciende ni apaga
-- ninguna automatización y se puede pegar más de una vez. No depende de la propuesta #68.
--   · Deshacerlo: vuelve a pegar esa función tal como está en 20261201000300_datos_desde_seguimiento.sql.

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
          and o.total_cents > 0 -- a 0 € (web incluida con un código) no hay nada que pagar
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
