-- Fotos y vídeos de los invitados (31/12/2026, idea de Luis a raíz de una pareja): un QR en las mesas, los
-- invitados suben sus fotos y vídeos desde el móvil, sin app ni registro, y la pareja los ve y se los
-- descarga en su panel. Cómo funciona todo: docs/ALBUM.md.
--
-- Los archivos NO están aquí ni en Supabase Storage: están en un almacén privado de Cloudflare R2
-- (api/_lib/r2.js). Aquí se guarda qué hay, de qué boda es, cuánto ocupa y cuándo se borra.
--
-- Cambia:
--   · Producto «fotos-invitados» (extra, 29 €). Nace DESACTIVADO: no se ofrece a nadie hasta que se active en
--     Panel › Ajustes › Tarifas. En una boda concreta se puede encender antes (weddings.features).
--   · guest_albums    un álbum por boda: código del QR, tope de espacio, fechas y avisos.
--   · guest_media     cada foto o vídeo. «subiendo» ya cuenta para el tope: no se puede pasar por subir a la vez.
--   · storage_purge   lista de archivos por borrar del almacén. La llena un disparador al borrar una fila de
--                     guest_media, aunque se borre la boda entera: nada se queda ocupando sitio sin saberlo.
--   · api_album_*     solo el servidor. pareja_album*: la pareja (su boda) y el equipo. panel_albumes: el equipo.
-- No toca nada de lo que ya había.

-- ── Producto ──────────────────────────────────────────────────

insert into public.products (code, name, description, kind, price_cents, price_is_from, features, includes, sort, active) values
  ('fotos-invitados', 'Fotos y vídeos de los invitados',
   'Un QR para las mesas: vuestros invitados suben sus fotos y vídeos desde el móvil, sin instalar nada, y vosotros os los descargáis todos.',
   'extra', 2900, false, '{"album_invitados": true}', '[]', 25, false)
on conflict (code) do nothing;

-- ── Tablas ────────────────────────────────────────────────────

-- 10 letras y números sin los que se confunden (0, O, 1, I, L): 800 billones de combinaciones.
create or replace function app.album_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  out text := '';
  b bytea;
  n integer;
begin
  while length(out) < 10 loop
    b := extensions.gen_random_bytes(16);
    for i in 0..15 loop
      n := get_byte(b, i);
      if n < 248 and length(out) < 10 then out := out || substr(abc, n % 31 + 1, 1); end if; -- 248 = 31 × 8: sin sesgo
    end loop;
  end loop;
  return out;
end $$;

create table public.guest_albums (
  wedding_id uuid primary key references public.weddings(id) on delete cascade,
  code text not null unique default app.album_code() check (code ~ '^[A-HJKMNP-Z2-9]{10}$'),
  quota_bytes bigint not null default 50000000000 check (quota_bytes between 0 and 1000000000000),
  opens_on date,
  closes_on date,
  paused boolean not null default false,
  test_until timestamptz,
  alert_level smallint not null default 0,
  remind_sent_at timestamptz,
  purge_notice_at timestamptz,
  purge_last_notice_at timestamptz,
  purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (opens_on is null or closes_on is null or opens_on <= closes_on)
);
create trigger guest_albums_updated_at before update on public.guest_albums
  for each row execute function app.set_updated_at();
comment on column public.guest_albums.opens_on is 'Desde qué día se puede subir. Vacío: 7 días antes de la boda.';
comment on column public.guest_albums.closes_on is 'Último día para subir. Vacío: 30 días después de la boda.';
comment on column public.guest_albums.test_until is 'Abierto para probar hasta esta hora, aunque no sean las fechas.';
comment on column public.guest_albums.alert_level is 'Aviso de espacio ya dado: 0, 80 o 100 (%).';

create table public.guest_media (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  status text not null default 'subiendo' check (status in ('subiendo', 'lista', 'papelera')),
  kind text not null check (kind in ('foto', 'video')),
  ext text not null check (ext ~ '^[a-z0-9]{3,4}$'),
  mime text not null,
  key text not null unique,
  has_thumb boolean not null default false,
  upload_id text,
  bytes bigint not null check (bytes > 0),
  seconds numeric(8, 2),
  taken_at timestamptz,
  guest_name text check (length(guest_name) <= 60),
  uploader text not null,
  conn text,
  fingerprint text not null,
  ready_at timestamptz,
  trashed_at timestamptz,
  created_at timestamptz not null default now(),
  check (bytes <= case kind when 'foto' then 41943040 else 1048576000 end)
);
create unique index guest_media_once on public.guest_media (wedding_id, uploader, fingerprint);
create index guest_media_ready on public.guest_media (wedding_id, status, ready_at desc, id);
create index guest_media_stale on public.guest_media (created_at) where status = 'subiendo';
comment on column public.guest_media.uploader is 'Huella (SHA-256) de una clave al azar que guarda el móvil del invitado: solo ese móvil puede quitar lo que ha subido.';
comment on column public.guest_media.conn is 'Huella de la conexión, solo mientras sube: para que nadie acapare el sitio. Se borra al terminar.';
comment on column public.guest_media.fingerprint is 'Huella del archivo (nombre, tamaño y fecha): si se elige dos veces, no se sube dos veces, y una subida a medias continúa.';

