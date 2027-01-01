# Cada cliente, paso a paso

Para Luis. Lo que pasa desde que una pareja prueba hasta que tiene su web, y qué haces tú en cada momento.

**Lo más fácil:** en la ficha del contacto, en la del cliente y en el editor de su web, arriba del todo, una caja te dice el **siguiente paso** con su botón («Escríbeles», «Mándales su enlace», «Esperando a la pareja», «Crea su web», «Manda la propuesta», «Falta el pago», «Publícala»…). Si haces lo que dice, no se te olvida nada. Las tres pantallas dicen siempre lo mismo. Qué campo hay en cada pantalla y dónde se usa: [MAPA-PANEL.md](MAPA-PANEL.md).

**La idea:** la pareja paga **al final**, cuando su web está como quiere. Nunca «primero pagáis».

## El recorrido

1. **Prueban** en el escaparate (nombres › juego o «ver todos» › su móvil › su web, que pueden cambiar tocando encima). Quedan en **Panel › Contactos** con todo lo que probaron.
2. **Reservan** una tarifa (Esencial, Completa o Atelier) y **entran directamente en su página.** Al reservar se crean solos su ficha de cliente y su pedido con la tarifa que eligieron, y el escaparate les lleva a su página: con Esencial, directos al pago; con Completa o Atelier, a «¿Qué queréis cambiar?». Ven un aviso «¡Reservada! Esta es vuestra página» con su enlace para guardarlo. Atelier te deja la tarea de hablar con ellos del precio.
3. **No tienes que escribirles para que sigan.** Si quieres, «Mandarles su enlace» (en su contacto o su ficha) abre el WhatsApp «Reserva recibida» con su enlace, para que lo tengan también en el móvil. Si la base de datos fallara al reservar, la reserva se guarda igual y el panel crea el pedido al pulsar ese botón.
4. **En su página** (`/seguimiento/CÓDIGO`, sin contraseña) ven su web en grande, piden cambios, suben sus fotos (hasta 20), el programa del día y la fecha límite para confirmar. Todo va directo a su web. Hasta que pagan pueden cambiar de tarifa ellos mismos.
5. **Tú creas su web** cuando te pidan algo (sale «Crea su web») y les mandas versiones («Manda la propuesta»). Cada versión la ven en su página.
6. **«Me la quedo».** Cuando les encanta, lo pulsan. Si eran Completa y no pidieron ningún cambio de diseño, pasan solos a Esencial (79 €). Si se arrepienten, tienen un botón grande para volver a la Completa.
7. **Pagan desde su página**, por Bizum o transferencia (los datos salen de Panel › Ajustes, y ellos los ven al marcar la casilla de las condiciones). Si te dicen «Ya hemos pagado», el siguiente paso pasa a «Dicen que ya han pagado»: míralo en el banco y pulsa «Apuntar el pago». Les llega la confirmación.
8. **Publicas.** Si faltan sus fotos, el siguiente paso te lo dice («Faltan sus fotos») y les puedes mandar su enlace otra vez.

Al publicar, la pareja queda dada de alta en **su panel** (`/pareja/`): invitados y respuestas, horarios, dirección y regalo. Les llega el email «Web publicada» si tienes encendida esa automatización (Panel › Automatizaciones).

## Si no reservaron en el escaparate

- **Te escriben o los apuntas tú:** «Escríbeles» (WhatsApp o email, con el mensaje ya escrito). Lo que te digan, en **4. Historial y notas**: también le llega a Claude.
- **Quieren su web pero no sabemos la tarifa:** «Hazlos clientes» › en su ficha, «Nuevo pedido». La tarifa sale ya puesta si la eligieron; el precio es el de la tarifa (IVA incluido) y solo en Atelier apuntas el que acordéis. Después, «Mandarles su enlace».
- Lo que acordéis (un extra, un precio especial) va en **Notas del pedido**, dentro del pedido.

## Precio de lanzamiento y «web de ejemplo» (diciembre de 2026)

- Las **10 primeras parejas** que reservan en diciembre pagan **Esencial 59 €** y **Completa 99 €** (IVA incluido; Atelier no cambia). El escaparate dice «Precio de lanzamiento · quedan N de 10 plazas», sin precio tachado. El pedido queda marcado (chip «Precio de lanzamiento» en su ficha) y conserva el precio aunque cambien entre Esencial y Completa.
- En su página, la casilla **«Podéis enseñar nuestra web como ejemplo»**: 10 € menos si la marcan antes de pagar. Quiere decir capturas o vídeo de su web (sus fotos y el diseño) en nuestra web, Instagram y anuncios; nunca invitados ni contactos, y nombres inventados salvo que pidan los suyos.
- Si la quitan: te llega un email y una tarea «Dejar de enseñar la web de … como ejemplo». Quítala de la web, no la uses en nada nuevo y borra lo publicado que pidan. Antes de pagar, el descuento se quita solo; después, no se cobra nada más.
- Se cambia en el ajuste `lanzamiento` (activo, hasta, plazas, precios, ejemplo_cents). Para cortarlo antes: `update settings set value = jsonb_set(value, '{activo}', 'false') where key = 'lanzamiento';`

## Esencial (tal cual)

Se entrega como la probaron, sin rondas de cambios (solo correcciones de datos). El siguiente paso va directo a «Falta el pago» y, cuando pagan, a «Publícala».

1. Ficha del cliente › **Crear su web**. Sale ya con lo que probaron y con las fotos, el programa y la fecha que hayan subido en su página. Pon la dirección (`maria-y-pablo`).
2. Cuando paguen: **Publicar** (arriba).

## Completa (2 rondas de cambios)

1. Cuando pidan cosas en su página, sale «Crea su web». Lo que pidieron antes de la primera versión es el encargo: lo ves en el editor, en **4. Propuestas y cambios**.
2. **Mandar propuesta** (arriba). La ven en su página y dicen «Me la quedo» o piden cambios (las rondas se cuentan solas).
3. Para hacer los cambios:
   - Si son pequeños, en el editor. Luego «Hecho» en cada cambio y «Mandar propuesta» otra vez.
   - Si prefieres que los haga Claude: **4. Propuestas y cambios › Pedir a Claude** › Copiar › pégalo en el chat del proyecto. Lleva todo: lo que escribieron al reservar, las notas del pedido y del cliente, lo hablado con ellos, los cambios y la web entera. Claude te devuelve la web cambiada: **6. Interno › Avanzado** › pegar › Aplicar › «Mandar propuesta».
4. «Me la quedo» › pagan › **Publicar**.

## Atelier (a medida, desde 249 €)

Como Completa, con 3 rondas. Al elegir Atelier te queda una tarea para hablar con ellos: el precio es «desde», así que si el diseño cuesta más, acordadlo antes de que paguen y apúntalo en las notas del pedido.

1. Crea su web con el estilo que más se parezca.
2. **Pedir a Claude** › Copiar › pégalo en el chat del proyecto. Si cabe en una plantilla, Claude te da la web cambiada para pegarla en Avanzado; si hace falta un diseño nuevo, lo prepara en el repositorio y te dice cómo se llama.
3. «Mandar propuesta» › cambios › «Me la quedo» › pagan › Publicar, como en Completa.

## Su dirección (maria-y-pablo.weddingwebstudio.es)

Ya está programado. Se enciende una vez, gratis: [DOMINIOS.md](DOMINIOS.md). Hasta entonces la web sale en `weddingwebstudio.es/b/maria-y-pablo` (y esa dirección sigue funcionando siempre).
