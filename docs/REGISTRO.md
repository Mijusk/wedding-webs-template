# Registro de visitas (Panel › Registro)

Nuestro propio registro de lo que hace cada visita en el escaparate, guardado en Supabase (no solo
en Umami). Se ve por mes y por día, y cada mes o día se exporta en Markdown para pegárselo a Claude
y preguntarle qué ha pasado.

## Qué se apunta

Con la **analítica aceptada** en el aviso de cookies, cada visita con todo el detalle:

- **De dónde llega**: anuncio de Meta, de Google, Instagram o Facebook sin anuncio, Google,
  TikTok, WhatsApp, el pie de una web de boda, el enlace que les manda su pareja, otra web o directo.
  Con `utm_campaign` y `utm_content` se ve qué anuncio exacto.
- **Quién (sin saber quién es)**: móvil u ordenador, sistema, navegador (también si es el navegador
  de Instagram o Facebook, donde se abren los anuncios), país, tamaño de pantalla, si vuelve.
- **Qué hace**: páginas, secciones que llega a ver, capas que abre y cuánto rato («Probar», el
  juego, su web, la tarjeta del móvil, «Me la quedo»…), cada clic (qué, dónde y en qué punto de la
  pantalla), los clics que no hacen nada y los de rabia (3 o más seguidos en el mismo sitio).
- **El embudo de «Probar»**, en 8 pasos: entra → abre «Probar» → nombres → estilo → ve la tarjeta
  del móvil → deja el móvil (lead) → «Me la quedo» → reserva. Y en qué paso se queda cada uno.
- **Errores**: fallos de JavaScript, fotos o archivos que no cargan, y los errores que la web ya
  apuntaba con `console.error`.
- **Cuándo se va** o cambia de pestaña, lo último que hizo y hasta dónde bajó.

Nunca lo que escriben: nombres, móvil o email se tapan con «…» si aparecen en un texto.

**Sin la analítica aceptada** no se guarda nada en su navegador ni se identifica la visita: al irse
se suma uno al recuento anónimo del día (página, origen, tipo de dispositivo, si rechazaron o no
contestaron al aviso y hasta qué paso llegaron). En el panel sale como «sin detalle».

Las visitas desde un navegador donde se ha entrado al panel no cuentan (son del equipo). Las de las
vistas previas de Vercel se guardan aparte y solo salen si marcas «Incluir las vistas previas».
Se borra solo lo que tenga más de 400 días.

## Ponerlo en marcha (una vez)

1. Supabase › **SQL Editor** › **New query**.
2. Abre `supabase/migrations/20261130000100_registro_visitas.sql` en GitHub, pulsa «Copy raw file»,
   pégalo y pulsa **Run**. Tiene que decir «Success. No rows returned».
3. Fusiona la PR. No hace falta ninguna variable nueva en Vercel.
4. Abre la web en el móvil (en un navegador donde no hayas entrado al panel), acepta las cookies,
   prueba «Probar» y mira Panel › Registro › Hoy.

## Enlaces de los anuncios

Para ver cada anuncio por separado, en Meta › anuncio › «Parámetros de URL»:

```
utm_source=ig&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}
```

## Cómo usar el informe con Claude

Panel › Registro › «Descargar el mes (.md)» o «Copiar para Claude», y pégalo en el chat con algo
como «Este es el registro de noviembre: ¿qué ha pasado, dónde se pierde la gente y qué cambiarías?».
Para un día concreto, entra en el día: el informe trae cada visita paso a paso.

## Dónde está el código

| Qué | Dónde |
| --- | --- |
| Lo que se apunta en la web | `studio/app/registro.js` (lo arrancan `main.js` y `plantillas.html`; los eventos llegan desde `analytics.js › track`) |
| Pasos, orígenes, dispositivos e informes Markdown | `lib/registro.js` |
| Recibir y guardar | `api/registro.js` → `api_registro` |
| Tablas y resúmenes | `supabase/migrations/20261130000100_registro_visitas.sql` (`visit_sessions`, `visit_events`, `visit_counts_anon`, `registro_resumen`, `registro_dia`) |
| Pantalla del panel | `panel/js/views/registro.js` |

Si añades un evento nuevo a «Probar» que deba contar como paso, añádelo en `lib/registro.js ›
STEP_OF_EVENT` **y** en `app.registro_step` de la migración (una prueba comprueba que coinciden).
