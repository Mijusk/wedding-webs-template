#!/usr/bin/env node
// Genera profesionales/dossier.pdf (3 páginas A4) desde profesionales/dossier.html.
//   1. npm run dev   (servidor local en http://localhost:3000)
//   2. node scripts/dossier-profesionales.mjs
// Necesita Playwright (npm i -g playwright). Sin él: abre /profesionales/dossier.html en Chrome,
// Ctrl+P › Guardar como PDF, márgenes «Ninguno» y «Gráficos de fondo» marcado.
import { join } from "node:path";
import { ROOT, SITE, playwright } from "../tests/e2e/_util.mjs";

const { chromium } = await playwright();
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await browser.newPage();
await page.goto(`${SITE}/profesionales/dossier.html`, { waitUntil: "networkidle" });
await page.waitForSelector("html[data-listo]");
await page.evaluate(() => document.fonts.ready);
const out = join(ROOT, "profesionales/dossier.pdf");
await page.pdf({ path: out, format: "A4", printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
await browser.close();
console.log(`Listo: ${out}`);
