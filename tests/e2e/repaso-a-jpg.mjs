#!/usr/bin/env node
// Copias ligeras (JPG) de las capturas del repaso, para subirlas con el PR: las PNG pesan demasiado.
//   node tests/e2e/repaso-a-jpg.mjs
// Lee tests/e2e/capturas/repaso/{antes,despues}/*.png y deja los JPG en docs/repaso/capturas/{antes,despues}/.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, playwright } from "./_util.mjs";

const { chromium } = await playwright();
const browser = await chromium.launch();
const page = await browser.newPage();
for (const phase of ["antes", "despues"]) {
  const src = join(ROOT, "tests/e2e/capturas/repaso", phase);
  const out = join(ROOT, "docs/repaso/capturas", phase);
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(src).filter((x) => x.endsWith(".png"))) {
    const data = `data:image/png;base64,${readFileSync(join(src, f)).toString("base64")}`;
    const jpg = await page.evaluate(async (data) => {
      const img = new Image();
      await new Promise((ok) => { img.onload = ok; img.src = data; });
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0);
      return c.toDataURL("image/jpeg", 0.78);
    }, data);
    writeFileSync(join(out, f.replace(/\.png$/, ".jpg")), Buffer.from(jpg.split(",")[1], "base64"));
  }
  console.log(`✓ ${phase}`);
}
await browser.close();
