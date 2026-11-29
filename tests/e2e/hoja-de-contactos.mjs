#!/usr/bin/env node
// Hoja de contactos: la portada de cada estilo en el móvil (390 px), en el orden de studio.json,
// con una medida de cuánto se mueve al entrar (diferencia entre el primer momento y 3,5 s después).
//   SITE=http://localhost:3100 node tests/e2e/hoja-de-contactos.mjs [carpeta] [--solo-hoja]
// Deja cada portada en tests/e2e/capturas/repaso/<carpeta>/estilos/ y la hoja en <carpeta>/hoja-de-contactos.png.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, SITE, playwright } from "./_util.mjs";

const OUT = join(ROOT, "tests/e2e/capturas/repaso", process.argv[2] || "despues");
const DIR = join(OUT, "estilos");
mkdirSync(DIR, { recursive: true });
const studio = JSON.parse(readFileSync(join(ROOT, "studio/studio.json"), "utf8"));
const styles = studio.styles.filter((s) => s.status === "available");
const groupName = Object.fromEntries((studio.groups || []).map((g) => [g.id, g.name]));

const { chromium } = await playwright();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, locale: "es-ES" });
await ctx.route(/script\.google\.com|\/api\/lead/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
await ctx.addInitScript(() => { try { localStorage.setItem("ww-consent", JSON.stringify({ analytics: false, ads: false, at: Date.now() })); } catch {} });
const page = await ctx.newPage();

const onlySheet = process.argv.includes("--solo-hoja");
for (const s of onlySheet ? [] : styles) {
  // El ejemplo de cada estilo, como «Ver en vivo», a pantalla completa en el móvil.
  await page.goto(`${SITE}/studio/?ver=${encodeURIComponent(s.id)}`);
  await page.waitForFunction(() => document.querySelector("#stage-frame")?.dataset.ready === "1", null, { timeout: 30000 });
  await page.evaluate(() => document.querySelectorAll(".toast, .cookies").forEach((n) => n.remove()));
  const frame = await page.$("#stage-frame");
  // Otra vez desde el principio, para pillar la entrada.
  await frame.evaluate((f) => f.contentWindow.location.reload());
  await page.waitForFunction(() => document.querySelector("#stage-frame")?.dataset.ready === "1", null, { timeout: 30000 });
  await page.waitForTimeout(450);
  await frame.screenshot({ path: join(DIR, `${s.id}-entrada.png`) });
  await page.waitForTimeout(3500);
  await frame.screenshot({ path: join(DIR, `${s.id}.png`) });
  console.log(`✓ ${s.id}`);
}

// La hoja: una página con todas las portadas en cuadrícula, y su captura. Las imágenes van dentro
// de la página (data:): desde file:// el navegador no deja medir sus píxeles.
const img = (file) => `data:image/png;base64,${readFileSync(join(DIR, file)).toString("base64")}`;
const cells = styles.map((s, i) => `<figure data-a="${img(`${s.id}-entrada.png`)}" data-b="${img(`${s.id}.png`)}">
  <img src="${img(`${s.id}.png`)}"><figcaption><b>${i + 1}. ${s.name}</b><span>${groupName[s.group] || ""}</span><i data-m></i></figcaption></figure>`).join("");
const htmlPath = join(DIR, "hoja.html");
writeFileSync(htmlPath, `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;padding:24px;background:#f6f4f1;font:14px/1.3 system-ui,sans-serif;color:#222}
  h1{font:600 22px system-ui;margin:0 0 4px}p{margin:0 0 18px;color:#666}
  .g{display:grid;grid-template-columns:repeat(8,1fr);gap:14px}
  figure{margin:0;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px #0002}
  img{display:block;width:100%;aspect-ratio:390/844;object-fit:cover;object-position:top}
  figcaption{padding:7px 9px;display:grid;gap:2px}figcaption span{color:#777;font-size:12px}
  i{font-style:normal;font-size:12px}
</style><h1>Portadas en el móvil, en el orden de studio.json</h1><p>Movimiento al entrar: diferencia entre el primer medio segundo y 4 s después (más alto = más se mueve).</p><div class="g">${cells}</div>
<script>
async function diff(a,b){const L=(u)=>new Promise(r=>{const i=new Image();i.onload=()=>r(i);i.src=u});const [x,y]=await Promise.all([L(a),L(b)]);
const c=document.createElement("canvas");c.width=97;c.height=211;const g=c.getContext("2d");g.drawImage(x,0,0,97,211);const A=g.getImageData(0,0,97,211).data;g.drawImage(y,0,0,97,211);const B=g.getImageData(0,0,97,211).data;
let s=0;for(let k=0;k<A.length;k+=4)s+=Math.abs(A[k]-B[k])+Math.abs(A[k+1]-B[k+1])+Math.abs(A[k+2]-B[k+2]);return Math.round(s/(A.length/4)/7.65);}
Promise.all([...document.querySelectorAll("figure")].map(async f=>{const d=await diff(f.dataset.a,f.dataset.b);f.querySelector("[data-m]").textContent="Movimiento al entrar: "+d+" %";f.dataset.diff=d;})).then(()=>{document.body.dataset.done="1"});
</script>`);
const sheet = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
await sheet.goto(pathToFileURL(htmlPath).href);
await sheet.waitForSelector("body[data-done]");
const motion = await sheet.$$eval("figure", (fs) => fs.map((f) => Number(f.dataset.diff)));
await sheet.screenshot({ path: join(OUT, "hoja-de-contactos.png"), fullPage: true });
writeFileSync(join(OUT, "movimiento.json"), JSON.stringify(Object.fromEntries(styles.map((s, i) => [s.id, motion[i]])), null, 2));
console.log(styles.map((s, i) => `${s.id}: ${motion[i]}`).join("\n"));
await browser.close();
