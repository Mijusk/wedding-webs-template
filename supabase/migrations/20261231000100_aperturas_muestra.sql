-- Han abierto su muestra (pedido por Luis el 31/12/2026): saber si la pareja abre el enlace de vista
-- previa que le mandamos, cuántas veces y desde cuántos dispositivos (a veces se lo pasan a la familia).
--
-- Lo apunta /api/boda al servir ?vista=<clave> (api_preview_open). No cuentan el equipo (un navegador
-- donde se ha abierto el panel), los bots ni la tarjeta de WhatsApp. Como mucho, una vez cada 30 min por
-- dispositivo. Sin cookies: «visitor» es una huella de la red y el navegador, nunca la IP en claro. Por eso el
-- número de dispositivos es aproximado (lib/muestra.js). Se borra solo lo que tenga más de 400 días.

create table if not exists public.preview_opens (
  id bigint generated always as identity primary key,
  wedding_id uuid not null references public.weddings (id) on delete cascade,
  at timestamptz not null default now(),
  device text,
  os text,
  browser text,
  visitor text not null
);
create index if not exists preview_opens_wedding_idx on public.preview_opens (wedding_id, at desc);
create index if not exists preview_opens_at_idx on public.preview_opens (at);
alter table public.preview_opens enable row level security;
drop policy if exists preview_opens_select on public.preview_opens;
create policy preview_opens_select on public.preview_opens for select to authenticated using (app.is_staff());
revoke all on public.preview_opens from anon, authenticated;
grant select on public.preview_opens to authenticated;

-- En el historial (contacto y cliente) sale la primera vez y, después, una vez cada 6 horas como mucho.
create or replace function public.api_preview_open(p_wedding uuid, p_visitor text, p_device text default null,
  p_os text default null, p_browser text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.weddings;
  dev text := case when p_device in ('movil', 'tableta', 'ordenador') then p_device end;
  v text := left(coalesce(p_visitor, ''), 40);
  last_at timestamptz;
  label text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into w from public.weddings where id = p_wedding for update;
  if w.id is null or v = '' then return jsonb_build_object('ok', false); end if;
  if exists (select 1 from public.preview_opens o where o.wedding_id = w.id and o.visitor = v and o.at > now() - interval '30 minutes') then
    return jsonb_build_object('ok', true, 'counted', false);
  end if;

  select max(o.at) into last_at from public.preview_opens o where o.wedding_id = w.id;
  delete from public.preview_opens o where o.at < now() - interval '400 days';
  insert into public.preview_opens (wedding_id, device, os, browser, visitor)
  values (w.id, dev, left(p_os, 20), left(p_browser, 30), v);

  if last_at is null or last_at < now() - interval '6 hours' then
    label := case dev when 'movil' then ' (desde el móvil)' when 'tableta' then ' (desde una tableta)' when 'ordenador' then ' (desde el ordenador)' else '' end;
    perform app.log_activity('sistema',
      case when last_at is null then 'Han abierto su muestra por primera vez' else 'Han vuelto a abrir su muestra' end || label,
      null, '{}'::jsonb, w.lead_id, w.client_id, w.id, null);
  end if;
  return jsonb_build_object('ok', true, 'counted', true);
end $$;
revoke execute on function public.api_preview_open(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.api_preview_open(uuid, text, text, text, text) to service_role;