create table public.storage_purge (
  id bigint generated always as identity primary key,
  key text not null,
  upload_id text,
  not_before timestamptz not null default now(),
  tries integer not null default 0,
  last_error text,
  created_at timestamptz not null default now()
);
create index storage_purge_due on public.storage_purge (not_before);
comment on table public.storage_purge is 'Archivos que hay que borrar del almacén (Cloudflare R2). La vacía el aviso diario (api/cron.js).';

create or replace function app.guest_media_purge() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- El móvil aún puede tener un enlace para subirla (valen 2 horas): se borra después, o volvería a aparecer.
  insert into public.storage_purge (key, upload_id, not_before)
  values (old.key, old.upload_id, now() + interval '3 hours'), (old.key || '.mini.jpg', null, now() + interval '3 hours');
  return null;
end $$;
create trigger guest_media_purge after delete on public.guest_media
  for each row execute function app.guest_media_purge();

alter table public.guest_albums enable row level security;
alter table public.guest_media enable row level security;
alter table public.storage_purge enable row level security;
create policy guest_albums_select on public.guest_albums for select to authenticated using (app.is_staff());
create policy guest_media_select on public.guest_media for select to authenticated using (app.is_staff());
revoke all on public.guest_albums, public.guest_media, public.storage_purge from anon, authenticated;
grant select on public.guest_albums, public.guest_media to authenticated;

-- ── Fechas y estado ───────────────────────────────────────────

create or replace function app.album_opens(w public.weddings, a public.guest_albums) returns date
language sql immutable as $$ select coalesce(a.opens_on, w.wedding_date - 7) $$;
create or replace function app.album_closes(w public.weddings, a public.guest_albums) returns date
language sql immutable as $$ select coalesce(a.closes_on, w.wedding_date + 30) $$;

