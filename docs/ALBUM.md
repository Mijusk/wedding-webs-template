# Fotos y vídeos de los invitados (el QR de las mesas)

Un extra de 29 €. La pareja pone un QR en las mesas; el invitado lo escanea y sube sus fotos y vídeos sin instalar nada ni registrarse. Solo los ve la pareja, en su panel, y se los descarga todos.

## Lo que tienes que hacer tú (una vez, unos 15 minutos)

Los archivos se guardan en **Cloudflare R2**. Es donde ya tienes el dominio, así que la cuenta es la misma. Las claves son tuyas: ponlas tú, no se las pases a nadie por el chat.

### 1. Activar R2

[dash.cloudflare.com](https://dash.cloudflare.com) › **Storage & databases** › **R2** › **Overview** › sigue los pasos para añadirlo a tu cuenta. Te pedirá una forma de pago aunque los 10 primeros GB sean gratis.

### 2. Crear el almacén

1. En **R2 object storage**, **Create bucket**.
2. Nombre: `ww-invitados`.
3. En **Location**, elige **Specify jurisdiction** y **European Union**. **Esto no se puede cambiar después**, y es lo que decimos en la política de privacidad.
4. **Create bucket**. No actives el acceso público (`r2.dev`) ni le pongas un dominio: tiene que ser privado.

### 3. Permitir que se suba desde la web (CORS)

Dentro del almacén: **Settings** › **CORS Policy** › **Add CORS policy** › pestaña **JSON**. Borra lo que haya, pega esto y **Save**:

```json
[
  {
    "AllowedOrigins": ["https://weddingwebstudio.es", "https://*.weddingwebstudio.es"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["content-type", "if-none-match"],
    "MaxAgeSeconds": 3600
  }
]
```

### 4. Crear la clave

1. **R2 object storage** › **Overview** › en **Account Details**, **Manage** al lado de **API Tokens**.
2. **Create Account API token**.
3. Permiso: **Object Read & Write**. Y que valga **solo para el almacén `ww-invitados`**.
4. Créala y no cierres la página: el secreto solo se ve una vez.

### 5. Ponerla en Vercel

Vercel › el proyecto › **Settings** › **Environment Variables**, entorno **Production**:

| Nombre | Valor |
| --- | --- |
| `R2_ACCOUNT_ID` | tu número de cuenta (**Account ID**, en la página de R2) |
| `R2_BUCKET` | `ww-invitados` |
| `R2_ACCESS_KEY_ID` | **Access Key ID** |
| `R2_SECRET_ACCESS_KEY` | **Secret Access Key** (márcala como **Sensitive**) |

Después, **Deployments** › los tres puntos del último › **Redeploy**.

### 6. Comprobar

Panel › **Ajustes** › **Comprobar el almacén**. Sube, une, baja y borra archivos de prueba en el almacén de verdad, y si algo está mal dice qué es. Tiene que acabar en «Todo listo».

> **Si la tarjeta falla**, Cloudflare avisa por email, suspende el servicio y, pasados unos 30 días, puede borrar lo guardado. Es lo único que podría perder las fotos de una boda: que ese email sea uno que mires.

## Activarlo en una boda

- **La pareja lo paga como extra:** se activa solo, en cuanto el pedido está pagado (con el pedido pendiente, no). Para que se ofrezca, Ajustes › Tarifas › «Fotos y vídeos de los invitados» › «activa».
- **A mano:** ficha de la boda › Acceso de la pareja › «QR de las fotos de los invitados».

Al activarlo les sale «Fotos» en su panel, con el QR, el enlace para WhatsApp y los carteles para imprimir. El QR no cambia nunca, salvo que ellos pulsen «Cambiar el QR».

## Los límites

| Qué | Cuánto |
| --- | --- |
| Foto | 40 MB |
| Vídeo | 1 minuto y 1 GB |
| Espacio por boda | 50 GB, contando lo que ha llegado. A Luis le llega un aviso al 80 % y al llenarse, y lo amplía desde el álbum de esa boda («Ver su QR y su álbum») |
| Cuándo se puede subir | Desde 7 días antes hasta 30 días después; la pareja lo cambia, lo pausa o lo abre una hora para probar |
| Cuánto se guarda | Hasta la fecha en que se retira la web (12 meses). Avisos por email 30 y 7 días antes |
| Subiendo a la vez | 5 GB por móvil, 15 por conexión (la wifi del restaurante) y 20 por boda. Lo que no cabe en ese momento espera y sigue solo |
| Papelera | 30 días |

**Nada se borra sin avisar:** si el email del aviso no ha salido al menos 14 días antes, no se borra y le sale una tarea a Luis. Si cambia la fecha de la boda o la de retirar la web, los avisos que ya se dieron no valen: se avisa otra vez.

**Si alguien llena el álbum de tonterías:** en el visor de cualquiera de sus fotos, «Quitar todo lo de este móvil» las manda todas a la papelera de una vez.

## La semana de la boda

1. Panel › Ajustes › «Comprobar el almacén».
2. En el panel de la pareja, «Probarlo ahora», y subir una foto y un vídeo con un iPhone y con un Android, con datos (no con la wifi de casa).
3. Escanear un cartel **ya impreso**.
4. Preguntarles si han puesto los carteles. El día después, que pasen el enlace por el grupo de WhatsApp: es cuando más se sube.

## Si alguien pide que se quite una foto

Lo prometemos en la política de privacidad, y la ley (Reglamento de Servicios Digitales) obliga a atenderlo.

1. Pide el nombre de la pareja, qué foto es y por qué. No hace falta que salga en ella.
2. Ábrela: ficha de la boda › «Ver su QR y su álbum». Si es claramente ilegal, a la papelera y borrado definitivo en el momento, y avisa a la pareja.
3. Si no lo es, habla con la pareja: decide ella.
4. Contesta a quien lo pidió con lo decidido y el motivo. Apunta la fecha en las notas de la boda.

Si crees que ha habido una fuga (alguien ha visto un álbum que no es suyo), avisa a la pareja enseguida: es ella quien tiene 72 horas para comunicarlo a la Agencia de Protección de Datos.

## Cómo funciona por dentro

```
móvil ──1 preparar──▶ api/album.js ──▶ base de datos (apunta el archivo) y firma los enlaces
móvil ──2 archivo──────────────────▶ Cloudflare R2   (directo: Vercel corta a 4,5 MB)
móvil ──3 confirmar─▶ api/album.js ──▶ comprueba en R2 tamaño, tipo y duración ──▶ «lista»
```

- **Una foto solo cuenta cuando el servidor ha comprobado que está entera.** Hasta entonces el invitado ve «subiendo». Lo que no se confirma se limpia solo.
- **Los archivos grandes van en trozos de 6 MB.** Si se corta, sigue por el trozo que faltaba, también si cierra la página y vuelve a elegir el mismo vídeo.
- **Nadie puede dejar sin sitio a los demás:** el álbum solo se llena con lo que ha llegado de verdad, no con lo que alguien diga que va a subir. A cambio, con mucha gente subiendo justo al final se puede pasar del tope, 20 GB como mucho.
- **La miniatura va dentro de «confirmar»** (un JPEG de 300 KB como mucho) y la guarda el servidor: el móvil no tiene ningún enlace para subir algo que no hayamos medido.
- **Tras cualquier fallo, el móvil pregunta qué falta** antes de repetir: R2 contesta a los enlaces caducados sin permisos (CORS) y el navegador lo cuenta como si se hubiera ido internet.
- **La misma foto no se guarda dos veces** (huella del archivo por móvil).
- **Borrar es en dos pasos:** se quita de la base y queda apuntado en `storage_purge`; el aviso diario vacía el almacén y reintenta lo que falle.
- **Quién ve qué** lo decide la base de datos (`app.can_manage_wedding`). Los enlaces de las fotos caducan en 12 horas como mucho.

| Pieza | Dónde |
| --- | --- |
| Página del invitado | `album/` (los colores y letras de cada estilo, `album/estilos.json`, los saca `scripts/estilos-album.mjs`) |
| API | `api/album.js`, `api/_lib/album.js` (avisos y limpieza), `api/_lib/r2.js` (firmas) |
| Panel de la pareja | `pareja/js/views/fotos.js`, `carteles.js`, `pareja/js/descarga.js` |
| Base de datos | `supabase/migrations/20261231000200_album_invitados.sql` |
| Límites y tipos | `lib/album.js`; duración de vídeos, `lib/video.js`; hora de las fotos, `lib/fecha-foto.js` |

Si añades o cambias un estilo: `node scripts/estilos-album.mjs` (`npm test` avisa si falta).

## Pruebas

```
npm test                                             # unitarias, incluida la lectura del QR
PGLITE=<carpeta> npm run test:album                  # API y navegadores (Chromium, WebKit y Firefox)
PGLITE=<carpeta> node tests/e2e/album.mjs webkit --solo=cobertura --capturas
```

`tests/r2-falso.mjs` es un almacén de mentira que comprueba las firmas por su cuenta y se porta mal a propósito (cortes, errores 503, respuestas perdidas). **No sustituye a probarlo con móviles de verdad:** lo que solo se ve ahí es la cámara leyendo el cartel, el móvil que se bloquea a mitad de un vídeo y la cobertura de la finca.
