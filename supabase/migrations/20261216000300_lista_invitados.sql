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