-- Lo que incluye cada boda, según lo que ha contratado (la de 20261025000100) y con una diferencia: el álbum
-- solo cuenta cuando está pagado, porque guardar archivos cuesta dinero desde el primer día.
create or replace function app.wedding_features(p_wedding_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with plan as (
    select f.key, bool_or(f.value = 'true'::jsonb and (f.key <> 'album_invitados' or o.status in ('pagado', 'en_produccion', 'entregado'))) as enabled
    from public.orders o
    join public.order_lines l on l.order_id = o.id
    join public.products p on p.id = l.product_id
    cross join lateral jsonb_each(p.features) f
    where o.wedding_id = p_wedding_id and o.status not in ('cancelado', 'reembolsado')
    group by f.key
  )
  select coalesce((select jsonb_object_agg(plan.key, plan.enabled) from plan), '{}'::jsonb)
      || coalesce((select w.features from public.weddings w where w.id = p_wedding_id), '{}'::jsonb)
$$;

create or replace function app.album_enabled(p_wedding_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((app.wedding_features(p_wedding_id) ->> 'album_invitados')::boolean, false)
$$;

-- abierto · pronto (aún no es la fecha) · cerrado (ya pasó) · pausado (lo ha parado la pareja)
-- sin_activar (no lo tienen, o la web no está publicada) · borrado (pasó el año)
create or replace function app.album_state(w public.weddings, a public.guest_albums) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if a.purged_at is not null then return 'borrado'; end if;
  if not app.album_enabled(w.id) then return 'sin_activar'; end if;
  if a.paused then return 'pausado'; end if;
  if a.test_until > now() then return 'abierto'; end if;
  if w.status not in ('publicada', 'archivada') then return 'sin_activar'; end if;
  if app.album_opens(w, a) is null or today < app.album_opens(w, a) then return 'pronto'; end if;
  if today > app.album_closes(w, a) then return 'cerrado'; end if;
  return 'abierto';
end $$;

-- Lo que ocupa de verdad: lo que ha llegado. Lo que está subiendo no cuenta (alguien podría decir que va a
-- subir 50 GB, no subir nada y dejar a los demás sin sitio).
create or replace function app.album_used(p_wedding_id uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(m.bytes), 0)::bigint from public.guest_media m where m.wedding_id = p_wedding_id and m.status <> 'subiendo'
$$;

-- Si cambia la fecha de la boda (y con ella la de borrar), los avisos ya dados no valen para la nueva.
create or replace function app.album_dates_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.guest_albums set purge_notice_at = null, purge_last_notice_at = null,
         remind_sent_at = case when new.wedding_date is distinct from old.wedding_date then null else remind_sent_at end,
         purged_at = case when new.retire_at > (now() at time zone 'Europe/Madrid')::date then null else purged_at end
   where wedding_id = new.id;
  return null;
end $$;
create trigger weddings_album_dates after update on public.weddings for each row
  when (old.retire_at is distinct from new.retire_at or old.wedding_date is distinct from new.wedding_date)
  execute function app.album_dates_changed();

create or replace function app.ensure_album(p_wedding_id uuid) returns public.guest_albums
language plpgsql security definer set search_path = '' as $$
declare a public.guest_albums;
begin
  select * into a from public.guest_albums where wedding_id = p_wedding_id;
  if found then return a; end if;
  insert into public.guest_albums (wedding_id) values (p_wedding_id) on conflict (wedding_id) do nothing;
  select * into a from public.guest_albums where wedding_id = p_wedding_id;
  return a;
end $$;

-- Avisa a Luis (una tarea, y el servidor le manda un mensaje) al pasar del 80 % y al llenarse. Devuelve
-- 80 o 100 solo la primera vez que se pasa; null si no hay nada nuevo que avisar. Si se hace sitio, vuelve a empezar.
create or replace function app.album_alert(w public.weddings, a public.guest_albums, p_used bigint, p_full boolean default false) returns integer
language plpgsql security definer set search_path = '' as $$
declare level integer := case when p_full or p_used >= a.quota_bytes then 100 when p_used >= a.quota_bytes * 0.8 then 80 else 0 end;
begin
  if level = 0 and a.alert_level > 0 then
    update public.guest_albums set alert_level = 0 where wedding_id = w.id;
    perform app.close_auto_task('album-espacio:' || w.id);
  end if;
  if level <= a.alert_level then return null; end if;
  update public.guest_albums set alert_level = level where wedding_id = w.id;
  perform app.auto_task('album-espacio:' || w.id,
    case when level = 100 then 'Álbum lleno: ' else 'Álbum casi lleno: ' end || app.wedding_names(w),
    'Las fotos y vídeos de sus invitados ocupan ' || round(p_used / 1e9, 1) || ' GB de ' || round(a.quota_bytes / 1e9) ||
    ' GB. En la ficha de la boda se le puede dar más espacio.', now(), null, w.client_id, w.id);
  return level;
end $$;

-- ── Invitados (solo desde el servidor) ────────────────────────

create or replace function public.api_album_open(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.guest_albums; w public.weddings; c jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into a from public.guest_albums where code = upper(coalesce(p_code, ''));
  if not found then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into w from public.weddings where id = a.wedding_id;
  c := coalesce((select v.config from public.wedding_versions v where v.id = w.published_version_id), w.config);
  return jsonb_build_object('ok', true, 'state', app.album_state(w, a), 'slug', w.slug,
    'couple', c #> '{event,couple}', 'wedding_date', w.wedding_date, 'template', w.template, 'theme', c ->> 'theme',
    'opens_on', app.album_opens(w, a), 'closes_on', app.album_closes(w, a), 'deletes_on', w.retire_at,
    'full', app.album_used(w.id) >= a.quota_bytes);
end $$;

-- Apunta unos archivos antes de subirlos, una petición detrás de otra por boda (for update).
--   lleno   con lo que YA ha llegado no cabe
--   espera  cabe, pero hay demasiado subiendo a la vez (5 GB por móvil, 15 por conexión, 20 en total): el móvil
--           lo vuelve a pedir solo. Así nadie puede acaparar el álbum, y como mucho se pasa del tope en esos 20 GB.
create or replace function public.api_album_prepare(p_code text, p_uploader text, p_guest text, p_files jsonb, p_conn text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.guest_albums; w public.weddings; m public.guest_media;
  f jsonb; st text; used bigint; out jsonb := '[]'::jsonb; mid uuid; alert integer; mine integer; full_now boolean := false;
  size bigint; fly bigint; fly_mine bigint; fly_conn bigint; room boolean;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if length(coalesce(p_uploader, '')) < 32 or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) not between 1 and 20 then
    return jsonb_build_object('ok', false, 'error', 'datos');
  end if;
  select * into a from public.guest_albums where code = upper(coalesce(p_code, '')) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into w from public.weddings where id = a.wedding_id;
  st := app.album_state(w, a);
  used := app.album_used(w.id);
  select count(*) into mine from public.guest_media x where x.wedding_id = w.id and x.uploader = p_uploader;

  for f in select * from jsonb_array_elements(p_files) loop
    select * into m from public.guest_media x
     where x.wedding_id = w.id and x.uploader = p_uploader and x.fingerprint = f ->> 'fp';
    if found and m.status <> 'subiendo' then
      out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'ya', 'id', m.id);
      continue;
    elsif found and m.bytes = (f ->> 'bytes')::bigint then
      -- Se cortó a medias: sigue donde estaba (también si el plazo acaba de cerrar).
      out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'sigue', 'id', m.id, 'key', m.key, 'mime', m.mime,
        'bytes', m.bytes, 'upload_id', m.upload_id);
      continue;
    elsif found then
      delete from public.guest_media where id = m.id;
    end if;
    if st <> 'abierto' then
      out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'cerrado');
      continue;
    end if;
    if mine >= 3000 then
      out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'demasiadas');
      continue;
    end if;
    size := (f ->> 'bytes')::bigint;
    if used + size > a.quota_bytes then
      full_now := true;
      out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'lleno');
      continue;
    end if;
    for attempt in 1..2 loop
      select coalesce(sum(x.bytes), 0), coalesce(sum(x.bytes) filter (where x.uploader = p_uploader), 0), coalesce(sum(x.bytes) filter (where x.conn = p_conn), 0)
        into fly, fly_mine, fly_conn from public.guest_media x where x.wedding_id = w.id and x.status = 'subiendo';
      room := fly + size <= 20000000000 and fly_mine + size <= 5000000000 and fly_conn + size <= 15000000000;
      exit when room or attempt = 2;
      -- Antes de hacer esperar, se suelta lo que parece abandonado. Si alguien seguía con ello, su móvil empieza de nuevo.
      delete from public.guest_media x where x.wedding_id = w.id and x.status = 'subiendo'
         and x.created_at < now() - case x.kind when 'foto' then interval '20 minutes' else interval '90 minutes' end;
    end loop;
    if not room then
      out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'espera');
      continue;
    end if;
    mid := gen_random_uuid();
    insert into public.guest_media (id, wedding_id, kind, ext, mime, key, bytes, seconds, taken_at, guest_name, uploader, conn, fingerprint)
    values (mid, w.id, f ->> 'kind', f ->> 'ext', f ->> 'mime', 'bodas/' || w.id || '/' || mid || '.' || (f ->> 'ext'),
      size, (f ->> 'seconds')::numeric, (f ->> 'taken_at')::timestamptz,
      nullif(left(btrim(coalesce(p_guest, '')), 60), ''), p_uploader, p_conn, f ->> 'fp')
    returning * into m;
    mine := mine + 1;
    out := out || jsonb_build_object('ref', f -> 'ref', 'estado', 'nueva', 'id', m.id, 'key', m.key, 'mime', m.mime, 'bytes', m.bytes);
  end loop;

  alert := app.album_alert(w, a, used, full_now);
  return jsonb_build_object('ok', true, 'state', st, 'files', out, 'alert', alert, 'names', app.wedding_names(w), 'wedding_id', w.id);
