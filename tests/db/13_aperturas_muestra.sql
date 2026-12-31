-- Pruebas: cuándo abren su muestra (el enlace de vista previa) y desde cuántos dispositivos.
begin;
insert into public.weddings (slug, template, config)
select 'prueba-aperturas', template, config from public.weddings limit 1;

set local role service_role;
do $$
declare wid uuid := (select id from public.weddings where slug = 'prueba-aperturas'); r jsonb;
begin
  r := public.api_preview_open(wid, 'huella-a', 'movil', 'iOS', 'Safari');
  assert (r ->> 'counted')::boolean, 'FALLO: primera apertura';
  r := public.api_preview_open(wid, 'huella-a', 'movil', 'iOS', 'Safari');
  assert not (r ->> 'counted')::boolean, 'FALLO: recargar cuenta';
  r := public.api_preview_open(wid, 'huella-b', 'raro', 'Android', 'Chrome');
  assert (r ->> 'counted')::boolean, 'FALLO: otro dispositivo enseguida';
  assert not (public.api_preview_open(gen_random_uuid(), 'x') ->> 'ok')::boolean, 'FALLO: boda que no existe';
  assert not (public.api_preview_open(wid, '') ->> 'ok')::boolean, 'FALLO: sin huella';
end $$;
reset role;

do $$
declare wid uuid := (select id from public.weddings where slug = 'prueba-aperturas');
begin
  assert (select count(*) = 2 and count(distinct visitor) = 2 and count(device) = 1 from public.preview_opens where wedding_id = wid), 'FALLO: aperturas guardadas';
  assert (select count(*) = 1 from public.activities where wedding_id = wid and title = 'Han abierto su muestra por primera vez (desde el móvil)'), 'FALLO: historial';
  update public.preview_opens set at = now() - interval '7 hours' where wedding_id = wid;
end $$;

set local role service_role;
do $$
declare wid uuid := (select id from public.weddings where slug = 'prueba-aperturas');
begin
  perform public.api_preview_open(wid, 'huella-a', 'ordenador', 'Windows', 'Chrome');
end $$;
reset role;
do $$
declare wid uuid := (select id from public.weddings where slug = 'prueba-aperturas');
begin
  assert (select count(*) = 1 from public.activities where wedding_id = wid and title = 'Han vuelto a abrir su muestra (desde el ordenador)'), 'FALLO: historial al volver';
  assert not has_table_privilege('anon', 'public.preview_opens', 'select'), 'FALLO: anon puede leer';
  assert not has_table_privilege('authenticated', 'public.preview_opens', 'insert'), 'FALLO: se puede escribir';
  assert not has_function_privilege('authenticated', 'public.api_preview_open(uuid,text,text,text,text)', 'execute'), 'FALLO: función abierta';
  assert (select relrowsecurity from pg_class where oid = 'public.preview_opens'::regclass), 'FALLO: sin RLS';
  raise notice 'OK muestra: una vez cada 30 min por dispositivo, historial y permisos';
end $$;
rollback;
