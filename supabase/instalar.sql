-- WeddingWebs: instalación completa de la base de datos en un proyecto de Supabase NUEVO.
-- Generado por scripts/unir-migraciones.mjs a partir de supabase/migrations: no lo edites a mano.
-- Cómo usarlo: Supabase > SQL Editor > New query > pega todo este archivo > Run. Ver docs/SUPABASE.md.

-- ════════════════ 20261024000100_base.sql ════════════════

-- WeddingWebs · 1/9 · Cimientos: esquema interno, utilidades, equipo y ajustes.
--
-- Convenciones de todas las tablas:
--   id uuid, created_at y updated_at (con disparador), importes en céntimos (integer),
--   fechas con zona horaria. La zona del negocio es Europe/Madrid.
-- El esquema "app" guarda funciones internas: no se publica en la API REST.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists app;
grant usage on schema app to anon, authenticated, service_role;

-- updated_at automático
create or replace function app.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Texto sin tildes, en minúsculas y con espacios simples (para buscar y comparar nombres).
create or replace function app.normalize(p text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(p, '')),
      'áàäâãåéèëêíìïîóòöôõúùüûñçœæ',
      'aaaaaaeeeeiiiiooooouuuuncoa'),
    '\s+', ' ', 'g'))
$$;

-- Convierte un texto en un trozo de URL: "Lucía y Martín" -> "lucia-y-martin".
create or replace function app.slugify(p text) returns text
language sql immutable as $$
  select btrim(regexp_replace(app.normalize(p), '[^a-z0-9]+', '-', 'g'), '-')
$$;

-- Token aleatorio apto para URL (192 bits).
create or replace function app.random_token() returns text
language sql volatile as $$
  select translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_')
$$;

-- ── Equipo ─────────────────────────────────────────────────────

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  email text not null check (email ~ '^\S+@\S+\.\S+$'),
  name text not null default '',
  role text not null default 'editor' check (role in ('owner', 'admin', 'editor')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index staff_email_key on public.staff (lower(email));
create trigger staff_updated_at before update on public.staff
  for each row execute function app.set_updated_at();
comment on table public.staff is 'Usuarios internos (Luis y futuros ayudantes). owner y admin lo ven todo; editor no toca ajustes, equipo ni facturas.';

-- Rol del usuario conectado, si es del equipo y está activo. SECURITY DEFINER para que las
-- políticas de RLS puedan consultarlo sin pasar por la RLS de staff (evita recursión).
create or replace function app.staff_role() returns text
language sql stable security definer set search_path = '' as $$
  select s.role from public.staff s where s.user_id = auth.uid() and s.active
$$;

create or replace function app.staff_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.staff s where s.user_id = auth.uid() and s.active
$$;

create or replace function app.is_staff() returns boolean
language sql stable as $$ select app.staff_role() is not null $$;

create or replace function app.is_admin() returns boolean
language sql stable as $$ select coalesce(app.staff_role() in ('owner', 'admin'), false) $$;

-- Llamadas hechas desde nuestras funciones de servidor (clave secreta de Supabase).
-- Ojo: dentro de una función SECURITY DEFINER current_user es el dueño de la función; por eso se
-- mira el rol de la sesión (SET ROLE, que es lo que hace PostgREST) y el rol del JWT.
create or replace function app.is_service() returns boolean
language sql stable as $$
  select current_setting('role', true) = 'service_role'
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
$$;

grant execute on all functions in schema app to anon, authenticated, service_role;

-- Primer paso tras crear el proyecto: hacer dueño a Luis (se ejecuta en el editor SQL de Supabase).
--   select app.make_owner('tu-email@ejemplo.com', 'Luis');
create or replace function app.make_owner(p_email text, p_name text default '') returns public.staff
language plpgsql security definer set search_path = '' as $$
declare
  r public.staff;
begin
  insert into public.staff (email, name, role, user_id)
  values (lower(btrim(p_email)), coalesce(p_name, ''), 'owner',
          (select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1))
  on conflict (lower(email)) do update
    set role = 'owner', active = true,
        name = coalesce(nullif(excluded.name, ''), public.staff.name),
        user_id = coalesce(excluded.user_id, public.staff.user_id)
  returning * into r;
  return r;
end $$;
revoke execute on function app.make_owner(text, text) from public, anon, authenticated;

-- ── Ajustes ────────────────────────────────────────────────────

create table public.settings (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z_]+$'),
  value jsonb not null default '{}'::jsonb,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.staff(id) on delete set null
);
create trigger settings_updated_at before update on public.settings
  for each row execute function app.set_updated_at();

insert into public.settings (key, value, description) values
  ('vendedor', jsonb_build_object(
      'nombre', '', 'nif', '', 'direccion', '', 'codigo_postal', '', 'ciudad', '', 'provincia', '',
      'pais', 'ES', 'email', '', 'tipo', null, 'regimen_iva', null),
   'Datos fiscales de WeddingWebs para la página legal y las facturas. Si faltan, la facturación real queda bloqueada. tipo: autonomo | sociedad.'),
  ('plazos', jsonb_build_object(
      'entrega_dias', 3, 'web_meses_tras_boda', 12, 'invitados_meses_tras_boda', 6,
      'leads_perdidos_anonimizar_meses', 24),
   'Plazos del negocio: entrega, retirada de la web y borrado de datos de invitados.'),
  ('sitio', jsonb_build_object('url', null, 'bodas_en', 'ruta'),
   'Dirección pública de la web (para enlaces y tarjetas de WhatsApp) y si las bodas van en ruta (/b/slug) o en subdominio.')
on conflict (key) do nothing;

create or replace function app.setting(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select s.value from public.settings s where s.key = p_key
$$;
grant execute on function app.setting(text) to anon, authenticated, service_role;

-- Contadores por año (números de pedido P-2026-0001). Las facturas tienen su propia serie.
create table public.counters (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  year integer not null,
  value integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (name, year)
);
create trigger counters_updated_at before update on public.counters
  for each row execute function app.set_updated_at();

create or replace function app.next_counter(p_name text, p_year integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v integer;
begin
  insert into public.counters (name, year, value) values (p_name, p_year, 1)
  on conflict (name, year) do update set value = public.counters.value + 1
  returning value into v;
  return v;
end $$;

-- ════════════════ 20261024000200_crm.sql ════════════════

-- WeddingWebs · 2/9 · Captación y CRM: clientes, leads, atribución de publicidad y consentimientos.

-- La pareja como cliente (datos de facturación). Un lead ganado se convierte en cliente.
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(btrim(display_name)) > 0),
  email text,
  phone text,
  billing_name text,
  tax_id text,
  billing_address text,
  postal_code text,
  city text,
  province text,
  country text not null default 'ES' check (country ~ '^[A-Z]{2}$'),
  language text not null default 'es' check (language in ('es', 'en', 'ca')),
  notes text,
  anonymized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clients_email_idx on public.clients (lower(email));
create index clients_tax_id_idx on public.clients (upper(tax_id));
create trigger clients_updated_at before update on public.clients
  for each row execute function app.set_updated_at();

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  names text not null default '',
  partner_a text,
  partner_b text,
  email text,
  phone text,
  wedding_date date,
  wedding_time time,
  venue text,
  city text,
  style text,
  tier text,
  sections jsonb,
  trial_config jsonb,
  message text,
  source text not null default 'manual' check (source in (
    'prueba', 'reserva', 'importado', 'manual', 'whatsapp', 'email', 'telefono',
    'bodas_net', 'instagram', 'recomendacion', 'otro')),
  status text not null default 'nuevo' check (status in (
    'nuevo', 'contactado', 'propuesta', 'esperando_pago', 'ganado', 'perdido')),
  status_changed_at timestamptz not null default now(),
  lost_reason text,
  owner_id uuid references public.staff(id) on delete set null,
  next_action text,
  next_action_at timestamptz,
  last_contacted_at timestamptz,
  trials integer not null default 0,
  reserved_at timestamptz,
  client_id uuid references public.clients(id) on delete set null,
  anonymized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leads_contact check (email is not null or phone is not null or anonymized_at is not null),
  constraint leads_lost_reason check (status <> 'perdido' or lost_reason is not null)
);
create index leads_status_idx on public.leads (status, created_at desc);
create index leads_email_idx on public.leads (lower(email));
create index leads_next_action_idx on public.leads (next_action_at) where status not in ('ganado', 'perdido');
create trigger leads_updated_at before update on public.leads
  for each row execute function app.set_updated_at();

comment on column public.leads.status is 'nuevo → contactado → propuesta → esperando_pago → ganado | perdido';
comment on column public.leads.trial_config is 'Config de la vista previa que probó la pareja en el escaparate (sin fotos).';

-- Cambios de estado: fecha del cambio y "último contacto".
create or replace function app.leads_status_dates() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.status_changed_at := now();
    if old.status = 'nuevo' and new.status <> 'perdido' then
      new.last_contacted_at := coalesce(new.last_contacted_at, now());
    end if;
    if new.status <> 'perdido' then new.lost_reason := null; end if;
  end if;
  new.email := nullif(lower(btrim(new.email)), '');
  new.phone := nullif(btrim(new.phone), '');
  if coalesce(btrim(new.names), '') = '' then
    new.names := concat_ws(' y ', nullif(btrim(new.partner_a), ''), nullif(btrim(new.partner_b), ''));
  end if;
  return new;
end $$;
create trigger leads_status_dates before insert or update on public.leads
  for each row execute function app.leads_status_dates();

-- Atribución de publicidad: primer y último toque antes de dejar los datos.
create table public.lead_attribution (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  touch text not null check (touch in ('primero', 'ultimo')),
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_term text,
  utm_content text,
  gclid text,
  fbclid text,
  landing_page text,
  referrer text,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lead_id, touch)
);
create index lead_attribution_campaign_idx on public.lead_attribution (utm_source, utm_campaign);
create trigger lead_attribution_updated_at before update on public.lead_attribution
  for each row execute function app.set_updated_at();

-- Consentimientos: texto exacto aceptado, fecha e IP. Solo se añaden filas (es una prueba).
create table public.consents (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  email text,
  purpose text not null check (purpose in (
    'contacto_comercial', 'cookies_publicidad', 'cookies_analitica', 'tratamiento_invitados')),
  granted boolean not null default true,
  text text not null,
  source text,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index consents_lead_idx on public.consents (lead_id);
create index consents_email_idx on public.consents (lower(email));

-- ════════════════ 20261024000300_bodas.sql ════════════════

-- WeddingWebs · 3/9 · Productos, bodas, pedidos, pagos, actividad y tareas.

-- ── Productos (planes y extras). Los precios viven aquí, no en el código. ──

create table public.products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9-]+$'),
  name text not null,
  description text,
  kind text not null default 'plan' check (kind in ('plan', 'extra')),
  price_cents integer not null check (price_cents >= 0),
  price_is_from boolean not null default false,
  vat_rate_bp integer not null default 2100 check (vat_rate_bp between 0 and 10000),
  features jsonb not null default '{}'::jsonb,
  includes jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger products_updated_at before update on public.products
  for each row execute function app.set_updated_at();
comment on column public.products.price_cents is 'Precio final con IVA incluido, en céntimos.';
comment on column public.products.vat_rate_bp is 'Tipo de IVA en puntos básicos: 2100 = 21 %.';
comment on column public.products.features is 'Lo que activa el plan, p. ej. {"rsvp_ampliado": true, "dominio_propio": true}.';

insert into public.products (code, name, description, kind, price_cents, price_is_from, features, includes, sort) values
  ('tal-cual', 'Tal cual', 'Os quedáis con el estilo que habéis probado, con vuestros datos y fotos.', 'plan', 7900, false,
   '{"rsvp_ampliado": false, "dominio_propio": false}',
   '["Vuestros datos, fotos y programa del día", "Confirmaciones de asistencia", "Publicada y lista para compartir"]', 1),
  ('con-cambios', 'Con cambios', 'Partimos de una plantilla y la ajustamos a vuestro gusto.', 'plan', 13900, false,
   '{"rsvp_ampliado": false, "dominio_propio": false}',
   '["Todo lo de Tal cual", "Colores, tipografías y textos a medida", "Secciones extra: galería, regalos, alojamiento"]', 2),
  ('a-medida', 'A medida', 'Un diseño propio, hecho desde cero para vuestra boda.', 'plan', 24900, true,
   '{"rsvp_ampliado": false, "dominio_propio": true}',
   '["Todo lo de Con cambios", "Diseño único, sin plantilla de partida", "Hasta 3 rondas de revisiones"]', 3)
on conflict (code) do nothing;

-- ── Bodas: cada boda es una fila ──────────────────────────────

