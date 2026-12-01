#!/usr/bin/env node
// Miniaturas de cada estilo (studio/miniaturas/<estilo>.webp): la foto fija que se ve en las
// tarjetas del escaparate al momento, antes (o en vez) de cargar la web de verdad en un iframe.
// En el navegador de Instagram y Facebook del iPhone, muchas webs abiertas a la vez agotan la
// memoria y la página se recarga sola; con la foto, la cuadrícula sale entera sin cargar nada.
//
//   npm run dev                      (en otra terminal)
//   npm run miniaturas               -> todas
//   npm run miniaturas -- toile carta  -> solo esas
//
// Hay que volver a pasarlo al añadir un estilo o cambiar mucho su portada. Si falta la miniatura
// de un estilo, la tarjeta funciona igual (sale la web en vivo, como antes).
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SITE, playwright } from "../tests/e2e/_util.mjs";

const OUT = join(ROOT, "studio/miniaturas");
const W = 390, H = 560;      // lo mismo que pinta la tarjeta (data-base-width/height en picker.js)
const SCALE = 1.5;           // nítida en las tarjetas del móvil (unos 170 px de ancho a 3x) sin pesar mucho
const QUALITY = 0.72;
const only = process.argv.slice(2);

mkdirSync(OUT, { recursive: true });
const { chromium } = await playwright();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
// Una página del escaparate cualquiera (para que studio.json y los módulos se resuelvan igual), vacía.
await page.goto(`${SITE}/studio/legal.html`);
await page.evaluate(() => { document.body.innerHTML = ""; document.body.style.margin = "0"; });

const ids = await page.evaluate(async () => {
  const { loadCatalog } = await import("/studio/app/catalog.js");
  const cat = await loadCatalog();
  return cat.available.map((s) => s.id);
});
const todo = only.length ? ids.filter((id) => only.includes(id)) : ids;
let ok = 0;
for (const id of todo) {
  try {
    await page.evaluate(async ({ id, W, H }) => {
      const { loadCatalog } = await import("/studio/app/catalog.js");
      const { showInFrame } = await import("/studio/app/preview.js");
      const cat = await loadCatalog();
      const style = cat.available.find((s) => s.id === id);
      document.body.innerHTML = `<iframe style="position:fixed;inset:0;width:${W}px;height:${H}px;border:0"></iframe>`;
      await showInFrame(document.querySelector("iframe"), cat.urlOf(style), await cat.withTheme(style));
    }, { id, W, H });
    // La entrada de cada plantilla (nombres que suben, foto que se asienta) ya terminada.
    await page.waitForTimeout(4000);
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: W, height: H } });
    // WebP con el propio navegador (sin dependencias).
    const webp = await page.evaluate(async ({ b64, q }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      return c.toDataURL("image/webp", q).split(",")[1];
    }, { b64: png.toString("base64"), q: QUALITY });
    const buf = Buffer.from(webp, "base64");
    writeFileSync(join(OUT, `${id}.webp`), buf);
    ok++;
    console.log(`✓ ${id} (${Math.round(buf.length / 1024)} KB)`);
  } catch (e) {
    console.log(`✗ ${id}: ${e.message}`);
  }
}
await browser.close();
console.log(`${ok} de ${todo.length} miniaturas en studio/miniaturas/`);
if (ok < todo.length) process.exitCode = 1;
