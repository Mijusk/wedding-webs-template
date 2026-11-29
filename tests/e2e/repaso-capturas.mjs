#!/usr/bin/env node
// Capturas del repaso (panel, seguimiento y «Probar») en móvil (390 px) y ordenador (1440 px).
//   SITE=http://localhost:3100 node tests/e2e/repaso-capturas.mjs antes|despues [filtro]
// Deja las imágenes en tests/e2e/capturas/repaso/<fase>/. Necesita la base con semillas y el servidor local.
// /api/lead y script.google.com se cortan siempre: así no se guarda ningún contacto falso.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SITE, playwright } from "./_util.mjs";

const phase = process.argv[2] || "antes";
const only = process.argv[3] || "";
const OUT = join(ROOT, "tests/e2e/capturas/repaso", phase);
mkdirSync(OUT, { recursive: true });

const SIZES = [["movil", { width: 390, height: 844 }, true], ["ordenador", { width: 1440, height: 900 }, false]];
const PANEL = [
  ["panel-inicio", "#/"],
  ["panel-contactos", "#/leads"],
  ["panel-contacto-reserva", "#/leads/a0000000-0000-4000-8000-000000000002"],
  ["panel-contacto-nuevo", "#/leads/a0000000-0000-4000-8000-000000000001"],
  ["panel-cliente-con-web", "#/clientes/c0000000-0000-4000-8000-000000000001"],
  ["panel-cliente-sin-pagar", "#/clientes/c0000000-0000-4000-8000-000000000003"],
  ["panel-nueva-boda", "#/bodas/nueva?lead=a0000000-0000-4000-8000-000000000002"],
  ["panel-boda-con-cambios", "#/bodas/b0000000-0000-4000-8000-000000000001"],
  ["panel-boda-pagada", "#/bodas/b0000000-0000-4000-8000-000000000002"],
];

const { chromium } = await playwright();
const browser = await chromium.launch();

async function guard(ctx) {
  await ctx.route(/script\.google\.com/, (r) => r.fulfill({ status: 200, body: "{}" }));
  await ctx.route(/\/api\/lead(\?|$)/, (r) => (r.request().method() === "POST"
    ? r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"lead_id":"prueba"}' })
    : r.continue()));
}

for (const [label, viewport, mobile] of SIZES) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, locale: "es-ES", timezoneId: "Europe/Madrid" });
  await guard(ctx);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`  error en la página: ${e.message}`));
  await page.goto(`${SITE}/panel/`);
  await page.fill("#l-email", "luis@example.com");
  await page.fill("#l-pass", "demo-luis-1234");
  await page.click("button[type=submit]");
  await page.waitForSelector(".shell");
  for (const [name, hash] of PANEL) {
    if (only && !name.includes(only)) continue;
    await page.goto(`${SITE}/panel/${hash}`);
    await page.waitForTimeout(2200);
    // Tal como se abre y, si tiene partes plegadas, otra con todo abierto para ver cada campo.
    await page.screenshot({ path: join(OUT, `${name}-${label}.png`), fullPage: true });
    if (await page.evaluate(() => [...document.querySelectorAll("#view details")].some((d) => !d.open))) {
      await page.evaluate(() => document.querySelectorAll("#view details").forEach((d) => { d.open = true; }));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(OUT, `${name}-${label}-todo-abierto.png`), fullPage: true });
    }
    console.log(`✓ ${name}-${label}`);
  }
  if (!only || "seguimiento".includes(only)) {
    await page.goto(`${SITE}/seguimiento/DEMA-2345`);
    await page.waitForTimeout(2000);
    await page.screenshot({ path: join(OUT, `seguimiento-${label}.png`), fullPage: true });
    console.log(`✓ seguimiento-${label}`);
  }
  await ctx.close();
}
await browser.close();
