# Cosas a medida de una boda

Para lo que pide UNA pareja (hoteles, autobús, dónde aparcar…) no se toca la plantilla: se añade a **su config** desde el Panel › su web › «Avanzado: todos los textos (JSON)». Todas las plantillas cargan `lib/a-medida.js`, que lo pinta con las letras y colores de esa plantilla.

## A) Bloque a medida

```json
"extras": [{
  "id": "hoteles",
  "after": "schedule",
  "eyebrow": "Dónde dormir",
  "title": "Hoteles cerca",
  "text": "Si venís de fuera…",
  "link": "Ver el hotel",
  "items": [
    { "title": "AC Hotel Sant Cugat", "text": "A 5 min", "url": "https://…", "email": "…", "phone": "+34 …" }
  ]
}]
```

- `after` / `before`: el nombre de una sección de `sections` (`details`, `schedule`, `gifts`…). Sin ninguno, va antes del cierre.
- `hidden: true` lo esconde sin borrarlo.
- Se ve también en la vista previa del Panel.

## B) Código propio de esa web

- Un bloque con `"html": "<div>…</div>"` en vez de `title`/`items`: ese HTML tal cual, en el mismo sitio.
- `"customCss": ".ww-extra--hoteles h2 { … }"` en la raíz del config: estilos solo para esa web.

La pareja no edita el config: esto solo lo escribimos nosotros.

## C) La web en otro idioma

`"idiomas": { "de": { … } }` en el config: lo que cambia en alemán (textos de `copy`, `event.tagline`, `story`, `schedule`, `extras`, `share`…). Los objetos se mezclan con el castellano y las listas se cambian enteras. Con `"locale": "de-DE"` las fechas salen en alemán.

Se abre con el idioma al final: `maria-y-philipp.weddingwebstudio.es/de` (o `/b/<slug>/de`). Idiomas posibles: de, en, fr, it, pt, ca, nl. Las respuestas del formulario van a la misma lista de invitados.