end $$;

create or replace function public.api_album_set_upload(p_id uuid, p_upload_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare u text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  -- Si dos peticiones abren la subida a la vez, vale la primera.
  update public.guest_media set upload_id = coalesce(upload_id, p_upload_id) where id = p_id and status = 'subiendo' returning upload_id into u;
  return u;
end $$;

-- El archivo de un invitado, solo si es suyo (la clave de su móvil).
create or replace function public.api_album_file(p_code text, p_uploader text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.guest_media;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select x.* into m from public.guest_media x join public.guest_albums a on a.wedding_id = x.wedding_id
   where x.id = p_id and x.uploader = p_uploader and a.code = upper(coalesce(p_code, '')) and a.purged_at is null;
  if not found then return null; end if;
  return jsonb_build_object('id', m.id, 'status', m.status, 'key', m.key, 'mime', m.mime, 'ext', m.ext, 'kind', m.kind,
    'bytes', m.bytes, 'upload_id', m.upload_id, 'wedding_id', m.wedding_id);
end $$;

-- Ya está en el almacén y comprobado: la pareja la ve desde este momento.
create or replace function public.api_album_ready(p_id uuid, p_thumb boolean, p_seconds numeric default null, p_taken_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.guest_media; w public.weddings; first boolean;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  update public.guest_media set status = 'lista', ready_at = now(), upload_id = null, conn = null, has_thumb = coalesce(p_thumb, false),
         seconds = p_seconds, -- lo que dura según el archivo, no según el móvil
         taken_at = coalesce(taken_at, p_taken_at)
   where id = p_id and status = 'subiendo' returning * into m;
  if not found then return jsonb_build_object('ok', exists (select 1 from public.guest_media where id = p_id)); end if;
  first := not exists (select 1 from public.guest_media x where x.wedding_id = m.wedding_id and x.id <> m.id and x.status <> 'subiendo');
  if first then
    select * into w from public.weddings where id = m.wedding_id;
    perform app.log_activity('sistema', 'Ha llegado la primera ' || case m.kind when 'foto' then 'foto' else 'grabación' end || ' de sus invitados',
      null, '{}'::jsonb, null, w.client_id, w.id);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- El invitado quita algo suyo, o el servidor descarta lo que no vale (no es una foto, dura demasiado…).
create or replace function public.api_album_discard(p_id uuid, p_uploader text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  delete from public.guest_media where id = p_id and uploader = p_uploader;
  return found;
end $$;

-- ── Pareja y equipo ───────────────────────────────────────────

create or replace function app.require_album(p_wedding_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_wedding_id is null or not app.can_manage_wedding(p_wedding_id) then
    raise exception 'No tienes acceso a esta boda.' using errcode = '42501';
  end if;
end $$;

create or replace function public.pareja_album(p_wedding_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.guest_albums; w public.weddings; s record;
begin
  perform app.require_album(p_wedding_id);
  select * into w from public.weddings where id = p_wedding_id;
  -- Con el extra quitado se sigue viendo lo que ya hubiera; sin nada, no se crea.
  if not app.album_enabled(w.id) and not exists (select 1 from public.guest_albums where wedding_id = w.id) then
    return jsonb_build_object('enabled', false);
  end if;
  a := app.ensure_album(w.id);
  select count(*) filter (where status = 'lista' and kind = 'foto') as photos,
         count(*) filter (where status = 'lista' and kind = 'video') as videos,
         count(*) filter (where status = 'papelera') as trash,
         count(distinct uploader) filter (where status = 'lista') as guests,
         coalesce(sum(bytes) filter (where status = 'lista'), 0) as bytes,
         max(ready_at) filter (where status = 'lista') as last_at
    into s from public.guest_media where wedding_id = w.id;
  return jsonb_build_object('enabled', app.album_enabled(w.id), 'code', a.code, 'state', app.album_state(w, a),
    'opens_on', app.album_opens(w, a), 'closes_on', app.album_closes(w, a), 'deletes_on', w.retire_at,
    'paused', a.paused, 'test_until', case when a.test_until > now() then a.test_until end, 'published', w.status in ('publicada', 'archivada'),
    'photos', s.photos, 'videos', s.videos, 'trash', s.trash, 'guests', s.guests, 'bytes', s.bytes, 'last_at', s.last_at,
    'used_bytes', app.album_used(w.id), 'quota_bytes', a.quota_bytes, 'template', w.template, 'theme', w.config ->> 'theme');
end $$;

create or replace function public.pareja_album_cambiar(p_wedding_id uuid, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.guest_albums; w public.weddings; o date; c date;
begin
  perform app.require_album(p_wedding_id);
  if jsonb_typeof(p_patch) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_patch) k where k not in ('paused', 'probar', 'opens_on', 'closes_on', 'nuevo_codigo', 'quota_gb')) then
    raise exception 'Datos no válidos.';
  end if;
  if not app.album_enabled(p_wedding_id) then raise exception 'Esta boda no tiene el álbum de los invitados.'; end if;
  a := app.ensure_album(p_wedding_id);
  select * into w from public.weddings where id = p_wedding_id;
  if a.purged_at is not null then raise exception 'Este álbum ya se ha borrado.'; end if;
  if p_patch ? 'opens_on' or p_patch ? 'closes_on' then
    begin
      o := case when p_patch ? 'opens_on' then nullif(p_patch ->> 'opens_on', '')::date else a.opens_on end;
      c := case when p_patch ? 'closes_on' then nullif(p_patch ->> 'closes_on', '')::date else a.closes_on end;
    exception when others then raise exception 'Revisad las fechas.';
    end;
    if coalesce(o, w.wedding_date - 7) > coalesce(c, w.wedding_date + 30) then raise exception 'El álbum no puede cerrar antes de abrir.'; end if;
    if w.retire_at is not null and coalesce(c, w.wedding_date + 30) >= w.retire_at then
      raise exception 'El último día para subir tiene que ser antes del %.', app.fecha_larga(w.retire_at);
    end if;
    -- Lo que coincide con lo normal se deja vacío: si la boda cambia de día, esas fechas se mueven con ella.
    update public.guest_albums set opens_on = nullif(o, w.wedding_date - 7), closes_on = nullif(c, w.wedding_date + 30) where wedding_id = w.id;
  end if;
  if p_patch ? 'paused' then
    update public.guest_albums set paused = (p_patch ->> 'paused')::boolean where wedding_id = w.id;
  end if;
  if p_patch ? 'probar' then
    update public.guest_albums set test_until = case when (p_patch ->> 'probar')::boolean then now() + interval '1 hour' end where wedding_id = w.id;
  end if;
  if coalesce((p_patch ->> 'nuevo_codigo')::boolean, false) then
    update public.guest_albums set code = app.album_code() where wedding_id = w.id;
    perform app.log_activity('boda', 'QR de las fotos cambiado: el anterior ya no funciona', null, '{}'::jsonb, null, w.client_id, w.id);
  end if;
  if p_patch ? 'quota_gb' then
    if not app.is_staff() then raise exception 'Solo el equipo puede cambiar el espacio.' using errcode = '42501'; end if;
    update public.guest_albums set quota_bytes = (p_patch ->> 'quota_gb')::numeric * 1000000000, alert_level = 0 where wedding_id = w.id;
    perform app.close_auto_task('album-espacio:' || w.id);
  end if;
  return public.pareja_album(p_wedding_id);
end $$;

-- Una página del álbum. p_order: 'llegada' (lo último primero) u 'hora' (por la hora de la foto). p_after: la
-- posición de la última que ya se tiene ({"at", "id"}), así no se repite ni se salta nada si llegan más.
create or replace function public.pareja_album_lista(p_wedding_id uuid, p_filter text default 'todo', p_order text default 'llegada',
  p_after jsonb default null, p_limit integer default 60) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb; n integer := least(greatest(coalesce(p_limit, 60), 1), 1000);
begin
  perform app.require_album(p_wedding_id);
  with src as (
    select m.*, case when p_order = 'hora' then coalesce(m.taken_at, m.created_at) else m.ready_at end as at
      from public.guest_media m
     where m.wedding_id = p_wedding_id
       and case p_filter when 'papelera' then m.status = 'papelera' when 'foto' then m.status = 'lista' and m.kind = 'foto'
                         when 'video' then m.status = 'lista' and m.kind = 'video' else m.status = 'lista' end
  ), page as (
    select * from src
     where p_after is null
        or case when p_order = 'hora' then (at, id) > ((p_after ->> 'at')::timestamptz, (p_after ->> 'id')::uuid)
                else (at, id) < ((p_after ->> 'at')::timestamptz, (p_after ->> 'id')::uuid) end
     order by case when p_order = 'hora' then at end asc, case when p_order = 'hora' then id end asc,
              case when p_order <> 'hora' then at end desc, case when p_order <> 'hora' then id end desc
     limit n
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'ext', ext, 'mime', mime, 'key', key, 'has_thumb', has_thumb, 'bytes', bytes,
           'seconds', seconds, 'taken_at', taken_at, 'created_at', created_at, 'guest_name', guest_name, 'trashed_at', trashed_at, 'at', at,
           'same', (select count(*) from public.guest_media s where s.wedding_id = p_wedding_id and s.uploader = page.uploader and s.status = page.status))
         order by case when p_order = 'hora' then at end asc, case when p_order = 'hora' then id end asc,
                  case when p_order <> 'hora' then at end desc, case when p_order <> 'hora' then id end desc), '[]'::jsonb)
    into out from page;
  return jsonb_build_object('items', out, 'more', jsonb_array_length(out) = n);
end $$;

-- Con «_movil», todo lo que ha subido el mismo móvil que esos archivos (por si alguien llena el álbum de tonterías).
create or replace function public.pareja_album_mover(p_wedding_id uuid, p_ids uuid[], p_action text) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform app.require_album(p_wedding_id);
  if p_action = 'papelera' then
    update public.guest_media set status = 'papelera', trashed_at = now() where wedding_id = p_wedding_id and id = any(p_ids) and status = 'lista';
  elsif p_action = 'restaurar' then
    update public.guest_media set status = 'lista', trashed_at = null where wedding_id = p_wedding_id and id = any(p_ids) and status = 'papelera';
  elsif p_action = 'papelera_movil' then
    update public.guest_media set status = 'papelera', trashed_at = now() where wedding_id = p_wedding_id and status = 'lista'
       and uploader in (select x.uploader from public.guest_media x where x.wedding_id = p_wedding_id and x.id = any(p_ids));
  elsif p_action = 'restaurar_movil' then
    update public.guest_media set status = 'lista', trashed_at = null where wedding_id = p_wedding_id and status = 'papelera'
       and uploader in (select x.uploader from public.guest_media x where x.wedding_id = p_wedding_id and x.id = any(p_ids));
  elsif p_action = 'borrar' then -- para siempre, y solo desde la papelera
    delete from public.guest_media where wedding_id = p_wedding_id and id = any(p_ids) and status = 'papelera';
  else
    raise exception 'Acción no válida.';
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- Panel de Luis: cuánto ocupa cada boda.
create or replace function public.panel_albumes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_staff() then raise exception 'No tienes acceso al panel.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'albums', coalesce((select jsonb_agg(jsonb_build_object('wedding_id', w.id, 'names', app.wedding_names(w), 'wedding_date', w.wedding_date,
        'state', app.album_state(w, a), 'used_bytes', app.album_used(w.id), 'quota_bytes', a.quota_bytes,
        'files', (select count(*) from public.guest_media m where m.wedding_id = w.id and m.status = 'lista')) order by w.wedding_date)
      from public.guest_albums a join public.weddings w on w.id = a.wedding_id), '[]'::jsonb),
    'total_bytes', (select coalesce(sum(bytes), 0) from public.guest_media where status <> 'subiendo'),
    'purge_pending', (select count(*) from public.storage_purge),
    'purge_stuck', (select count(*) from public.storage_purge where tries >= 5));
