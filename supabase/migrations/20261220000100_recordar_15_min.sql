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
