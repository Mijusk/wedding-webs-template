# Instagram (@weddingwebsstudio): cola automática

Make lee `ig/cola.json` cada día a las 19:00 (Madrid) y publica las entradas con la fecha de ese día.

- **`tipo: "foto"`** → `imagen` (JPG 1080×1350 en `ig/`). Módulo de Make: *Instagram for Business › Create a photo post*.
- **`tipo: "reel"`** → `video` (MP4 1080×1920 en `ig/reels/`). Módulo de Make: *Instagram for Business › Create a reel post*.
- `texto` es el pie de foto en los dos casos.

## Cómo está montado el escenario de Make

HTTP (descargar `https://www.weddingwebstudio.es/ig/cola.json`) → JSON › Parse → Iterator (`publicaciones`) → **Router** con 2 rutas:

1. Filtro `fecha` = hoy **y** `tipo` = `foto` → *Create a photo post* (Photo URL = `imagen`, Caption = `texto`).
2. Filtro `fecha` = hoy **y** `tipo` = `reel` → *Create a reel post* (Video URL = `video`, Caption = `texto`, Share to feed = sí).

## Vídeos

- **Instagram y TikTok suben lo mismo** (Luis, 24 dic 2026): el mismo vídeo, el mismo día y con el mismo texto. Instagram a las 19:00 (Make) y TikTok a las 19:30 (TikTok Studio). Uno cada dos días.
- Solo entran vídeos que Luis ha visto y aprobado. Los de fondo beige (001-022) ya no se ponen en la cola.
- El texto es la `descripcion.txt` de la carpeta del vídeo, más «Voz hecha con IA.» cuando la lleva: la cola no puede poner la etiqueta de IA.
- Antes de subirlos se comprimen: H.264, crf 21, máximo 6 Mb/s, AAC 48 kHz, `faststart`.
- Los archivos salen de los vídeos de TikTok (`Vídeos/TikTok/NNN-…` en el PC de Luis).
- Instagram no deja poner música por la API, así que el sonido va ya mezclado en el vídeo. Los antiguos llevan música instrumental generada (Lyria).
- Las variaciones de gancho (`-B`) no se suben a Instagram.
