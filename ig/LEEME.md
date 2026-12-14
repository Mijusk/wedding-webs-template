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

- Salen de los vídeos de TikTok (`Vídeos/TikTok/NNN-…` en el PC de Luis), versión v2 cuando la hay.
- Instagram no deja poner música por la API, así que los reels de aquí llevan una música de fondo instrumental generada (Lyria) y ya mezclada: H.264 + AAC 48 kHz, `faststart`.
- Las variaciones de gancho (`-B`) no se suben a Instagram.
