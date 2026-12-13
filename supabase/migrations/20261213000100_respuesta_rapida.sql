-- Respuesta rápida tras dejar el móvil (13/12/2026, panel de expertos «después del contacto»).
--
-- Los 8 contactos de Meta de diciembre se perdieron justo después de dejar el móvil. Ahora:
--   · leads.wedding_when        lo que contestan a «¿Para cuándo es la boda?» nada más ver su web:
--                               '2027-09' (mes y año), 'mas_adelante' o 'no_sabemos'. La fecha exacta
--                               sigue en wedding_date (la ponen en «Vuestros datos»).
--   · api_lead_when(lead, when) lo guarda (lo llama /api/lead con el lead que acaba de guardar).
--   · api_lead_write(lead, marcar)  el botón «Escribir por WhatsApp» del aviso a Luis pasa por /api/lead:
--                               devuelve lo necesario para el primer mensaje y, con marcar (lo manda la
--                               página al abrir WhatsApp, no los antivirus que abren enlaces), lo pasa a
--                               contactado y lo apunta en su historial.
--   · api_leads_waiting(desde)  parejas nuevas sin contestar desde una hora (resumen de las 8:00).

alter table public.leads add column if not exists wedding_when text
  check (wedding_when is null or wedding_when ~ '^\d{4}-(0[1-9]|1[0-2])$' or wedding_when in ('mas_adelante', 'no_sabemos'));
comment on column public.leads.wedding_when is 'Respuesta a «¿Para cuándo es la boda?» en el escaparate: AAAA-MM, mas_adelante o no_sabemos.';

create or replace function public.api_lead_when(p_lead_id uuid, p_when text)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_when is null or not (p_when ~ '^\d{4}-(0[1-9]|1[0-2])$' or p_when in ('mas_adelante', 'no_sabemos')) then
    return false;
  end if;
  update public.leads set wedding_when = p_when where id = p_lead_id and anonymized_at is null;
  return found;
end $$;
revoke execute on function public.api_lead_when(uuid, text) from public, anon, authenticated;
grant execute on function public.api_lead_when(uuid, text) to service_role;

create or replace function public.api_lead_write(p_lead_id uuid, p_mark boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into l from public.leads where id = p_lead_id and anonymized_at is null;
  if l.id is null or l.phone is null then return null; end if;
  if not p_mark then
    null;
  elsif l.status = 'nuevo' then
    update public.leads set status = 'contactado', last_contacted_at = now() where id = l.id;
  else
    update public.leads set last_contacted_at = now() where id = l.id;
  end if;
  if p_mark then perform app.log_activity('whatsapp', 'WhatsApp abierto desde el aviso', null,
    jsonb_build_object('minutos', round(extract(epoch from now() - l.created_at) / 60)), l.id); end if;
  return jsonb_build_object('phone', l.phone, 'partner_a', l.partner_a, 'partner_b', l.partner_b, 'names', l.names,
    'style', coalesce(l.style, l.trial_config ->> 'styleId'), 'wedding_date', l.wedding_date, 'wedding_time', l.wedding_time,
    'venue', l.venue, 'city', l.city, 'wedding_when', l.wedding_when, 'status', l.status);
end $$;
revoke execute on function public.api_lead_write(uuid, boolean) from public, anon, authenticated;
grant execute on function public.api_lead_write(uuid, boolean) to service_role;

create or replace function public.api_leads_waiting(p_since timestamptz)
returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'names', l.names, 'phone', l.phone,
           'wedding_when', l.wedding_when, 'created_at', l.created_at) order by l.created_at), '[]'::jsonb)
    from public.leads l
   where app.is_service() and l.status = 'nuevo' and l.source = 'prueba' and l.phone is not null
     and l.anonymized_at is null and l.created_at >= p_since
$$;
revoke execute on function public.api_leads_waiting(timestamptz) from public, anon, authenticated;
grant execute on function public.api_leads_waiting(timestamptz) to service_role;
