# Mapa del panel

Qué hay en cada pantalla, qué hace, dónde se guarda y dónde se vuelve a usar. Si añades un campo, apúntalo aquí y di dónde se usa: un dato que se pide y no se usa en ningún sitio sobra.

Leyenda de «dónde se guarda»: `leads`, `clients`, `orders`, `weddings`… son las tablas de Supabase.

## El camino de cada pareja

1. **Contacto** (`leads`): prueba su web en el escaparate o la apuntas tú.
2. **Cliente** (`clients`) + **pedido** (`orders`): se crean solos al reservar en el escaparate, con la tarifa que eligieron (`/api/lead` › `api_reservation_order`), y la pareja entra directamente en su página. Si eso fallara, se crean al mandarles su enlace (`panel_reservation_order`). El pedido tiene la tarifa y los pagos.
3. **Seguimiento** (`/seguimiento/CÓDIGO`): la pareja ve su web, sube fotos, programa y fecha límite, pide cambios (`change_requests`), cambia de tarifa, dice «Me la quedo» y paga al final.
4. **Boda** (`weddings`): su web. Se crea desde el cliente (o desde el contacto) y se enlaza al pedido. Lo que pidieron antes en su página pasa a ella.
5. **Panel de la pareja** (`/pareja/`): invitados y respuestas (`couple_users`, `guest_groups`, `rsvp_responses`).

## Siguiente paso (sale arriba en contacto, cliente y boda)

Lo calcula `panel/js/siguiente.js` con el estado de verdad (contacto, pedido, pagos, su web, fotos, propuestas y cambios), así las tres pantallas dicen lo mismo. Pagan **al final**. Las pruebas están en `tests/unit/siguiente-paso.test.js`: si cambias el recorrido, cambia las dos cosas y esta tabla.

| Situación | Lo que sale | Botón |
| --- | --- | --- |
| Contacto nuevo sin hablar | Escríbeles | WhatsApp / Email |
| Ha reservado una tarifa (con o sin ficha de cliente), sin pedido (solo si al reservar no se pudo crear) | Mándales su enlace | Mandarles su enlace (crea su pedido solo) |
| Quieren su web pero no sabemos la tarifa | Hazlos clientes | Convertir en cliente |
| Cliente sin pedido ni tarifa | Crea su pedido | Nuevo pedido |
| Con su enlace, sin web y sin pedirnos nada | Esperando a la pareja | Mandarles su enlace · Crear su web |
| Con su enlace, sin web, y han pedido cosas en su página | Crea su web | Crear su web |
| Su web, sin versión aún, con lo que pidieron | Manda la propuesta | Ver lo que piden · Mandar propuesta |
| Cambios pedidos sin hacer | Tiene cambios pendientes | Ver lo que piden |
| Cambios hechos sobre la última versión | Manda la propuesta | Mandar propuesta |
| Versión mandada, sin respuesta | Esperando a la pareja | Recordárselo por WhatsApp |
| «Me la quedo» (o Esencial) sin pagar | Falta el pago | Mandarles su enlace · Apuntar el pago |
| Dicen «Ya hemos pagado» por Bizum o transferencia | Dicen que ya han pagado | Apuntar el pago |
| Pagado y sin web | Crea su web | Crear su web |
| Pagado, con las fotos de ejemplo | Faltan sus fotos | Mandarles su enlace · Ir a Fotos |
| Pagado y con sus fotos | Publícala | Publicar |
| Publicada y nada pendiente | Todo hecho | Abrir su web |

Sus preguntas desde «Escribidnos» (`kind = consulta`) no cuentan como cambios: te llegan por email y como tarea.

## Contacto (`#/leads/<id>`)

| Campo o botón | Qué hace | Dónde se guarda | Dónde se vuelve a usar |
| --- | --- | --- | --- |
| Nombres (Nombre 1, Nombre 2, «Cómo se llaman») | Quiénes son | `leads.partner_a/b`, `names` | Lista de contactos, buscador, Nueva boda, mensajes de WhatsApp |
| Email, teléfono | Contactar | `leads.email/phone` | WhatsApp/Email, Convertir en cliente, acceso de la pareja al crear la web |
| Fecha, hora, lugar, ciudad | La boda | `leads.wedding_date/time/venue/city` | Nueva boda (rellena el formulario), mensajes |
| Estilo, tarifa | Lo que probaron o reservaron | `leads.style/tier` | Nueva boda (estilo), mensajes, lista |
| Mensaje o notas | Lo que escribieron al reservar | `leads.message` | **Ahora también:** ficha del cliente, editor de la boda (4) y «Pedir a Claude» |
| Secciones que eligieron | Lo que encendieron en el escaparate | `leads.sections` | **Ahora:** se enseña en «Su boda» (antes no salía en el panel) |
| Web que probaron | Su prueba entera | `leads.trial_config` | «Ver la web que probaron», Nueva boda («Empezar desde la web que probaron») |
| Estado (Nuevo → Ganado / Perdido) | En qué punto está | `leads.status`, `lost_reason` | Lista, tablero, Inicio, informes |
| Próxima acción y cuándo | Recordatorio | `leads.next_action/_at` | Inicio («Para hoy»), lista |
| WhatsApp / Email / Apuntar llamada | Abre el mensaje y lo apunta | `activities` | Historial; **ahora también** «Pedir a Claude» (lo que se habló) |
| Añadir nota | Apuntar algo | `activities` (nota) | Historial; **ahora también** «Pedir a Claude» |
| Tareas | Pendientes con fecha | `tasks` | Tareas, Inicio |
| De dónde vino | Publicidad (utm, gclid, fbclid) | `lead_attribution` | Informes de anuncios (solo consulta) |
| Consentimiento | Prueba legal (RGPD) | `consents` | Solo consulta |
| Convertir en cliente | Crea la ficha de cliente | `clients` | Cliente, pedidos, facturas |
| Crear su web | Nueva boda con sus datos | `weddings` | Editor |
| Borrar | Borra el contacto (derecho al olvido) | — | — |