create table public.weddings (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$'),
  template text not null check (template ~ '^[a-z0-9-]+$'),
  config jsonb not null,
  status text not null default 'borrador' check (status in (
    'borrador', 'vista_previa', 'publicada', 'archivada', 'retirada')),
  client_id uuid references public.clients(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  custom_domain text unique check (custom_domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  wedding_date date,
  retire_at date,
  guest_data_delete_at date,
  published_version_id uuid,
  published_at timestamptz,
  rsvp_sheet_endpoint text check (rsvp_sheet_endpoint ~ '^https://script\.google\.com/'),
  preview_token text not null default app.random_token(),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint weddings_config_object check (jsonb_typeof(config) = 'object')
);
create index weddings_date_idx on public.weddings (wedding_date);
create index weddings_status_idx on public.weddings (status);
create trigger weddings_updated_at before update on public.weddings
  for each row execute function app.set_updated_at();

comment on column public.weddings.config is 'El mismo config.json de las plantillas (schema/wedding-config.schema.json). Es el borrador: lo público sale de la versión publicada.';
comment on column public.weddings.preview_token is 'Clave del enlace de vista previa del borrador (/b/<slug>?vista=<clave>). Se puede regenerar para invalidar enlaces antiguos.';
comment on column public.weddings.status is 'borrador y vista_previa: no son públicas (solo con enlace de vista previa). publicada y archivada: online. retirada: fuera de línea.';

-- Fecha de la boda y plazos de retirada calculados desde config.event.date.
create or replace function app.weddings_dates() returns trigger
language plpgsql as $$
declare
  p jsonb := coalesce(app.setting('plazos'), '{}'::jsonb);
  d date;
begin
  begin
    d := ((new.config #>> '{event,date}')::timestamptz at time zone 'Europe/Madrid')::date;
  exception when others then
    d := null;
  end;
  if tg_op = 'INSERT' or d is distinct from old.wedding_date then
    new.wedding_date := d;
    new.retire_at := d + make_interval(months => coalesce((p ->> 'web_meses_tras_boda')::int, 12));
    new.guest_data_delete_at := d + make_interval(months => coalesce((p ->> 'invitados_meses_tras_boda')::int, 6));
  end if;
  return new;
end $$;
create trigger weddings_dates before insert or update of config on public.weddings
  for each row execute function app.weddings_dates();

create table public.wedding_versions (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  version integer not null check (version > 0),
  template text not null,
  config jsonb not null,
  note text,
  published_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, version)
);
create trigger wedding_versions_updated_at before update on public.wedding_versions
  for each row execute function app.set_updated_at();

alter table public.weddings
  add constraint weddings_published_version_fk foreign key (published_version_id)
  references public.wedding_versions(id) on delete set null;

-- Fotos de la pareja (Supabase Storage). Nunca fotos de invitados.
create table public.wedding_assets (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  bucket text not null default 'wedding-assets',
  path text not null,
  url text not null,
  kind text not null default 'foto' check (kind in ('foto', 'compartir', 'icono', 'otro')),
  width integer,
  height integer,
  bytes integer,
  mime text,
  focus_x numeric(5, 2) check (focus_x between 0 and 100),
  focus_y numeric(5, 2) check (focus_y between 0 and 100),
  sort integer not null default 0,
  original_name text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket, path)
);
create index wedding_assets_wedding_idx on public.wedding_assets (wedding_id, sort);
create trigger wedding_assets_updated_at before update on public.wedding_assets
  for each row execute function app.set_updated_at();

-- Usuarios de la pareja (los dos pueden tener acceso a su panel).
create table public.couple_users (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  email text not null check (email ~ '^\S+@\S+\.\S+$'),
  name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index couple_users_wedding_email_key on public.couple_users (wedding_id, lower(email));
create index couple_users_user_idx on public.couple_users (user_id);
create trigger couple_users_updated_at before update on public.couple_users
  for each row execute function app.set_updated_at();

create or replace function app.couple_wedding_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.wedding_id from public.couple_users c where c.user_id = auth.uid()
$$;

-- Al crear un usuario de acceso, se enlaza con su ficha de equipo o de pareja por email.
create or replace function app.link_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.staff set user_id = new.id where lower(email) = lower(new.email) and user_id is null;
  update public.couple_users set user_id = new.id where lower(email) = lower(new.email) and user_id is null;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.link_new_user();

-- Y al revés: si el usuario de acceso ya existía cuando se le da de alta en el equipo o en una boda.
create or replace function app.link_existing_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null then
    select u.id into new.user_id from auth.users u where lower(u.email) = lower(new.email) limit 1;
  end if;
  return new;
end $$;
create trigger staff_link_user before insert or update of email on public.staff
  for each row execute function app.link_existing_user();
create trigger couple_users_link_user before insert or update of email on public.couple_users
  for each row execute function app.link_existing_user();

-- ── Pedidos y pagos ───────────────────────────────────────────

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  number text unique,
  client_id uuid references public.clients(id) on delete restrict,
  wedding_id uuid references public.weddings(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  status text not null default 'borrador' check (status in (
    'borrador', 'pendiente_pago', 'pagado', 'en_produccion', 'entregado', 'cancelado', 'reembolsado')),
  currency text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  total_cents integer not null default 0,
  paid_cents integer not null default 0,
  promised_delivery_at date,
  paid_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  payment_link_url text,
  payment_provider_ref text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index orders_status_idx on public.orders (status);
create trigger orders_updated_at before update on public.orders
  for each row execute function app.set_updated_at();

create or replace function app.orders_number() returns trigger
language plpgsql as $$
declare
  y integer := extract(year from now() at time zone 'Europe/Madrid')::int;
begin
  if new.number is null then
    new.number := 'P-' || y || '-' || lpad(app.next_counter('pedido', y)::text, 4, '0');
  end if;
  return new;
end $$;
create trigger orders_number before insert on public.orders
  for each row execute function app.orders_number();

create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  position integer not null default 0,
  description text not null,
  quantity integer not null default 1 check (quantity > 0),
  unit_price_cents integer not null,
  vat_rate_bp integer not null default 2100,
  total_cents integer generated always as (quantity * unit_price_cents) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index order_lines_order_idx on public.order_lines (order_id, position);
create trigger order_lines_updated_at before update on public.order_lines
  for each row execute function app.set_updated_at();

create or replace function app.order_total() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  oid uuid := coalesce(new.order_id, old.order_id);
begin
  update public.orders o
     set total_cents = coalesce((select sum(l.total_cents) from public.order_lines l where l.order_id = oid), 0)
   where o.id = oid;
  return null;
end $$;
create trigger order_lines_total after insert or update or delete on public.order_lines
  for each row execute function app.order_total();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  provider text not null check (provider in ('stripe', 'transferencia', 'bizum', 'efectivo', 'otro')),
  external_id text,
  amount_cents integer not null,
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  status text not null default 'pendiente' check (status in (
    'pendiente', 'pagado', 'fallido', 'reembolsado', 'reembolso_parcial')),
  paid_at timestamptz,
  raw jsonb,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, external_id)
);
create index payments_order_idx on public.payments (order_id);
create trigger payments_updated_at before update on public.payments
  for each row execute function app.set_updated_at();

-- ── Actividad (línea de tiempo) y tareas ──────────────────────

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  wedding_id uuid references public.weddings(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  kind text not null check (kind in (
    'nota', 'email', 'llamada', 'whatsapp', 'estado', 'prueba', 'reserva', 'pago', 'boda', 'tarea', 'sistema')),
  title text not null,
  body text,
  meta jsonb not null default '{}'::jsonb,
  actor_id uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint activities_subject check (num_nonnulls(lead_id, client_id, wedding_id, order_id) > 0)
);
create index activities_lead_idx on public.activities (lead_id, created_at desc);
create index activities_client_idx on public.activities (client_id, created_at desc);
create index activities_wedding_idx on public.activities (wedding_id, created_at desc);
create trigger activities_updated_at before update on public.activities
  for each row execute function app.set_updated_at();

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) > 0),
  notes text,
  due_at timestamptz,
  status text not null default 'pendiente' check (status in ('pendiente', 'hecha', 'cancelada')),
  done_at timestamptz,
  lead_id uuid references public.leads(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  wedding_id uuid references public.weddings(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  assignee_id uuid references public.staff(id) on delete set null,
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_open_idx on public.tasks (due_at) where status = 'pendiente';
create trigger tasks_updated_at before update on public.tasks
  for each row execute function app.set_updated_at();

create or replace function app.tasks_done() returns trigger
language plpgsql as $$
begin
  if new.status = 'hecha' and (tg_op = 'INSERT' or old.status <> 'hecha') then new.done_at := now(); end if;
  if new.status <> 'hecha' then new.done_at := null; end if;
  if tg_op = 'INSERT' and new.created_by is null then new.created_by := app.staff_id(); end if;
  return new;
end $$;
create trigger tasks_done before insert or update on public.tasks
  for each row execute function app.tasks_done();

-- La línea de tiempo se escribe sola.
create or replace function app.log_activity(
  p_kind text, p_title text, p_body text default null, p_meta jsonb default '{}'::jsonb,
  p_lead uuid default null, p_client uuid default null, p_wedding uuid default null, p_order uuid default null
) returns void
language sql security definer set search_path = '' as $$
  insert into public.activities (kind, title, body, meta, lead_id, client_id, wedding_id, order_id, actor_id)
  values (p_kind, p_title, p_body, coalesce(p_meta, '{}'::jsonb), p_lead, p_client, p_wedding, p_order, app.staff_id())
$$;

create or replace function app.status_label(p text) returns text
language sql immutable as $$
  select case p
    when 'nuevo' then 'Nuevo' when 'contactado' then 'Contactado' when 'propuesta' then 'Propuesta'
    when 'esperando_pago' then 'Esperando pago' when 'ganado' then 'Ganado' when 'perdido' then 'Perdido'
    when 'borrador' then 'Borrador' when 'vista_previa' then 'Vista previa' when 'publicada' then 'Publicada'
    when 'archivada' then 'Archivada' when 'retirada' then 'Retirada'
    else p end
$$;

create or replace function app.leads_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.log_activity(
      case new.source when 'prueba' then 'prueba' when 'reserva' then 'reserva' else 'sistema' end,
      case new.source
        when 'prueba' then 'Ha probado su web en el escaparate'
        when 'reserva' then 'Ha enviado una reserva'
        when 'importado' then 'Importado de la hoja de Google'
        else 'Lead creado' end,
      null,
      jsonb_strip_nulls(jsonb_build_object('estilo', new.style, 'tarifa', new.tier)),
      new.id);
  elsif new.status is distinct from old.status then
    perform app.log_activity('estado',
      'Estado: ' || app.status_label(old.status) || ' → ' || app.status_label(new.status),
      case when new.status = 'perdido' then new.lost_reason end,
      jsonb_build_object('de', old.status, 'a', new.status), new.id, new.client_id);
  end if;
  return null;
end $$;
create trigger leads_activity after insert or update of status on public.leads
  for each row execute function app.leads_activity();

create or replace function app.weddings_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.log_activity('boda', 'Web creada: /b/' || new.slug, null,
      jsonb_build_object('plantilla', new.template), new.lead_id, new.client_id, new.id);
  elsif new.status is distinct from old.status then
    perform app.log_activity('boda', 'Web ' || lower(app.status_label(new.status)) || ': /b/' || new.slug, null,
      jsonb_build_object('de', old.status, 'a', new.status), new.lead_id, new.client_id, new.id);
  end if;
  return null;
end $$;
create trigger weddings_activity after insert or update of status on public.weddings
  for each row execute function app.weddings_activity();

create or replace function app.tasks_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'hecha' and old.status <> 'hecha'
     and num_nonnulls(new.lead_id, new.client_id, new.wedding_id, new.order_id) > 0 then
    perform app.log_activity('tarea', 'Tarea hecha: ' || new.title, null, '{}'::jsonb,
      new.lead_id, new.client_id, new.wedding_id, new.order_id);
  end if;
  return null;
end $$;
create trigger tasks_activity after update of status on public.tasks
  for each row execute function app.tasks_activity();

-- ════════════════ 20261024000400_invitados.sql ════════════════

-- WeddingWebs · 4/9 · Invitados y confirmaciones (RSVP).
-- El RSVP sencillo de las plantillas (nombre, asistencia, canción) se guarda en rsvp_responses.
-- Grupos con enlace personal, acompañantes, alergias y autobús son el módulo opcional
-- "RSVP ampliado" (products.features.rsvp_ampliado), que se usa en la fase 3.

create table public.guest_groups (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  token text not null unique default app.random_token(),
  token_revoked_at timestamptz,
  seats integer not null default 1 check (seats between 1 and 50),
  children_seats integer not null default 0 check (children_seats between 0 and 50),
  notes text,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index guest_groups_wedding_idx on public.guest_groups (wedding_id, sort);
create trigger guest_groups_updated_at before update on public.guest_groups
  for each row execute function app.set_updated_at();

create table public.guests (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  group_id uuid references public.guest_groups(id) on delete cascade,
  first_name text not null check (length(btrim(first_name)) > 0),
  last_name text,
  is_child boolean not null default false,
  email text,
  phone text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index guests_wedding_idx on public.guests (wedding_id);
create index guests_group_idx on public.guests (group_id);
create trigger guests_updated_at before update on public.guests
  for each row execute function app.set_updated_at();

-- Cada envío es una fila nueva (queda la fecha de cada cambio). Vale la última de cada persona
-- o grupo: ver la vista rsvp_latest.
create table public.rsvp_responses (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  group_id uuid references public.guest_groups(id) on delete set null,
  name text not null check (length(btrim(name)) between 2 and 120),
  name_key text not null default '',
  attending boolean not null,
  adults integer check (adults between 0 and 50),
  children integer check (children between 0 and 50),
  companions jsonb not null default '[]'::jsonb,
  dietary text,
  bus boolean,
  song text,
  message text,
  payload jsonb not null default '{}'::jsonb,
  source text not null default 'web' check (source in ('web', 'panel', 'importado')),
  ip_hash text,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index rsvp_responses_wedding_idx on public.rsvp_responses (wedding_id, name_key, created_at desc);
create trigger rsvp_responses_updated_at before update on public.rsvp_responses
  for each row execute function app.set_updated_at();

create or replace function app.rsvp_name_key() returns trigger
language plpgsql as $$
begin
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.name_key := app.normalize(new.name);
  return new;
end $$;
create trigger rsvp_responses_name_key before insert or update of name on public.rsvp_responses
  for each row execute function app.rsvp_name_key();

-- La respuesta vigente de cada persona (o grupo) y cuántas veces ha contestado.
create view public.rsvp_current with (security_invoker = true) as
select x.*
from (
  select r.*,
         count(*) over (partition by r.wedding_id, coalesce(r.group_id::text, r.name_key)) as times_answered,
         row_number() over (partition by r.wedding_id, coalesce(r.group_id::text, r.name_key)
                            order by r.created_at desc, r.id desc) as rn
  from public.rsvp_responses r
) x
where x.rn = 1;

comment on view public.rsvp_current is 'Una fila por invitado (o grupo): su última respuesta, con times_answered.';

-- ════════════════ 20261024000500_facturacion.sql ════════════════

-- WeddingWebs · 5/9 · Facturación preparada para Verifactu.
--
-- Reglas que se cumplen aquí, en la base de datos, y no solo en la pantalla:
--   · Numeración correlativa sin huecos por serie y año (WW-2026-0001), asignada al emitir,
--     dentro de una transacción y con la fila de la serie bloqueada.
--   · Una factura emitida no se puede cambiar ni borrar. Para corregirla: factura rectificativa
--     (serie R) que apunta a la original, o un registro de anulación.
--   · Cada emisión y cada anulación deja un registro de facturación encadenado con una huella
--     SHA-256 (formato de la AEAT). Aunque luego lo calcule el proveedor, aquí queda guardado.
-- El envío a la AEAT lo hará un proveedor certificado (capa InvoicingProvider, fase 4).
-- Mientras tanto, las facturas quedan "pendientes de registrar" (proveedor 'manual').

create table public.invoice_series (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-Z]{1,5}$'),
  year integer not null check (year between 2024 and 2100),
  kind text not null check (kind in ('ordinaria', 'rectificativa', 'simplificada')),
  next_number integer not null default 1 check (next_number > 0),
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (code, year)
);
create trigger invoice_series_updated_at before update on public.invoice_series
  for each row execute function app.set_updated_at();

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  series_id uuid references public.invoice_series(id) on delete restrict,
  series_code text not null default 'WW' check (series_code ~ '^[A-Z]{1,5}$'),
  number integer,
  full_number text unique,
  kind text not null default 'ordinaria' check (kind in ('ordinaria', 'rectificativa', 'simplificada')),
  status text not null default 'borrador' check (status in ('borrador', 'emitida', 'anulada')),
  issued_at timestamptz,
  operation_date date,
  client_id uuid references public.clients(id) on delete restrict,
  order_id uuid references public.orders(id) on delete restrict,
  corrects_invoice_id uuid references public.invoices(id) on delete restrict,
  correction_reason text,
  issuer jsonb,
  recipient jsonb not null default '{}'::jsonb,
  language text not null default 'es' check (language in ('es', 'en')),
  currency text not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  base_cents integer not null default 0,
  vat_cents integer not null default 0,
  total_cents integer not null default 0,
  provider text not null default 'manual',
  provider_ref text,
  provider_status text,
  qr_payload text,
  legend text,
  pdf_path text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_corrective check (kind <> 'rectificativa' or (corrects_invoice_id is not null and correction_reason is not null)),
  constraint invoices_issued check (status = 'borrador' or (number is not null and full_number is not null and issued_at is not null and issuer is not null))
);
create index invoices_issued_idx on public.invoices (issued_at);
create index invoices_client_idx on public.invoices (client_id);
create trigger invoices_updated_at before update on public.invoices
  for each row execute function app.set_updated_at();

comment on column public.invoices.recipient is 'Copia de los datos del cliente al emitir: {nombre, nif, direccion, codigo_postal, ciudad, provincia, pais}.';
comment on column public.invoices.provider is 'manual = pendiente de registrar; o el proveedor certificado que la registró (fase 4).';

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  position integer not null default 0,
  description text not null check (length(btrim(description)) > 0),
  quantity integer not null default 1 check (quantity <> 0),
  unit_total_cents integer not null,
  vat_rate_bp integer not null default 2100 check (vat_rate_bp between 0 and 10000),
  line_total_cents integer not null default 0,
  base_cents integer not null default 0,
  vat_cents integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id, position);
create trigger invoice_lines_updated_at before update on public.invoice_lines
  for each row execute function app.set_updated_at();
comment on column public.invoice_lines.unit_total_cents is 'Precio unitario con IVA incluido. La base y la cuota se calculan desde aquí, para que el total sea exactamente el precio anunciado.';

create table public.invoicing_records (
  id uuid primary key default gen_random_uuid(),
  chain_seq bigint generated always as identity unique,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  record_type text not null check (record_type in ('alta', 'anulacion')),
  hash text not null,
  previous_hash text,
  hash_input text not null,
  generated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  response jsonb,
  status text not null default 'pendiente' check (status in ('pendiente', 'aceptado', 'aceptado_con_errores', 'rechazado')),
  attempts integer not null default 0,
  last_attempt_at timestamptz,
  next_attempt_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index invoicing_records_pending_idx on public.invoicing_records (next_attempt_at) where status = 'pendiente';
create trigger invoicing_records_updated_at before update on public.invoicing_records
  for each row execute function app.set_updated_at();

-- ── Inmutabilidad ─────────────────────────────────────────────

create or replace function app.invoices_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'borrador' then
      raise exception 'Una factura emitida no se puede borrar. Para corregirla, haz una factura rectificativa.'
        using errcode = 'P0001', hint = 'factura_inmutable';
    end if;
    return old;
  end if;
  if old.status = 'borrador' then return new; end if;
  if (new.series_id, new.series_code, new.number, new.full_number, new.kind, new.issued_at, new.operation_date,
      new.client_id, new.order_id, new.corrects_invoice_id, new.correction_reason, new.issuer, new.recipient,
      new.language, new.currency, new.base_cents, new.vat_cents, new.total_cents, new.notes)
     is distinct from
     (old.series_id, old.series_code, old.number, old.full_number, old.kind, old.issued_at, old.operation_date,
      old.client_id, old.order_id, old.corrects_invoice_id, old.correction_reason, old.issuer, old.recipient,
      old.language, old.currency, old.base_cents, old.vat_cents, old.total_cents, old.notes) then
    raise exception 'Una factura emitida no se puede modificar. Para corregirla, haz una factura rectificativa.'
      using errcode = 'P0001', hint = 'factura_inmutable';
  end if;
  if new.status is distinct from old.status and not (old.status = 'emitida' and new.status = 'anulada') then
    raise exception 'Cambio de estado no permitido en una factura emitida (% → %).', old.status, new.status
      using errcode = 'P0001', hint = 'factura_inmutable';
  end if;
  return new;
end $$;
create trigger invoices_guard before update or delete on public.invoices
  for each row execute function app.invoices_guard();

create or replace function app.invoice_lines_guard() returns trigger
language plpgsql as $$
declare
  st text;
  iid uuid := case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
begin
  select status into st from public.invoices where id = iid;
  if st is not null and st <> 'borrador' then
    raise exception 'Las líneas de una factura emitida no se pueden cambiar.'
      using errcode = 'P0001', hint = 'factura_inmutable';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.line_total_cents := new.quantity * new.unit_total_cents;
  new.base_cents := round(new.line_total_cents * 10000.0 / (10000 + new.vat_rate_bp))::int;
  new.vat_cents := new.line_total_cents - new.base_cents;
  return new;
end $$;
create trigger invoice_lines_guard before insert or update or delete on public.invoice_lines
  for each row execute function app.invoice_lines_guard();

create or replace function app.invoice_totals() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  iid uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  update public.invoices i set
    base_cents = coalesce((select sum(l.base_cents) from public.invoice_lines l where l.invoice_id = iid), 0),
    vat_cents = coalesce((select sum(l.vat_cents) from public.invoice_lines l where l.invoice_id = iid), 0),
    total_cents = coalesce((select sum(l.line_total_cents) from public.invoice_lines l where l.invoice_id = iid), 0)
  where i.id = iid and i.status = 'borrador';
  return null;
end $$;
create trigger invoice_lines_totals after insert or update or delete on public.invoice_lines
  for each row execute function app.invoice_totals();

create or replace function app.invoicing_records_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Los registros de facturación no se pueden borrar.' using errcode = 'P0001', hint = 'registro_inmutable';
  end if;
  if (new.invoice_id, new.record_type, new.hash, new.previous_hash, new.hash_input, new.generated_at, new.payload, new.chain_seq)
     is distinct from
     (old.invoice_id, old.record_type, old.hash, old.previous_hash, old.hash_input, old.generated_at, old.payload, old.chain_seq) then
    raise exception 'Un registro de facturación no se puede modificar (solo su estado de envío).'
      using errcode = 'P0001', hint = 'registro_inmutable';
  end if;
  return new;
end $$;
create trigger invoicing_records_guard before update or delete on public.invoicing_records
  for each row execute function app.invoicing_records_guard();

-- ── Huella (formato de la AEAT para VERI*FACTU) ───────────────

-- 2026-10-24T19:20:30+02:00 en hora de Madrid.
create or replace function app.iso_madrid(p timestamptz) returns text
language sql stable as $$
  select to_char(p at time zone 'Europe/Madrid', 'YYYY-MM-DD"T"HH24:MI:SS')
    || case when off >= 0 then '+' else '-' end
    || lpad((abs(off) / 3600)::text, 2, '0') || ':' || lpad(((abs(off) % 3600) / 60)::text, 2, '0')
  from (select extract(epoch from (p at time zone 'Europe/Madrid') - (p at time zone 'UTC'))::int as off) o
$$;

create or replace function app.money(p_cents integer) returns text
language sql immutable as $$ select to_char(p_cents / 100.0, 'FM9999999990.00') $$;

create or replace function app.invoice_type_code(p public.invoices) returns text
language sql stable as $$
  select case p.kind
    when 'ordinaria' then 'F1'
    when 'simplificada' then 'F2'
    else case when (select o.kind from public.invoices o where o.id = p.corrects_invoice_id) = 'simplificada'
              then 'R5' else 'R1' end
  end
$$;

-- Añade un registro (alta o anulación) al final de la cadena. Bloquea la cadena entera mientras.
create or replace function app.append_invoicing_record(p_invoice public.invoices, p_type text) returns public.invoicing_records
language plpgsql security definer set search_path = '' as $$
declare
  prev text;
  ts timestamptz := clock_timestamp();
  nif text := upper(coalesce(p_invoice.issuer ->> 'nif', ''));
  input text;
  r public.invoicing_records;
begin
  perform pg_advisory_xact_lock(hashtext('wedding-webs:cadena-facturacion'));
  select hash into prev from public.invoicing_records order by chain_seq desc limit 1;
  if p_type = 'alta' then
    input := 'IDEmisorFactura=' || nif
      || '&NumSerieFactura=' || p_invoice.full_number
      || '&FechaExpedicionFactura=' || to_char(p_invoice.issued_at at time zone 'Europe/Madrid', 'DD-MM-YYYY')
      || '&TipoFactura=' || app.invoice_type_code(p_invoice)
      || '&CuotaTotal=' || app.money(p_invoice.vat_cents)
      || '&ImporteTotal=' || app.money(p_invoice.total_cents)
      || '&Huella=' || coalesce(prev, '')
      || '&FechaHoraHusoGenRegistro=' || app.iso_madrid(ts);
  else
    input := 'IDEmisorFacturaAnulada=' || nif
      || '&NumSerieFacturaAnulada=' || p_invoice.full_number
      || '&FechaExpedicionFacturaAnulada=' || to_char(p_invoice.issued_at at time zone 'Europe/Madrid', 'DD-MM-YYYY')
      || '&Huella=' || coalesce(prev, '')
      || '&FechaHoraHusoGenRegistro=' || app.iso_madrid(ts);
  end if;
  insert into public.invoicing_records (invoice_id, record_type, hash, previous_hash, hash_input, generated_at, payload)
  values (p_invoice.id, p_type, upper(encode(extensions.digest(input, 'sha256'), 'hex')), prev, input, ts,
          jsonb_build_object('tipo_factura', app.invoice_type_code(p_invoice), 'numero', p_invoice.full_number,
                             'total_cents', p_invoice.total_cents, 'iva_cents', p_invoice.vat_cents))
  returning * into r;
  return r;
end $$;

-- ── Emitir, anular y rectificar ───────────────────────────────

create or replace function public.issue_invoice(p_invoice_id uuid) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
  seller jsonb := coalesce(app.setting('vendedor'), '{}'::jsonb);
  y integer := extract(year from now() at time zone 'Europe/Madrid')::int;
  s public.invoice_series;
  n integer;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden emitir facturas.' using errcode = '42501';
  end if;
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Factura no encontrada.'; end if;
  if inv.status <> 'borrador' then raise exception 'La factura % ya está emitida.', inv.full_number; end if;
  if coalesce(seller ->> 'nombre', '') = '' or coalesce(seller ->> 'nif', '') = '' or coalesce(seller ->> 'direccion', '') = '' then
    raise exception 'Faltan los datos fiscales de WeddingWebs (nombre, NIF y dirección). Rellénalos en Ajustes antes de facturar.'
      using hint = 'faltan_datos_vendedor';
  end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then
    raise exception 'La factura no tiene líneas.';
  end if;
  if inv.kind <> 'simplificada' and (coalesce(inv.recipient ->> 'nombre', '') = '' or coalesce(inv.recipient ->> 'nif', '') = '') then
    raise exception 'Una factura completa necesita el nombre y el NIF/NIE del cliente.';
  end if;

  insert into public.invoice_series (code, year, kind) values (inv.series_code, y, inv.kind)
  on conflict (code, year) do nothing;
  select * into s from public.invoice_series where code = inv.series_code and year = y for update;
  if s.kind <> inv.kind then
    raise exception 'La serie % es de facturas de tipo %; esta factura es %.', s.code, s.kind, inv.kind;
  end if;
  n := s.next_number;
  update public.invoice_series set next_number = n + 1 where id = s.id;

  update public.invoices set
    series_id = s.id,
    number = n,
    full_number = s.code || '-' || y || '-' || lpad(n::text, 4, '0'),
    status = 'emitida',
    issued_at = now(),
    operation_date = coalesce(operation_date, (now() at time zone 'Europe/Madrid')::date),
    issuer = seller
  where id = inv.id
  returning * into inv;

  perform app.append_invoicing_record(inv, 'alta');
  return inv;
end $$;

create or replace function public.cancel_invoice(p_invoice_id uuid, p_reason text) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden anular facturas.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Indica el motivo de la anulación.'; end if;
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found or inv.status <> 'emitida' then raise exception 'Solo se puede anular una factura emitida.'; end if;
  perform app.append_invoicing_record(inv, 'anulacion');
  update public.invoices set status = 'anulada' where id = inv.id returning * into inv;
  insert into public.activities (kind, title, body, client_id, order_id, actor_id)
  select 'sistema', 'Factura anulada: ' || inv.full_number, p_reason, inv.client_id, inv.order_id, app.staff_id()
  where inv.client_id is not null or inv.order_id is not null;
  return inv;
end $$;

-- Crea el borrador de una rectificativa (serie R) con las líneas en negativo. Luego se emite.
create or replace function public.create_corrective_invoice(p_invoice_id uuid, p_reason text) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  orig public.invoices;
  inv public.invoices;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden rectificar facturas.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Indica el motivo de la rectificación.'; end if;
  select * into orig from public.invoices where id = p_invoice_id;
  if not found or orig.status <> 'emitida' then raise exception 'Solo se puede rectificar una factura emitida.'; end if;
  insert into public.invoices (series_code, kind, client_id, order_id, corrects_invoice_id, correction_reason,
                               recipient, language, currency, operation_date)
  values ('R', 'rectificativa', orig.client_id, orig.order_id, orig.id, p_reason,
          orig.recipient, orig.language, orig.currency, orig.operation_date)
  returning * into inv;
  insert into public.invoice_lines (invoice_id, position, description, quantity, unit_total_cents, vat_rate_bp)
  select inv.id, l.position, l.description, -l.quantity, l.unit_total_cents, l.vat_rate_bp
  from public.invoice_lines l where l.invoice_id = orig.id;
  select * into inv from public.invoices where id = inv.id;
  return inv;
end $$;

revoke execute on function public.issue_invoice(uuid) from public, anon;
revoke execute on function public.cancel_invoice(uuid, text) from public, anon;
revoke execute on function public.create_corrective_invoice(uuid, text) from public, anon;
grant execute on function public.issue_invoice(uuid) to authenticated, service_role;
grant execute on function public.cancel_invoice(uuid, text) to authenticated, service_role;
grant execute on function public.create_corrective_invoice(uuid, text) to authenticated, service_role;

-- ════════════════ 20261024000600_sistema.sql ════════════════

-- WeddingWebs · 6/9 · Sistema: emails enviados, webhooks, registro de cambios y límite de peticiones.

create table public.email_log (
  id uuid primary key default gen_random_uuid(),
  to_email text not null,
  template text,
  subject text,
  provider text,
  provider_id text,
  status text not null default 'pendiente' check (status in (
    'pendiente', 'enviado', 'entregado', 'rebotado', 'fallido', 'simulado')),
  error text,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  wedding_id uuid references public.weddings(id) on delete set null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_log_created_idx on public.email_log (created_at desc);
create trigger email_log_updated_at before update on public.email_log
  for each row execute function app.set_updated_at();

-- Todo webhook entrante se guarda tal cual. (provider, event_id) único: si llega dos veces, se ignora.
create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  type text,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, event_id)
);
create trigger webhook_events_updated_at before update on public.webhook_events
  for each row execute function app.set_updated_at();

-- Quién cambió qué.
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  row_id uuid,
  action text not null check (action in ('insert', 'update', 'delete')),
  actor_user_id uuid,
  actor_staff_id uuid,
  actor_role text,
  changes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index audit_log_row_idx on public.audit_log (table_name, row_id, created_at desc);

create or replace function app.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  diff jsonb := '{}'::jsonb;
  k text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      continue when k in ('updated_at');
      if (o -> k) is distinct from (n -> k) then
        -- El config de una boda puede ser grande: se apunta el cambio, el detalle está en wedding_versions.
        diff := diff || jsonb_build_object(k, case when k in ('config', 'trial_config', 'raw', 'payload')
          then jsonb_build_object('cambiado', true)
          else jsonb_build_object('antes', o -> k, 'despues', n -> k) end);
      end if;
    end loop;
    if diff = '{}'::jsonb then return null; end if;
  elsif tg_op = 'INSERT' then
    diff := n - 'config' - 'trial_config' - 'raw' - 'payload';
  else
    diff := o - 'config' - 'trial_config' - 'raw' - 'payload';
  end if;
  insert into public.audit_log (table_name, row_id, action, actor_user_id, actor_staff_id, actor_role, changes)
  values (tg_table_name, coalesce((n ->> 'id'), (o ->> 'id'))::uuid, lower(tg_op), auth.uid(), app.staff_id(),
          coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', current_user), diff);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['staff', 'settings', 'products', 'clients', 'leads', 'weddings', 'orders', 'payments',
                           'invoices', 'couple_users']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function app.audit()',
                   t || '_audit', t);
  end loop;
end $$;

-- Límite de peticiones de los formularios públicos (por IP con huella, nunca la IP en claro).
create table public.rate_limits (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (key, window_start)
);

-- ════════════════ 20261024000700_rls.sql ════════════════

-- WeddingWebs · 7/9 · Seguridad por filas (RLS) en TODAS las tablas.
--
-- Quién ve qué:
--   · anon (cualquiera sin sesión): nada. Lo público (webs de boda, RSVP, leads) pasa por
--     nuestras funciones de servidor con la clave secreta y por las funciones api_* de 8/9.
--   · equipo (staff): el CRM, las bodas y los invitados. Ajustes, equipo y facturas: solo owner/admin.
--   · pareja (couple_users): solo su boda, sus invitados y sus respuestas.
--   · service_role (nuestras funciones de servidor): se salta la RLS, como en todo Supabase.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Defensa extra: el rol anónimo no toca ninguna tabla ni vista directamente.
revoke all on all tables in schema public from anon;

-- ── Equipo y ajustes ──────────────────────────────────────────
create policy staff_select on public.staff for select to authenticated using (app.is_staff());
create policy staff_write on public.staff for all to authenticated using (app.is_admin()) with check (app.is_admin());

create policy settings_select on public.settings for select to authenticated using (app.is_staff());
create policy settings_write on public.settings for all to authenticated using (app.is_admin()) with check (app.is_admin());

-- counters y rate_limits: sin políticas (solo funciones internas y service_role).

-- ── CRM ───────────────────────────────────────────────────────
create policy clients_select on public.clients for select to authenticated using (app.is_staff());
create policy clients_insert on public.clients for insert to authenticated with check (app.is_staff());
create policy clients_update on public.clients for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy clients_delete on public.clients for delete to authenticated using (app.is_admin());

create policy leads_select on public.leads for select to authenticated using (app.is_staff());
create policy leads_insert on public.leads for insert to authenticated with check (app.is_staff());
create policy leads_update on public.leads for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy leads_delete on public.leads for delete to authenticated using (app.is_admin());

create policy lead_attribution_select on public.lead_attribution for select to authenticated using (app.is_staff());
create policy lead_attribution_write on public.lead_attribution for all to authenticated using (app.is_admin()) with check (app.is_staff());

create policy consents_select on public.consents for select to authenticated using (app.is_staff());
create policy consents_insert on public.consents for insert to authenticated with check (app.is_staff());

create policy activities_select on public.activities for select to authenticated using (app.is_staff());
create policy activities_insert on public.activities for insert to authenticated with check (app.is_staff());
create policy activities_update on public.activities for update to authenticated
  using (app.is_admin() or (kind = 'nota' and actor_id = app.staff_id()))
  with check (app.is_admin() or (kind = 'nota' and actor_id = app.staff_id()));
create policy activities_delete on public.activities for delete to authenticated
  using (app.is_admin() or (kind = 'nota' and actor_id = app.staff_id()));

create policy tasks_all on public.tasks for all to authenticated using (app.is_staff()) with check (app.is_staff());

-- ── Productos, pedidos y pagos ────────────────────────────────
create policy products_select on public.products for select to authenticated using (app.is_staff());
create policy products_write on public.products for all to authenticated using (app.is_admin()) with check (app.is_admin());

create policy orders_select on public.orders for select to authenticated using (app.is_staff());
create policy orders_insert on public.orders for insert to authenticated with check (app.is_staff());
create policy orders_update on public.orders for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy orders_delete on public.orders for delete to authenticated using (app.is_admin());

create policy order_lines_all on public.order_lines for all to authenticated using (app.is_staff()) with check (app.is_staff());

create policy payments_select on public.payments for select to authenticated using (app.is_staff());
create policy payments_insert on public.payments for insert to authenticated with check (app.is_staff());
create policy payments_update on public.payments for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy payments_delete on public.payments for delete to authenticated using (app.is_admin());

-- ── Bodas ─────────────────────────────────────────────────────
create policy weddings_select on public.weddings for select to authenticated
  using (app.is_staff() or id in (select app.couple_wedding_ids()));
create policy weddings_insert on public.weddings for insert to authenticated with check (app.is_staff());
create policy weddings_update on public.weddings for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy weddings_delete on public.weddings for delete to authenticated using (app.is_admin());

create policy wedding_versions_select on public.wedding_versions for select to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));
create policy wedding_versions_insert on public.wedding_versions for insert to authenticated with check (app.is_staff());
create policy wedding_versions_delete on public.wedding_versions for delete to authenticated using (app.is_admin());

create policy wedding_assets_select on public.wedding_assets for select to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));
create policy wedding_assets_write on public.wedding_assets for all to authenticated using (app.is_staff()) with check (app.is_staff());

create policy couple_users_select on public.couple_users for select to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));
create policy couple_users_write on public.couple_users for all to authenticated using (app.is_staff()) with check (app.is_staff());

-- ── Invitados ─────────────────────────────────────────────────
create policy guest_groups_all on public.guest_groups for all to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()))
  with check (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));
create policy guests_all on public.guests for all to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()))
  with check (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));

create policy rsvp_responses_select on public.rsvp_responses for select to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));
create policy rsvp_responses_insert on public.rsvp_responses for insert to authenticated
  with check ((app.is_staff() or wedding_id in (select app.couple_wedding_ids())) and source = 'panel');
create policy rsvp_responses_delete on public.rsvp_responses for delete to authenticated using (app.is_admin());

-- ── Facturación: solo owner/admin. Las reglas de inmutabilidad están en los disparadores. ──
create policy invoice_series_all on public.invoice_series for all to authenticated using (app.is_admin()) with check (app.is_admin());
create policy invoices_all on public.invoices for all to authenticated using (app.is_admin()) with check (app.is_admin());
create policy invoice_lines_all on public.invoice_lines for all to authenticated using (app.is_admin()) with check (app.is_admin());
create policy invoicing_records_select on public.invoicing_records for select to authenticated using (app.is_admin());

-- ── Sistema ───────────────────────────────────────────────────
create policy email_log_select on public.email_log for select to authenticated using (app.is_staff());
create policy webhook_events_select on public.webhook_events for select to authenticated using (app.is_admin());
create policy audit_log_select on public.audit_log for select to authenticated using (app.is_admin());

-- ════════════════ 20261024000800_api.sql ════════════════

-- WeddingWebs · 8/9 · Funciones que usan la web pública (api_*) y el panel.
--
-- api_*: solo las puede llamar nuestro servidor (service_role). Nunca el navegador.
-- El resto: el panel, con la sesión del usuario; comprueban que sea del equipo.

-- ── Web pública de una boda ───────────────────────────────────

create or replace function public.api_public_wedding(p_slug text, p_preview_token text default null, p_host text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  w public.weddings;
  v public.wedding_versions;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_host is not null then
    select * into w from public.weddings where custom_domain = lower(p_host);
  end if;
  if w.id is null then
    select * into w from public.weddings where slug = lower(coalesce(p_slug, ''));
  end if;
  if w.id is null then return null; end if;

  -- Vista previa del borrador con su clave (la que comparte Luis con la pareja).
  if p_preview_token is not null then
    if length(p_preview_token) < 20 or p_preview_token is distinct from w.preview_token then return null; end if;
    return jsonb_build_object('id', w.id, 'slug', w.slug, 'status', w.status, 'template', w.template,
      'config', w.config, 'version', null, 'draft', true, 'updated_at', w.updated_at);
  end if;
  if w.status = 'retirada' then
    return jsonb_build_object('slug', w.slug, 'status', 'retirada');
  end if;
  if w.status not in ('publicada', 'archivada') or w.published_version_id is null then
    return null;
  end if;
  select * into v from public.wedding_versions where id = w.published_version_id;
  return jsonb_build_object('id', w.id, 'slug', w.slug, 'status', w.status, 'template', v.template,
    'config', v.config, 'version', v.version, 'draft', false, 'updated_at', v.created_at);
end $$;

-- ── RSVP sencillo de las plantillas ───────────────────────────

create or replace function public.api_submit_rsvp(p_slug text, p_payload jsonb, p_ip_hash text default null, p_user_agent text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.weddings;
  cfg jsonb;
  deadline date;
  today date := (now() at time zone 'Europe/Madrid')::date;
  nm text := btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g'));
  att text := coalesce(p_payload ->> 'attending', '');
  song text := nullif(btrim(coalesce(p_payload ->> 'song', '')), '');
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into w from public.weddings where slug = lower(coalesce(p_slug, ''));
  if w.id is null or w.status not in ('publicada', 'archivada') or w.published_version_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_existe');
  end if;
  select v.config into cfg from public.wedding_versions v where v.id = w.published_version_id;
  if not coalesce(cfg -> 'sections' ? 'rsvp', false) then
    return jsonb_build_object('ok', false, 'error', 'sin_rsvp');
  end if;
  begin
    deadline := nullif(cfg #>> '{rsvp,deadline}', '')::date;
  exception when others then deadline := null;
  end;
  -- Un día de margen por las zonas horarias de los invitados (la web cierra el formulario sola).
  if (deadline is not null and today > deadline + 1) or (w.wedding_date is not null and today > w.wedding_date) then
    return jsonb_build_object('ok', false, 'error', 'cerrado');
  end if;
  if length(nm) < 2 or length(nm) > 120 then return jsonb_build_object('ok', false, 'error', 'nombre'); end if;
  if att not in ('si', 'no') then return jsonb_build_object('ok', false, 'error', 'asistencia'); end if;
  if song is not null and length(song) > 300 then song := left(song, 300); end if;

  insert into public.rsvp_responses (wedding_id, name, attending, song, payload, source, ip_hash, user_agent)
  values (w.id, nm, att = 'si', song, p_payload - 'website', 'web', p_ip_hash, left(p_user_agent, 300));

  return jsonb_build_object('ok', true, 'sheet', w.rsvp_sheet_endpoint);
end $$;

-- ── Leads del escaparate ──────────────────────────────────────

create or replace function app.parse_attr(p jsonb) returns jsonb
language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'utm_source', left(p ->> 'utm_source', 200), 'utm_medium', left(p ->> 'utm_medium', 200),
    'utm_campaign', left(p ->> 'utm_campaign', 200), 'utm_term', left(p ->> 'utm_term', 200),
    'utm_content', left(p ->> 'utm_content', 200), 'gclid', left(p ->> 'gclid', 300),
    'fbclid', left(p ->> 'fbclid', 300), 'landing_page', left(p ->> 'landing_page', 500),
    'referrer', left(p ->> 'referrer', 500), 'captured_at', p ->> 'captured_at'))
$$;

create or replace function public.api_submit_lead(p jsonb, p_ip text default null, p_user_agent text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  em text := nullif(lower(btrim(coalesce(p ->> 'email', ''))), '');
  typ text := case when p ->> 'type' = 'reserva' then 'reserva' else 'prueba' end;
  wd text := coalesce(p ->> 'weddingDate', '');
  d date;
  t time;
  l public.leads;
  is_new boolean := false;
  v_attr jsonb;
  v_touch text;
  v_ip inet;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if em is null or em !~ '^\S+@\S+\.\S+$' or length(em) > 200 then
    return jsonb_build_object('ok', false, 'error', 'email');
  end if;
  begin
    if wd ~ '^\d{4}-\d{2}-\d{2}' then d := left(wd, 10)::date; end if;
    if wd ~ '\d{2}:\d{2}$' then t := right(wd, 5)::time; end if;
  exception when others then d := null; t := null;
  end;
  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;

  select * into l from public.leads
   where lower(email) = em and status not in ('ganado', 'perdido') and anonymized_at is null
   order by created_at desc limit 1;

  if l.id is null then
    insert into public.leads (names, partner_a, partner_b, email, phone, wedding_date, wedding_time, venue, city,
                              style, tier, sections, trial_config, message, source, trials, reserved_at)
    values (left(coalesce(p ->> 'name', ''), 200), left(p ->> 'nameA', 100), left(p ->> 'nameB', 100), em,
            left(nullif(btrim(p ->> 'phone'), ''), 40), d, t, left(p ->> 'venue', 300), left(p ->> 'city', 200),
            left(p ->> 'style', 60), left(p ->> 'tier', 60), p -> 'sections', p -> 'wedding',
            left(nullif(btrim(p ->> 'message'), ''), 4000), typ,
            case when typ = 'prueba' then 1 else 0 end, case when typ = 'reserva' then now() end)
    returning * into l;
    is_new := true;
  else
    update public.leads set
      names = coalesce(nullif(left(p ->> 'name', 200), ''), names),
      partner_a = coalesce(nullif(left(p ->> 'nameA', 100), ''), partner_a),
      partner_b = coalesce(nullif(left(p ->> 'nameB', 100), ''), partner_b),
      phone = coalesce(nullif(left(btrim(p ->> 'phone'), 40), ''), phone),
      wedding_date = coalesce(d, wedding_date),
      wedding_time = coalesce(t, wedding_time),
      venue = coalesce(nullif(left(p ->> 'venue', 300), ''), venue),
      city = coalesce(nullif(left(p ->> 'city', 200), ''), city),
      style = coalesce(nullif(left(p ->> 'style', 60), ''), style),
      tier = coalesce(nullif(left(p ->> 'tier', 60), ''), tier),
      sections = coalesce(p -> 'sections', sections),
      trial_config = coalesce(p -> 'wedding', trial_config),
      message = coalesce(nullif(left(btrim(p ->> 'message'), 4000), ''), message),
      trials = trials + case when typ = 'prueba' then 1 else 0 end,
      reserved_at = case when typ = 'reserva' then now() else reserved_at end
    where id = l.id
    returning * into l;
    perform app.log_activity(typ,
      case when typ = 'prueba' then 'Ha vuelto a probar su web' else 'Ha enviado una reserva' end,
      nullif(left(btrim(p ->> 'message'), 4000), ''),
      jsonb_strip_nulls(jsonb_build_object('estilo', p ->> 'style', 'tarifa', p ->> 'tier')), l.id);
  end if;

  -- Atribución: el primer toque no se sobrescribe; el último, sí.
  for v_touch, v_attr in select e.k, e.v from jsonb_each(coalesce(p -> 'attribution', '{}'::jsonb)) as e(k, v)
                          where e.k in ('first', 'last') and jsonb_typeof(e.v) = 'object' loop
    v_attr := app.parse_attr(v_attr);
    continue when v_attr = '{}'::jsonb;
    if v_touch = 'first' then
      insert into public.lead_attribution as la (lead_id, touch, utm_source, utm_medium, utm_campaign, utm_term,
                                                 utm_content, gclid, fbclid, landing_page, referrer, captured_at)
      values (l.id, 'primero', v_attr ->> 'utm_source', v_attr ->> 'utm_medium', v_attr ->> 'utm_campaign',
              v_attr ->> 'utm_term', v_attr ->> 'utm_content', v_attr ->> 'gclid', v_attr ->> 'fbclid',
              v_attr ->> 'landing_page', v_attr ->> 'referrer', coalesce((v_attr ->> 'captured_at')::timestamptz, now()))
      on conflict on constraint lead_attribution_lead_id_touch_key do nothing;
    else
      insert into public.lead_attribution as la (lead_id, touch, utm_source, utm_medium, utm_campaign, utm_term,
                                                 utm_content, gclid, fbclid, landing_page, referrer, captured_at)
      values (l.id, 'ultimo', v_attr ->> 'utm_source', v_attr ->> 'utm_medium', v_attr ->> 'utm_campaign',
              v_attr ->> 'utm_term', v_attr ->> 'utm_content', v_attr ->> 'gclid', v_attr ->> 'fbclid',
              v_attr ->> 'landing_page', v_attr ->> 'referrer', coalesce((v_attr ->> 'captured_at')::timestamptz, now()))
      on conflict on constraint lead_attribution_lead_id_touch_key do update set
        utm_source = excluded.utm_source, utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign,
        utm_term = excluded.utm_term, utm_content = excluded.utm_content, gclid = excluded.gclid,
        fbclid = excluded.fbclid, landing_page = excluded.landing_page, referrer = excluded.referrer,
        captured_at = excluded.captured_at;
    end if;
  end loop;

  if coalesce((p ->> 'consent')::boolean, false) and nullif(btrim(p ->> 'consentText'), '') is not null then
    insert into public.consents (lead_id, email, purpose, granted, text, source, ip, user_agent)
    values (l.id, em, 'contacto_comercial', true, left(p ->> 'consentText', 2000),
            left(coalesce(p ->> 'page', 'escaparate'), 300), v_ip, left(p_user_agent, 300));
  end if;

  return jsonb_build_object('ok', true, 'lead_id', l.id, 'is_new', is_new, 'type', typ,
    'names', l.names, 'status', l.status, 'trials', l.trials);
end $$;

-- ── Límite de peticiones ──────────────────────────────────────

create or replace function public.api_hit_rate_limit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  h integer;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  insert into public.rate_limits (key, window_start, hits) values (left(p_key, 200), ws, 1)
  on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into h;
  if random() < 0.02 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return h <= p_max;
end $$;

-- Tarifas activas para el escaparate.
create or replace function public.api_products() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', p.code, 'name', p.name, 'description', p.description, 'price_cents', p.price_cents,
    'price_is_from', p.price_is_from, 'includes', p.includes, 'kind', p.kind) order by p.sort), '[]'::jsonb)
  from public.products p where p.active and app.is_service()
