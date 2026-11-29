#!/usr/bin/env node
// Capturas del repaso en el escaparate: los estilos de la portada, «Ver todos» de Probar, la página
// de plantillas y tocar el nombre en su web. Móvil (390 px) y ordenador (1440 px).
//   SITE=http://localhost:3100 node tests/e2e/repaso-capturas-escaparate.mjs antes|despues
// /api/lead y script.google.com se cortan siempre: así no se guarda ningún contacto falso.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SITE, playwright } from "./_util.mjs";

const phase = process.argv[2] || "despues";
const OUT = join(ROOT, "tests/e2e/capturas/repaso", phase);
mkdirSync(OUT, { recursive: true });
const link = Buffer.from(JSON.stringify({ c: ["Lucía", "Martín"], d: "2027-09-04", t: "18:30", v: "Finca El Olivar", ci: "Aranjuez", s: "editorial" }))
  .toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const { chromium } = await playwright();
const browser = await chromium.launch();
for (const [label, viewport, mobile] of [["movil", { width: 390, height: 844 }, true], ["ordenador", { width: 1440, height: 900 }, false]]) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, locale: "es-ES" });
  await ctx.route(/script\.google\.com/, (r) => r.fulfill({ status: 200, body: "{}" }));
  await ctx.route(/\/api\/lead(\?|$)/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem("ww-consent", JSON.stringify({ analytics: false, ads: false, at: Date.now() })); } catch {} });
  const page = await ctx.newPage();
  const shot = async (name, el) => { await (el ? page.locator(el).screenshot({ path: join(OUT, `${name}-${label}.png`) }) : page.screenshot({ path: join(OUT, `${name}-${label}.png`) })); console.log(`✓ ${name}-${label}`); };

  // Portada: los estilos.
  await page.goto(`${SITE}/studio/`);
  await page.locator("#estilos").scrollIntoViewIfNeeded();
  await page.waitForTimeout(4500);
  await shot("portada-estilos", "#estilos");

  // Todas las plantillas.
  await page.goto(`${SITE}/studio/plantillas.html`);
  await page.waitForTimeout(4500);
  await shot("plantillas");

  // Su web y «Ver todos».
  await page.goto("about:blank");
  await page.goto(`${SITE}/studio/#boda=${link}`);
  await page.waitForFunction(() => document.querySelector("#stage-frame")?.dataset.ready === "1", null, { timeout: 30000 });
  await page.evaluate(() => document.querySelectorAll(".toast, .cookies").forEach((n) => n.remove()));
  await page.waitForTimeout(3000);
  // Tocar el nombre en la web (antes no pasaba nada).
  const fr = await (await page.$("#stage-frame")).contentFrame();
  const fb = await (await page.$("#stage-frame")).boundingBox();
  const p = await fr.evaluate(() => { const el = document.querySelector(".hero__names, h1"); const r = el.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 }; });
  if (mobile) await page.touchscreen.tap(fb.x + p.x, fb.y + p.y); else await page.mouse.click(fb.x + p.x, fb.y + p.y);
  await page.waitForTimeout(800);
  await shot("probar-tocar-nombre");
  await page.evaluate(() => document.querySelector("#edit-close")?.click());
  await page.waitForTimeout(400);
  await page.click("#stage-all");
  await page.waitForTimeout(5000);
  await shot("probar-ver-todos");
  await ctx.close();
}
await browser.close();