## Cliente (`#/clientes/<id>`)

| Campo o botón | Qué hace | Dónde se guarda | Dónde se vuelve a usar |
| --- | --- | --- | --- |
| Cómo los llamamos, email, teléfono | Datos de contacto | `clients` | Buscador, emails automáticos, WhatsApp del seguimiento |
| Nombre o razón social, NIF, dirección, CP, ciudad, provincia, país | Para la factura | `clients` | Facturas (se copian al emitir) |
| Notas del cliente | Lo que conviene recordar | `clients.notes` | **Ahora también:** editor de la boda (4) y «Pedir a Claude» (antes solo aquí) |
| Nuevo pedido (tarifa, y precio solo en Atelier) | Crea el pedido a mano. La tarifa sale ya puesta con la que eligieron; el precio es el de la tarifa, IVA incluido. Con una sola web, se enlaza sola | `orders`, `order_lines` | Seguimiento, cobros, facturas, rondas de cambios |
| Mandarles su enlace | WhatsApp con su página. Si reservaron y aún no hay pedido, lo crea con su tarifa | `orders.tracking_code` | Seguimiento |
| Notas del pedido | Lo acordado (extras, precio especial…) | `orders.notes` | **Nuevo:** antes no se veía ni se podía escribir en ningún sitio. Ahora se escribe en el pedido y sale en el editor de la boda (4) y en «Pedir a Claude» |
| Estado del pedido | Pendiente de pago, pagado, en producción… | `orders.status` | Seguimiento, Inicio («Webs por entregar») |
| Enlace para la pareja | Su página de seguimiento | `orders.tracking_code` | WhatsApp, emails |
| Apuntar un pago / Devolver | Pagos a mano | `payments` | Pedido pagado → email y factura |
| Hacer la factura / PDF / Rectificar | Facturas | `invoices` | Facturas, seguimiento |
| Enlazar con su web | Une pedido y boda | `orders.wedding_id` | Propuestas y cambios del editor |
| Marcar entregado | Cierra el pedido | `orders.status`, `delivered_at` | Inicio |
| Crear su web | Nueva boda enlazada al pedido | `weddings` | Editor |

## Nueva boda (`#/bodas/nueva`)

| Campo | Dónde se guarda | Dónde se vuelve a usar |
| --- | --- | --- |
| Nombre 1 y 2, fecha, hora, zona horaria, lugar, ciudad | `weddings.config` | La web, el editor |
| Estilo | `weddings.template` + `config.theme` | La web |
| Empezar desde la web que probaron | copia `leads.trial_config` | La web |
| Dirección de la web | `weddings.slug` | Enlace de la web, subdominio |
| (sin campo) acceso de la pareja | `couple_users` con el email del contacto o cliente | Su panel |

## Editor de la boda (`#/bodas/<id>`)

| Parte | Campos | Dónde se guarda | Dónde se usa |
| --- | --- | --- | --- |
| 1. Datos de la boda | Nombres, fecha, hora, fin, zona horaria, frase de portada, lugar, dirección, ciudad, Google Maps, latitud/longitud, programa | `weddings.config` | La web; el panel de la pareja puede cambiar programa y lugar |
| 2. Fotos | Fotos, orden, portada, encuadre | `wedding_assets` + `config.event.photo`, `gallery`, capítulos | La web |
| 3. Diseño y secciones | Estilo, cambiar de plantilla, secciones visibles, historia, regalo (titular, IBAN), confirmación (fecha límite, texto del botón, respuestas), textos de la web | `weddings.config` | La web; el panel de la pareja puede cambiar regalo y secciones |
| 4. Propuestas y cambios | Lo que nos contaron (mensaje de la reserva, notas del pedido y del cliente, respuestas de Atelier), cambios pedidos (Hecho / No se hará / Responder), propuestas mandadas, Pedir a Claude | `change_requests`, `wedding_proposals` | Seguimiento de la pareja, emails |
| 5. Acceso de la pareja | Personas con acceso, enlace de siempre, ver su panel, lista de invitados ampliada, enlace de vista previa | `couple_users`, `weddings.features`, `weddings.preview_token` | Panel de la pareja |
| 6. Interno (plegado) | Cliente, notas internas, hoja de Google, dominio propio, fechas de retirada, tarjeta para WhatsApp, versiones publicadas, quitar/retirar/borrar, Avanzado (JSON) | `weddings` | Notas: **ahora también** en «Pedir a Claude» |

Botones de arriba (sin repetir abajo): **Guardar borrador**, **Mandar propuesta** (si la web tiene pedido; en Esencial el siguiente paso recomienda publicar directamente) y **Publicar**.

## «Pedir a Claude»: qué lleva

Pareja, tarifa (y rondas), fecha, plantilla y estilo, dirección y vista previa, estado, **lo que escribieron al reservar**, **las notas del pedido**, **las notas del cliente**, **las notas internas de la boda**, **las notas y llamadas del contacto**, las respuestas de Atelier, los cambios pedidos (pendientes y resueltos, con nuestra respuesta), las propuestas mandadas con su mensaje y el config entero.

## Otros datos que no salían

- **Notas de las tareas** (`tasks.notes`): las tareas automáticas explican ahí qué pasa (por ejemplo, por qué no se pudo hacer una factura). No se veían. Ahora salen debajo del título en Tareas.
