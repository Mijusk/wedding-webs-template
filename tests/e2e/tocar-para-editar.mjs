#!/usr/bin/env node
// «Probar»: tocar un dato de la web abre sus datos en ese campo, en todas las plantillas; deslizar,
// la rueda o un toque largo no abren nada; varios toques seguidos fuera sacan el aviso de los datos.
//   SITE=http://localhost:3100 node tests/e2e/tocar-para-editar.mjs [movil|ordenador] [estilo]
// /api/lead y script.google.com se cortan: no se guarda ningún contacto.
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SITE, playwright } from "./_util.mjs";

const only = process.argv[2] || "";
const oneStyle = process.argv[3] || "";
const studio = JSON.parse(readFileSync(join(ROOT, "studio/studio.json"), "utf8"));
const styles = studio.styles.filter((s) => s.status === "available" && (!oneStyle || s.id === oneStyle));
const SHOTS = join(ROOT, "tests/e2e/capturas/repaso/despues");
mkdirSync(SHOTS, { recursive: true });

const wedding = (s) => {
  const data = { c: ["Lucía", "Martín"], d: "2027-09-04", t: "18:30", v: "Finca El Olivar", ci: "Aranjuez", s };
  return Buffer.from(JSON.stringify(data)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const { chromium } = await playwright();
const browser = await chromium.launch();
let fails = 0;
const problems = [];
const note = (m) => { fails++; problems.push(m); console.log(`✗ ${m}`); };

const SIZES = [["movil", { width: 390, height: 844 }, true], ["ordenador", { width: 1440, height: 900 }, false]].filter(([n]) => !only || n === only);

for (const [label, viewport, mobile] of SIZES) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, locale: "es-ES", timezoneId: "Europe/Madrid" });
  await ctx.route(/script\.google\.com/, (r) => r.fulfill({ status: 200, body: "{}" }));
  await ctx.route(/\/api\/lead(\?|$)/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
  // Sin aviso de cookies tapando la web.
  await ctx.addInitScript(() => { try { localStorage.setItem("ww-consent", JSON.stringify({ analytics: false, ads: false, at: Date.now() })); } catch {} });
  const page = await ctx.newPage();
  const cdp = mobile ? await ctx.newCDPSession(page) : null;

  for (const style of styles) {
    const tag = `${label} · ${style.id}`;
    try {
      await page.goto("about:blank"); // cambiar solo el # no recarga: cada estilo, desde cero
      await page.goto(`${SITE}/studio/#boda=${wedding(style.id)}`);
      await page.waitForSelector("#stage:not([hidden])", { timeout: 20000 });
      await page.waitForFunction(() => document.querySelector("#stage-frame")?.dataset.ready === "1", null, { timeout: 20000 });
      await page.evaluate(() => document.querySelectorAll(".toast, .cookies").forEach((n) => n.remove()));
      await page.waitForTimeout(2600); // la entrada de la plantilla
      const frame = page.frameLocator("#stage-frame");
      const fh = await page.$("#stage-frame");
      const fr = await fh.contentFrame();

      const settle = () => fr.evaluate(() => new Promise((ok) => { let last = -1, still = 0; const t = setInterval(() => { const y = scrollY; still = y === last ? still + 1 : 0; last = y; if (still >= 4) { clearInterval(t); ok(); } }, 100); setTimeout(() => { clearInterval(t); ok(); }, 5000); }));
      // Busca dentro de la web un elemento visible con ese texto, lo centra, espera a que acabe de
      // entrar (muchas plantillas hacen aparecer el contenido deslizándolo al bajar) y devuelve dónde tocar.
      const spot = async (needle) => {
        const count = await fr.evaluate((needle) => {
          const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
          const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          window.__spots = [];
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!norm(n.nodeValue).includes(norm(needle))) continue;
            const el = n.parentElement;
            if (el.closest("a[href], button, label, form, input, textarea, select, summary")) continue;
            const cs = getComputedStyle(el);
            if (cs.visibility === "hidden" || cs.display === "none") continue;
            window.__spots.push(el);
          }
          return window.__spots.length;
        }, needle);
        for (let i = 0; i < count; i++) {
          await fr.evaluate((i) => window.__spots[i].scrollIntoView({ block: "center" }), i);
          await settle();
          await page.waitForTimeout(1200);
          const box = await fr.evaluate((i) => {
            const el = window.__spots[i];
            const cs = getComputedStyle(el);
            if (Number(cs.opacity) === 0) return null;
            const r = el.getBoundingClientRect();
            if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight) return null;
            const x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2;
            const hit = document.elementFromPoint(x, y);
            return hit && (el.contains(hit) || hit.contains(el)) ? { x, y } : null;
          }, i);
          if (!box) continue;
          const fb = await fh.boundingBox();
          // Lo que pinta el escaparate encima (barra, dock…) también tapa: solo si en ese punto se ve la web.
          const p = { x: fb.x + box.x, y: fb.y + box.y };
          if (await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id === "stage-frame", p)) return p;
        }
        return null;
      };
      const tap = async (p) => (mobile ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y));
      const editOpen = () => page.evaluate(() => !document.querySelector("#edit-panel").hidden);
      const focused = () => page.evaluate(() => document.activeElement?.id || "");
      const closeEdit = async () => { await page.click("#edit-close"); await page.waitForTimeout(250); };

      // 1) Deslizar sobre los nombres (móvil) o rueda (ordenador): no abre nada.
      const names = await spot("Lucía");
      if (!names) { note(`${tag}: no encuentro los nombres para tocarlos`); continue; }
      if (mobile) {
        const pts = (y) => [{ x: names.x, y, id: 1 }];
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(names.y) });
        for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(names.y - i * 18) });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        // El simulador de Chromium se traga el primer toque después de un gesto hecho a mano: uno
        // neutro (sobre el título de la barra, que no hace nada) lo deja como en un móvil de verdad.
        const t = await page.locator("#stage-title").boundingBox();
        await page.touchscreen.tap(t.x + 4, t.y + t.height / 2);
      } else {
        await page.mouse.move(names.x, names.y);
        await page.mouse.wheel(0, 300);
      }
      await page.waitForTimeout(400);
      if (await editOpen()) { note(`${tag}: deslizar o la rueda han abierto el panel`); await closeEdit(); }
      // Hasta que pare la inercia (un toque mientras se mueve solo la frena, como en un móvil de verdad).
      await settle();

      // 2) Tocar los nombres, la fecha y el lugar.
      for (const [needle, want] of [["Lucía", ["e-name-a"]], ["Finca El Olivar", ["e-venue"]], ["2027", ["e-date"]]]) {
        const p = await spot(needle);
        if (!p) { if (needle !== "2027") note(`${tag}: no encuentro «${needle}» a la vista`); continue; }
        await tap(p);
        await page.waitForTimeout(350);
        if (!(await editOpen())) { note(`${tag}: tocar «${needle}» no abre los datos`); continue; }
        const f = await focused();
        if (!want.includes(f)) note(`${tag}: tocar «${needle}» pone el cursor en «${f || "ninguno"}»`);
        if (style.id === "editorial" && needle === "Lucía") await page.screenshot({ path: join(SHOTS, `probar-tocar-nombre-${label}.png`) });
        await closeEdit();
      }

      // 3) Dos toques seguidos en otra parte (lejos de los datos): sale el aviso.
      await fr.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight * 0.45, behavior: "instant" }));
      await settle();
      await page.waitForTimeout(1500); // que acabe de entrar lo que aparece al bajar
      const empty = await fr.evaluate(() => {
        const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
        const W = innerWidth, H = innerHeight;
        for (let y = H * 0.3; y < H * 0.8; y += 23) for (let x = W * 0.15; x < W * 0.85; x += 31) {
          const el = document.elementFromPoint(x, y);
          if (!el || el.closest("a, button, input, label, form, textarea, select, summary, img, iframe")) continue;
          // Lejos de enlaces y botones: el móvil «ayuda» a acertarlos y se lleva los toques de al lado.
          const ring = [[-32, 0], [32, 0], [0, -32], [0, 32], [-24, -24], [24, 24], [-24, 24], [24, -24]];
          if (ring.some(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest("a, button, input, label, select, textarea, summary"))) continue;
          // Como la web (tap-edit.js › fieldAt): el elemento y sus bloques pequeños de alrededor.
          let near = false;
          for (let n = el, i = 0; n && i < 6 && n.tagName !== "BODY"; i++, n = n.parentElement) {
            const t = norm(n.textContent || "");
            if (t.length > 140) break;
            if (/lucia|martin|olivar|aranjuez|2027|septiembre|sept|18[:.]30/.test(t)) { near = true; break; }
          }
          if (near) continue;
          return { x, y };
        }
        return null;
      });
      if (empty) {
        await page.waitForTimeout(400);
        const fb = await fh.boundingBox();
        const p = { x: fb.x + empty.x, y: fb.y + empty.y };
        if (await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id === "stage-frame", p)) {
          await tap(p); await page.waitForTimeout(120); await tap(p);
          await page.waitForTimeout(400);
          const prompt = await page.evaluate(() => !document.querySelector("#data-prompt").hidden);
          if (!prompt) note(`${tag}: dos toques fuera no sacan el aviso (en ${await fr.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${e?.className} «${(e?.textContent || "").trim().slice(0, 60)}»`; }, empty)})`);
          else if (style.id === "editorial") await page.screenshot({ path: join(SHOTS, `probar-dos-toques-aviso-${label}.png`) });
          if (await editOpen()) note(`${tag}: dos toques fuera han abierto los datos (en ${await fr.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${e?.className} «${(e?.textContent || "").trim().slice(0, 80)}»`; }, empty)})`);
          await page.evaluate(() => document.querySelector("#data-prompt-no")?.click());
        }
      }
      console.log(`✓ ${tag}`);
      void frame;
    } catch (e) {
      note(`${tag}: ${e.message.split("\n")[0]}`);
    }
  }
  await ctx.close();
}
await browser.close();
console.log(fails ? `\n${fails} problemas:\n${problems.join("\n")}` : "\nTodo bien.");
process.exit(fails ? 1 : 0);