end $$;

-- ── Cada mañana (api/cron.js) ─────────────────────────────────

-- Avisos por email que tocan: recordar el QR (la semana antes) y que se va a borrar (30 y 7 días antes).
create or replace function public.api_album_notices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('wedding_id', x.id, 'kind', x.kind, 'names', x.names, 'emails', x.emails,
      'deletes_on', x.deletes_on, 'opens_on', x.opens_on, 'open', x.opens_on <= today, 'closes_on', x.closes_on, 'files', x.files, 'wedding_date', x.wedding_date))
    from (
      select w.id, app.wedding_names(w) as names, app.album_opens(w, a) as opens_on, app.album_closes(w, a) as closes_on, w.wedding_date,
        d.day as deletes_on,
        (select count(*) from public.guest_media m where m.wedding_id = w.id and m.status = 'lista') as files,
        (select coalesce(jsonb_agg(e.email), '[]'::jsonb) from app.wedding_emails(w) as e(email)) as emails,
        case
          when w.status in ('publicada', 'archivada') and app.album_enabled(w.id) and not a.paused and a.remind_sent_at is null
               and today between w.wedding_date - 7 and w.wedding_date - 1 and today <= app.album_closes(w, a) then 'recordar'
          when w.retire_at is not null and today >= w.retire_at - 30 and a.purge_notice_at is null then 'borrado'
          when w.retire_at is not null and today between d.day - 7 and d.day - 1 and a.purge_last_notice_at is null
               and a.purge_notice_at < now() - interval '5 days' then 'borrado_ultimo'
        end as kind
      from public.guest_albums a join public.weddings w on w.id = a.wedding_id
      -- El día que se borrará de verdad: su fecha, y nunca antes de 14 días desde el aviso.
      cross join lateral (select greatest(w.retire_at, coalesce((a.purge_notice_at at time zone 'Europe/Madrid')::date, today) + 14) as day) d
      where a.purged_at is null
    ) x
    where x.kind is not null and jsonb_array_length(x.emails) > 0 and (x.kind = 'recordar' or x.files > 0)
  ), '[]'::jsonb);
