# Programa para profesionales (fincas, planners, fotógrafos)

Decidido por Luis el 16/12/2026: la pareja tiene **10 € de descuento** con el código de un profesional
y el profesional se lleva **15 € por web pagada**, cuando ya no se puede devolver (14 días después del
pago). Para wedding planners, **pack de 10 webs Completa por 690 € (IVA incluido)**. Para fincas,
**490 € + IVA al año** con la web Esencial incluida para todas sus parejas.

## Antes de fusionar (una vez)

Pega en Supabase › SQL Editor el archivo
[`supabase/migrations/20261216000200_profesionales.sql`](../supabase/migrations/20261216000200_profesionales.sql)
y pulsa **Run**. Sin él, el escaparate sigue funcionando igual (el código se ignora), pero el panel no
abre la sección «Profesionales».

## Dar de alta a un profesional

Panel › **Profesionales** › «Nuevo profesional»:

1. Nombre, tipo y **código** (letras y números, p. ej. `CANROURE`). El código va en su enlace y en su
   QR: mejor no cambiarlo después.
2. **Acuerdo**:
   - *Código con comisión* (lo normal: fotógrafos, floristas, música…). Deja vacíos descuento y
     comisión para usar los de siempre (10 € y 15 €).
   - *Pack de webs (planner)*: tarifa incluida Completa, 10 webs, lo que ha pagado (690 €). Cuando se
     acaban las webs, su código deja de descontar (el panel lo marca «SIN WEBS LIBRES»).
   - *Cuota anual (finca)*: tarifa incluida Esencial y «válido hasta» (un año). Si una pareja elige la
     Completa, paga solo la diferencia. Al caducar, su código deja de descontar.
3. Guardar. En su ficha tienes su **enlace**, su **QR** (descargar en SVG), las **tarjetas para
   imprimir** (10 por hoja, o formato mesa) y «Mandarle su enlace por WhatsApp».

El pack y la cuota se cobran aparte (factura normal desde el panel, como cualquier pedido): el panel
solo lleva la cuenta de las webs usadas.

## Lo que pasa cuando una pareja usa el código

- Llega con `weddingwebstudio.es/studio/?ref=CODIGO` (enlace o QR) y ve arriba «Os recomienda…: 10 €
  menos al reservar». O escribe el código al reservar («¿Os ha recomendado un profesional?»), o en su
  página de seguimiento antes de pagar.
- Su contacto y su pedido quedan con el profesional. En el pedido sale una línea «Descuento: os
  recomienda X» (o «Incluida por X»). Si cambian de tarifa antes de pagar, el descuento se recalcula solo.
- Si con el código la web les sale a **0 €** (incluida), no pasan por Stripe: en su página marcan la misma
  casilla de las condiciones y pulsan «Confirmar nuestra web». Queda guardado como en un pago, el pedido
  pasa a «Pagado» (0 €, sin factura), les llega un email con las condiciones y a ti un aviso. Hasta
  entonces, el siguiente paso dice «Falta que la confirmen»: no la publiques.
- Te llega el aviso de siempre con la línea «Les recomienda: X».

## Pagar las comisiones (una vez al mes)

Panel › Profesionales: la columna «Comisión» dice lo que hay **por pagar** (webs pagadas hace más de
14 días) y lo que está **en espera**. En la ficha del profesional, pídele su factura, págale por
transferencia y pulsa «Marcar como pagada». Guarda su factura con tus gastos.

## Ajustes

Los importes por defecto están en la tabla `settings`, clave `profesionales`:
`{"descuento_cents": 1000, "comision_cents": 1500, "dias_espera": 14}`. Cada profesional puede tener
los suyos (campos de su ficha).

## Material

- Página para ellos: [/profesionales/](../profesionales/index.html)
- Dossier PDF (3 páginas): [/profesionales/dossier.pdf](../profesionales/dossier.pdf). Se rehace con
  `node scripts/dossier-profesionales.mjs` (con `npm run dev` abierto) si cambian precios o textos de
  `profesionales/dossier.html`.
- Tarjetas con QR: `/profesionales/tarjeta.html?ref=CODIGO&n=Nombre` (sin `ref`, la genérica para
  dejar en una finca antes de que firme). `&formato=mesa` para la de mesa.

## Reglas

- **Nunca email en frío** (LSSI art. 21): primero visita o llamada; los emails y DMs, solo cuando el
  profesional ya ha dicho que le interesa.
- La pareja sabe que el profesional puede cobrar comisión: está en las condiciones
  (legal.html#profesionales).