$$;

revoke execute on function public.api_public_wedding(text, text, text) from public, anon, authenticated;
revoke execute on function public.api_submit_rsvp(text, jsonb, text, text) from public, anon, authenticated;
revoke execute on function public.api_submit_lead(jsonb, text, text) from public, anon, authenticated;
revoke execute on function public.api_hit_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.api_products() from public, anon, authenticated;
grant execute on function public.api_public_wedding(text, text, text) to service_role;
grant execute on function public.api_submit_rsvp(text, jsonb, text, text) to service_role;
grant execute on function public.api_submit_lead(jsonb, text, text) to service_role;
grant execute on function public.api_hit_rate_limit(text, integer, integer) to service_role;
grant execute on function public.api_products() to service_role;

-- ── Panel ─────────────────────────────────────────────────────

create or replace function app.require_staff() returns void
language plpgsql stable as $$
begin
  if not (app.is_staff() or app.is_service()) then
    raise exception 'No tienes acceso al panel.' using errcode = '42501';
  end if;
end $$;

-- Publica el borrador actual como una versión nueva (queda el historial para volver atrás).
create or replace function public.publish_wedding(p_wedding_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.weddings;
  n integer;
  v public.wedding_versions;
begin
  perform app.require_staff();
  select * into w from public.weddings where id = p_wedding_id for update;
  if w.id is null then raise exception 'Boda no encontrada.'; end if;
  if jsonb_array_length(coalesce(w.config #> '{event,couple}', '[]'::jsonb)) <> 2 then
    raise exception 'Faltan los nombres de la pareja.';
  end if;
  if w.wedding_date is null then raise exception 'Falta la fecha de la boda (con su hora y zona).'; end if;
  select coalesce(max(version), 0) + 1 into n from public.wedding_versions where wedding_id = w.id;
  insert into public.wedding_versions (wedding_id, version, template, config, note, published_by)
  values (w.id, n, w.template, w.config, p_note, app.staff_id())
  returning * into v;
  update public.weddings set published_version_id = v.id, published_at = now(),
         status = case when status in ('publicada', 'archivada') then status else 'publicada' end
   where id = w.id;
  return jsonb_build_object('version', v.version, 'version_id', v.id, 'published_at', now());
end $$;

-- Quita la web de internet: vuelve a borrador (se puede volver a publicar) o queda retirada.
create or replace function public.unpublish_wedding(p_wedding_id uuid, p_status text default 'borrador') returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_staff();
  if p_status not in ('borrador', 'vista_previa', 'retirada') then raise exception 'Estado no válido.'; end if;
  update public.weddings set status = p_status where id = p_wedding_id;
  if not found then raise exception 'Boda no encontrada.'; end if;
end $$;

-- Copia una versión publicada al borrador (no publica: hay que pulsar Publicar).
create or replace function public.restore_wedding_version(p_version_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.wedding_versions;
begin
  perform app.require_staff();
  select * into v from public.wedding_versions where id = p_version_id;
  if v.id is null then raise exception 'Versión no encontrada.'; end if;
  update public.weddings set config = v.config, template = v.template where id = v.wedding_id;
  perform app.log_activity('boda', 'Borrador restaurado a la versión ' || v.version, null, '{}'::jsonb,
    null, null, v.wedding_id);
end $$;

-- Lead ganado -> cliente, sin volver a teclear nada.
create or replace function public.convert_lead_to_client(p_lead_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  cid uuid;
begin
  perform app.require_staff();
  select * into l from public.leads where id = p_lead_id for update;
  if l.id is null then raise exception 'Lead no encontrado.'; end if;
  cid := l.client_id;
  if cid is null then
    insert into public.clients (display_name, email, phone)
    values (coalesce(nullif(l.names, ''), l.email, l.phone), l.email, l.phone)
    returning id into cid;
    perform app.log_activity('sistema', 'Convertido en cliente', null, '{}'::jsonb, l.id, cid);
  end if;
  update public.leads set client_id = cid, status = 'ganado' where id = l.id;
  update public.weddings set client_id = cid where lead_id = l.id and client_id is null;
  return cid;
end $$;

-- Una dirección libre para una boda nueva: "lucia-y-martin", "lucia-y-martin-2"...
create or replace function public.suggest_slug(p_text text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  base text := left(app.slugify(p_text), 50);
  s text;
  i integer := 1;
begin
  perform app.require_staff();
  if length(base) < 3 then base := 'boda-' || to_char(now(), 'YYMMDD'); end if;
  s := base;
  while exists (select 1 from public.weddings where slug = s) or s in ('admin', 'panel', 'api', 'studio', 'b') loop
    i := i + 1;
    s := base || '-' || i;
  end loop;
  return s;
end $$;

-- Buscador global del panel (nombre, email, teléfono, dirección de la web, NIF).
create or replace function public.global_search(p_q text) returns table (kind text, id uuid, title text, subtitle text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  q text := app.normalize(p_q);
  like_q text := '%' || replace(replace(app.normalize(p_q), '%', ''), '_', '') || '%';
begin
  perform app.require_staff();
  if length(q) < 2 then return; end if;
  return query
  (select 'lead'::text, l.id, coalesce(nullif(l.names, ''), l.email, l.phone),
          concat_ws(' · ', app.status_label(l.status), l.email, l.phone, to_char(l.wedding_date, 'DD/MM/YYYY'))
     from public.leads l
    where app.normalize(concat_ws(' ', l.names, l.email, l.phone, l.venue, l.city)) like like_q
    order by l.created_at desc limit 8)
  union all
  (select 'cliente'::text, c.id, c.display_name, concat_ws(' · ', c.email, c.phone, c.tax_id)
     from public.clients c
    where app.normalize(concat_ws(' ', c.display_name, c.email, c.phone, c.tax_id, c.billing_name)) like like_q
    order by c.created_at desc limit 8)
  union all
  (select 'boda'::text, w.id, coalesce(w.config #>> '{event,couple,0}', '') || ' y ' || coalesce(w.config #>> '{event,couple,1}', ''),
          concat_ws(' · ', '/b/' || w.slug, app.status_label(w.status), to_char(w.wedding_date, 'DD/MM/YYYY'))
     from public.weddings w
    where app.normalize(concat_ws(' ', w.slug, w.config #>> '{event,couple,0}', w.config #>> '{event,couple,1}',
                                  w.config #>> '{venue,name}', w.custom_domain)) like like_q
    order by w.wedding_date nulls last limit 8);
end $$;

-- Importador único de la hoja "Contactos" de Google (CSV). Si el email ya existe, no lo duplica.
create or replace function public.import_leads(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  em text;
  st text;
  wd text;
  d date;
  t time;
  created timestamptz;
  imported integer := 0;
  repeated integer := 0;
  bad jsonb := '[]'::jsonb;
  i integer := 0;
begin
  perform app.require_staff();
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    i := i + 1;
    em := nullif(lower(btrim(coalesce(r ->> 'email', ''))), '');
    if em is null or em !~ '^\S+@\S+\.\S+$' then
      bad := bad || jsonb_build_object('fila', i, 'motivo', 'email no válido');
      continue;
    end if;
    if exists (select 1 from public.leads where lower(email) = em) then
      repeated := repeated + 1;
      continue;
    end if;
    st := case app.normalize(r ->> 'estado')
      when 'contactado' then 'contactado' when 'propuesta' then 'propuesta'
      when 'esperando pago' then 'esperando_pago' when 'pagado' then 'ganado' when 'ganado' then 'ganado'
      when 'cliente' then 'ganado' when 'perdido' then 'perdido' when 'descartado' then 'perdido'
      else 'nuevo' end;
    wd := coalesce(r ->> 'fecha_boda', '');
    d := null; t := null; created := null;
    begin
      if wd ~ '^\d{4}-\d{2}-\d{2}' then d := left(wd, 10)::date;
      elsif wd ~ '^\d{1,2}/\d{1,2}/\d{4}' then d := to_date(substring(wd from '^\d{1,2}/\d{1,2}/\d{4}'), 'DD/MM/YYYY');
      end if;
      if wd ~ '\d{1,2}:\d{2}(:\d{2})?$' then t := substring(wd from '\d{1,2}:\d{2}(?::\d{2})?$')::time; end if;
    exception when others then d := null; t := null;
    end;
    begin
      created := coalesce(nullif(r ->> 'fecha', ''), now()::text)::timestamptz;
    exception when others then
      begin created := to_timestamp(r ->> 'fecha', 'DD/MM/YYYY HH24:MI:SS');
      exception when others then created := now(); end;
    end;
    insert into public.leads (names, email, phone, wedding_date, wedding_time, venue, style, tier, message,
                              trial_config, source, status, lost_reason, trials, reserved_at, created_at, status_changed_at)
    values (left(coalesce(r ->> 'nombres', ''), 200), em, nullif(left(btrim(r ->> 'telefono'), 40), ''), d, t,
            nullif(left(r ->> 'lugar', 300), ''), nullif(left(r ->> 'estilo', 60), ''), nullif(left(r ->> 'tarifa', 60), ''),
            nullif(left(r ->> 'mensaje', 4000), ''),
            case when coalesce(r ->> 'config', '') like '{%' then (r ->> 'config')::jsonb end,
            'importado', st, case when st = 'perdido' then 'Importado como perdido' end,
            case when r ->> 'tipo' = 'prueba' then 1 else 0 end,
            case when r ->> 'tipo' = 'reserva' then created end, created, created);
    imported := imported + 1;
  end loop;
  return jsonb_build_object('importados', imported, 'repetidos', repeated, 'errores', bad);
end $$;

-- Lo importante del día para la pantalla de inicio (en una sola llamada).
create or replace function public.dashboard_summary() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
begin
  perform app.require_staff();
  return jsonb_build_object(
    'leads_nuevos', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
        select l.id, l.names, l.email, l.phone, l.source, l.style, l.tier, l.wedding_date, l.created_at, l.trials
          from public.leads l where l.status = 'nuevo' order by l.created_at desc limit 20) x),
    'leads_nuevos_total', (select count(*) from public.leads where status = 'nuevo'),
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

do $$
declare f text;
begin
  foreach f in array array[
    'public.publish_wedding(uuid, text)', 'public.unpublish_wedding(uuid, text)',
    'public.restore_wedding_version(uuid)', 'public.convert_lead_to_client(uuid)', 'public.suggest_slug(text)',
    'public.global_search(text)', 'public.import_leads(jsonb)', 'public.dashboard_summary()']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- ════════════════ 20261024000900_almacenamiento.sql ════════════════

-- WeddingWebs · 9/9 · Fotos de las parejas en Supabase Storage.
--
-- Cubo "wedding-assets" de lectura pública con rutas imposibles de adivinar
-- (weddings/<id de la boda>/<uuid>.jpg): la foto es tan privada como la propia web de la boda,
-- que también es pública para quien tenga el enlace. Así las webs cargan rápido y se pueden
-- cachear, sin URLs firmadas que caducan. Solo el equipo puede subir, cambiar o borrar.
-- Nunca se guardan aquí fotos de invitados (regla de negocio 1).

do $$
begin
  if not exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    raise notice 'Sin esquema storage (base local sin Supabase Storage): se omite.';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('wedding-assets', 'wedding-assets', true, 26214400, array['image/jpeg', 'image/webp', 'image/png'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
                                 allowed_mime_types = excluded.allowed_mime_types;

  execute $p$drop policy if exists wedding_assets_staff_select on storage.objects$p$;
  execute $p$drop policy if exists wedding_assets_staff_insert on storage.objects$p$;
  execute $p$drop policy if exists wedding_assets_staff_update on storage.objects$p$;
  execute $p$drop policy if exists wedding_assets_staff_delete on storage.objects$p$;
  execute $p$create policy wedding_assets_staff_select on storage.objects for select to authenticated
            using (bucket_id = 'wedding-assets' and app.is_staff())$p$;
  execute $p$create policy wedding_assets_staff_insert on storage.objects for insert to authenticated
            with check (bucket_id = 'wedding-assets' and app.is_staff())$p$;
  execute $p$create policy wedding_assets_staff_update on storage.objects for update to authenticated
            using (bucket_id = 'wedding-assets' and app.is_staff())
            with check (bucket_id = 'wedding-assets' and app.is_staff())$p$;
  execute $p$create policy wedding_assets_staff_delete on storage.objects for delete to authenticated
            using (bucket_id = 'wedding-assets' and app.is_staff())$p$;
end $$;

-- ════════════════ 20261025000100_pareja.sql ════════════════

-- WeddingWebs · 10 · Fase 3: panel de la pareja y RSVP ampliado.
--
-- · La pareja entra por enlace mágico y ve SU boda. Puede cambiar datos prácticos (horario,
--   dirección, fecha límite, IBAN, secciones, preguntas del RSVP), nunca el diseño ni los textos.
--   Lo que cambia se publica solo, sin arrastrar los cambios a medias que tenga Luis en el borrador.
-- · RSVP ampliado (módulo opcional por plan): grupos con enlace personal, acompañantes, niños,
--   alergias, autobús y mensaje. Sin el módulo, cada plantilla sigue con su RSVP sencillo.

-- ── Qué incluye cada boda ─────────────────────────────────────

alter table public.weddings add column features jsonb not null default '{}'::jsonb
  check (jsonb_typeof(features) = 'object');
comment on column public.weddings.features is 'Excepciones de esta boda sobre lo que incluye su plan, p. ej. {"rsvp_ampliado": true} para regalarlo.';

-- Las dos opciones pendientes de decidir (139 € o 249 €) incluyen el plan de 249 €: ese ya lo trae.
-- El de 139 € se activa con una casilla en Panel › Ajustes › Tarifas.
update public.products set features = features || '{"rsvp_ampliado": true}'::jsonb where code = 'a-medida';

-- Funciones del plan de la boda (pedidos no cancelados) + excepciones de la boda.
create or replace function app.wedding_features(p_wedding_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with plan as (
    select f.key, bool_or(f.value = 'true'::jsonb) as enabled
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

-- ── Pareja ────────────────────────────────────────────────────

alter table public.couple_users
  add column digest text not null default 'semanal' check (digest in ('nunca', 'diario', 'semanal')),
  add column last_digest_at timestamptz,
  add column last_link_at timestamptz;
comment on column public.couple_users.digest is 'Resumen de respuestas por email: nunca, diario o semanal (los lunes).';

alter table public.guest_groups
  add column email text,
  add column phone text,
  add constraint guest_groups_token_format check (token ~ '^[A-Za-z0-9_-]{24,}$');

create or replace function app.can_manage_wedding(p_wedding_id uuid) returns boolean
language sql stable as $$
  select app.is_staff() or p_wedding_id in (select app.couple_wedding_ids())
$$;

-- La pareja ya no lee la tabla de bodas directamente (tiene notas internas de Luis):
-- usa pareja_resumen(), que devuelve solo lo suyo.
drop policy weddings_select on public.weddings;
create policy weddings_select on public.weddings for select to authenticated using (app.is_staff());

-- Puede borrar las respuestas que apuntó ella a mano (las de la web, no).
create policy rsvp_responses_couple_delete on public.rsvp_responses for delete to authenticated
  using (source = 'panel' and wedding_id in (select app.couple_wedding_ids()));

-- ── Totales de respuestas ─────────────────────────────────────

create or replace function app.rsvp_stats(p_wedding_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with g as (
    select gg.id, greatest(gg.seats, (select count(*) from public.guests x where x.group_id = gg.id)) as people
    from public.guest_groups gg where gg.wedding_id = p_wedding_id
  ),
  r as (select * from public.rsvp_current where wedding_id = p_wedding_id),
  ppl as (
    select r.id,
           case when not r.attending then 0 else coalesce(r.adults, case when r.children is null then 1 else 0 end) end as adults,
           case when not r.attending then 0 else coalesce(r.children, 0) end as children
    from r
  ),
  diet as (
    select count(*) as n from r
    cross join lateral (
      select 1 where r.attending and coalesce(btrim(r.dietary), '') <> ''
      union all
      select 1 from jsonb_array_elements(r.companions) c
      where r.attending and coalesce((c ->> 'attending')::boolean, false) and coalesce(btrim(c ->> 'dietary'), '') <> ''
    ) d
  )
  select jsonb_build_object(
    'grupos', (select count(*) from g),
    'invitados', coalesce((select sum(people) from g), 0),
    'respondidos', (select count(*) from r where r.group_id is not null),
    'grupos_si', (select count(*) from r where r.group_id is not null and r.attending),
    'grupos_no', (select count(*) from r where r.group_id is not null and not r.attending),
    'pendientes', (select count(*) from g where g.id not in (select r.group_id from r where r.group_id is not null)),
    'si', (select count(*) from r where r.attending),
    'no', (select count(*) from r where not r.attending),
    'adultos', coalesce((select sum(adults) from ppl), 0),
    'ninos', coalesce((select sum(children) from ppl), 0),
    'personas', coalesce((select sum(adults + children) from ppl), 0),
    'alergias', (select n from diet),
    'autobus', coalesce((select sum(p.adults + p.children) from ppl p join r on r.id = p.id where r.bus), 0),
    'sin_grupo', (select count(*) from r where r.group_id is null),
    'ultimas_24h', (select count(*) from public.rsvp_responses x where x.wedding_id = p_wedding_id and x.created_at > now() - interval '24 hours')
  )
$$;

-- ── Resumen para el panel de la pareja ────────────────────────

create or replace function public.pareja_resumen(p_wedding_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  wid uuid := p_wedding_id;
  w public.weddings;
  me public.couple_users;
begin
  if wid is null then
    select c.wedding_id into wid from public.couple_users c join public.weddings x on x.id = c.wedding_id
     where c.user_id = auth.uid() order by x.wedding_date nulls last limit 1;
  end if;
  if wid is null or not app.can_manage_wedding(wid) then
    raise exception 'No tienes acceso a esta boda.' using errcode = '42501';
  end if;
  select * into w from public.weddings where id = wid;
  select * into me from public.couple_users where wedding_id = wid and user_id = auth.uid();
  return jsonb_build_object(
    'wedding', jsonb_build_object(
      'id', w.id, 'slug', w.slug, 'status', w.status, 'template', w.template, 'theme', w.config ->> 'theme',
      'wedding_date', w.wedding_date, 'date', w.config #>> '{event,date}', 'couple', w.config #> '{event,couple}',
      'published_at', w.published_at, 'retire_at', w.retire_at, 'guest_data_delete_at', w.guest_data_delete_at,
      'custom_domain', w.custom_domain, 'updated_at', w.updated_at),
    'practico', jsonb_strip_nulls(jsonb_build_object(
      'schedule', coalesce(w.config -> 'schedule', '[]'::jsonb),
      'venue', w.config -> 'venue',
      'rsvp', jsonb_build_object('deadline', w.config #> '{rsvp,deadline}', 'bus', coalesce(w.config #> '{rsvp,bus}', 'false'),
                                 'dietary', coalesce(w.config #> '{rsvp,dietary}', 'true')),
      'gifts', w.config -> 'gifts',
      'sections', w.config -> 'sections')),
    'features', app.wedding_features(w.id),
    'stats', app.rsvp_stats(w.id),
    'me', case when me.id is null then null else jsonb_build_object('email', me.email, 'name', me.name, 'digest', me.digest) end,
    'staff', app.is_staff(),
    'contacto', jsonb_strip_nulls(jsonb_build_object('email', nullif(app.setting('vendedor') ->> 'email', ''),
                                                     'telefono', nullif(app.setting('vendedor') ->> 'telefono', ''))),
    'weddings', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'couple', x.config #> '{event,couple}', 'wedding_date', x.wedding_date)
                                           order by x.wedding_date), '[]'::jsonb)
                   from public.weddings x where x.id in (select app.couple_wedding_ids()))
  );
end $$;

-- ── La pareja cambia datos prácticos ──────────────────────────

create or replace function app.iban_ok(p text) returns boolean
language plpgsql immutable as $$
declare
  s text := upper(regexp_replace(coalesce(p, ''), '\s', '', 'g'));
  moved text;
  rest bigint := 0;
  ch text;
begin
  if s !~ '^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$' or (s like 'ES%' and length(s) <> 24) then return false; end if;
  moved := substr(s, 5) || substr(s, 1, 4);
  foreach ch in array regexp_split_to_array(moved, '') loop
    if ch ~ '[A-Z]' then
      rest := (rest * 100 + (ascii(ch) - 55)) % 97;
    else
      rest := (rest * 10 + ch::int) % 97;
    end if;
  end loop;
  return rest = 1;
end $$;

-- Solo estas claves; el resto del config (diseño, textos, fotos) no lo toca la pareja.
create or replace function app.couple_patch(p_config jsonb, p jsonb) returns jsonb
language plpgsql immutable as $$
declare
  c jsonb := p_config;
begin
  if p ? 'schedule' then c := jsonb_set(c, '{schedule}', p -> 'schedule'); end if;
  if p ? 'sections' then c := jsonb_set(c, '{sections}', p -> 'sections'); end if;
  if p ? 'venue' then
    c := jsonb_set(c, '{venue}', coalesce(c -> 'venue', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'address', p #> '{venue,address}', 'mapsUrl', p #> '{venue,mapsUrl}')));
  end if;
  if p ? 'gifts' then
    c := jsonb_set(c, '{gifts}', coalesce(c -> 'gifts', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'holder', p #> '{gifts,holder}', 'iban', p #> '{gifts,iban}')));
  end if;
  if p ? 'rsvp' then
    c := jsonb_set(c, '{rsvp}', coalesce(c -> 'rsvp', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'deadline', p #> '{rsvp,deadline}', 'bus', p #> '{rsvp,bus}', 'dietary', p #> '{rsvp,dietary}')));
  end if;
  return c;
end $$;

create or replace function public.pareja_guardar(p_wedding_id uuid, p_patch jsonb, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.weddings;
  v public.wedding_versions;
  item jsonb;
  s text;
  changed text[] := '{}';
  fixed text[] := array['hero', 'card', 'details', 'closing'];
  allowed text[] := array['hero', 'card', 'details', 'travel', 'story', 'liturgy', 'gallery', 'schedule', 'dresscode', 'gifts', 'closing', 'rsvp'];
  dl date;
  n integer;
  new_published jsonb;
  label text;
begin
  if not app.can_manage_wedding(p_wedding_id) then
    raise exception 'No tienes acceso a esta boda.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'Datos no válidos.'; end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k where k not in ('schedule', 'venue', 'gifts', 'rsvp', 'sections')) then
    raise exception 'Solo se pueden cambiar el horario, la dirección, el regalo, la confirmación y las secciones.';
  end if;
  select * into w from public.weddings where id = p_wedding_id for update;
  if p_expected_updated_at is not null and w.updated_at is distinct from p_expected_updated_at then
    raise exception 'Alguien ha cambiado esta boda mientras la editabas. Recarga la página y vuelve a hacer el cambio.'
      using hint = 'conflicto';
  end if;

  -- Horario
  if p_patch ? 'schedule' then
    if jsonb_typeof(p_patch -> 'schedule') <> 'array' or jsonb_array_length(p_patch -> 'schedule') > 20 then
      raise exception 'El horario tiene que ser una lista de como mucho 20 momentos.';
    end if;
    for item in select * from jsonb_array_elements(p_patch -> 'schedule') loop
      if coalesce(item ->> 'time', '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'Revisa las horas del horario (formato 18:30).'; end if;
      if length(btrim(coalesce(item ->> 'label', ''))) not between 1 and 80 then raise exception 'Cada momento del horario necesita un nombre (como mucho 80 letras).'; end if;
      if length(coalesce(item ->> 'place', '')) > 120 then raise exception 'El lugar de un momento es demasiado largo.'; end if;
      if exists (select 1 from jsonb_object_keys(item) k where k not in ('time', 'label', 'place', 'tone')) then raise exception 'Datos del horario no válidos.'; end if;
    end loop;
    changed := array_append(changed, 'horario');
  end if;
  -- Dirección
  if p_patch ? 'venue' then
    if length(coalesce(p_patch #>> '{venue,address}', '')) > 300 then raise exception 'La dirección es demasiado larga.'; end if;
    if coalesce(p_patch #>> '{venue,mapsUrl}', 'https://') !~ '^https://' then raise exception 'El enlace del mapa tiene que empezar por https://'; end if;
    changed := array_append(changed, 'dirección');
  end if;
  -- Regalo
  if p_patch ? 'gifts' then
    if coalesce(p_patch #>> '{gifts,iban}', '') <> '' and not app.iban_ok(p_patch #>> '{gifts,iban}') then
      raise exception 'El IBAN no es válido. Revisa los números.';
    end if;
    if length(coalesce(p_patch #>> '{gifts,holder}', '')) > 120 then raise exception 'El nombre del titular es demasiado largo.'; end if;
    changed := array_append(changed, 'regalo');
  end if;
  -- Confirmación
  if p_patch ? 'rsvp' then
    if coalesce(p_patch #>> '{rsvp,deadline}', '') <> '' then
      begin dl := (p_patch #>> '{rsvp,deadline}')::date;
      exception when others then raise exception 'La fecha límite no es una fecha válida.';
      end;
      if w.wedding_date is not null and dl > w.wedding_date then raise exception 'La fecha límite no puede ser después de la boda.'; end if;
    end if;
    if p_patch #> '{rsvp,bus}' is not null and jsonb_typeof(p_patch #> '{rsvp,bus}') <> 'boolean' then raise exception 'Datos no válidos.'; end if;
    if p_patch #> '{rsvp,dietary}' is not null and jsonb_typeof(p_patch #> '{rsvp,dietary}') <> 'boolean' then raise exception 'Datos no válidos.'; end if;
    changed := array_append(changed, 'confirmación');
  end if;
  -- Secciones: solo se encienden o apagan; las fijas no se quitan.
  if p_patch ? 'sections' then
    if jsonb_typeof(p_patch -> 'sections') <> 'array' then raise exception 'Datos no válidos.'; end if;
    for s in select jsonb_array_elements_text(p_patch -> 'sections') loop
      if not s = any (allowed) then raise exception 'Sección desconocida: %', s; end if;
    end loop;
    for s in select jsonb_array_elements_text(w.config -> 'sections') loop
      if s = any (fixed) and not (p_patch -> 'sections') ? s then raise exception 'La sección % no se puede quitar.', s; end if;
    end loop;
    if (select count(*) from jsonb_array_elements_text(p_patch -> 'sections')) <> (select count(distinct x) from jsonb_array_elements_text(p_patch -> 'sections') x) then
      raise exception 'Hay secciones repetidas.';
    end if;
    changed := array_append(changed, 'secciones');
  end if;

  update public.weddings set config = app.couple_patch(config, p_patch) where id = w.id returning * into w;

  -- Si ya está publicada, se publica el cambio sobre la versión publicada (no sobre el borrador de Luis).
  if w.published_version_id is not null and w.status in ('publicada', 'archivada') then
    select * into v from public.wedding_versions where id = w.published_version_id;
    new_published := app.couple_patch(v.config, p_patch);
    if new_published is distinct from v.config then
      select coalesce(max(version), 0) + 1 into n from public.wedding_versions where wedding_id = w.id;
      insert into public.wedding_versions (wedding_id, version, template, config, note, published_by)
      values (w.id, n, v.template, new_published, 'Cambiado por la pareja: ' || array_to_string(changed, ', '), app.staff_id())
      returning * into v;
      update public.weddings set published_version_id = v.id, published_at = now() where id = w.id returning * into w;
    end if;
  end if;

  label := case when app.is_staff() then 'Datos prácticos cambiados desde el panel de la pareja: ' else 'La pareja ha cambiado: ' end;
  perform app.log_activity('boda', label || array_to_string(changed, ', '), null, '{}'::jsonb, null, w.client_id, w.id);
  return jsonb_build_object('ok', true, 'updated_at', w.updated_at, 'published', v.id is not null, 'version', v.version);
end $$;

create or replace function public.pareja_avisos(p_digest text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_digest not in ('nunca', 'diario', 'semanal') then raise exception 'Opción no válida.'; end if;
  update public.couple_users set digest = p_digest where user_id = auth.uid();
end $$;

-- ── Web pública: enlace personal de cada grupo ────────────────

drop function public.api_public_wedding(text, text, text);
create function public.api_public_wedding(p_slug text, p_preview_token text default null, p_host text default null, p_invite text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  w public.weddings;
  v public.wedding_versions;
  g public.guest_groups;
  out jsonb;
  inv jsonb := null;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_host is not null then
    select * into w from public.weddings where custom_domain = lower(p_host);
  end if;
  if w.id is null then
    select * into w from public.weddings where slug = lower(coalesce(p_slug, ''));
  end if;
  if w.id is null then return null; end if;

  if p_preview_token is not null then
    if length(p_preview_token) < 20 or p_preview_token is distinct from w.preview_token then return null; end if;
    out := jsonb_build_object('id', w.id, 'slug', w.slug, 'status', w.status, 'template', w.template,
      'config', w.config, 'version', null, 'draft', true, 'updated_at', w.updated_at);
  elsif w.status = 'retirada' then
    return jsonb_build_object('slug', w.slug, 'status', 'retirada');
  elsif w.status not in ('publicada', 'archivada') or w.published_version_id is null then
    return null;
  else
    select * into v from public.wedding_versions where id = w.published_version_id;
    out := jsonb_build_object('id', w.id, 'slug', w.slug, 'status', w.status, 'template', v.template,
      'config', v.config, 'version', v.version, 'draft', false, 'updated_at', v.created_at);
  end if;

  if p_invite is not null and length(p_invite) >= 24 then
    select * into g from public.guest_groups where token = p_invite and wedding_id = w.id and token_revoked_at is null;
    if g.id is not null then
      inv := jsonb_build_object(
        'token', g.token, 'name', g.name, 'seats', g.seats, 'children_seats', g.children_seats,
        'guests', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', btrim(x.first_name || ' ' || coalesce(x.last_name, '')), 'child', x.is_child)
                                              order by x.is_child, x.created_at), '[]'::jsonb)
                   from public.guests x where x.group_id = g.id),
        'answer', (select jsonb_build_object('attending', r.attending, 'adults', r.adults, 'children', r.children,
                                             'guests', r.companions, 'dietary', r.dietary, 'bus', r.bus, 'song', r.song,
                                             'message', r.message, 'at', r.created_at)
                   from public.rsvp_responses r where r.group_id = g.id order by r.created_at desc limit 1));
    end if;
  end if;
  return out || jsonb_build_object('features', app.wedding_features(w.id), 'invite', inv,
                                   'invite_invalid', p_invite is not null and inv is null);
end $$;
revoke execute on function public.api_public_wedding(text, text, text, text) from public, anon, authenticated;
grant execute on function public.api_public_wedding(text, text, text, text) to service_role;

-- ── RSVP sencillo y ampliado ──────────────────────────────────

create or replace function public.api_submit_rsvp(p_slug text, p_payload jsonb, p_ip_hash text default null, p_user_agent text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.weddings;
  cfg jsonb;
  deadline date;
  today date := (now() at time zone 'Europe/Madrid')::date;
  nm text := btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g'));
  att text := coalesce(p_payload ->> 'attending', '');
  song text := nullif(left(btrim(coalesce(p_payload ->> 'song', '')), 300), '');
  ext boolean;
  grp public.guest_groups;
  n_adults integer;
  n_children integer;
  comp jsonb := '[]'::jsonb;
  gx record;
  sent jsonb;
  diet text := nullif(left(btrim(coalesce(p_payload ->> 'dietary', '')), 500), '');
  msg text := nullif(left(btrim(coalesce(p_payload ->> 'message', '')), 1000), '');
  bus boolean := null;
  safe_int integer;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into w from public.weddings where slug = lower(coalesce(p_slug, ''));
  if w.id is null or w.status not in ('publicada', 'archivada') or w.published_version_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_existe');
  end if;
  select v.config into cfg from public.wedding_versions v where v.id = w.published_version_id;
  if not coalesce(cfg -> 'sections' ? 'rsvp', false) then
    return jsonb_build_object('ok', false, 'error', 'sin_rsvp');
  end if;
  begin
    deadline := nullif(cfg #>> '{rsvp,deadline}', '')::date;
  exception when others then deadline := null;
  end;
  -- Un día de margen por las zonas horarias de los invitados (la web cierra el formulario sola).
  if (deadline is not null and today > deadline + 1) or (w.wedding_date is not null and today > w.wedding_date) then
    return jsonb_build_object('ok', false, 'error', 'cerrado');
  end if;
  if att not in ('si', 'no') then return jsonb_build_object('ok', false, 'error', 'asistencia'); end if;
  ext := coalesce((app.wedding_features(w.id) ->> 'rsvp_ampliado')::boolean, false);

  if not ext then
    -- RSVP sencillo de siempre: nombre, asistencia y canción.
    if length(nm) < 2 or length(nm) > 120 then return jsonb_build_object('ok', false, 'error', 'nombre'); end if;
    insert into public.rsvp_responses (wedding_id, name, attending, song, payload, source, ip_hash, user_agent)
    values (w.id, nm, att = 'si', song, jsonb_strip_nulls(jsonb_build_object('sentAt', left(p_payload ->> 'sentAt', 40))), 'web', p_ip_hash, left(p_user_agent, 300));
    return jsonb_build_object('ok', true, 'sheet', w.rsvp_sheet_endpoint);
  end if;

  if coalesce((cfg #>> '{rsvp,bus}')::boolean, false) then
    bus := case p_payload ->> 'bus' when 'si' then true when 'no' then false end;
  end if;
  if not coalesce((cfg #>> '{rsvp,dietary}')::boolean, true) then diet := null; end if;

  if coalesce(p_payload ->> 'invite', '') <> '' then
    select * into grp from public.guest_groups
     where token = p_payload ->> 'invite' and wedding_id = w.id and token_revoked_at is null;
    if grp.id is null then return jsonb_build_object('ok', false, 'error', 'invitacion'); end if;
    nm := grp.name;
    if exists (select 1 from public.guests where group_id = grp.id) then
      -- Uno a uno: quién viene y sus alergias. Los nombres salen de la lista, no del formulario.
      n_adults := 0; n_children := 0;
      for gx in select * from public.guests where group_id = grp.id order by is_child, created_at loop
        select e into sent from jsonb_array_elements(coalesce(p_payload -> 'guests', '[]'::jsonb)) e where e ->> 'id' = gx.id::text limit 1;
        comp := comp || jsonb_build_object(
          'id', gx.id, 'name', btrim(gx.first_name || ' ' || coalesce(gx.last_name, '')), 'child', gx.is_child,
          'attending', att = 'si' and coalesce((sent ->> 'attending')::boolean, false),
          'dietary', case when coalesce((cfg #>> '{rsvp,dietary}')::boolean, true)
                          then nullif(left(btrim(coalesce(sent ->> 'dietary', '')), 300), '') end);
        if att = 'si' and coalesce((sent ->> 'attending')::boolean, false) then
          if gx.is_child then n_children := n_children + 1; else n_adults := n_adults + 1; end if;
        end if;
      end loop;
    else
      begin safe_int := (p_payload ->> 'adults')::int; exception when others then safe_int := null; end;
      n_adults := coalesce(safe_int, 0);
      begin safe_int := (p_payload ->> 'children')::int; exception when others then safe_int := null; end;
      n_children := coalesce(safe_int, 0);
      if att = 'no' then n_adults := 0; n_children := 0; end if;
      if n_adults < 0 or n_children < 0 or n_adults + n_children > grp.seats then
        return jsonb_build_object('ok', false, 'error', 'plazas', 'seats', grp.seats);
      end if;
    end if;
  else
    if length(nm) < 2 or length(nm) > 120 then return jsonb_build_object('ok', false, 'error', 'nombre'); end if;
    begin safe_int := (p_payload ->> 'adults')::int; exception when others then safe_int := null; end;
    n_adults := coalesce(safe_int, 1);
    begin safe_int := (p_payload ->> 'children')::int; exception when others then safe_int := null; end;
    n_children := coalesce(safe_int, 0);
    if att = 'no' then n_adults := 0; n_children := 0; end if;
    if n_adults < 0 or n_children < 0 or n_adults > 10 or n_children > 10 then
      return jsonb_build_object('ok', false, 'error', 'plazas', 'seats', 10);
    end if;
  end if;
  if att = 'si' and n_adults + n_children = 0 then return jsonb_build_object('ok', false, 'error', 'nadie'); end if;

  insert into public.rsvp_responses (wedding_id, group_id, name, attending, adults, children, companions, dietary, bus,
                                     song, message, payload, source, ip_hash, user_agent)
  values (w.id, grp.id, nm, att = 'si', n_adults, n_children, comp, diet, bus, song, msg,
          jsonb_strip_nulls(jsonb_build_object('sentAt', left(p_payload ->> 'sentAt', 40))), 'web', p_ip_hash, left(p_user_agent, 300));
  return jsonb_build_object('ok', true, 'sheet', w.rsvp_sheet_endpoint, 'name', nm, 'adults', n_adults, 'children', n_children);
end $$;

-- ── Para las funciones del servidor ───────────────────────────

-- ¿Este email es de una pareja con una boda activa? (para el email de acceso)
create or replace function public.api_couple_access(p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select cu.id, cu.email, cu.name, cu.user_id, w.config #> '{event,couple}' as couple
    into c
    from public.couple_users cu join public.weddings w on w.id = cu.wedding_id
   where lower(cu.email) = lower(btrim(p_email)) and w.status <> 'retirada'
   order by w.wedding_date nulls last limit 1;
  if c.id is null then return null; end if;
  update public.couple_users set last_link_at = now() where lower(email) = lower(btrim(p_email));
  return jsonb_build_object('email', c.email, 'name', c.name, 'user_id', c.user_id, 'couple', c.couple);
end $$;

-- Grupos que aún no han contestado, con su email (recordatorio por email), y los datos de la boda.
create or replace function public.api_pending_groups(p_wedding_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'slug', w.slug, 'status', w.status, 'couple', w.config #> '{event,couple}', 'deadline', w.config #>> '{rsvp,deadline}',
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'email', g.email, 'token', g.token)
                                         order by g.sort, g.name), '[]'::jsonb)
               from public.guest_groups g
               where g.wedding_id = w.id and g.token_revoked_at is null
                 and not exists (select 1 from public.rsvp_responses r where r.group_id = g.id)))
  from public.weddings w
  where w.id = p_wedding_id and app.is_service()
$$;

create or replace function public.puedo_gestionar_boda(p_wedding_id uuid) returns boolean
language sql stable as $$ select app.can_manage_wedding(p_wedding_id) $$;

create or replace function public.soy_del_equipo() returns boolean
language sql stable as $$ select app.is_staff() $$;

-- Resúmenes de respuestas que tocan ahora (diario, o semanal los lunes), con lo nuevo desde el último.
create or replace function public.api_digests_due() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  monday boolean := extract(isodow from now() at time zone 'Europe/Madrid') = 1;
  out jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into out from (
    select jsonb_build_object(
      'couple_user_id', cu.id, 'email', cu.email, 'name', cu.name, 'digest', cu.digest,
      'wedding_id', w.id, 'slug', w.slug, 'couple', w.config #> '{event,couple}',
      'stats', app.rsvp_stats(w.id),
      'nuevas', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'attending', r.attending,
                     'adults', r.adults, 'children', r.children, 'at', r.created_at) order by r.created_at), '[]'::jsonb)
                 from public.rsvp_responses r
                 where r.wedding_id = w.id and r.created_at > coalesce(cu.last_digest_at, cu.created_at))) as x
    from public.couple_users cu join public.weddings w on w.id = cu.wedding_id
    where cu.digest <> 'nunca' and w.status = 'publicada'
      and (w.wedding_date is null or w.wedding_date >= (now() at time zone 'Europe/Madrid')::date - 1)
      and ((cu.digest = 'diario' and (cu.last_digest_at is null or cu.last_digest_at < now() - interval '20 hours'))
        or (cu.digest = 'semanal' and monday and (cu.last_digest_at is null or cu.last_digest_at < now() - interval '6 days')))
      and exists (select 1 from public.rsvp_responses r where r.wedding_id = w.id and r.created_at > coalesce(cu.last_digest_at, cu.created_at))
  ) t;
  return out;
end $$;

create or replace function public.api_digest_sent(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  update public.couple_users set last_digest_at = now() where id = any (p_ids);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.api_couple_access(text)', 'public.api_pending_groups(uuid)', 'public.api_digests_due()', 'public.api_digest_sent(uuid[])'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public.pareja_resumen(uuid)', 'public.pareja_guardar(uuid, jsonb, timestamptz)', 'public.pareja_avisos(text)',
                           'public.puedo_gestionar_boda(uuid)', 'public.soy_del_equipo()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- ════════════════ 20261026000100_cobros.sql ════════════════

-- WeddingWebs · Fase 4 · Cobros, facturas desde los pedidos, seguimiento sin contraseña,
-- propuestas a la pareja y peticiones de cambio.
--
-- Si ya instalaste la base de datos antes de la fase 4: pega SOLO este archivo en el editor SQL.
--
--   · Cada pedido tiene un código de seguimiento (K7M3-Q9TX). Con él, la pareja ve su pedido,
--     sus propuestas, pide cambios, aprueba y paga, sin cuenta ni contraseña.
--   · Pagos (Stripe, Bizum, transferencia…) entran por app.apply_payment: un solo sitio que marca
--     el pedido como pagado, fija la entrega en días laborables, crea la tarea y emite la factura.
--   · Devoluciones: factura rectificativa por la diferencia (también parcial).
--   · La pareja nunca lee estas tablas: todo pasa por funciones api_* que solo llama el servidor.

-- ── Tarifas: rondas de cambios y pago en el escaparate ────────

alter table public.products
  add column revision_rounds integer check (revision_rounds between 0 and 20),
  add column online_checkout boolean not null default false,
  add constraint products_checkout_price check (not (online_checkout and price_is_from));
comment on column public.products.revision_rounds is 'Rondas de cambios de diseño incluidas. Vacío = las que se acuerden (sin contador). Corregir erratas y datos siempre está incluido y no cuenta.';
comment on column public.products.online_checkout is 'Se puede pagar al momento desde el escaparate. Nunca en precios «desde».';

-- Lo que ya dicen las condiciones de contratación: ninguno en Tal cual, los acordados en Con
-- cambios y hasta 3 rondas en A medida.
update public.products set revision_rounds = 0, online_checkout = true where code = 'tal-cual';
update public.products set revision_rounds = null, online_checkout = true where code = 'con-cambios';
update public.products set revision_rounds = 3, online_checkout = false where code = 'a-medida';

-- ── Pedidos: código de seguimiento y datos del pago ───────────

alter table public.orders
  add column tracking_code text unique check (tracking_code ~ '^[2-9A-HJKMNP-Z]{8}$'),
  add column source text not null default 'panel' check (source in ('panel', 'escaparate')),
  add column checkout_session_id text,
  add column checkout_url text,
  add column checkout_expires_at timestamptz,
  add column start_now_at timestamptz,
  add column start_now_text text,
  add column approved_at timestamptz;
comment on column public.orders.tracking_code is 'Código de la página de seguimiento (/seguimiento/K7M3-Q9TX). Sin 0, O, 1, I ni L, para dictarlo sin errores.';
comment on column public.orders.start_now_at is 'Cuándo pidió la pareja que empezáramos ya (pierde el desistimiento al entregar la web; art. 103 TRLGDCU).';

-- 8 caracteres de 31 posibles: 850.000 millones de códigos. Con el límite de intentos por IP,
-- imposible de adivinar.
create or replace function app.tracking_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  b bytea;
  s text;
  v integer;
begin
  loop
    s := '';
    b := extensions.gen_random_bytes(24);
    for i in 0..23 loop
      v := get_byte(b, i);
      continue when v >= 248; -- 248 = 31 × 8: así todas las letras salen igual de a menudo
      s := s || substr(alphabet, v % 31 + 1, 1);
      exit when length(s) = 8;
    end loop;
    continue when length(s) < 8;
    exit when not exists (select 1 from public.orders where tracking_code = s);
  end loop;
  return s;
end $$;

create or replace function app.norm_code(p text) returns text
language sql immutable as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

create or replace function app.orders_tracking() returns trigger
language plpgsql as $$
begin
  if new.tracking_code is null then new.tracking_code := app.tracking_code(); end if;
  return new;
end $$;
create trigger orders_tracking before insert on public.orders
  for each row execute function app.orders_tracking();
update public.orders set tracking_code = app.tracking_code() where tracking_code is null;

-- Días laborables (lunes a viernes, sin los festivos nacionales de fecha fija).
create or replace function app.business_days_after(p_from date, p_days integer) returns date
language plpgsql immutable as $$
declare
  d date := p_from;
  n integer := 0;
begin
  while n < greatest(coalesce(p_days, 0), 0) loop
    d := d + 1;
    if extract(isodow from d) < 6
       and to_char(d, 'MM-DD') not in ('01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25') then
      n := n + 1;
    end if;
  end loop;
  return d;
end $$;

create or replace function app.eur(p_cents integer) returns text
language sql immutable as $$ select replace(app.money(p_cents), '.', ',') || ' €' $$;

-- Nombres de los estados de pedido en la línea de tiempo.
create or replace function app.status_label(p text) returns text
language sql immutable as $$
  select case p
    when 'nuevo' then 'Nuevo' when 'contactado' then 'Contactado' when 'propuesta' then 'Propuesta'
    when 'esperando_pago' then 'Esperando pago' when 'ganado' then 'Ganado' when 'perdido' then 'Perdido'
    when 'borrador' then 'Borrador' when 'vista_previa' then 'Vista previa' when 'publicada' then 'Publicada'
    when 'archivada' then 'Archivada' when 'retirada' then 'Retirada'
    when 'pendiente_pago' then 'Pendiente de pago' when 'pagado' then 'Pagado' when 'en_produccion' then 'En producción'
    when 'entregado' then 'Entregado' when 'cancelado' then 'Cancelado' when 'reembolsado' then 'Reembolsado'
    else p end
$$;

create or replace function app.orders_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform app.log_activity('estado',
      'Pedido ' || new.number || ': ' || app.status_label(old.status) || ' → ' || app.status_label(new.status),
      null, jsonb_build_object('de', old.status, 'a', new.status), new.lead_id, new.client_id, new.wedding_id, new.id);
  end if;
  return null;
end $$;
create trigger orders_activity after update of status on public.orders
  for each row execute function app.orders_activity();

-- Al enlazar un pedido con su boda, el email del cliente recibe acceso al panel de la pareja.
create or replace function app.orders_couple_access() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.clients;
begin
  if new.wedding_id is null or (tg_op = 'UPDATE' and new.wedding_id is not distinct from old.wedding_id) then return null; end if;
  select * into c from public.clients where id = new.client_id;
  if c.email ~ '^\S+@\S+\.\S+$' and c.anonymized_at is null then
    insert into public.couple_users (wedding_id, email, name)
    values (new.wedding_id, lower(c.email), c.display_name)
    on conflict (wedding_id, (lower(email))) do nothing;
  end if;
  return null;
end $$;
create trigger orders_couple_access after insert or update of wedding_id on public.orders
  for each row execute function app.orders_couple_access();

-- Publicar la web es entregar el pedido.
create or replace function app.weddings_deliver_orders() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'publicada' and old.status is distinct from 'publicada' then
    update public.orders set status = 'entregado', delivered_at = coalesce(delivered_at, now())
     where wedding_id = new.id and status in ('pagado', 'en_produccion');
    perform app.close_auto_task('publicar:' || o.id) from public.orders o where o.wedding_id = new.id;
    perform app.close_auto_task('preparar:' || o.id) from public.orders o where o.wedding_id = new.id;
  end if;
  return null;
end $$;

-- ── Tareas automáticas (una por motivo y pedido; se cierran solas) ──

alter table public.tasks add column auto_key text;
create unique index tasks_auto_key_open on public.tasks (auto_key) where status = 'pendiente';
comment on column public.tasks.auto_key is 'Tareas que crea el sistema (preparar:<pedido>, cambios:<pedido>…). Una abierta por clave; se cierran solas al hacerse.';

create or replace function app.auto_task(p_key text, p_title text, p_notes text, p_due timestamptz,
  p_lead uuid default null, p_client uuid default null, p_wedding uuid default null, p_order uuid default null)
returns void
language sql security definer set search_path = '' as $$
  insert into public.tasks (auto_key, title, notes, due_at, lead_id, client_id, wedding_id, order_id)
  values (p_key, left(p_title, 300), p_notes, p_due, p_lead, p_client, p_wedding, p_order)
  on conflict (auto_key) where status = 'pendiente'
  do update set title = excluded.title, notes = excluded.notes,
                due_at = least(public.tasks.due_at, excluded.due_at)
$$;

create or replace function app.close_auto_task(p_key text) returns void
language sql security definer set search_path = '' as $$
  update public.tasks set status = 'hecha' where auto_key = p_key and status = 'pendiente'
$$;

create trigger weddings_deliver_orders after update of status on public.weddings
  for each row execute function app.weddings_deliver_orders();

-- ── Propuestas que ve la pareja y cambios que pide ────────────

create table public.wedding_proposals (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  number integer not null check (number > 0),
  template text not null,
  config jsonb not null,
  note text,
  sent_by uuid references public.staff(id) on delete set null,
  sent_at timestamptz not null default now(),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wedding_id, number)
);
create trigger wedding_proposals_updated_at before update on public.wedding_proposals
  for each row execute function app.set_updated_at();
comment on table public.wedding_proposals is 'Foto fija del borrador que Luis manda a la pareja («Propuesta 1, 2…»). La pareja la ve en su página de seguimiento.';

create table public.change_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  wedding_id uuid references public.weddings(id) on delete set null,
  proposal_id uuid references public.wedding_proposals(id) on delete set null,
  kind text not null check (kind in ('correccion', 'cambio')),
  message text not null check (length(btrim(message)) between 1 and 4000),
  status text not null default 'pendiente' check (status in ('pendiente', 'hecho', 'descartado')),
  source text not null default 'pareja' check (source in ('pareja', 'equipo')),
  reply text,
  resolved_at timestamptz,
  resolved_by uuid references public.staff(id) on delete set null,
  resolved_in_proposal_id uuid references public.wedding_proposals(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index change_requests_order_idx on public.change_requests (order_id, created_at);
create index change_requests_open_idx on public.change_requests (created_at) where status = 'pendiente';
create trigger change_requests_updated_at before update on public.change_requests
  for each row execute function app.set_updated_at();
comment on column public.change_requests.kind is 'correccion: erratas y datos (siempre incluido). cambio: de diseño (cuenta como ronda).';

alter table public.wedding_proposals enable row level security;
alter table public.change_requests enable row level security;
revoke all on public.wedding_proposals from anon;
revoke all on public.change_requests from anon;
create policy wedding_proposals_select on public.wedding_proposals for select to authenticated using (app.is_staff());
create policy wedding_proposals_update on public.wedding_proposals for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy wedding_proposals_delete on public.wedding_proposals for delete to authenticated using (app.is_admin());
create policy change_requests_select on public.change_requests for select to authenticated using (app.is_staff());
create policy change_requests_insert on public.change_requests for insert to authenticated with check (app.is_staff());
create policy change_requests_update on public.change_requests for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy change_requests_delete on public.change_requests for delete to authenticated using (app.is_admin());

-- Consentimiento de empezar ya (pierde el desistimiento al entregar).
alter table public.consents drop constraint if exists consents_purpose_check;
alter table public.consents add constraint consents_purpose_check check (purpose in (
  'contacto_comercial', 'cookies_publicidad', 'cookies_analitica', 'tratamiento_invitados', 'inicio_inmediato'));

-- ── Facturas desde un pedido ──────────────────────────────────

-- Igual que antes, salvo una cosa: la rectificativa de una factura simplificada (R5) no necesita
-- el NIF del cliente, como la original.
create or replace function public.issue_invoice(p_invoice_id uuid) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
  seller jsonb := coalesce(app.setting('vendedor'), '{}'::jsonb);
  y integer := extract(year from now() at time zone 'Europe/Madrid')::int;
  s public.invoice_series;
  n integer;
  needs_recipient boolean;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden emitir facturas.' using errcode = '42501';
  end if;
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Factura no encontrada.'; end if;
  if inv.status <> 'borrador' then raise exception 'La factura % ya está emitida.', inv.full_number; end if;
  if coalesce(seller ->> 'nombre', '') = '' or coalesce(seller ->> 'nif', '') = '' or coalesce(seller ->> 'direccion', '') = '' then
    raise exception 'Faltan los datos fiscales de WeddingWebs (nombre, NIF y dirección). Rellénalos en Ajustes antes de facturar.'
      using hint = 'faltan_datos_vendedor';
  end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then
    raise exception 'La factura no tiene líneas.';
  end if;
  needs_recipient := inv.kind = 'ordinaria' or (inv.kind = 'rectificativa' and coalesce(
    (select o.kind from public.invoices o where o.id = inv.corrects_invoice_id), 'ordinaria') <> 'simplificada');
  if needs_recipient and (coalesce(inv.recipient ->> 'nombre', '') = '' or coalesce(inv.recipient ->> 'nif', '') = '') then
    raise exception 'Una factura completa necesita el nombre y el NIF/NIE del cliente.';
  end if;

  insert into public.invoice_series (code, year, kind) values (inv.series_code, y, inv.kind)
  on conflict (code, year) do nothing;
  select * into s from public.invoice_series where code = inv.series_code and year = y for update;
  if s.kind <> inv.kind then
    raise exception 'La serie % es de facturas de tipo %; esta factura es %.', s.code, s.kind, inv.kind;
  end if;
  n := s.next_number;
  update public.invoice_series set next_number = n + 1 where id = s.id;

  update public.invoices set
    series_id = s.id,
    number = n,
    full_number = s.code || '-' || y || '-' || lpad(n::text, 4, '0'),
    status = 'emitida',
    issued_at = now(),
    operation_date = coalesce(operation_date, (now() at time zone 'Europe/Madrid')::date),
    issuer = seller
  where id = inv.id
  returning * into inv;

  perform app.append_invoicing_record(inv, 'alta');
  return inv;
end $$;

-- Simplificada (sin datos del cliente) si no ha pedido factura a su nombre y no pasa de 400 €;
-- si no, completa (necesita nombre, NIF y dirección del cliente).
create or replace function app.order_invoice_draft(p_order_id uuid) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  c public.clients;
  inv public.invoices;
  full_data boolean;
  k text;
begin
  select * into o from public.orders where id = p_order_id;
  if o.id is null then raise exception 'Pedido no encontrado.'; end if;
  select * into inv from public.invoices
   where order_id = o.id and kind <> 'rectificativa' and status in ('borrador', 'emitida')
   order by created_at desc limit 1;
  if inv.id is not null then return inv; end if;
  if not exists (select 1 from public.order_lines where order_id = o.id) then
    raise exception 'El pedido % no tiene líneas.', o.number;
  end if;
  select * into c from public.clients where id = o.client_id;
  full_data := coalesce(c.tax_id, '') <> '' and coalesce(c.billing_address, '') <> '';
  k := case when full_data or o.total_cents > 40000 then 'ordinaria' else 'simplificada' end;
  insert into public.invoices (series_code, kind, client_id, order_id, recipient, operation_date, language)
  values (case k when 'ordinaria' then 'WW' else 'WS' end, k, o.client_id, o.id,
          case when c.id is null then '{}'::jsonb else jsonb_strip_nulls(jsonb_build_object(
            'nombre', coalesce(nullif(btrim(c.billing_name), ''), c.display_name),
            'nif', nullif(upper(c.tax_id), ''), 'direccion', nullif(c.billing_address, ''),
            'codigo_postal', nullif(c.postal_code, ''), 'ciudad', nullif(c.city, ''),
            'provincia', nullif(c.province, ''), 'pais', c.country, 'email', c.email)) end,
          coalesce((o.paid_at at time zone 'Europe/Madrid')::date, (now() at time zone 'Europe/Madrid')::date),
          case when c.language = 'en' then 'en' else 'es' end)
  returning * into inv;
  insert into public.invoice_lines (invoice_id, position, description, quantity, unit_total_cents, vat_rate_bp)
  select inv.id, l.position, l.description, l.quantity, l.unit_price_cents, l.vat_rate_bp
  from public.order_lines l where l.order_id = o.id order by l.position, l.created_at;
  select * into inv from public.invoices where id = inv.id;
  return inv;
end $$;

-- Emite sin romper lo de alrededor: si falla (faltan datos fiscales…), devuelve el motivo.
create or replace function app.try_issue(p_invoice_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
begin
  begin
    inv := public.issue_invoice(p_invoice_id);
    return jsonb_build_object('ok', true, 'id', inv.id, 'number', inv.full_number, 'kind', inv.kind, 'total_cents', inv.total_cents);
  exception when others then
    return jsonb_build_object('ok', false, 'id', p_invoice_id, 'error', sqlerrm);
  end;
end $$;

-- Panel: hacer (o rehacer el intento de) la factura de un pedido pagado.
create or replace function public.invoice_order(p_order_id uuid) returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invoices;
  o public.orders;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden facturar.' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order_id;
  if o.id is null then raise exception 'Pedido no encontrado.'; end if;
  if o.paid_cents <= 0 then raise exception 'El pedido % aún no tiene pagos.', o.number; end if;
  inv := app.order_invoice_draft(p_order_id);
  if inv.status = 'borrador' then
    -- Si el cliente ha completado sus datos desde el borrador, se actualizan antes de emitir.
    update public.invoices i set recipient = coalesce((
        select jsonb_strip_nulls(jsonb_build_object(
          'nombre', coalesce(nullif(btrim(c.billing_name), ''), c.display_name), 'nif', nullif(upper(c.tax_id), ''),
          'direccion', nullif(c.billing_address, ''), 'codigo_postal', nullif(c.postal_code, ''), 'ciudad', nullif(c.city, ''),
          'provincia', nullif(c.province, ''), 'pais', c.country, 'email', c.email))
        from public.clients c where c.id = o.client_id), i.recipient),
      kind = case when i.kind = 'simplificada' and exists (
                    select 1 from public.clients c where c.id = o.client_id
                      and coalesce(c.tax_id, '') <> '' and coalesce(c.billing_address, '') <> '')
                  then 'ordinaria' else i.kind end
     where i.id = inv.id;
    update public.invoices set series_code = case kind when 'ordinaria' then 'WW' else 'WS' end where id = inv.id;
    inv := public.issue_invoice(inv.id);
    perform app.close_auto_task('factura:' || o.id);
  end if;
  return inv;
end $$;

-- Rectificativa por un importe (devolución parcial). Sin importe, o por todo lo que queda: todas
-- las líneas en negativo.
create or replace function public.create_corrective_invoice(p_invoice_id uuid, p_reason text, p_amount_cents integer)
returns public.invoices
language plpgsql security definer set search_path = '' as $$
declare
  orig public.invoices;
  inv public.invoices;
  prev integer;
  remaining integer;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden rectificar facturas.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Indica el motivo de la rectificación.'; end if;
  select * into orig from public.invoices where id = p_invoice_id;
  if not found or orig.status <> 'emitida' or orig.kind = 'rectificativa' then
    raise exception 'Solo se puede rectificar una factura emitida.';
  end if;
  select coalesce(sum(total_cents), 0) into prev from public.invoices
   where corrects_invoice_id = orig.id and status = 'emitida';
  remaining := orig.total_cents + prev; -- las rectificativas van en negativo
  if remaining <= 0 then raise exception 'La factura % ya está rectificada por completo.', orig.full_number; end if;
  if p_amount_cents is null or (p_amount_cents >= remaining and prev = 0) then
    return public.create_corrective_invoice(orig.id, p_reason);
  end if;
  if p_amount_cents <= 0 or p_amount_cents > remaining then
    raise exception 'El importe (%) no puede ser mayor que lo que queda por rectificar de la factura % (%).',
      app.eur(p_amount_cents), orig.full_number, app.eur(remaining);
  end if;
  insert into public.invoices (series_code, kind, client_id, order_id, corrects_invoice_id, correction_reason,
                               recipient, language, currency, operation_date)
  values ('R', 'rectificativa', orig.client_id, orig.order_id, orig.id, p_reason,
          orig.recipient, orig.language, orig.currency, (now() at time zone 'Europe/Madrid')::date)
  returning * into inv;
  insert into public.invoice_lines (invoice_id, position, description, quantity, unit_total_cents, vat_rate_bp)
  select inv.id, 0, 'Devolución: ' || l.description, -1, p_amount_cents, l.vat_rate_bp
  from public.invoice_lines l where l.invoice_id = orig.id order by l.position limit 1;
  select * into inv from public.invoices where id = inv.id;
  return inv;
end $$;

-- ── Pagos y devoluciones (un solo camino para Stripe y para lo que apunta Luis) ──

create or replace function app.order_names(o public.orders) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select nullif(array_to_string(array(select jsonb_array_elements_text(w.config #> '{event,couple}')), ' y '), '')
       from public.weddings w where w.id = o.wedding_id),
    (select c.display_name from public.clients c where c.id = o.client_id),
    (select nullif(l.names, '') from public.leads l where l.id = o.lead_id),
    o.number)
$$;

create or replace function app.apply_payment(p_order_id uuid, p_provider text, p_external_id text, p_amount_cents integer,
  p_paid_at timestamptz default null, p_raw jsonb default null, p_notes text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  c public.clients;
  before_paid integer;
  now_paid integer;
  became_paid boolean := false;
  repeated boolean;
  days integer := coalesce((app.setting('plazos') ->> 'entrega_dias')::int, 3);
  today date := (now() at time zone 'Europe/Madrid')::date;
  inv public.invoices;
  issued jsonb := null;
  nm text;
  how text := case p_provider when 'stripe' then 'con tarjeta o Bizum (Stripe)' when 'bizum' then 'por Bizum'
                when 'transferencia' then 'por transferencia' when 'efectivo' then 'en efectivo' else '' end;
begin
  if p_amount_cents is null or p_amount_cents <= 0 then return jsonb_build_object('ok', false, 'error', 'importe'); end if;
  select * into o from public.orders where id = p_order_id for update;
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'pedido'); end if;
  if p_external_id is not null and exists (
       select 1 from public.payments where provider = p_provider and external_id = p_external_id) then
    return jsonb_build_object('ok', true, 'repetido', true, 'order_id', o.id);
  end if;
  nm := app.order_names(o);
  before_paid := o.paid_cents;
  repeated := o.total_cents > 0 and before_paid >= o.total_cents;

  insert into public.payments (order_id, provider, external_id, amount_cents, status, paid_at, raw, notes)
  values (o.id, p_provider, p_external_id, p_amount_cents, 'pagado', coalesce(p_paid_at, now()), p_raw, p_notes);
  select coalesce(sum(amount_cents - refunded_cents), 0) into now_paid
    from public.payments where order_id = o.id and status in ('pagado', 'reembolso_parcial');
  became_paid := now_paid >= o.total_cents and o.status in ('borrador', 'pendiente_pago');

  update public.orders set
    paid_cents = now_paid,
    status = case when became_paid then 'pagado' else status end,
    paid_at = case when became_paid then coalesce(paid_at, now()) else paid_at end,
    promised_delivery_at = case when became_paid then coalesce(promised_delivery_at, app.business_days_after(today, days))
                                else promised_delivery_at end
  where id = o.id returning * into o;

  perform app.log_activity('pago', 'Pago de ' || app.eur(p_amount_cents) || ' ' || how, p_notes,
    jsonb_build_object('proveedor', p_provider, 'referencia', p_external_id), o.lead_id, o.client_id, o.wedding_id, o.id);

  if repeated or o.status in ('cancelado', 'reembolsado') then
    perform app.auto_task('repetido:' || o.id, 'Revisa un pago de más en el pedido ' || o.number || ' (' || nm || ')',
      'Ha llegado un pago de ' || app.eur(p_amount_cents) || ' y el pedido ya estaba pagado o cancelado. Si es un error, devuélvelo.',
      now(), o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;

  if became_paid then
    update public.leads set status = 'ganado', client_id = coalesce(client_id, o.client_id)
     where id = o.lead_id and status <> 'ganado';
    perform app.auto_task('preparar:' || o.id,
      'Preparar la web de ' || nm || ' (entrega el ' || to_char(o.promised_delivery_at, 'DD/MM') || ')',
      case when o.wedding_id is null then 'Créala desde la ficha del cliente («Crear su web»): ya lleva lo que probaron en el escaparate.' end,
      (o.promised_delivery_at + time '10:00') at time zone 'Europe/Madrid', o.lead_id, o.client_id, o.wedding_id, o.id);
    inv := app.order_invoice_draft(o.id);
    if inv.status = 'borrador' then
      issued := app.try_issue(inv.id);
      if not (issued ->> 'ok')::boolean then
        perform app.auto_task('factura:' || o.id, 'Hacer la factura del pedido ' || o.number || ' (' || nm || ')',
          issued ->> 'error', now(), o.lead_id, o.client_id, o.wedding_id, o.id);
      end if;
    else
      issued := jsonb_build_object('ok', true, 'id', inv.id, 'number', inv.full_number, 'kind', inv.kind, 'total_cents', inv.total_cents);
    end if;
  end if;

  select * into c from public.clients where id = o.client_id;
  return jsonb_build_object('ok', true, 'order_id', o.id, 'number', o.number, 'tracking_code', o.tracking_code,
    'status', o.status, 'total_cents', o.total_cents, 'paid_cents', o.paid_cents, 'became_paid', became_paid,
    'repeated', repeated, 'promised_delivery_at', o.promised_delivery_at, 'names', nm, 'email', c.email,
    'client_id', o.client_id, 'wedding_id', o.wedding_id, 'invoice', issued,
    'plan', (select p.name from public.order_lines l join public.products p on p.id = l.product_id
              where l.order_id = o.id order by l.position limit 1));
end $$;

create or replace function app.apply_refund(p_payment_id uuid, p_refunded_total integer, p_reason text, p_raw jsonb default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
  o public.orders;
  c public.clients;
  delta integer;
  now_paid integer;
  orig public.invoices;
  corr public.invoices;
  issued jsonb := null;
  nm text;
begin
  select * into pay from public.payments where id = p_payment_id for update;
  if pay.id is null then return jsonb_build_object('ok', false, 'error', 'pago'); end if;
  select * into o from public.orders where id = pay.order_id for update;
  delta := least(p_refunded_total, pay.amount_cents) - pay.refunded_cents;
  if delta <= 0 then return jsonb_build_object('ok', true, 'nada', true, 'order_id', o.id); end if;
  nm := app.order_names(o);

  update public.payments set refunded_cents = refunded_cents + delta,
    status = case when refunded_cents + delta >= amount_cents then 'reembolsado' else 'reembolso_parcial' end,
    raw = coalesce(p_raw, raw)
  where id = pay.id;
  select coalesce(sum(amount_cents - refunded_cents), 0) into now_paid
    from public.payments where order_id = o.id and status in ('pagado', 'reembolso_parcial');
  update public.orders set paid_cents = now_paid,
    status = case when now_paid <= 0 and status not in ('cancelado', 'borrador') then 'reembolsado' else status end
  where id = o.id returning * into o;

  perform app.log_activity('pago', 'Devolución de ' || app.eur(delta), p_reason,
    jsonb_build_object('proveedor', pay.provider), o.lead_id, o.client_id, o.wedding_id, o.id);

  select * into orig from public.invoices
   where order_id = o.id and kind <> 'rectificativa' and status = 'emitida' order by issued_at desc limit 1;
  if orig.id is not null then
    begin
      corr := public.create_corrective_invoice(orig.id, coalesce(nullif(btrim(p_reason), ''), 'Devolución del importe'), delta);
      issued := app.try_issue(corr.id);
    exception when others then
      issued := jsonb_build_object('ok', false, 'error', sqlerrm);
    end;
    if not (issued ->> 'ok')::boolean then
      perform app.auto_task('rectificar:' || o.id, 'Hacer la factura rectificativa del pedido ' || o.number || ' (' || nm || ')',
        'Devolución de ' || app.eur(delta) || '. ' || coalesce(issued ->> 'error', ''), now(),
        o.lead_id, o.client_id, o.wedding_id, o.id);
    end if;
  elsif now_paid <= 0 then
    delete from public.invoices where order_id = o.id and status = 'borrador';
    perform app.close_auto_task('factura:' || o.id);
  end if;

  select * into c from public.clients where id = o.client_id;
  return jsonb_build_object('ok', true, 'order_id', o.id, 'number', o.number, 'delta_cents', delta,
    'paid_cents', o.paid_cents, 'status', o.status, 'names', nm, 'email', c.email, 'corrective', issued);
end $$;

-- Panel: apuntar un pago (Bizum, transferencia…) o una devolución.
create or replace function public.record_payment(p_order_id uuid, p_amount_cents integer, p_provider text,
  p_paid_at timestamptz default null, p_notes text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_staff();
  if p_provider not in ('transferencia', 'bizum', 'efectivo', 'stripe', 'otro') then raise exception 'Forma de pago no válida.'; end if;
  return app.apply_payment(p_order_id, p_provider, null, p_amount_cents, p_paid_at, null, nullif(btrim(coalesce(p_notes, '')), ''));
end $$;

create or replace function public.refund_payment(p_payment_id uuid, p_amount_cents integer, p_reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
begin
  if not app.is_admin() then raise exception 'Solo el dueño o un administrador pueden apuntar devoluciones.' using errcode = '42501'; end if;
  select * into pay from public.payments where id = p_payment_id;
  if pay.id is null then raise exception 'Pago no encontrado.'; end if;
  if pay.provider = 'stripe' and pay.external_id is not null then
    raise exception 'Los pagos con Stripe se devuelven desde Stripe (Pagos › el pago › Reembolsar). La devolución y su factura rectificativa se apuntan solas.';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > pay.amount_cents - pay.refunded_cents then
    raise exception 'El importe no es válido: se pueden devolver como mucho %.', app.eur(pay.amount_cents - pay.refunded_cents);
  end if;
  return app.apply_refund(pay.id, pay.refunded_cents + p_amount_cents, p_reason);
end $$;

-- Servidor (webhook de Stripe).
create or replace function public.api_payment_succeeded(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  oid uuid;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  begin oid := (p ->> 'order_id')::uuid; exception when others then oid := null; end;
  if oid is null then return jsonb_build_object('ok', false, 'error', 'pedido'); end if;
  return app.apply_payment(oid, coalesce(p ->> 'provider', 'stripe'), nullif(p ->> 'external_id', ''),
    (p ->> 'amount_cents')::int, coalesce((p ->> 'paid_at')::timestamptz, now()), p -> 'raw', p ->> 'notes');
end $$;

create or replace function public.api_payment_refunded(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into pay from public.payments
   where provider = coalesce(p ->> 'provider', 'stripe') and external_id = p ->> 'external_id';
  if pay.id is null then return jsonb_build_object('ok', false, 'error', 'pago'); end if;
  return app.apply_refund(pay.id, (p ->> 'refunded_cents')::int, coalesce(p ->> 'reason', 'Devolución'), p -> 'raw');
end $$;

-- ── Pagar desde el escaparate ─────────────────────────────────

create or replace function public.api_checkout_start(p jsonb, p_ip text default null, p_user_agent text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prod public.products;
  res jsonb;
  l public.leads;
  c public.clients;
  o public.orders;
  em text := lower(btrim(coalesce(p ->> 'email', '')));
  nm text := left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), 200);
  b jsonb := case when jsonb_typeof(p -> 'billing') = 'object' then p -> 'billing' else '{}'::jsonb end;
  nif text;
  v_ip inet;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  nif := nullif(upper(regexp_replace(coalesce(b ->> 'nif', ''), '[\s.-]', '', 'g')), '');
  select * into prod from public.products where code = p ->> 'tier' and active and kind = 'plan';
  if prod.id is null or not prod.online_checkout then return jsonb_build_object('ok', false, 'error', 'tarifa'); end if;
  if length(nm) < 2 then return jsonb_build_object('ok', false, 'error', 'nombre'); end if;
  if not coalesce((p ->> 'startNow')::boolean, false) or coalesce(btrim(p ->> 'startNowText'), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'empezar_ya');
  end if;
  if nif is not null and (length(nif) not between 8 and 12 or coalesce(btrim(b ->> 'nombre'), '') = ''
                          or coalesce(btrim(b ->> 'direccion'), '') = '') then
    return jsonb_build_object('ok', false, 'error', 'factura');
  end if;

  res := public.api_submit_lead(p || '{"type": "reserva"}'::jsonb, p_ip, p_user_agent);
  if not coalesce((res ->> 'ok')::boolean, false) then return res; end if;
  select * into l from public.leads where id = (res ->> 'lead_id')::uuid for update;

  if l.client_id is not null then select * into c from public.clients where id = l.client_id; end if;
  if c.id is null then
    select * into c from public.clients where lower(email) = em and anonymized_at is null order by created_at desc limit 1;
  end if;
  if c.id is null then
    insert into public.clients (display_name, email, phone)
    values (nm, em, nullif(left(btrim(coalesce(p ->> 'phone', '')), 40), ''))
    returning * into c;
  end if;
  if nif is not null then
    update public.clients set billing_name = left(btrim(b ->> 'nombre'), 200), tax_id = nif,
      billing_address = left(btrim(b ->> 'direccion'), 300),
      postal_code = nullif(left(btrim(coalesce(b ->> 'codigo_postal', '')), 20), ''),
      city = nullif(left(btrim(coalesce(b ->> 'ciudad', '')), 120), ''),
      province = nullif(left(btrim(coalesce(b ->> 'provincia', '')), 120), ''),
      country = coalesce(nullif(upper(left(btrim(coalesce(b ->> 'pais', '')), 2)), ''), 'ES')
    where id = c.id returning * into c;
  end if;
  update public.leads set client_id = c.id,
    status = case when status = 'ganado' then status else 'esperando_pago' end
  where id = l.id;

  -- Si vuelven atrás y lo intentan otra vez, se reutiliza su pedido pendiente.
  select o2.* into o from public.orders o2
   where o2.lead_id = l.id and o2.status = 'pendiente_pago' and o2.source = 'escaparate'
     and o2.created_at > now() - interval '7 days'
     and exists (select 1 from public.order_lines ol where ol.order_id = o2.id and ol.product_id = prod.id)
   order by o2.created_at desc limit 1;
  if o.id is null then
    insert into public.orders (client_id, lead_id, status, source, start_now_at, start_now_text)
    values (c.id, l.id, 'pendiente_pago', 'escaparate', now(), left(p ->> 'startNowText', 1000))
    returning * into o;
    insert into public.order_lines (order_id, product_id, description, unit_price_cents, vat_rate_bp)
    values (o.id, prod.id, 'Web de boda · ' || prod.name, prod.price_cents, prod.vat_rate_bp);
  else
    update public.orders set start_now_at = now(), start_now_text = left(p ->> 'startNowText', 1000) where id = o.id;
  end if;
  select * into o from public.orders where id = o.id;

  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;
  insert into public.consents (lead_id, client_id, email, purpose, granted, text, source, ip, user_agent)
  values (l.id, c.id, em, 'inicio_inmediato', true, left(p ->> 'startNowText', 2000), 'pago ' || o.number, v_ip, left(p_user_agent, 300));
  perform app.log_activity('reserva', 'Ha ido a pagar ' || prod.name || ' (' || app.eur(o.total_cents) || ')', null,
    jsonb_build_object('pedido', o.number), l.id, c.id, null, o.id);

  return jsonb_build_object('ok', true, 'order_id', o.id, 'number', o.number, 'tracking_code', o.tracking_code,
    'total_cents', o.total_cents, 'due_cents', o.total_cents - o.paid_cents, 'email', em, 'names', nm,
    'description', 'Web de boda · ' || prod.name);
end $$;

-- Lo que hace falta para cobrar un pedido (escaparate o enlace que manda Luis).
create or replace function public.api_order_for_payment(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
  c public.clients;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into o from public.orders where tracking_code = app.norm_code(p_code);
  if o.id is null then return null; end if;
  select * into c from public.clients where id = o.client_id;
  return jsonb_build_object('order_id', o.id, 'number', o.number, 'status', o.status, 'tracking_code', o.tracking_code,
    'total_cents', o.total_cents, 'paid_cents', o.paid_cents, 'due_cents', greatest(o.total_cents - o.paid_cents, 0),
    'payable', o.status = 'pendiente_pago' and o.total_cents > o.paid_cents,
    'email', c.email, 'names', app.order_names(o),
    'description', (select string_agg(l.description || case when l.quantity > 1 then ' × ' || l.quantity else '' end, ', ' order by l.position)
                      from public.order_lines l where l.order_id = o.id),
    'checkout_session_id', o.checkout_session_id, 'checkout_url', o.checkout_url, 'checkout_expires_at', o.checkout_expires_at);
end $$;

create or replace function public.api_checkout_session(p_order_id uuid, p_session_id text, p_url text, p_expires_at timestamptz)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  update public.orders set checkout_session_id = p_session_id, checkout_url = p_url, checkout_expires_at = p_expires_at,
         payment_provider_ref = p_session_id
   where id = p_order_id;
end $$;

-- ── Página de seguimiento (con el código, sin contraseña) ─────

create or replace function app.order_by_code(p_code text) returns public.orders
language sql stable security definer set search_path = '' as $$
  select o.* from public.orders o where o.tracking_code = app.norm_code(p_code) and o.status <> 'borrador'
$$;

create or replace function public.api_tracking(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
  l public.leads;
  w public.weddings;
  p public.products;
  seller jsonb := coalesce(app.setting('vendedor'), '{}'::jsonb);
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
    'names', app.order_names(o),
    'plan', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name, 'includes', p.includes) end,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('description', x.description, 'quantity', x.quantity,
                                                           'total_cents', x.total_cents) order by x.position), '[]'::jsonb)
                from public.order_lines x where x.order_id = o.id),
    'style', l.style, 'template', coalesce(w.template, l.trial_config ->> 'template'),
    'theme', coalesce(w.config ->> 'theme', l.trial_config ->> 'theme'),
    'sections', coalesce(w.config -> 'sections', l.trial_config -> 'sections', l.sections, '[]'::jsonb),
    'wedding_date', coalesce(w.wedding_date, l.wedding_date),
    'web', case when w.id is null then null else jsonb_build_object('slug', w.slug, 'status', w.status,
              'published', w.status in ('publicada', 'archivada') and w.published_version_id is not null) end,
    'proposals', (select coalesce(jsonb_agg(jsonb_build_object('number', x.number, 'sent_at', x.sent_at, 'note', x.note,
                                                               'approved_at', x.approved_at) order by x.number), '[]'::jsonb)
                    from public.wedding_proposals x where x.wedding_id = o.wedding_id),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('created_at', r.created_at, 'kind', r.kind, 'message', r.message,
                                                              'status', r.status, 'reply', r.reply,
                                                              'proposal', (select x.number from public.wedding_proposals x where x.id = r.proposal_id))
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
  if o.status not in ('pagado', 'en_produccion', 'entregado') then return jsonb_build_object('ok', false, 'error', 'no_pagado'); end if;
  if p_kind not in ('correccion', 'cambio') then return jsonb_build_object('ok', false, 'error', 'tipo'); end if;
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
  perform app.log_activity('nota', case p_kind when 'cambio' then 'Han pedido cambios' else 'Han pedido una corrección' end
    || case when pr.id is not null then ' (propuesta ' || pr.number || ')' else '' end, left(msg, 1000), '{}'::jsonb,
    o.lead_id, o.client_id, o.wedding_id, o.id);
  perform app.auto_task('cambios:' || o.id, 'Cambios pedidos por ' || nm, 'Están en su boda › Propuestas y cambios.',
    now(), o.lead_id, o.client_id, o.wedding_id, o.id);
  return jsonb_build_object('ok', true, 'id', r.id, 'kind', r.kind, 'number', o.number, 'names', nm,
    'proposal', pr.number, 'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;

create or replace function public.api_tracking_approve(p_code text, p_proposal integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  pr public.wedding_proposals;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
  if pr.id is null or pr.number <> p_proposal then return jsonb_build_object('ok', false, 'error', 'propuesta'); end if;
  if pr.approved_at is not null then return jsonb_build_object('ok', true, 'repetido', true, 'proposal', pr.number); end if;
  update public.wedding_proposals set approved_at = now() where id = pr.id;
  update public.orders set approved_at = now() where id = o.id;
  nm := app.order_names(o);
  perform app.log_activity('boda', 'Han aprobado la propuesta ' || pr.number, null, '{}'::jsonb,
    o.lead_id, o.client_id, o.wedding_id, o.id);
  perform app.close_auto_task('cambios:' || o.id);
  perform app.auto_task('publicar:' || o.id, 'Publicar la web de ' || nm || ': han aprobado la propuesta ' || pr.number,
    'Revisa que el borrador sea el de la propuesta aprobada y pulsa Publicar.', now(),
    o.lead_id, o.client_id, o.wedding_id, o.id);
  return jsonb_build_object('ok', true, 'proposal', pr.number, 'number', o.number, 'names', nm,
    'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;

-- Emails de la pareja para mandarle el enlace a su panel (no se enseñan en la página).
create or replace function public.api_tracking_couple(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null or o.wedding_id is null then return null; end if;
  return jsonb_build_object('wedding_id', o.wedding_id, 'names', app.order_names(o),
    'emails', (select coalesce(jsonb_agg(distinct lower(cu.email)), '[]'::jsonb) from public.couple_users cu where cu.wedding_id = o.wedding_id));
end $$;

-- Una propuesta tal como se mandó, para pintarla en /b/<slug>?propuesta=<n>&c=<código>.
create or replace function public.api_public_proposal(p_code text, p_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
  w public.weddings;
  pr public.wedding_proposals;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null or o.wedding_id is null then return null; end if;
  select * into pr from public.wedding_proposals where wedding_id = o.wedding_id and number = p_number;
  if pr.id is null then return null; end if;
  select * into w from public.weddings where id = o.wedding_id;
  return jsonb_build_object('id', w.id, 'slug', w.slug, 'status', w.status, 'template', pr.template, 'config', pr.config,
    'version', null, 'draft', true, 'proposal', pr.number, 'updated_at', pr.sent_at,
    'features', app.wedding_features(w.id), 'invite', null, 'invite_invalid', false);
end $$;

-- ── Panel: mandar una propuesta ───────────────────────────────

create or replace function public.send_proposal(p_wedding_id uuid, p_note text default null, p_resolve boolean default true)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.weddings;
  o public.orders;
  n integer;
  pr public.wedding_proposals;
  resolved integer := 0;
begin
  perform app.require_staff();
  select * into w from public.weddings where id = p_wedding_id for update;
  if w.id is null then raise exception 'Boda no encontrada.'; end if;
  select * into o from public.orders where wedding_id = w.id and status not in ('cancelado', 'reembolsado', 'borrador')
   order by created_at desc limit 1;
  if o.id is null then
    raise exception 'Esta boda no está enlazada a ningún pedido. Enlázala desde la ficha del cliente (pedido › Boda) para mandar propuestas.'
      using hint = 'sin_pedido';
  end if;
  select coalesce(max(number), 0) + 1 into n from public.wedding_proposals where wedding_id = w.id;
  insert into public.wedding_proposals (wedding_id, order_id, number, template, config, note, sent_by)
  values (w.id, o.id, n, w.template, w.config, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), app.staff_id())
  returning * into pr;
  if p_resolve then
    update public.change_requests set status = 'hecho', resolved_at = now(), resolved_by = app.staff_id(),
           resolved_in_proposal_id = pr.id
     where order_id = o.id and status = 'pendiente';
    get diagnostics resolved = row_count;
    perform app.close_auto_task('cambios:' || o.id);
  end if;
  perform app.close_auto_task('preparar:' || o.id);
  if o.status = 'pagado' then update public.orders set status = 'en_produccion' where id = o.id; end if;
  if w.status = 'borrador' then update public.weddings set status = 'vista_previa' where id = w.id; end if;
  perform app.log_activity('boda', 'Propuesta ' || n || ' enviada a la pareja', pr.note, '{}'::jsonb,
    o.lead_id, o.client_id, w.id, o.id);
  return jsonb_build_object('id', pr.id, 'number', n, 'order_id', o.id, 'order_number', o.number,
    'tracking_code', o.tracking_code, 'resolved', resolved, 'names', app.order_names(o), 'note', pr.note,
    'emails', (select coalesce(jsonb_agg(distinct e), '[]'::jsonb) from (
        select lower(c.email) as e from public.clients c where c.id = o.client_id and c.email ~ '^\S+@\S+\.\S+$'
        union select lower(cu.email) from public.couple_users cu where cu.wedding_id = w.id) x));
end $$;

-- ── Facturas para el PDF y avisos de Stripe ───────────────────

create or replace function public.invoice_document(p_invoice_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  inv public.invoices;
  o public.orders;
  orig public.invoices;
begin
  if not (app.is_admin() or app.is_service()) then
    raise exception 'Solo el dueño o un administrador pueden ver facturas.' using errcode = '42501';
  end if;
  select * into inv from public.invoices where id = p_invoice_id;
  if inv.id is null or inv.status = 'borrador' then return null; end if;
  select * into o from public.orders where id = inv.order_id;
  select * into orig from public.invoices where id = inv.corrects_invoice_id;
  return to_jsonb(inv) || jsonb_build_object(
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.position, l.created_at), '[]'::jsonb)
                from public.invoice_lines l where l.invoice_id = inv.id),
    'order_number', o.number,
    'type_code', app.invoice_type_code(inv),
    'corrects', case when orig.id is null then null
                     else jsonb_build_object('number', orig.full_number, 'issued_at', orig.issued_at) end,
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('provider', p.provider, 'paid_at', p.paid_at,
                                                              'amount_cents', p.amount_cents) order by p.paid_at), '[]'::jsonb)
                   from public.payments p where p.order_id = o.id and p.status <> 'fallido'));
end $$;

create or replace function public.api_tracking_invoice(p_code text, p_number text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders;
  iid uuid;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return null; end if;
  select id into iid from public.invoices
   where order_id = o.id and full_number = upper(btrim(coalesce(p_number, ''))) and status <> 'borrador';
  if iid is null then return null; end if;
  return public.invoice_document(iid);
end $$;

-- Cada aviso de Stripe se guarda una vez (si llega repetido, se dice que ya está hecho).
create or replace function public.api_webhook_received(p_provider text, p_event_id text, p_type text, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ev public.webhook_events;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  insert into public.webhook_events as e (provider, event_id, type, payload, attempts)
  values (p_provider, p_event_id, p_type, p_payload, 1)
  on conflict (provider, event_id) do update set attempts = e.attempts + 1
  returning * into ev;
  return jsonb_build_object('id', ev.id, 'processed', ev.processed_at is not null);
end $$;

create or replace function public.api_webhook_done(p_id uuid, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  update public.webhook_events set processed_at = case when p_error is null then now() end, error = left(p_error, 2000)
   where id = p_id;
end $$;

-- Tarea suelta creada por el servidor (p. ej. una reclamación de un pago).
-- El pedido se busca por su id o por la referencia del pago (p. ej. el payment_intent de Stripe).
create or replace function public.api_auto_task(p_key text, p_title text, p_notes text,
  p_order_id uuid default null, p_payment_ref text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select * into o from public.orders
   where id = coalesce(p_order_id, (select p.order_id from public.payments p where p.external_id = p_payment_ref limit 1));
  if o.id is null then return; end if;
  perform app.auto_task(p_key, p_title, p_notes, now(), o.lead_id, o.client_id, o.wedding_id, o.id);
end $$;

-- ── Tarifas para el escaparate (con pago al momento y rondas) ──

create or replace function public.api_products() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', p.code, 'name', p.name, 'description', p.description, 'price_cents', p.price_cents,
    'price_is_from', p.price_is_from, 'includes', p.includes, 'kind', p.kind,
    'online_checkout', p.online_checkout and not p.price_is_from, 'revision_rounds', p.revision_rounds) order by p.sort), '[]'::jsonb)
  from public.products p where p.active and app.is_service()
$$;

-- ── Permisos ──────────────────────────────────────────────────

do $$
declare f text;
begin
  foreach f in array array[
    'public.api_payment_succeeded(jsonb)', 'public.api_payment_refunded(jsonb)',
    'public.api_checkout_start(jsonb, text, text)', 'public.api_order_for_payment(text)',
    'public.api_checkout_session(uuid, text, text, timestamptz)', 'public.api_tracking(text)',
    'public.api_tracking_request(text, text, text, integer)', 'public.api_tracking_approve(text, integer)',
    'public.api_tracking_couple(text)', 'public.api_public_proposal(text, integer)',
    'public.api_tracking_invoice(text, text)', 'public.api_webhook_received(text, text, text, jsonb)',
    'public.api_webhook_done(uuid, text)', 'public.api_auto_task(text, text, text, uuid, text)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array[
    'public.invoice_order(uuid)', 'public.create_corrective_invoice(uuid, text, integer)',
    'public.record_payment(uuid, integer, text, timestamptz, text)', 'public.refund_payment(uuid, integer, text)',
    'public.send_proposal(uuid, text, boolean)', 'public.invoice_document(uuid)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- ════════════════ 20261027000100_automatizaciones.sql ════════════════

-- WeddingWebs · Fase 5 · Automatizaciones y retención de datos.
--
-- Si ya instalaste la base de datos antes de la fase 5: pega SOLO este archivo en el editor SQL.
--
--   · Cada automatización se activa, desactiva y edita desde el panel. TODAS empiezan apagadas.
--   · Solo cuenta lo que pasa DESPUÉS de activarla (más un día de margen): al encender
--     «recordatorio a los 2 días» no se escribe a todos los leads antiguos de golpe.
--   · Cada envío queda registrado (automation_runs) y nunca se repite para la misma persona y motivo.
--   · Los emails comerciales respetan las bajas (email_optouts) y el consentimiento del lead.
--   · Retención: retirar webs, borrar invitados y anonimizar contactos, según Ajustes › Plazos.
--     Las facturas no se borran nunca.

-- ── Tablas ────────────────────────────────────────────────────

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]+$'),
  name text not null,
  description text not null,
  audience text not null check (audience in ('lead', 'pareja', 'invitados', 'luis', 'datos')),
  kind text not null check (kind in ('email', 'tarea', 'sistema', 'bloque')),
  enabled boolean not null default false,
  enabled_at timestamptz,
  delay_days integer check (delay_days between 0 and 400),
  subject text,
  body text,
  button_label text,
  commercial boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger automations_updated_at before update on public.automations
  for each row execute function app.set_updated_at();
comment on column public.automations.kind is 'email: se manda sola · tarea: tarea para Luis · sistema: retención de datos · bloque: texto que se añade a otro email.';
comment on column public.automations.enabled_at is 'Desde cuándo está activa: solo cuenta lo que pasa después (no se escribe a todo el histórico de golpe).';
comment on column public.automations.commercial is 'Email comercial: lleva enlace de baja y no se manda a quien se dio de baja.';

create or replace function app.automations_enabled_at() returns trigger
language plpgsql as $$
begin
  if new.enabled and (tg_op = 'INSERT' or not old.enabled) then new.enabled_at := now(); end if;
  return new;
end $$;
create trigger automations_enabled_at before insert or update of enabled on public.automations
  for each row execute function app.automations_enabled_at();

create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references public.automations(id) on delete cascade,
  dedupe_key text not null,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  wedding_id uuid references public.weddings(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  email text,
  status text not null check (status in ('enviado', 'simulado', 'fallido', 'hecho', 'omitido')),
  detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (automation_id, dedupe_key)
);
create index automation_runs_recent_idx on public.automation_runs (automation_id, created_at desc);
create trigger automation_runs_updated_at before update on public.automation_runs
  for each row execute function app.set_updated_at();

create table public.email_optouts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index email_optouts_email_key on public.email_optouts (lower(email));
create trigger email_optouts_updated_at before update on public.email_optouts
  for each row execute function app.set_updated_at();
comment on table public.email_optouts is 'Quien se ha dado de baja de los emails comerciales. Se conserva aunque se anonimice el lead, para no volver a escribirle.';

alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
alter table public.email_optouts enable row level security;
revoke all on public.automations from anon;
revoke all on public.automation_runs from anon;
revoke all on public.email_optouts from anon;
create policy automations_select on public.automations for select to authenticated using (app.is_staff());
create policy automations_update on public.automations for update to authenticated using (app.is_admin()) with check (app.is_admin());
create policy automation_runs_select on public.automation_runs for select to authenticated using (app.is_staff());
create policy email_optouts_select on public.email_optouts for select to authenticated using (app.is_staff());
create policy email_optouts_insert on public.email_optouts for insert to authenticated with check (app.is_staff());
create policy email_optouts_delete on public.email_optouts for delete to authenticated using (app.is_admin());

-- Enlace a la web que probó cada lead (/studio/?prueba=<clave>).
alter table public.leads add column preview_token text unique default app.random_token();

-- Enlaces para pedir reseñas.
insert into public.settings (key, value, description) values
  ('resenas', jsonb_build_object('google', '', 'bodas_net', ''),
   'Enlaces para pedir una reseña a las parejas el día después de la boda.')
on conflict (key) do nothing;

-- La política de privacidad publicada dice «Los contactos que no contratan se borran a los 12 meses».
update public.settings set value = jsonb_set(value, '{leads_perdidos_anonimizar_meses}', '12')
 where key = 'plazos' and (value ->> 'leads_perdidos_anonimizar_meses') = '24';

-- ── Textos por defecto (Luis los cambia en Panel › Automatizaciones) ──

insert into public.automations (code, name, description, audience, kind, delay_days, subject, body, button_label, commercial, sort) values
('lead_bienvenida', 'Bienvenida al probar una web', 'Al momento, cuando alguien prueba su web en el escaparate y acepta que le escribamos.',
 'lead', 'email', null, 'Vuestra web de boda, {nombres}',
 E'¡Hola, {nombres}!\n\nAquí tenéis la web que habéis probado, en estilo {estilo}. La hemos guardado para que podáis volver a verla y enseñarla (lleva fotos de ejemplo: las vuestras no salen de vuestro móvil).\n\nSi os gusta, la dejamos lista en 3 días laborables, desde {precio_desde}. Podéis reservarla desde la misma página o contestar a este email con cualquier duda.',
 'Ver nuestra web', true, 10),
('lead_recordatorio_1', 'Primer recordatorio al lead', 'Si el lead sigue sin contestar ni reservar pasados estos días desde que probó su web.',
 'lead', 'email', 2, '¿Seguimos con vuestra web, {nombres}?',
 E'¡Hola, {nombres}!\n\nHace un par de días probasteis vuestra web de boda. ¿Qué os pareció?\n\nSi tenéis cualquier duda (precio, plazos, qué se puede cambiar), contestad a este email y os respondemos nosotros, no un robot. Vuestra web sigue guardada aquí:',
 'Ver nuestra web', true, 20),
('lead_recordatorio_2', 'Último recordatorio al lead', 'Si sigue sin contestar ni reservar pasados estos días. Es el último email: después, nada más.',
 'lead', 'email', 7, 'Una última cosa sobre vuestra web',
 E'¡Hola, {nombres}!\n\nNo queremos ser pesados: es el último email. Por si os ayuda a decidir:\n· Un solo pago, sin cuotas: desde {precio_desde}.\n· La tenéis lista en 3 días laborables.\n· Vuestros invitados confirman desde la web y vosotros lo veis todo en vuestro panel.\n\nSi os apetece, aquí sigue:',
 'Ver nuestra web', true, 30),
('lead_frio', 'Tarea: lead frío', 'Te crea una tarea si el lead sigue sin contestar ni reservar pasados estos días, para que decidas si llamarle o darlo por perdido.',
 'luis', 'tarea', 10, null, null, null, false, 40),
('pago_pendiente', 'Empezó a pagar y no terminó', 'Si una pareja empezó a pagar desde el escaparate y no lo terminó pasados estos días.',
 'lead', 'email', 1, '¿Os quedó alguna duda?',
 E'¡Hola, {nombres}!\n\nVimos que empezasteis a reservar vuestra web ({plan}, {importe}), pero el pago no se completó. A veces es el banco y a veces una duda. Las más habituales:\n· ¿Y si nos echamos atrás? Tenéis 14 días para desistir mientras no os la entreguemos.\n· ¿Y si queremos cambiar algo? Corregir datos y erratas siempre está incluido.\n· ¿Cuándo estará? En 3 días laborables desde que tenemos vuestras fotos.\n\nPodéis terminar el pago aquí, o contestar a este email:',
 'Terminar el pago', true, 50),
('pago_bienvenida', 'Qué necesitamos (en el email del pago)', 'Se añade al email de confirmación del pago: lo que necesitamos de la pareja para empezar.',
 'pareja', 'bloque', null, null,
 E'Para empezar necesitamos:\n· Vuestras fotos: de 3 a 10, las originales (las que se mandan por WhatsApp pierden calidad). Contestad a este email con ellas o con un enlace de WeTransfer o Google Drive.\n· Si queréis cambiar algún dato (horario, lugar, textos), decídnoslo en vuestra página de seguimiento.',
 null, false, 60),
('faltan_fotos', 'Recordatorio: faltan las fotos', 'Si pasados estos días desde el pago su web todavía no tiene fotos suyas.',
 'pareja', 'email', 2, 'Nos faltan vuestras fotos',
 E'¡Hola, {nombres}!\n\nPara terminar vuestra web nos faltan vuestras fotos. Mandadnos de 3 a 10, las originales (las de WhatsApp pierden calidad): contestad a este email con ellas o con un enlace de WeTransfer o Google Drive.\n\nEn cuanto las tengamos, os mandamos la propuesta.',
 'Ver cómo va', false, 70),
('web_publicada', 'Web publicada', 'Al publicar su web por primera vez: el enlace para compartir y cómo entrar en su panel de invitados.',
 'pareja', 'email', null, '¡Vuestra web ya está publicada!',
 E'¡Hola, {nombres}!\n\nVuestra web ya está en internet: {enlace_web}\n\nPara compartirla, mandad ese enlace por WhatsApp o ponedlo en la invitación: al pegarlo sale vuestra foto.\n\nEn vuestro panel apuntáis a los invitados, veis quién viene y descargáis el Excel para el catering. Para entrar, poned vuestro email aquí: {enlace_panel}',
 'Ver nuestra web', false, 80),
('rsvp_recordatorio', 'Recordatorio a invitados sin contestar', 'Estos días antes de la fecha límite, a los grupos de invitados que no han contestado y tienen email.',
 'invitados', 'email', 7, '{pareja}: ¿venís a la boda?',
 E'¡Hola, {grupo}!\n\n{pareja} os esperan en su boda y aún no sabemos si podréis venir. ¿Nos lo decís antes del {fecha_limite}? Es un momento.',
 'Confirmar asistencia', false, 90),
('rsvp_cerrado', 'Aviso a la pareja: plazo cerrado', 'El día después de la fecha límite para confirmar: los números finales.',
 'pareja', 'email', 1, 'Se ha cerrado la confirmación de asistencia',
 E'¡Hola, {nombres}!\n\nYa ha terminado el plazo para confirmar. Los números: {resumen}\n\nEn vuestro panel tenéis la lista completa y el Excel para el catering. Si alguien no ha contestado, todavía podéis apuntarlo a mano.',
 'Abrir nuestro panel', false, 100),
('resena', 'Felicitación y reseña', 'Estos días después de la boda: enhorabuena y petición de reseña en Google y Bodas.net. Solo si has puesto los enlaces en Ajustes.',
 'pareja', 'email', 1, '¡Enhorabuena, {nombres}!',
 E'¡Enhorabuena por la boda! Esperamos que fuera un día precioso y que la web os ayudara.\n\nSi os ha gustado trabajar con nosotros, nos ayudaría muchísimo una reseña. Son dos minutos:\n{enlaces_resena}\n\nVuestra web sigue en internet hasta el {fecha_retirada}, por si alguien quiere volver a verla.',
 null, true, 110),
('retirada_aviso', 'Aviso antes de retirar la web', 'Estos días antes de que su web se retire (Ajustes › Plazos: meses después de la boda).',
 'pareja', 'email', 30, 'Vuestra web se retirará el {fecha_retirada}',
 E'¡Hola, {nombres}!\n\nComo os contamos al contratarla, vuestra web de boda se retira un tiempo después de la boda: el {fecha_retirada} dejará de estar en internet. Si queréis guardar algo (textos o fotos), hacedlo antes.\n\nSi queréis mantenerla más tiempo, contestad a este email y lo vemos.',
 'Ver nuestra web', false, 120),
('retirar_webs', 'Retirar las webs', 'Cada día, retira las webs cuya fecha de retirada ya ha llegado (Ajustes › Plazos).',
 'datos', 'sistema', null, null, null, null, false, 130),
('borrar_invitados', 'Borrar los datos de invitados', 'Cada día, borra la lista de invitados y sus respuestas de las bodas que ya pasaron el plazo (Ajustes › Plazos).',
 'datos', 'sistema', null, null, null, null, false, 140),
('anonimizar_leads', 'Anonimizar contactos que no contratan', 'Cada día, borra nombre, email, teléfono y mensajes de los leads sin contratar que llevan sin moverse el plazo de Ajustes › Plazos. Se conservan las cifras para las estadísticas.',
 'datos', 'sistema', null, null, null, null, false, 150)
on conflict (code) do nothing;

-- ── Utilidades ────────────────────────────────────────────────

create or replace function app.opted_out(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.email_optouts o where lower(o.email) = lower(btrim(coalesce(p_email, ''))))
$$;

create or replace function app.lead_consents(l public.leads) returns boolean
language sql stable security definer set search_path = '' as $$
  -- Aceptó que le escribamos (casilla del escaparate) o nos pidió una reserva (precontractual).
  select l.source = 'reserva' or exists (
    select 1 from public.consents c where c.lead_id = l.id and c.purpose = 'contacto_comercial' and c.granted)
$$;

create or replace function app.lead_names(l public.leads) returns text
language sql immutable as $$
  select coalesce(nullif(btrim(concat_ws(' y ', nullif(btrim(l.partner_a), ''), nullif(btrim(l.partner_b), ''))), ''),
                  nullif(btrim(l.names), ''), 'pareja')
$$;

create or replace function app.wedding_names(w public.weddings) returns text
language sql immutable as $$
  select coalesce(nullif(array_to_string(array(select jsonb_array_elements_text(w.config #> '{event,couple}')), ' y '), ''), w.slug)
$$;

create or replace function app.fecha_larga(d date) returns text
language sql immutable as $$
  select extract(day from d)::int || ' de ' || (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto',
    'septiembre','octubre','noviembre','diciembre'])[extract(month from d)::int] || ' de ' || extract(year from d)::int
$$;

-- Emails de la pareja de una boda: el del cliente y los que tienen acceso a su panel.
create or replace function app.wedding_emails(w public.weddings) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct lower(e) from (
    select c.email as e from public.clients c where c.id = w.client_id and c.anonymized_at is null
    union all select cu.email from public.couple_users cu where cu.wedding_id = w.id
  ) x where e ~ '^\S+@\S+\.\S+$'
$$;

-- ¿Le toca? El momento T ya ha llegado, es posterior a la activación (con un día de margen) y no
-- es de hace más de 14 días (por si el aviso diario falló unos días).
create or replace function app.due(a public.automations, t timestamptz) returns boolean
language sql stable as $$
  select t <= now() and t >= greatest(a.enabled_at - interval '1 day', now() - interval '14 days')
$$;

-- Los avisos «X días antes de algo» (fecha límite, retirada) sí se mandan aunque el momento sea
-- anterior a la activación: mientras ese algo no haya pasado, siguen siendo útiles.

-- ── Lo que toca enviar (emails) ───────────────────────────────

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
          and not exists (select 1 from public.wedding_assets wa where wa.wedding_id = o.wedding_id and wa.kind = 'foto')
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

create or replace function public.api_automation_due() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return app.automation_items(null, null);
end $$;

-- Lo que toca a una persona o boda concreta ahora mismo (lead nuevo, web recién publicada…).
create or replace function public.api_automation_event(p_code text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_id is null then return '[]'::jsonb; end if;
  return app.automation_items(p_code, p_id);
end $$;

-- Reserva un envío antes de mandarlo (así dos avisos simultáneos no mandan el mismo email dos veces).
create or replace function public.api_automation_claim(p_automation_id uuid, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  insert into public.automation_runs (automation_id, dedupe_key, status, detail)
  values (p_automation_id, p_key, 'omitido', 'enviando')
  on conflict (automation_id, dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function public.api_automation_done(p_run jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  update public.automation_runs set
    status = p_run ->> 'status', detail = left(p_run ->> 'detail', 500), email = p_run ->> 'email',
    lead_id = nullif(p_run ->> 'lead_id', '')::uuid, client_id = nullif(p_run ->> 'client_id', '')::uuid,
    wedding_id = nullif(p_run ->> 'wedding_id', '')::uuid, order_id = nullif(p_run ->> 'order_id', '')::uuid
  where automation_id = (p_run ->> 'automation_id')::uuid and dedupe_key = p_run ->> 'key';
end $$;

-- Texto de un bloque (p. ej. «Qué necesitamos» en el email del pago), si está activo.
create or replace function public.api_automation_block(p_code text) returns text
language sql stable security definer set search_path = '' as $$
  select a.body from public.automations a where a.code = p_code and a.kind = 'bloque' and a.enabled and app.is_service()
$$;

-- ── Tareas y retención (se hacen en la base de datos) ─────────

create or replace function public.api_automation_sweep() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.automations;
  today date := (now() at time zone 'Europe/Madrid')::date;
  months integer := coalesce((app.setting('plazos') ->> 'leads_perdidos_anonimizar_meses')::int, 12);
  rl public.leads;
  rw public.weddings;
  frio integer := 0; retiradas integer := 0; borradas integer := 0; anonimizados integer := 0;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;

  select * into a from public.automations where code = 'lead_frio' and enabled;
  if found then
    for rl in select l.* from public.leads l
             where l.status in ('nuevo', 'contactado') and l.client_id is null and l.anonymized_at is null
               and app.due(a, l.created_at + make_interval(days => coalesce(a.delay_days, 10)))
               and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.dedupe_key = 'lead:' || l.id)
    loop
      perform app.auto_task('frio:' || rl.id, 'Lead frío: ' || app.lead_names(rl) || '. ¿Llamar o darlo por perdido?',
        'Lleva ' || coalesce(a.delay_days, 10) || ' días sin contestar ni reservar.', now(), rl.id);
      insert into public.automation_runs (automation_id, dedupe_key, lead_id, status) values (a.id, 'lead:' || rl.id, rl.id, 'hecho');
      frio := frio + 1;
    end loop;
  end if;

  select * into a from public.automations where code = 'retirar_webs' and enabled;
  if found then
    for rw in select w.* from public.weddings w where w.status in ('publicada', 'archivada') and w.retire_at <= today loop
      update public.weddings set status = 'retirada' where id = rw.id;
      insert into public.automation_runs (automation_id, dedupe_key, wedding_id, client_id, status, detail)
      values (a.id, 'boda:' || rw.id || ':' || today, rw.id, rw.client_id, 'hecho', 'Web retirada el ' || today)
      on conflict do nothing;
      retiradas := retiradas + 1;
    end loop;
  end if;

  select * into a from public.automations where code = 'borrar_invitados' and enabled;
  if found then
    for rw in select w.* from public.weddings w
             where w.guest_data_delete_at <= today
               and (exists (select 1 from public.guest_groups g where g.wedding_id = w.id)
                    or exists (select 1 from public.guests g where g.wedding_id = w.id)
                    or exists (select 1 from public.rsvp_responses x where x.wedding_id = w.id))
    loop
      delete from public.rsvp_responses where wedding_id = rw.id;
      delete from public.guests where wedding_id = rw.id;
      delete from public.guest_groups where wedding_id = rw.id;
      -- Los emails que se mandaron a sus invitados también llevaban sus direcciones.
      update public.email_log set to_email = '(borrado)' where wedding_id = rw.id
         and template in ('recordatorio_rsvp', 'rsvp_recordatorio');
      update public.automation_runs set email = null where wedding_id = rw.id and dedupe_key like 'grupo:%';
      perform app.log_activity('sistema', 'Datos de invitados borrados (plazo de ' ||
        coalesce((app.setting('plazos') ->> 'invitados_meses_tras_boda'), '6') || ' meses tras la boda)', null, '{}'::jsonb,
        null, rw.client_id, rw.id);
      insert into public.automation_runs (automation_id, dedupe_key, wedding_id, client_id, status, detail)
      values (a.id, 'boda:' || rw.id || ':' || today, rw.id, rw.client_id, 'hecho', 'Invitados y respuestas borrados')
      on conflict do nothing;
      borradas := borradas + 1;
    end loop;
  end if;

  select * into a from public.automations where code = 'anonimizar_leads' and enabled;
  if found then
    for rl in select l.* from public.leads l
             where l.anonymized_at is null and l.client_id is null and l.status <> 'ganado'
               and greatest(l.status_changed_at, l.updated_at, l.created_at) < now() - make_interval(months => months)
    loop
      update public.leads set names = '', partner_a = null, partner_b = null, email = null, phone = null,
        venue = null, city = null, message = null, trial_config = null, next_action = null, anonymized_at = now(),
        status = case when status = 'perdido' then status else 'perdido' end,
        lost_reason = coalesce(lost_reason, 'Sin respuesta (anonimizado)')
      where id = rl.id;
      update public.consents set email = null, ip = null, user_agent = null where lead_id = rl.id;
      update public.activities set body = null where lead_id = rl.id;
      update public.email_log set to_email = '(anonimizado)' where lead_id = rl.id;
      update public.automation_runs set email = null where lead_id = rl.id;
      insert into public.automation_runs (automation_id, dedupe_key, lead_id, status, detail)
      values (a.id, 'lead:' || rl.id, rl.id, 'hecho', 'Anonimizado')
      on conflict do nothing;
      anonimizados := anonimizados + 1;
    end loop;
  end if;

  return jsonb_build_object('tareas', frio, 'webs_retiradas', retiradas, 'invitados_borrados', borradas, 'leads_anonimizados', anonimizados);
end $$;

-- ── Bajas y vista previa del lead ─────────────────────────────

create or replace function public.api_optout(p_email text, p_source text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  em text := lower(btrim(coalesce(p_email, '')));
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if em !~ '^\S+@\S+\.\S+$' then return false; end if;
  insert into public.email_optouts (email, source) values (em, left(p_source, 100))
  on conflict ((lower(email))) do nothing;
  insert into public.consents (lead_id, email, purpose, granted, text, source)
  select l.id, em, 'contacto_comercial', false, 'Baja desde el enlace del email', left(p_source, 100)
  from public.leads l where lower(l.email) = em and l.anonymized_at is null;
  return true;
end $$;

-- Lo justo para volver a pintar la web que probó (sin fotos: nunca salieron de su móvil).
create or replace function public.api_lead_preview(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('couple', jsonb_build_array(coalesce(l.partner_a, ''), coalesce(l.partner_b, '')),
    'date', l.wedding_date, 'time', to_char(coalesce(l.wedding_time, time '18:00'), 'HH24:MI'),
    -- El escaparate guarda el lugar como «Lugar, Ciudad»: se separa otra vez.
    'venue', case when coalesce(l.city, '') <> '' and right(coalesce(l.venue, ''), length(l.city) + 2) = ', ' || l.city
                  then left(l.venue, length(l.venue) - length(l.city) - 2) else coalesce(l.venue, '') end,
    'city', coalesce(l.city, ''), 'style', l.style, 'email', l.email)
  from public.leads l
  where app.is_service() and length(coalesce(p_token, '')) >= 20 and l.preview_token = p_token
    and l.anonymized_at is null and l.partner_a is not null and l.wedding_date is not null
$$;

create or replace function public.soy_admin() returns boolean
language sql stable as $$ select app.is_admin() $$;

-- ── Permisos ──────────────────────────────────────────────────

do $$
declare f text;
begin
  foreach f in array array[
    'public.api_automation_due()', 'public.api_automation_event(text, uuid)',
    'public.api_automation_claim(uuid, text)', 'public.api_automation_done(jsonb)', 'public.api_automation_block(text)',
    'public.api_automation_sweep()', 'public.api_optout(text, text)', 'public.api_lead_preview(text)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  revoke execute on function public.soy_admin() from public, anon;
  grant execute on function public.soy_admin() to authenticated, service_role;
end $$;

-- ════════════════ 20261112000100_cookies.sql ════════════════

-- WeddingWebs · Cookies de publicidad del escaparate.
--
-- Si ya instalaste la base de datos antes: pega SOLO este archivo en el editor SQL.
--
--   · Cuando un lead llega con la elección del aviso de cookies (aceptar o rechazar), se guarda en
--     consents con el propósito «cookies_publicidad»: el texto exacto que vio, la fecha, IP y navegador.
--   · Solo se añade una fila si cambia lo elegido respecto a la última guardada para ese lead,
--     para no llenar la tabla con cada prueba que repite.

create or replace function public.api_record_cookie_consent(
  p_lead_id uuid, p_granted boolean, p_text text, p_page text, p_ip text, p_user_agent text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_ip inet;
  v_last boolean;
  v_email text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_lead_id is null or p_granted is null or nullif(btrim(p_text), '') is null then return false; end if;

  select c.granted into v_last from public.consents c
   where c.lead_id = p_lead_id and c.purpose = 'cookies_publicidad'
   order by c.created_at desc limit 1;
  if v_last is not distinct from p_granted then return false; end if;

  select l.email into v_email from public.leads l where l.id = p_lead_id;
  if not found then return false; end if;
  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;

  insert into public.consents (lead_id, email, purpose, granted, text, source, ip, user_agent)
  values (p_lead_id, v_email, 'cookies_publicidad', p_granted, left(p_text, 2000),
          left(coalesce(p_page, 'escaparate'), 300), v_ip, left(p_user_agent, 300));
  return true;
end $$;

revoke execute on function public.api_record_cookie_consent(uuid, boolean, text, text, text, text) from public, anon, authenticated;
grant execute on function public.api_record_cookie_consent(uuid, boolean, text, text, text, text) to service_role;

-- ════════════════ 20261117000100_tarifas_y_cookies.sql ════════════════

-- WeddingWebs · Tarifas al día con el escaparate y constancia del permiso de analítica.
--
-- Si ya instalaste la base de datos antes: pega SOLO este archivo en el editor SQL.
--
--   · Lo que incluye cada tarifa (products.includes) queda igual que en el escaparate
--     (studio/studio.json): Con cambios ya no promete «secciones extra».
--   · Con cambios incluye ahora la lista de invitados con un enlace personal por familia o grupo
--     (RSVP ampliado), como A medida. Se aplica también a las bodas que ya tienen ese plan.
--   · Cuando un lead llega con la elección del aviso de cookies, se guarda en consents tanto el
--     permiso de publicidad («cookies_publicidad») como el de analítica («cookies_analitica»).

update public.products set includes = '["Vuestros datos, fotos y programa del día", "Panel con las confirmaciones al momento y descarga en Excel", "Publicada y lista para compartir", "Sin rondas de cambios: se entrega tal cual la habéis probado"]'::jsonb
 where code = 'tal-cual';
update public.products set
  includes = '["Todo lo de Tal cual", "Colores, tipografías y textos a medida", "Lista de invitados con un enlace personal por familia o grupo", "2 rondas de cambios de diseño"]'::jsonb,
  features = features || '{"rsvp_ampliado": true}'::jsonb
 where code = 'con-cambios';
update public.products set includes = '["Todo lo de Con cambios", "Diseño único, sin plantilla de partida", "3 rondas de cambios de diseño"]'::jsonb
 where code = 'a-medida';

-- La función anterior solo guardaba la publicidad. Ahora recibe también el propósito
-- (por defecto «cookies_publicidad», así sigue valiendo la llamada antigua).
drop function if exists public.api_record_cookie_consent(uuid, boolean, text, text, text, text);

create or replace function public.api_record_cookie_consent(
  p_lead_id uuid, p_granted boolean, p_text text, p_page text, p_ip text, p_user_agent text,
  p_purpose text default 'cookies_publicidad')
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_ip inet;
  v_last boolean;
  v_email text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_lead_id is null or p_granted is null or nullif(btrim(p_text), '') is null then return false; end if;
  if p_purpose not in ('cookies_publicidad', 'cookies_analitica') then return false; end if;

  -- Solo una fila nueva si cambia lo elegido respecto a la última guardada para ese lead.
  select c.granted into v_last from public.consents c
   where c.lead_id = p_lead_id and c.purpose = p_purpose
   order by c.created_at desc limit 1;
  if v_last is not distinct from p_granted then return false; end if;

  select l.email into v_email from public.leads l where l.id = p_lead_id;
  if not found then return false; end if;
  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;

  insert into public.consents (lead_id, email, purpose, granted, text, source, ip, user_agent)
  values (p_lead_id, v_email, p_purpose, p_granted, left(p_text, 2000),
          left(coalesce(p_page, 'escaparate'), 300), v_ip, left(p_user_agent, 300));
  return true;
end $$;

revoke execute on function public.api_record_cookie_consent(uuid, boolean, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.api_record_cookie_consent(uuid, boolean, text, text, text, text, text) to service_role;

-- ════════════════ 20261118000100_nombres_tarifas.sql ════════════════

-- WeddingWebs · Nombres nuevos de las tarifas: Esencial, Completa y Atelier.
--
-- Si ya instalaste la base de datos antes: pega SOLO este archivo en el editor SQL.
--
--   · Solo cambia el nombre que se ve (products.name) y el «Todo lo de …» de lo que incluye.
--     Los códigos (tal-cual, con-cambios, a-medida), los precios y las rondas no cambian, así
--     que los pedidos, las bodas y los enlaces de pago que ya existen siguen igual.
--   · Las facturas ya emitidas conservan el nombre con el que se emitieron.

update public.products set name = 'Esencial' where code = 'tal-cual';

update public.products set
  name = 'Completa',
  includes = (select coalesce(jsonb_agg(case when e.x = 'Todo lo de Tal cual' then to_jsonb('Todo lo de Esencial'::text) else to_jsonb(e.x) end order by e.n), '[]'::jsonb)
                from jsonb_array_elements_text(includes) with ordinality as e(x, n))
 where code = 'con-cambios';

update public.products set
  name = 'Atelier',
  includes = (select coalesce(jsonb_agg(case when e.x = 'Todo lo de Con cambios' then to_jsonb('Todo lo de Completa'::text) else to_jsonb(e.x) end order by e.n), '[]'::jsonb)
                from jsonb_array_elements_text(includes) with ordinality as e(x, n))
 where code = 'a-medida';

-- ════════════════ 20261118000200_emparejar_respuestas.sql ════════════════

-- WeddingWebs · Emparejar respuestas con la lista de invitados.
--
-- Si ya instalaste la base de datos antes: pega SOLO este archivo en el editor SQL.
--
-- Quien contesta desde el enlace general de la web (no desde su enlace personal) llega sin grupo.
-- El panel de la pareja compara su nombre con la lista (pareja/js/emparejar.js) y:
--   · si la coincidencia es casi segura, la une sola ('auto') y lo enseña con los dos nombres al lado;
--   · si solo se parece, la sugiere y la pareja la confirma ('pareja') o la descarta ('descartar').
-- Todo se puede deshacer. No cambia ninguna tabla: la marca va en rsvp_responses.payload
--   payload.emparejada  = 'auto' | 'pareja'   (la unió el panel: así «Deshacer» sabe qué soltar)
--   payload.descartados = [group_id, …]        (sugerencias que la pareja dijo que no eran)

-- Añade un id a una lista JSON sin repetirlo.
create or replace function app.add_once(p_list jsonb, p_item text) returns jsonb
language sql immutable as $$
  select case when coalesce(p_list, '[]'::jsonb) @> to_jsonb(p_item) then coalesce(p_list, '[]'::jsonb)
              else coalesce(p_list, '[]'::jsonb) || to_jsonb(p_item) end
$$;

create or replace function public.pareja_emparejar(p_wedding_id uuid, p_name_key text, p_group_id uuid, p_modo text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if not app.can_manage_wedding(p_wedding_id) then
    raise exception 'No tienes acceso a esta boda.' using errcode = '42501';
  end if;
  if p_modo not in ('auto', 'pareja', 'deshacer', 'descartar') then raise exception 'Modo no válido.'; end if;
  if coalesce(p_name_key, '') = '' then raise exception 'Falta el nombre.'; end if;
  if p_group_id is null or not exists (select 1 from public.guest_groups g where g.id = p_group_id and g.wedding_id = p_wedding_id) then
    raise exception 'Ese grupo no es de esta boda.';
  end if;

  if p_modo in ('auto', 'pareja') then
    -- Todas las respuestas sueltas con ese nombre (si cambió de opinión, son varias filas).
    update public.rsvp_responses r
       set group_id = p_group_id, payload = r.payload || jsonb_build_object('emparejada', p_modo)
     where r.wedding_id = p_wedding_id and r.group_id is null and r.name_key = p_name_key;
  elsif p_modo = 'deshacer' then
    -- Solo suelta lo que unió el panel: nunca lo que el grupo contestó desde su enlace.
    update public.rsvp_responses r
       set group_id = null,
           payload = (r.payload - 'emparejada') || jsonb_build_object('descartados',
             app.add_once(r.payload -> 'descartados', p_group_id::text))
     where r.wedding_id = p_wedding_id and r.group_id = p_group_id and r.name_key = p_name_key
       and r.payload ? 'emparejada';
  else
    update public.rsvp_responses r
       set payload = r.payload || jsonb_build_object('descartados',
             app.add_once(r.payload -> 'descartados', p_group_id::text))
     where r.wedding_id = p_wedding_id and r.group_id is null and r.name_key = p_name_key;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.pareja_emparejar(uuid, text, uuid, text) from public, anon;
grant execute on function public.pareja_emparejar(uuid, text, uuid, text) to authenticated, service_role;

-- ════════════════ 20261118000300_lead_movil.sql ════════════════

-- El escaparate pide el móvil al guardar la web (el email pasa a ser opcional). api_submit_lead
-- acepta un lead con email, con móvil o con los dos, y reconoce a la misma pareja por cualquiera
-- de los dos. Sin cambios en tablas: leads.email y consents.email ya admitían vacío.
-- Los emails automáticos (bienvenida, recordatorios) siguen saliendo solo a quien dejó email.

create or replace function public.api_submit_lead(p jsonb, p_ip text default null, p_user_agent text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  em text := nullif(lower(btrim(coalesce(p ->> 'email', ''))), '');
  -- Móvil: se guarda como lo escriben; para encontrar a la misma pareja se comparan sus 9 últimas cifras.
  ph text := left(nullif(btrim(coalesce(p ->> 'phone', '')), ''), 40);
  ph_digits text := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  typ text := case when p ->> 'type' = 'reserva' then 'reserva' else 'prueba' end;
  wd text := coalesce(p ->> 'weddingDate', '');
  d date;
  t time;
  l public.leads;
  is_new boolean := false;
  v_attr jsonb;
  v_touch text;
  v_ip inet;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  -- Hace falta un email o un móvil (el escaparate pide el móvil; el email es opcional).
  if em is not null and (em !~ '^\S+@\S+\.\S+$' or length(em) > 200) then
    return jsonb_build_object('ok', false, 'error', 'email');
  end if;
  if ph is not null and length(ph_digits) not between 9 and 15 then
    return jsonb_build_object('ok', false, 'error', 'telefono');
  end if;
  if em is null and ph is null then
    return jsonb_build_object('ok', false, 'error', 'contacto');
  end if;
  begin
    if wd ~ '^\d{4}-\d{2}-\d{2}' then d := left(wd, 10)::date; end if;
    if wd ~ '\d{2}:\d{2}$' then t := right(wd, 5)::time; end if;
  exception when others then d := null; t := null;
  end;
  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;

  if em is not null then
    select * into l from public.leads
     where lower(email) = em and status not in ('ganado', 'perdido') and anonymized_at is null
     order by created_at desc limit 1;
  end if;
  if l.id is null and ph is not null then
    select * into l from public.leads
     where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 9) = right(ph_digits, 9)
       and status not in ('ganado', 'perdido') and anonymized_at is null
     order by created_at desc limit 1;
  end if;

  if l.id is null then
    insert into public.leads (names, partner_a, partner_b, email, phone, wedding_date, wedding_time, venue, city,
                              style, tier, sections, trial_config, message, source, trials, reserved_at)
    values (left(coalesce(p ->> 'name', ''), 200), left(p ->> 'nameA', 100), left(p ->> 'nameB', 100), em,
            ph, d, t, left(p ->> 'venue', 300), left(p ->> 'city', 200),
            left(p ->> 'style', 60), left(p ->> 'tier', 60), p -> 'sections', p -> 'wedding',
            left(nullif(btrim(p ->> 'message'), ''), 4000), typ,
            case when typ = 'prueba' then 1 else 0 end, case when typ = 'reserva' then now() end)
    returning * into l;
    is_new := true;
  else
    update public.leads set
      names = coalesce(nullif(left(p ->> 'name', 200), ''), names),
      partner_a = coalesce(nullif(left(p ->> 'nameA', 100), ''), partner_a),
      partner_b = coalesce(nullif(left(p ->> 'nameB', 100), ''), partner_b),
      email = coalesce(email, em),
      phone = coalesce(ph, phone),
      wedding_date = coalesce(d, wedding_date),
      wedding_time = coalesce(t, wedding_time),
      venue = coalesce(nullif(left(p ->> 'venue', 300), ''), venue),
      city = coalesce(nullif(left(p ->> 'city', 200), ''), city),
      style = coalesce(nullif(left(p ->> 'style', 60), ''), style),
      tier = coalesce(nullif(left(p ->> 'tier', 60), ''), tier),
      sections = coalesce(p -> 'sections', sections),
      trial_config = coalesce(p -> 'wedding', trial_config),
      message = coalesce(nullif(left(btrim(p ->> 'message'), 4000), ''), message),
      trials = trials + case when typ = 'prueba' then 1 else 0 end,
      reserved_at = case when typ = 'reserva' then now() else reserved_at end
    where id = l.id
    returning * into l;
    perform app.log_activity(typ,
      case when typ = 'prueba' then 'Ha vuelto a probar su web' else 'Ha enviado una reserva' end,
      nullif(left(btrim(p ->> 'message'), 4000), ''),
      jsonb_strip_nulls(jsonb_build_object('estilo', p ->> 'style', 'tarifa', p ->> 'tier')), l.id);
  end if;

  -- Atribución: el primer toque no se sobrescribe; el último, sí.
  for v_touch, v_attr in select e.k, e.v from jsonb_each(coalesce(p -> 'attribution', '{}'::jsonb)) as e(k, v)
                          where e.k in ('first', 'last') and jsonb_typeof(e.v) = 'object' loop
    v_attr := app.parse_attr(v_attr);
    continue when v_attr = '{}'::jsonb;
    if v_touch = 'first' then
      insert into public.lead_attribution as la (lead_id, touch, utm_source, utm_medium, utm_campaign, utm_term,
                                                 utm_content, gclid, fbclid, landing_page, referrer, captured_at)
      values (l.id, 'primero', v_attr ->> 'utm_source', v_attr ->> 'utm_medium', v_attr ->> 'utm_campaign',
              v_attr ->> 'utm_term', v_attr ->> 'utm_content', v_attr ->> 'gclid', v_attr ->> 'fbclid',
              v_attr ->> 'landing_page', v_attr ->> 'referrer', coalesce((v_attr ->> 'captured_at')::timestamptz, now()))
      on conflict on constraint lead_attribution_lead_id_touch_key do nothing;
    else
      insert into public.lead_attribution as la (lead_id, touch, utm_source, utm_medium, utm_campaign, utm_term,
                                                 utm_content, gclid, fbclid, landing_page, referrer, captured_at)
      values (l.id, 'ultimo', v_attr ->> 'utm_source', v_attr ->> 'utm_medium', v_attr ->> 'utm_campaign',
              v_attr ->> 'utm_term', v_attr ->> 'utm_content', v_attr ->> 'gclid', v_attr ->> 'fbclid',
              v_attr ->> 'landing_page', v_attr ->> 'referrer', coalesce((v_attr ->> 'captured_at')::timestamptz, now()))
      on conflict on constraint lead_attribution_lead_id_touch_key do update set
        utm_source = excluded.utm_source, utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign,
        utm_term = excluded.utm_term, utm_content = excluded.utm_content, gclid = excluded.gclid,
        fbclid = excluded.fbclid, landing_page = excluded.landing_page, referrer = excluded.referrer,
        captured_at = excluded.captured_at;
    end if;
  end loop;

  if coalesce((p ->> 'consent')::boolean, false) and nullif(btrim(p ->> 'consentText'), '') is not null then
    insert into public.consents (lead_id, email, purpose, granted, text, source, ip, user_agent)
    values (l.id, em, 'contacto_comercial', true, left(p ->> 'consentText', 2000),
            left(coalesce(p ->> 'page', 'escaparate'), 300), v_ip, left(p_user_agent, 300));
  end if;

  return jsonb_build_object('ok', true, 'lead_id', l.id, 'is_new', is_new, 'type', typ,
    'names', l.names, 'status', l.status, 'trials', l.trials);
end $$;
revoke execute on function public.api_submit_lead(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.api_submit_lead(jsonb, text, text) to service_role;

-- ════════════════ 20261126000100_enlace_de_siempre.sql ════════════════

-- El enlace de siempre de las parejas: /pareja/#llave=<clave>. Sirve todas las veces y desde cualquier
-- móvil, sin escribir nada (el de un solo uso obligaba a pedir otro al cambiar de móvil o al volver a
-- pulsar el del WhatsApp). La clave la cambia el equipo desde el panel si se la pasan a quien no debía.
-- Si ya instalaste la base de datos antes: pega SOLO este archivo en el editor SQL.

-- Cada fila ya existente recibe su propia clave (la función es volátil: se calcula fila a fila).
alter table public.couple_users
  add column access_key text not null default app.random_token(),
  add constraint couple_users_access_key_format check (access_key ~ '^[A-Za-z0-9_-]{24,}$');
create unique index couple_users_access_key_key on public.couple_users (access_key);
comment on column public.couple_users.access_key is 'Clave del enlace de siempre de la pareja (/pareja/#llave=…). Cambiarla anula el enlace anterior.';

-- ¿Este email es de una pareja con una boda activa? (para el email de acceso y el botón del panel)
-- Igual que antes, y ahora también devuelve su clave.
create or replace function public.api_couple_access(p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  select cu.id, cu.email, cu.name, cu.user_id, cu.access_key, w.config #> '{event,couple}' as couple
    into c
    from public.couple_users cu join public.weddings w on w.id = cu.wedding_id
   where lower(cu.email) = lower(btrim(p_email)) and w.status <> 'retirada'
   order by w.wedding_date nulls last limit 1;
  if c.id is null then return null; end if;
  update public.couple_users set last_link_at = now() where lower(email) = lower(btrim(p_email));
  return jsonb_build_object('email', c.email, 'name', c.name, 'user_id', c.user_id, 'couple', c.couple, 'access_key', c.access_key);
end $$;

-- ¿De quién es esta clave? Devuelve su email si la boda sigue activa (para entrar con el enlace de siempre).
create or replace function public.api_couple_key(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if p_key is null or length(p_key) < 24 then return null; end if;
  select cu.email into v_email
    from public.couple_users cu join public.weddings w on w.id = cu.wedding_id
   where cu.access_key = p_key and w.status <> 'retirada';
  if v_email is null then return null; end if;
  return jsonb_build_object('email', v_email);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.api_couple_access(text)', 'public.api_couple_key(text)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- ════════════════ 20261130000100_registro_visitas.sql ════════════════

-- Registro propio de visitas del escaparate (studio/app/registro.js → /api/registro).
-- Se ve en Panel › Registro (por día y por mes) y se exporta en Markdown. Guía: docs/REGISTRO.md
--
--   visit_sessions      una fila por visita con la analítica aceptada: origen, dispositivo, hasta qué
--                       paso de «Probar» llega, tiempo activo, si deja el móvil o reserva.
--   visit_events        lo que pasa en cada visita: páginas, clics, pasos, secciones, capas, errores.
--   visit_counts_anon   visitas SIN la analítica aceptada: solo números por día, sin identificar a nadie.
--
-- Solo escribe el servidor (api_registro, con la clave secreta). Solo leen los administradores del
-- panel. Se borra solo lo que tenga más de 400 días.

create table if not exists public.visit_sessions (
  id uuid primary key,
  visitor_id uuid,
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  day date not null default (now() at time zone 'Europe/Madrid')::date,
  preview boolean not null default false,
  source text not null default 'directo',
  utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text,
  click_id text,
  referrer_host text,
  landing_page text,
  device text, os text, browser text, screen text, viewport text, lang text, country text,
  visit_number integer not null default 1,
  first_seen date,
  pages integer not null default 0,
  events integer not null default 0,
  clicks integer not null default 0,
  errors integer not null default 0,
  max_step smallint not null default 1,
  lead boolean not null default false,
  reserva boolean not null default false,
  last_event text,
  active_seconds integer not null default 0
);
create index if not exists visit_sessions_day_idx on public.visit_sessions (day);

create table if not exists public.visit_events (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.visit_sessions (id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null,
  name text,
  page text,
  layer text,
  data jsonb
);
create index if not exists visit_events_session_idx on public.visit_events (session_id, at);
create index if not exists visit_events_kind_idx on public.visit_events (kind, at);

create table if not exists public.visit_counts_anon (
  day date not null,
  preview boolean not null default false,
  consent text not null,
  source text not null,
  device text not null,
  max_step smallint not null,
  visits integer not null default 0,
  primary key (day, preview, consent, source, device, max_step)
);

alter table public.visit_sessions enable row level security;
alter table public.visit_events enable row level security;
alter table public.visit_counts_anon enable row level security;
drop policy if exists visit_sessions_select on public.visit_sessions;
drop policy if exists visit_events_select on public.visit_events;
drop policy if exists visit_counts_anon_select on public.visit_counts_anon;
create policy visit_sessions_select on public.visit_sessions for select to authenticated using (app.is_admin());
create policy visit_events_select on public.visit_events for select to authenticated using (app.is_admin());
create policy visit_counts_anon_select on public.visit_counts_anon for select to authenticated using (app.is_admin());
revoke all on public.visit_sessions, public.visit_events, public.visit_counts_anon from anon;
grant select on public.visit_sessions, public.visit_events, public.visit_counts_anon to authenticated;

-- ── Guardar (lo llama /api/registro) ─────────────────────────
-- p: { sid, vid, active, visit: {...}, events: [{ k, n, p, l, d, ago, step }] } o { anon: {...} }
-- p_meta: lo que sabe el servidor: { country, device, os, browser, preview, bot }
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

  insert into public.visit_sessions as s (id, visitor_id, day, preview, source, utm_source, utm_medium, utm_campaign,
      utm_content, utm_term, click_id, referrer_host, landing_page, device, os, browser, screen, viewport, lang, country,
      visit_number, first_seen)
  values (v_sid, v_vid, v_today, v_prev,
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

-- Paso del embudo de cada evento. Lo mismo que lib/registro.js > stepOf (si cambias uno, cambia el otro).
create or replace function app.registro_step(p_name text) returns smallint
language sql immutable as $$
  select case
    when p_name in ('probar_abierto', 'estilos_abiertos') then 2
    when p_name in ('paso_generador', 'juego_abierto', 'juego_respuesta') then 3
    when p_name in ('juego_resultado', 'prueba_generada', 'estilo_elegido', 'prueba_abierta_compartida') then 4
    when p_name = 'movil_pedido' then 5
    when p_name in ('movil_dejado', 'lead_prueba') then 6
    when p_name in ('me_la_quedo', 'pagar_ya') then 7
    when p_name in ('reserva_desde_web', 'reserva_enviada') then 8
    else 1 end::smallint
$$;

-- ── Leer (Panel › Registro) ──────────────────────────────────
-- Todo lo agregado de un periodo (un mes o un día), en un solo jsonb.
create or replace function public.registro_resumen(p_desde date, p_hasta date, p_previews boolean default false)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  r jsonb;
begin
  if not app.is_admin() then raise exception 'Solo para administradores del panel.' using errcode = '42501'; end if;
  with _rs as materialized (
    select * from public.visit_sessions s where s.day between p_desde and p_hasta and (p_previews or not s.preview)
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

-- Las visitas de un día con todo lo que hicieron, para leerlas una a una.
create or replace function public.registro_dia(p_dia date, p_previews boolean default false, p_limit integer default 400)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select case when not app.is_admin() then null else coalesce(jsonb_agg(v order by v ->> 'started_at'), '[]'::jsonb) end from (
    select to_jsonb(s) || jsonb_build_object(
      'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'name', e.name, 'page', e.page, 'layer', e.layer, 'data', e.data) order by e.at, e.id), '[]'::jsonb)
                   from (select * from public.visit_events e where e.session_id = s.id order by e.at, e.id limit 400) e),
      'events_truncated', greatest(s.events - 400, 0)) as v
      from public.visit_sessions s
     where s.day = p_dia and (p_previews or not s.preview)
     order by s.started_at limit least(greatest(p_limit, 1), 2000)
  ) x
$$;

revoke execute on function public.api_registro(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.api_registro(jsonb, jsonb) to service_role;
revoke execute on function public.registro_resumen(date, date, boolean) from public, anon;
revoke execute on function public.registro_dia(date, boolean, integer) from public, anon;
grant execute on function public.registro_resumen(date, date, boolean) to authenticated, service_role;
grant execute on function public.registro_dia(date, boolean, integer) to authenticated, service_role;
grant execute on function app.registro_step(text) to anon, authenticated, service_role;

-- ════════════════ 20261201000100_cambios_antes_de_pagar.sql ════════════════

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

-- ════════════════ 20261201000200_sin_cambios_esencial.sql ════════════════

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

-- ════════════════ 20261201000300_datos_desde_seguimiento.sql ════════════════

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

-- ════════════════ 20261201000400_cambiar_tarifa.sql ════════════════

-- Cambiar de tarifa desde el seguimiento (decidido por Luis el 1/12/2026).
--
-- Hasta que pagan, la pareja se mueve cuando quiera entre Esencial, Completa y Atelier desde su página.
-- Si pulsaron «Me la quedo» (y pasó a Esencial) y luego quieren cambios, vuelven a la Completa con un
-- botón: se reabre la revisión y pueden pedir cambios otra vez.
--
-- Reglas:
--   · Solo antes de pagar (pedido pendiente de pago y nada pagado) y con la web sin publicar.
--   · A una tarifa sin rondas (Esencial) solo si no han pedido cambios de diseño (los «No se hará» no cuentan).
--   · A una tarifa con menos rondas, solo si no han usado más de las que tiene.
--   · Pasar a una tarifa con cambios reabre la revisión: quita el «Me la quedo» y la tarea de cobrar y publicar.
--   · Atelier es «desde»: se pone su precio base y Luis tiene una tarea para hablar con ellos.
--
-- Cambia:
--   · app.tracking_tiers(pedido)       las tarifas que pueden elegir, la suya y por qué no alguna.
--   · api_tracking_tiers(código)       lo mismo para su página (la API lo añade a lo que devuelve).
--   · api_tracking_tier(código, tarifa) el cambio: la línea del pedido (el total se recalcula solo) y el lead.

create or replace function app.tracking_tiers(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cur public.products;
  used integer;
  any_change boolean;
  locked text;
begin
  if o.id is null then return null; end if;
  select pr.* into cur from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  locked := case
    when o.status in ('cancelado', 'reembolsado', 'borrador') then 'cerrado'
    when o.status <> 'pendiente_pago' or o.paid_cents > 0 then 'pagado'
    when exists (select 1 from public.weddings w where w.id = o.wedding_id and w.status in ('publicada', 'archivada')) then 'publicada'
    when cur.id is null then 'sin_tarifa' end;
  select count(distinct r.proposal_id) into used from public.change_requests r
   where r.order_id = o.id and r.kind = 'cambio' and r.proposal_id is not null and r.status <> 'descartado';
  any_change := exists (select 1 from public.change_requests r where r.order_id = o.id and r.kind = 'cambio' and r.status <> 'descartado');
  return jsonb_build_object('current', cur.code, 'locked', locked, 'used', used,
    'options', coalesce((select jsonb_agg(jsonb_build_object(
        'code', p.code, 'name', p.name, 'price_cents', p.price_cents, 'from', p.price_is_from,
        'rounds', p.revision_rounds, 'includes', p.includes, 'current', p.id = cur.id,
        'blocked', case when p.id = cur.id then null
                        when p.revision_rounds = 0 and any_change then 'cambios'
                        when p.revision_rounds is not null and used > p.revision_rounds then 'rondas' end)
        order by p.sort, p.price_cents)
      from public.products p where p.kind = 'plan' and (p.active or p.id = cur.id)), '[]'::jsonb));
end $$;
grant execute on function app.tracking_tiers(public.orders) to service_role;

create or replace function public.api_tracking_tiers(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return app.tracking_tiers(app.order_by_code(p_code));
end $$;

create or replace function public.api_tracking_tier(p_code text, p_tier text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  t jsonb;
  opt jsonb;
  prod public.products;
  cur public.products;
  ln public.order_lines;
  pr public.wedding_proposals;
  reopened boolean := false;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into o from public.orders where id = o.id for update;
  t := app.tracking_tiers(o);
  if t ->> 'locked' is not null then return jsonb_build_object('ok', false, 'error', t ->> 'locked'); end if;
  select * into prod from public.products where code = p_tier and kind = 'plan' and active;
  if prod.id is null then return jsonb_build_object('ok', false, 'error', 'tarifa'); end if;
  if prod.code = t ->> 'current' then
    return jsonb_build_object('ok', true, 'repetido', true, 'to', prod.name, 'total_cents', o.total_cents);
  end if;
  select x.value into opt from jsonb_array_elements(t -> 'options') x where x.value ->> 'code' = prod.code;
  if opt ->> 'blocked' is not null then return jsonb_build_object('ok', false, 'error', opt ->> 'blocked'); end if;

  select ol.* into ln from public.order_lines ol join public.products p on p.id = ol.product_id
   where ol.order_id = o.id and p.kind = 'plan' order by ol.position limit 1;
  select * into cur from public.products where id = ln.product_id;
  update public.order_lines set product_id = prod.id, description = 'Web de boda · ' || prod.name,
         unit_price_cents = prod.price_cents, vat_rate_bp = prod.vat_rate_bp
   where id = ln.id;

  -- A una tarifa con cambios: si ya habían dicho «Me la quedo», vuelven a revisar y pueden pedir cambios.
  if prod.revision_rounds is distinct from 0 then
    select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
    if o.approved_at is not null or pr.approved_at is not null then
      update public.orders set approved_at = null where id = o.id;
      if pr.approved_at is not null then update public.wedding_proposals set approved_at = null where id = pr.id; end if;
      perform app.close_auto_task('publicar:' || o.id);
      reopened := true;
    end if;
  end if;
  update public.leads set tier = prod.code where id = o.lead_id;

  select * into o from public.orders where id = o.id;
  nm := app.order_names(o);
  perform app.log_activity('reserva', 'Cambian de tarifa desde su página: de ' || cur.name || ' a ' || prod.name
      || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents) || ')'
      || case when reopened then '. Quitan el «Me la quedo» para pedir cambios' else '' end,
    null, jsonb_build_object('de', cur.code, 'a', prod.code), o.lead_id, o.client_id, o.wedding_id, o.id);
  if prod.price_is_from then
    perform app.auto_task('tarifa:' || o.id, 'Hablar con ' || nm || ': han elegido ' || prod.name,
      'Lo han elegido desde su página de seguimiento. El pedido queda en ' || app.eur(o.total_cents)
        || ' (precio desde): si el diseño cuesta más, ajusta la línea del pedido antes de que paguen.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  else
    perform app.close_auto_task('tarifa:' || o.id);
  end if;
  return jsonb_build_object('ok', true, 'from', cur.name, 'to', prod.name, 'from_price', prod.price_is_from,
    'rounds', prod.revision_rounds, 'reopened', reopened, 'total_cents', o.total_cents, 'names', nm,
    'number', o.number, 'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;

grant execute on function public.api_tracking_tiers(text) to service_role;
grant execute on function public.api_tracking_tier(text, text) to service_role;
revoke execute on function public.api_tracking_tiers(text) from public, anon, authenticated;
revoke execute on function public.api_tracking_tier(text, text) from public, anon, authenticated;

-- ════════════════ 20261201000500_registro_seguimiento.sql ════════════════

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

-- ════════════════ 20261201000600_reserva_directa.sql ════════════════

-- Reservar y entrar directamente en su página (decidido por Luis el 1/12/2026).
--
-- Antes, una reserva del escaparate solo apuntaba el contacto y Luis les escribía por WhatsApp con su
-- enlace (el panel creaba el pedido al abrir ese mensaje). Ahora, al reservar, el servidor crea su
-- ficha de cliente y su pedido con la tarifa elegida, y el escaparate les lleva a su página de
-- seguimiento: Esencial, directos al pago; Completa y Atelier, a «¿Qué queréis cambiar?».
--
-- Cambia:
--   · app.reservation_order(lead, origen)   crea (o devuelve) el pedido de una reserva. Lo que hacía
--                                            panel_reservation_order, ahora compartido.
--   · panel_reservation_order(lead)          igual que antes (el panel, con «Mandarles su enlace»).
--   · api_reservation_order(lead)            nuevo, solo desde el servidor (/api/lead al reservar).

create or replace function app.reservation_order(p_lead_id uuid, p_auto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  c public.clients;
  o public.orders;
  prod public.products;
begin
  select * into l from public.leads where id = p_lead_id for update;
  if l.id is null then return jsonb_build_object('ok', false, 'error', 'lead'); end if;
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
    perform app.log_activity('sistema', 'Convertido en cliente' || case when p_auto then ' al reservar' else '' end, null, '{}'::jsonb, l.id, c.id);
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
  perform app.log_activity('reserva',
    case when p_auto then 'Han reservado y ya están en su página: ' else 'Pedido creado para mandarles su enlace: ' end
      || prod.name || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents) || ')',
    null, jsonb_build_object('pedido', o.number), l.id, c.id, o.wedding_id, o.id);
  -- Atelier es «desde»: hay que hablar con ellos del diseño y del precio antes de que paguen.
  if prod.price_is_from then
    perform app.auto_task('tarifa:' || o.id, 'Hablar con ' || app.order_names(o) || ': han reservado ' || prod.name,
      'Han reservado desde el escaparate. El pedido queda en ' || app.eur(o.total_cents)
        || ' (precio desde): si el diseño cuesta más, ajusta la línea del pedido antes de que paguen.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'created', true, 'tracking_code', o.tracking_code, 'number', o.number, 'order_id', o.id);
end $$;
revoke execute on function app.reservation_order(uuid, boolean) from public, anon, authenticated;

create or replace function public.panel_reservation_order(p_lead_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform app.require_staff();
  r := app.reservation_order(p_lead_id, false);
  if r ->> 'error' = 'lead' then raise exception 'Lead no encontrado.'; end if;
  return r;
end $$;
revoke execute on function public.panel_reservation_order(uuid) from public, anon;
grant execute on function public.panel_reservation_order(uuid) to authenticated;

-- Al reservar en el escaparate (/api/lead): solo reservas de verdad, con tarifa.
create or replace function public.api_reservation_order(p_lead_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  if not exists (select 1 from public.leads where id = p_lead_id and reserved_at is not null) then
    return jsonb_build_object('ok', false, 'error', 'sin_reserva');
  end if;
  return app.reservation_order(p_lead_id, true);
end $$;
revoke execute on function public.api_reservation_order(uuid) from public, anon, authenticated;
grant execute on function public.api_reservation_order(uuid) to service_role;

-- ════════════════ 20261201000700_precio_lanzamiento.sql ════════════════

-- Precio de lanzamiento y descuento por «web de ejemplo» (decidido por Luis el 1/12/2026).
--
-- Las 10 primeras parejas que reservan en diciembre de 2026 pagan Esencial 59 € y Completa 99 € (IVA
-- incluido). Atelier no cambia. Además, si marcan la casilla «Podéis enseñar nuestra web como ejemplo»
-- en su página de seguimiento, 10 € menos. Sin precio tachado: se dice «Precio de lanzamiento».
--
-- «Ejemplo» quiere decir (lo que acordamos con Luis): capturas o vídeo de su web, con sus fotos y su
-- diseño, en la web de WeddingWebs, en Instagram y en anuncios. Nunca invitados, teléfonos, emails ni
-- direcciones; los nombres se cambian por otros inventados salvo que quieran los suyos. Pueden quitarlo
-- cuando quieran: se quita de la web, no se hacen usos nuevos y se borran las publicaciones que pidan.
-- Los 10 € no se devuelven.
--
-- Cambia:
--   · orders.launch, example_at, example_off_at   si el pedido tiene precio de lanzamiento y su permiso.
--   · ajuste «lanzamiento»                         activo, hasta, plazas, precios y descuento (Panel o SQL).
--   · app.launch_state() / app.plan_price()        plazas que quedan y precio de una tarifa en un pedido.
--   · app.reservation_order                        al reservar con plazas, pedido con precio de lanzamiento.
--   · app.keep_as_is, app.tracking_tiers, api_tracking_tier   usan el precio del pedido (lanzamiento o no).
--   · api_products                                 precios de lanzamiento mientras haya plazas.
--   · api_launch()                                 plazas que quedan, para el escaparate.
--   · api_tracking_launch(código)                  precio de lanzamiento y casilla de ejemplo, para su página.
--   · api_tracking_example(código, sí/no)          marcar o quitar la casilla (línea de descuento si no han pagado).

alter table public.orders add column if not exists launch boolean not null default false;
alter table public.orders add column if not exists example_at timestamptz;
alter table public.orders add column if not exists example_off_at timestamptz;
comment on column public.orders.launch is 'Pedido con precio de lanzamiento (cuenta como una de las plazas).';
comment on column public.orders.example_at is 'Cuándo nos dieron permiso para enseñar su web como ejemplo.';
comment on column public.orders.example_off_at is 'Cuándo lo quitaron (si es posterior a example_at, ya no hay permiso).';

alter table public.consents drop constraint if exists consents_purpose_check;
alter table public.consents add constraint consents_purpose_check check (purpose in (
  'contacto_comercial', 'cookies_publicidad', 'cookies_analitica', 'tratamiento_invitados', 'inicio_inmediato',
  'web_ejemplo'));

insert into public.settings (key, value, description) values ('lanzamiento',
  '{"activo": true, "hasta": "2026-12-31T23:59:59+01:00", "plazas": 10,
    "precios": {"tal-cual": 5900, "con-cambios": 9900}, "ejemplo_cents": 1000}'::jsonb,
  'Precio de lanzamiento: plazas, hasta cuándo, precios por tarifa (céntimos, IVA incluido) y descuento por dejarnos enseñar su web como ejemplo.')
on conflict (key) do nothing;

create or replace function app.launch_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s jsonb := coalesce(app.setting('lanzamiento'), '{}'::jsonb);
  plazas integer := coalesce((s ->> 'plazas')::integer, 0);
  hasta timestamptz := nullif(s ->> 'hasta', '')::timestamptz;
  used integer;
begin
  select count(*) into used from public.orders where launch and status not in ('cancelado', 'reembolsado', 'borrador');
  return jsonb_build_object(
    'active', coalesce((s ->> 'activo')::boolean, false) and (hasta is null or now() <= hasta) and used < plazas,
    'plazas', plazas, 'left', greatest(plazas - used, 0), 'hasta', hasta,
    'precios', coalesce(s -> 'precios', '{}'::jsonb), 'ejemplo_cents', coalesce((s ->> 'ejemplo_cents')::integer, 0));
end $$;
revoke execute on function app.launch_state() from public, anon, authenticated;

-- Precio de una tarifa en un pedido: el de lanzamiento si el pedido lo tiene y la tarifa entra.
create or replace function app.plan_price(p public.products, p_launch boolean) returns integer
language sql stable security definer set search_path = '' as $$
  select case when p_launch and (app.setting('lanzamiento') -> 'precios' ->> p.code) is not null
              then (app.setting('lanzamiento') -> 'precios' ->> p.code)::integer
              else p.price_cents end
$$;
revoke execute on function app.plan_price(public.products, boolean) from public, anon, authenticated;

-- ── Reservar: con plazas libres, el pedido entra con precio de lanzamiento ──

create or replace function app.reservation_order(p_lead_id uuid, p_auto boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  c public.clients;
  o public.orders;
  prod public.products;
  launch boolean;
begin
  select * into l from public.leads where id = p_lead_id for update;
  if l.id is null then return jsonb_build_object('ok', false, 'error', 'lead'); end if;
  select x.* into o from public.orders x
   where (x.lead_id = l.id or (l.client_id is not null and x.client_id = l.client_id))
     and x.status not in ('cancelado', 'reembolsado', 'borrador')
   order by x.created_at desc limit 1;
  if o.id is not null then
    return jsonb_build_object('ok', true, 'created', false, 'tracking_code', o.tracking_code, 'number', o.number, 'order_id', o.id);
  end if;
  select * into prod from public.products where code = l.tier and kind = 'plan' and active;
  if prod.id is null then return jsonb_build_object('ok', false, 'error', 'tarifa'); end if;
  -- Las plazas se cuentan con el bloqueo puesto, para que no se cuelen dos en la última.
  perform pg_advisory_xact_lock(hashtext('lanzamiento'));
  launch := (app.launch_state() ->> 'active')::boolean and (app.launch_state() -> 'precios' ->> prod.code) is not null;

  if l.client_id is not null then select * into c from public.clients where id = l.client_id; end if;
  if c.id is null then
    insert into public.clients (display_name, email, phone)
    values (coalesce(nullif(btrim(l.names), ''), l.email, l.phone), nullif(lower(btrim(coalesce(l.email, ''))), ''), l.phone)
    returning * into c;
    perform app.log_activity('sistema', 'Convertido en cliente' || case when p_auto then ' al reservar' else '' end, null, '{}'::jsonb, l.id, c.id);
  end if;
  update public.leads set client_id = c.id, status = case when status = 'ganado' then status else 'esperando_pago' end where id = l.id;
  update public.weddings set client_id = c.id where lead_id = l.id and client_id is null;

  insert into public.orders (client_id, lead_id, status, source, wedding_id, launch)
  values (c.id, l.id, 'pendiente_pago', 'escaparate',
          (select w.id from public.weddings w where w.lead_id = l.id and w.status <> 'archivada' order by w.created_at desc limit 1),
          launch)
  returning * into o;
  insert into public.order_lines (order_id, product_id, description, unit_price_cents, vat_rate_bp)
  values (o.id, prod.id, 'Web de boda · ' || prod.name, app.plan_price(prod, launch), prod.vat_rate_bp);
  select * into o from public.orders where id = o.id;
  perform app.log_activity('reserva',
    case when p_auto then 'Han reservado y ya están en su página: ' else 'Pedido creado para mandarles su enlace: ' end
      || prod.name || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents)
      || case when launch then ', precio de lanzamiento' else '' end || ')',
    null, jsonb_build_object('pedido', o.number, 'lanzamiento', launch), l.id, c.id, o.wedding_id, o.id);
  -- Atelier es «desde»: hay que hablar con ellos del diseño y del precio antes de que paguen.
  if prod.price_is_from then
    perform app.auto_task('tarifa:' || o.id, 'Hablar con ' || app.order_names(o) || ': han reservado ' || prod.name,
      'Han reservado desde el escaparate. El pedido queda en ' || app.eur(o.total_cents)
        || ' (precio desde): si el diseño cuesta más, ajusta la línea del pedido antes de que paguen.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;
  return jsonb_build_object('ok', true, 'created', true, 'tracking_code', o.tracking_code, 'number', o.number, 'order_id', o.id);
end $$;
revoke execute on function app.reservation_order(uuid, boolean) from public, anon, authenticated;

-- ── Los precios de su pedido: los de lanzamiento si lo tienen ──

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
    'total_cents', o.total_cents - ln.total_cents + ln.quantity * price);
end $$;
grant execute on function app.keep_as_is(public.orders) to service_role;

create or replace function app.tracking_tiers(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cur public.products;
  used integer;
  any_change boolean;
  locked text;
begin
  if o.id is null then return null; end if;
  select pr.* into cur from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  locked := case
    when o.status in ('cancelado', 'reembolsado', 'borrador') then 'cerrado'
    when o.status <> 'pendiente_pago' or o.paid_cents > 0 then 'pagado'
    when exists (select 1 from public.weddings w where w.id = o.wedding_id and w.status in ('publicada', 'archivada')) then 'publicada'
    when cur.id is null then 'sin_tarifa' end;
  select count(distinct r.proposal_id) into used from public.change_requests r
   where r.order_id = o.id and r.kind = 'cambio' and r.proposal_id is not null and r.status <> 'descartado';
  any_change := exists (select 1 from public.change_requests r where r.order_id = o.id and r.kind = 'cambio' and r.status <> 'descartado');
  return jsonb_build_object('current', cur.code, 'locked', locked, 'used', used,
    'options', coalesce((select jsonb_agg(jsonb_build_object(
        'code', p.code, 'name', p.name, 'price_cents', app.plan_price(p, o.launch), 'from', p.price_is_from,
        'launch', app.plan_price(p, o.launch) <> p.price_cents,
        'rounds', p.revision_rounds, 'includes', p.includes, 'current', p.id = cur.id,
        'blocked', case when p.id = cur.id then null
                        when p.revision_rounds = 0 and any_change then 'cambios'
                        when p.revision_rounds is not null and used > p.revision_rounds then 'rondas' end)
        order by p.sort, p.price_cents)
      from public.products p where p.kind = 'plan' and (p.active or p.id = cur.id)), '[]'::jsonb));
end $$;
grant execute on function app.tracking_tiers(public.orders) to service_role;

create or replace function public.api_tracking_tier(p_code text, p_tier text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  t jsonb;
  opt jsonb;
  prod public.products;
  cur public.products;
  ln public.order_lines;
  pr public.wedding_proposals;
  reopened boolean := false;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into o from public.orders where id = o.id for update;
  t := app.tracking_tiers(o);
  if t ->> 'locked' is not null then return jsonb_build_object('ok', false, 'error', t ->> 'locked'); end if;
  select * into prod from public.products where code = p_tier and kind = 'plan' and active;
  if prod.id is null then return jsonb_build_object('ok', false, 'error', 'tarifa'); end if;
  if prod.code = t ->> 'current' then
    return jsonb_build_object('ok', true, 'repetido', true, 'to', prod.name, 'total_cents', o.total_cents);
  end if;
  select x.value into opt from jsonb_array_elements(t -> 'options') x where x.value ->> 'code' = prod.code;
  if opt ->> 'blocked' is not null then return jsonb_build_object('ok', false, 'error', opt ->> 'blocked'); end if;

  select ol.* into ln from public.order_lines ol join public.products p on p.id = ol.product_id
   where ol.order_id = o.id and p.kind = 'plan' order by ol.position limit 1;
  select * into cur from public.products where id = ln.product_id;
  update public.order_lines set product_id = prod.id, description = 'Web de boda · ' || prod.name,
         unit_price_cents = app.plan_price(prod, o.launch), vat_rate_bp = prod.vat_rate_bp
   where id = ln.id;

  -- A una tarifa con cambios: si ya habían dicho «Me la quedo», vuelven a revisar y pueden pedir cambios.
  if prod.revision_rounds is distinct from 0 then
    select * into pr from public.wedding_proposals where wedding_id = o.wedding_id order by number desc limit 1;
    if o.approved_at is not null or pr.approved_at is not null then
      update public.orders set approved_at = null where id = o.id;
      if pr.approved_at is not null then update public.wedding_proposals set approved_at = null where id = pr.id; end if;
      perform app.close_auto_task('publicar:' || o.id);
      reopened := true;
    end if;
  end if;
  update public.leads set tier = prod.code where id = o.lead_id;

  select * into o from public.orders where id = o.id;
  nm := app.order_names(o);
  perform app.log_activity('reserva', 'Cambian de tarifa desde su página: de ' || cur.name || ' a ' || prod.name
      || ' (' || case when prod.price_is_from then 'desde ' else '' end || app.eur(o.total_cents) || ')'
      || case when reopened then '. Quitan el «Me la quedo» para pedir cambios' else '' end,
    null, jsonb_build_object('de', cur.code, 'a', prod.code), o.lead_id, o.client_id, o.wedding_id, o.id);
  if prod.price_is_from then
    perform app.auto_task('tarifa:' || o.id, 'Hablar con ' || nm || ': han elegido ' || prod.name,
      'Lo han elegido desde su página de seguimiento. El pedido queda en ' || app.eur(o.total_cents)
        || ' (precio desde): si el diseño cuesta más, ajusta la línea del pedido antes de que paguen.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  else
    perform app.close_auto_task('tarifa:' || o.id);
  end if;
  return jsonb_build_object('ok', true, 'from', cur.name, 'to', prod.name, 'from_price', prod.price_is_from,
    'rounds', prod.revision_rounds, 'reopened', reopened, 'total_cents', o.total_cents, 'names', nm,
    'number', o.number, 'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;

-- ── Escaparate: precios de lanzamiento mientras queden plazas ──

create or replace function public.api_products() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  st jsonb;
begin
  if not app.is_service() then return '[]'::jsonb; end if;
  st := app.launch_state();
  return coalesce((select jsonb_agg(jsonb_build_object(
    'code', p.code, 'name', p.name, 'description', p.description,
    'price_cents', app.plan_price(p, (st ->> 'active')::boolean),
    'launch', (st ->> 'active')::boolean and (st -> 'precios' ->> p.code) is not null,
    'price_is_from', p.price_is_from, 'includes', p.includes, 'kind', p.kind,
    'online_checkout', p.online_checkout and not p.price_is_from, 'revision_rounds', p.revision_rounds) order by p.sort)
    from public.products p where p.active), '[]'::jsonb);
end $$;

create or replace function public.api_launch() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st jsonb;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  st := app.launch_state();
  return jsonb_build_object('active', st -> 'active', 'left', st -> 'left', 'plazas', st -> 'plazas',
    'hasta', st -> 'hasta', 'ejemplo_cents', st -> 'ejemplo_cents');
end $$;

-- ── Su página: precio de lanzamiento y casilla «web de ejemplo» ──

create or replace function app.example_state(o public.orders) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cents integer := coalesce((app.setting('lanzamiento') ->> 'ejemplo_cents')::integer, 0);
  unpaid boolean := o.status = 'pendiente_pago' and o.paid_cents = 0;
  plan public.products;
begin
  if o.id is null then return null; end if;
  select pr.* into plan from public.order_lines ol join public.products pr on pr.id = ol.product_id
   where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
  return jsonb_build_object(
    'launch', o.launch and plan.id is not null and app.plan_price(plan, true) <> plan.price_cents
              and exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = plan.id
                            and ol.unit_price_cents = app.plan_price(plan, true)),
    'example', jsonb_build_object(
      -- La casilla sale a quien tiene precio de lanzamiento, o a quien ya nos dio permiso (para poder quitarlo).
      'available', o.status not in ('cancelado', 'reembolsado', 'borrador') and (o.launch or o.example_at is not null),
      'on', o.example_at is not null and (o.example_off_at is null or o.example_off_at < o.example_at),
      'discount_cents', case when o.launch then cents else 0 end,
      'applied', exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id is null
                           and ol.description = 'Descuento: web de ejemplo'),
      'unpaid', unpaid));
end $$;
revoke execute on function app.example_state(public.orders) from public, anon, authenticated;

create or replace function public.api_tracking_launch(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  return app.example_state(app.order_by_code(p_code));
end $$;

create or replace function public.api_tracking_example(p_code text, p_on boolean, p_text text default null,
  p_ip text default null, p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  st jsonb;
  was boolean;
  cents integer;
  vat integer;
  has_line boolean;
  v_ip inet;
  nm text;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  select * into o from public.orders where id = o.id for update;
  st := app.example_state(o);
  if not (st -> 'example' ->> 'available')::boolean then return jsonb_build_object('ok', false, 'error', 'no_disponible'); end if;
  was := (st -> 'example' ->> 'on')::boolean;
  if was = p_on then return jsonb_build_object('ok', true, 'repetido', true, 'total_cents', o.total_cents); end if;
  cents := (st -> 'example' ->> 'discount_cents')::integer;
  has_line := (st -> 'example' ->> 'applied')::boolean;
  nm := app.order_names(o);

  if p_on then
    update public.orders set example_at = now(), example_off_at = null where id = o.id;
    -- El descuento solo se puede poner antes de pagar.
    if (st -> 'example' ->> 'unpaid')::boolean and cents > 0 and not has_line then
      select ol.vat_rate_bp into vat from public.order_lines ol join public.products pr on pr.id = ol.product_id
       where ol.order_id = o.id and pr.kind = 'plan' order by ol.position limit 1;
      insert into public.order_lines (order_id, product_id, position, description, unit_price_cents, vat_rate_bp)
      values (o.id, null, 1, 'Descuento: web de ejemplo', -cents, coalesce(vat, 2100));
    end if;
    perform app.close_auto_task('ejemplo:' || o.id);
  else
    update public.orders set example_off_at = now() where id = o.id;
    -- Si aún no han pagado, el descuento se va con el permiso. Si ya pagaron, no se devuelve.
    if (st -> 'example' ->> 'unpaid')::boolean and has_line then
      delete from public.order_lines where order_id = o.id and product_id is null and description = 'Descuento: web de ejemplo';
    end if;
    perform app.auto_task('ejemplo:' || o.id, 'Dejar de enseñar la web de ' || nm || ' como ejemplo',
      'Han quitado el permiso desde su página. Quítala de la web de WeddingWebs, no la uses en nada nuevo '
        || '(Instagram, anuncios) y, si lo piden, borra lo ya publicado.', now(),
      o.lead_id, o.client_id, o.wedding_id, o.id);
  end if;

  begin v_ip := nullif(p_ip, '')::inet; exception when others then v_ip := null; end;
  insert into public.consents (lead_id, client_id, email, purpose, granted, text, source, ip, user_agent)
  values (o.lead_id, o.client_id, (select c.email from public.clients c where c.id = o.client_id), 'web_ejemplo', p_on,
          coalesce(nullif(left(btrim(coalesce(p_text, '')), 2000), ''), 'Podéis enseñar nuestra web como ejemplo.'),
          'seguimiento ' || o.number, v_ip, left(p_user_agent, 300));

  select * into o from public.orders where id = o.id;
  perform app.log_activity('reserva',
    case when p_on then 'Nos dejan enseñar su web como ejemplo' else 'Quitan el permiso para enseñar su web como ejemplo' end
      || case when (st -> 'example' ->> 'unpaid')::boolean and cents > 0
              then ' (pedido: ' || app.eur(o.total_cents) || ')' else '' end,
    null, jsonb_build_object('pedido', o.number), o.lead_id, o.client_id, o.wedding_id, o.id);
  return jsonb_build_object('ok', true, 'on', p_on, 'total_cents', o.total_cents, 'names', nm, 'number', o.number,
    'client_id', o.client_id, 'wedding_id', o.wedding_id);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.api_products()', 'public.api_launch()', 'public.api_tracking_launch(text)',
    'public.api_tracking_example(text, boolean, text, text, text)', 'public.api_tracking_tier(text, text)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- ════════════════ 20261213000100_respuesta_rapida.sql ════════════════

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

-- ════════════════ 20261215000100_avisar_cada_lead.sql ════════════════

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

-- ════════════════ 20261216000100_extras.sql ════════════════

-- Extras opcionales al reservar (16/12/2026, hilo «Hacer que la oferta gane a las webs gratis»).
--
-- Al reservar (escaparate: «Me la quedo» y el formulario de tarifas) y en su página de seguimiento,
-- antes de pagar, la pareja puede añadir extras con precio cerrado (IVA incluido). Cada extra es una
-- línea de su pedido con un producto kind = 'extra'. Los precios viven en products, como las tarifas:
-- se cambian en Panel › Ajustes › Tarifas (y el escaparate los lee de /api/productos).
--
-- Precios aprobados por Luis el 16/12/2026 (se cambian en el panel):
--   · invitacion-qr    Invitación imprimible con QR        15 €
--   · dominio-propio   Dominio propio (.es, 1 año)          25 €
--   · segundo-idioma   Segundo idioma                      29 €
--   · entrega-24h      Entrega en 24 horas                 29 €
--
-- Cambia:
--   · 4 productos kind = 'extra' (si ya existen con ese código, no se tocan).
--   · app.order_extras(pedido)                       los extras activos y si el pedido los lleva.
--   · api_tracking_extras(código, extras, solo_añadir)  lee (extras = null) o deja el pedido con esos
--                                                      extras. Solo pedidos pendientes de pago y sin
--                                                      nada pagado. solo_añadir = true (al reservar):
--                                                      añade, nunca quita.
--   · precio de Navidad (ajuste «lanzamiento»): hasta el 31 de enero de 2027 o 10 plazas, lo que
--     llegue antes (Luis, 16/12/2026). Solo si sigue con la fecha de diciembre de la primera vez.
-- No toca app.reservation_order ni api_submit_lead: /api/lead llama a esto después de crear el pedido.

insert into public.products (code, name, description, kind, price_cents, price_is_from, includes, sort, active) values
  ('invitacion-qr', 'Invitación imprimible con QR',
   'Una invitación con vuestro diseño y un código QR que lleva a vuestra web, lista para imprimir o mandar por WhatsApp.',
   'extra', 1500, false, '[]', 21, true),
  ('dominio-propio', 'Dominio propio',
   'Vuestra web en una dirección solo vuestra (por ejemplo, luciaymartin.es). Incluye el primer año.',
   'extra', 2500, false, '[]', 22, true),
  ('segundo-idioma', 'Segundo idioma',
   'Toda la web también en otro idioma, para la familia o los amigos de fuera. Cada invitado la abre en el suyo.',
   'extra', 2900, false, '[]', 23, true),
  ('entrega-24h', 'Entrega en 24 horas',
   'Vuestra primera versión en 24 horas desde que tenemos vuestros datos y fotos (días laborables).',
   'extra', 2900, false, '[]', 24, true)
on conflict (code) do nothing;

-- Los extras activos (y los que ya lleva el pedido aunque se hayan desactivado), con si los lleva.
create or replace function app.order_extras(o public.orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', p.code, 'name', p.name, 'description', p.description, 'price_cents',
      coalesce((select ol.unit_price_cents from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id limit 1), p.price_cents),
      'on', exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id))
    order by p.sort, p.price_cents), '[]'::jsonb)
  from public.products p
  where p.kind = 'extra'
    and (p.active or exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id))
$$;
revoke execute on function app.order_extras(public.orders) from public, anon, authenticated;

create or replace function public.api_tracking_extras(p_code text, p_extras text[] default null, p_only_add boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  editable boolean;
  want text[];
  added text[] := '{}';
  removed text[] := '{}';
  p public.products;
  pos integer;
begin
  if not app.is_service() then raise exception 'Solo desde el servidor.' using errcode = '42501'; end if;
  o := app.order_by_code(p_code);
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'no_existe'); end if;
  editable := o.status = 'pendiente_pago' and o.paid_cents = 0;

  if p_extras is not null then
    if not editable then return jsonb_build_object('ok', false, 'error', 'pagado'); end if;
    select * into o from public.orders where id = o.id for update;
    -- Solo códigos de extras activos, o que ya llevan aunque se hayan desactivado (lo demás se ignora).
    select coalesce(array_agg(distinct x.code), '{}') into want
      from public.products x
     where x.kind = 'extra' and x.code = any(p_extras)
       and (x.active or exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = x.id));
    if not p_only_add then
      with gone as (
        delete from public.order_lines ol using public.products x
         where ol.order_id = o.id and ol.product_id = x.id and x.kind = 'extra' and not (x.code = any(want))
        returning x.name)
      select coalesce(array_agg(name), '{}') into removed from gone;
    end if;
    select coalesce(max(position), 0) into pos from public.order_lines where order_id = o.id;
    for p in select * from public.products x where x.code = any(want) order by x.sort loop
      continue when exists (select 1 from public.order_lines ol where ol.order_id = o.id and ol.product_id = p.id);
      pos := pos + 1;
      insert into public.order_lines (order_id, product_id, position, description, unit_price_cents, vat_rate_bp)
      values (o.id, p.id, pos, 'Extra · ' || p.name, p.price_cents, p.vat_rate_bp);
      added := added || p.name;
    end loop;
    select * into o from public.orders where id = o.id;
    if cardinality(added) > 0 or cardinality(removed) > 0 then
      perform app.log_activity('reserva',
        concat_ws('. ',
          case when cardinality(added) > 0 then 'Añaden extras: ' || array_to_string(added, ', ') end,
          case when cardinality(removed) > 0 then 'Quitan extras: ' || array_to_string(removed, ', ') end)
          || ' (pedido ' || app.eur(o.total_cents) || ')',
        null, jsonb_build_object('añadidos', to_jsonb(added), 'quitados', to_jsonb(removed)),
        o.lead_id, o.client_id, o.wedding_id, o.id);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'editable', editable, 'options', app.order_extras(o),
    'added', to_jsonb(added), 'removed', to_jsonb(removed), 'total_cents', o.total_cents,
    'number', o.number, 'names', app.order_names(o), 'wedding_id', o.wedding_id, 'client_id', o.client_id);
end $$;
revoke execute on function public.api_tracking_extras(text, text[], boolean) from public, anon, authenticated;
grant execute on function public.api_tracking_extras(text, text[], boolean) to service_role;

-- Precio de Navidad hasta el 31 de enero (decisión 3 del plan de arranque, aprobada por Luis el 16/12/2026).
update public.settings
   set value = jsonb_set(value, '{hasta}', '"2027-01-31T23:59:59+01:00"')
 where key = 'lanzamiento' and value ->> 'hasta' like '2026-12-31%';

-- ════════════════ 20261216000200_profesionales.sql ════════════════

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

-- ════════════════ 20261216000300_lista_invitados.sql ════════════════

-- WeddingWebs · Lista de invitados tipo Excel (panel de la pareja › Invitados).
--
-- Si ya instalaste la base de datos antes: pega SOLO este archivo en el editor SQL.
--
-- Cada fila de la lista es una invitación (guest_groups): una persona, una pareja o una familia.
-- Nombre y apellidos son fijos (con ellos se emparejan las respuestas de la web) y van en `name`;
-- pax = seats, niños = children_seats. Todo lo demás lo deciden ellos: columnas propias
-- (De quién, Mesa, Alergias…) que se guardan en guest_groups.extra, y su definición en
-- guest_list_settings.columns. No cambia nada de lo que ya había.

alter table public.guest_groups
  add column if not exists extra jsonb not null default '{}'::jsonb;
alter table public.guest_groups drop constraint if exists guest_groups_extra_check;
alter table public.guest_groups
  add constraint guest_groups_extra_check check (jsonb_typeof(extra) = 'object' and pg_column_size(extra) < 16000);
comment on column public.guest_groups.extra is
  'Lo que la pareja apunta en sus columnas propias: {"<id de columna>": valor}. Y _nombre/_apellidos para separar el nombre.';

-- Las columnas de la lista de cada boda: [{id, name, type: text|choice|check|number, options: [..]}].
create table if not exists public.guest_list_settings (
  wedding_id uuid primary key references public.weddings(id) on delete cascade,
  columns jsonb not null default '[]'::jsonb check (jsonb_typeof(columns) = 'array' and pg_column_size(columns) < 16000),
  updated_at timestamptz not null default now()
);
comment on table public.guest_list_settings is 'Columnas propias de la lista de invitados de cada boda (panel de la pareja).';
drop trigger if exists guest_list_settings_updated_at on public.guest_list_settings;
create trigger guest_list_settings_updated_at before update on public.guest_list_settings
  for each row execute function app.set_updated_at();

alter table public.guest_list_settings enable row level security;
revoke all on public.guest_list_settings from anon;
grant select, insert, update, delete on public.guest_list_settings to authenticated;
drop policy if exists guest_list_settings_all on public.guest_list_settings;
create policy guest_list_settings_all on public.guest_list_settings for all to authenticated
  using (app.is_staff() or wedding_id in (select app.couple_wedding_ids()))
  with check (app.is_staff() or wedding_id in (select app.couple_wedding_ids()));

-- ════════════════ 20261217000100_ejemplo_marcos.sql ════════════════

-- La pareja de ejemplo pasa a llamarse Lucía y Marcos (Luis, 17/12/2026): el ejemplo del extra
-- «Dominio propio» que ven las parejas al reservar.
update public.products
   set description = replace(description, 'luciaymartin.es', 'luciaymarcos.es')
 where code = 'dominio-propio' and description like '%luciaymartin.es%';

-- ════════════════ 20261220000100_recordar_15_min.sql ════════════════

-- Segundo aviso a los 15 minutos (20/12/2026).
--
-- El primer aviso de cada pareja sale al momento (email y Telegram). Si a los 15 minutos nadie le ha
-- escrito (la misma regla que «Por contestar»: app.lead_sin_contestar), llega un segundo aviso, «⏰ … lleva
-- 15 min sin tu mensaje». Una sola vez por pareja y nunca de 23 a 9 h (de noche ya está el resumen de las 8:00).
--
-- Vercel solo deja un cron al día en el plan gratuito, así que el despertador vive aquí: pg_cron llama cada
-- 5 minutos a /api/cron?tarea=recordar con pg_net. La llamada lleva la clave de settings «recordar_aviso»
-- (cabecera x-recordar), que /api/cron compara con la de esta tabla: no hace falta tocar Vercel.
--   · Apagarlo:  select cron.unschedule('recordar-aviso-15-min');
--   · Otra web:  update public.settings set value = value || '{"url":"https://…/api/cron?tarea=recordar"}'
--                where key = 'recordar_aviso';

insert into public.settings (key, value, description) values ('recordar_aviso',
  jsonb_build_object('token', encode(extensions.gen_random_bytes(24), 'hex'),
                     'url', 'https://www.weddingwebstudio.es/api/cron?tarea=recordar'),
  'Despertador del segundo aviso a los 15 min: clave que manda pg_cron y dirección a la que llama.')
on conflict (key) do nothing;

-- pg_cron y pg_net existen en Supabase; en una base local sin ellos, esta parte se salta sin error.
do $outer$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'Sin pg_cron o pg_net: el segundo aviso no se programa en esta base.';
    return;
  end if;
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;
  perform cron.schedule('recordar-aviso-15-min', '*/5 * * * *', $job$
    select net.http_get(
      url := (select value ->> 'url' from public.settings where key = 'recordar_aviso'),
      headers := jsonb_build_object('x-recordar', (select value ->> 'token' from public.settings where key = 'recordar_aviso')),
      timeout_milliseconds := 20000)
  $job$);
end $outer$;

-- ════════════════ 20261223000100_recordatorio_sin_0_euros.sql ════════════════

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

-- ════════════════ 20261231000100_aperturas_muestra.sql ════════════════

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

-- ════════════════ 20261231000200_album_invitados.sql ════════════════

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
