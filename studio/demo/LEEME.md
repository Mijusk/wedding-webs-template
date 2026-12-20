# Fotos de ejemplo

Cuatro parejas, arregladas y con el fondo desenfocado (nada de calle con gente detrás):

| Fotos | Pareja | De dónde |
| --- | --- | --- |
| 01-10 | La de IA de la finca, al atardecer (las primeras que tuvo la web) | Generadas con IA |
| 11-18 | Pareja de etiqueta en un salón (portada: la 18) | Pexels, sesión de cottonbro studio (6474913-6474940) |
| 19-26 | Vestido melocotón y traje en una finca | Pexels, sesión de Alvaro Karduner (33631374-33631398) |
| 27-34 | Traje de raya diplomática y vestido de encaje | Pexels, sesión de buselliyy (39207323-39207370) |

Las de Pexels se usan con su licencia (pexels.com/license): gratis, también en plantillas que se
venden y en anuncios, sin citar. No se puede vender la foto suelta ni dar a entender que la gente
que sale recomienda WeddingWebs (nada de «¡Nos encantó!» junto a su cara).

`foto-01.jpg` … `foto-34.jpg` (lista en `demoPhotos.files` de `studio/studio.json`).
`demoPhotos.couples` dice qué fotos son de cada pareja (la primera, la portada). Cada estilo del
catálogo lleva una pareja, por turnos, así dos tarjetas seguidas no enseñan a la misma.

**Una web nunca mezcla parejas.** `demoPhotos.byTemplate` dice qué pareja lleva cada plantilla
(índice de `couples`): la misma en la tarjeta del catálogo y en «Ver en vivo», porque las fotos de
`plantillas/<id>/assets/` (portada.jpg, foto-N.jpg) son de esa pareja (portada = su primera foto,
foto-N = su foto N). Editorial y Clásica llevan la de la finca. Si cambiáis la pareja de una
plantilla, copiad también sus fotos a assets/.

Fotos sueltas: la portada del escaparate mezcla las cuatro parejas (31, 12, 03, 21, 28, 09; en el
móvil, `movil/`). El minijuego usa las de la finca porque cada una es un sitio (06 campo, 02 mar,
08 ciudad, 04 noche).

`ligera/foto-XX.webp`: las mismas a 1080 px de ancho en WebP, para el móvil (`demoPhotos.light`).
`movil/foto-XX.webp`: 720 px, para las tarjetas de la portada en el móvil.
Si cambiáis una foto, regenerad sus versiones ligera y móvil.