end $$;

create or replace function public.api_album_notice_sent(p_wedding_id uuid, p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  update public.guest_albums set
    remind_sent_at = case when p_kind = 'recordar' then now() else remind_sent_at end,
    purge_notice_at = case when p_kind = 'borrado' then now() else purge_notice_at end,
    purge_last_notice_at = case when p_kind = 'borrado_ultimo' then now() else purge_last_notice_at end
  where wedding_id = p_wedding_id;
end $$;

-- Limpieza. Un álbum solo se borra entero si ha llegado su fecha Y se avisó a la pareja hace al menos 14 días.
-- Si no se les pudo avisar, no se borra nada: le sale una tarea a Luis.
create or replace function public.api_album_sweep() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  stale integer; trash integer; albums integer := 0; waiting integer := 0; total bigint; r record;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  delete from public.guest_media where status = 'subiendo' and created_at < now() - interval '48 hours';
  get diagnostics stale = row_count;
  delete from public.guest_media where status = 'papelera' and trashed_at < now() - interval '30 days';
  get diagnostics trash = row_count;

  for r in select w as wedding, a as album from public.guest_albums a join public.weddings w on w.id = a.wedding_id
            where a.purged_at is null and w.retire_at <= today loop
    if not exists (select 1 from public.guest_media m where m.wedding_id = (r.wedding).id) then
      continue; -- vacío: no hay nada que borrar
    elsif (r.album).purge_notice_at <= now() - interval '14 days' then
      delete from public.guest_media where wedding_id = (r.wedding).id;
      update public.guest_albums set purged_at = now() where wedding_id = (r.wedding).id;
      perform app.close_auto_task('album-borrar:' || (r.wedding).id);
      perform app.log_activity('sistema', 'Fotos y vídeos de los invitados borrados (plazo cumplido y pareja avisada)', null, '{}'::jsonb,
        null, (r.wedding).client_id, (r.wedding).id);
      albums := albums + 1;
    elsif (r.album).purge_notice_at is null then
      waiting := waiting + 1;
      perform app.auto_task('album-borrar:' || (r.wedding).id, 'Avisar de que se borra su álbum: ' || app.wedding_names(r.wedding),
        'Las fotos de sus invitados tenían que borrarse el ' || app.fecha_larga((r.wedding).retire_at) ||
        ', pero no se les ha podido avisar por email. No se borra nada hasta que se les avise.', now(), null, (r.wedding).client_id, (r.wedding).id);
    end if;
  end loop;

  select coalesce(sum(bytes), 0) into total from public.guest_media where status <> 'subiendo';
  if total > coalesce((app.setting('album') ->> 'aviso_gb')::numeric, 500) * 1000000000 then
    perform app.auto_task('album-total', 'Las fotos de invitados ya ocupan ' || round(total / 1e9) || ' GB entre todas las bodas',
      'Cada 100 GB cuestan unos 2 € al mes. Mira en Bodas cuál ocupa más.', now());
  end if;
  return jsonb_build_object('a_medias', stale, 'papelera', trash, 'albumes', albums, 'sin_avisar', waiting, 'total_bytes', total);
end $$;

create or replace function public.api_storage_purge(p_limit integer default 1000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'key', p.key, 'upload_id', p.upload_id) order by p.id)
    from (select * from public.storage_purge where not_before <= now() order by id limit least(p_limit, 1000)) p), '[]'::jsonb);
end $$;

-- p_done: borrados. p_failed: [{"id", "error"}], que se reintentan cada vez más tarde (nunca se olvidan).
create or replace function public.api_storage_purged(p_done bigint[], p_failed jsonb default '[]'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  delete from public.storage_purge where id = any(p_done);
  update public.storage_purge p set tries = p.tries + 1, last_error = left(x ->> 'error', 200),
         not_before = now() + least(p.tries + 1, 7) * interval '12 hours'
    from jsonb_array_elements(p_failed) x where p.id = (x ->> 'id')::bigint;
end $$;

-- ── Permisos ──────────────────────────────────────────────────

do $$
declare f text;
begin
  foreach f in array array['api_album_open(text)', 'api_album_prepare(text, text, text, jsonb, text)', 'api_album_set_upload(uuid, text)',
    'api_album_file(text, text, uuid)', 'api_album_ready(uuid, boolean, numeric, timestamptz)', 'api_album_discard(uuid, text)',
    'api_album_notices()', 'api_album_notice_sent(uuid, text)', 'api_album_sweep()', 'api_storage_purge(integer)',
    'api_storage_purged(bigint[], jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['pareja_album(uuid)', 'pareja_album_cambiar(uuid, jsonb)', 'pareja_album_lista(uuid, text, text, jsonb, integer)',
    'pareja_album_mover(uuid, uuid[], text)', 'panel_albumes()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function app.album_code(), app.ensure_album(uuid), app.album_used(uuid), app.album_enabled(uuid), app.require_album(uuid), app.album_dates_changed(),
  app.album_state(public.weddings, public.guest_albums), app.album_alert(public.weddings, public.guest_albums, bigint, boolean) from public, anon, authenticated;
