#!/usr/bin/env node
// El álbum de los invitados de punta a punta, en navegadores de verdad. No necesita Docker ni cuentas: arranca
// él solo una base de datos con las migraciones de verdad (PGlite), un almacén de mentira que comprueba las
// firmas y el servidor local.
//
//   PGLITE=<carpeta con @electric-sql/pglite> node tests/e2e/album.mjs [chromium] [webkit] [firefox] [--grupo=invitado,pareja,luis] [--solo=texto] [--capturas]
//
// Lo que se prueba es lo que pasa en una boda: fotos y vídeos mezclados, un vídeo largo, un archivo que no es
// una foto, wifi que se corta, el móvil sin cobertura, cerrar la página a medias y volver, y dos invitados a la vez.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { ROOT, playwright } from "./_util.mjs";
import { r2Falso } from "../r2-falso.mjs";
import { supabaseFalso } from "../supabase-falso.mjs";

const args = process.argv.slice(2);
const SHOTS = args.includes("--capturas") ? join(ROOT, "tests/e2e/capturas/album") : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const names = args.filter((a) => !a.startsWith("--"));
const only = args.find((a) => a.startsWith("--solo="))?.slice(7);
const PORT = Number(process.env.PORT || 3123), SITE = `http://localhost:${PORT}`;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let steps = 0;
const ok = (m) => { steps++; console.log(`  ✓ ${m}`); };

// ── Archivos ──
const TMP = mkdtempSync(join(tmpdir(), "album-"));
const FIX = join(ROOT, "tests/fixtures/album");
const save = (name, data) => { const p = join(TMP, name); writeFileSync(p, data); return p; };
const fixture = (n) => readFileSync(join(FIX, n));
let serial = 0;
// Una foto distinta cada vez: detrás del final de un JPG se puede poner lo que sea y sigue siendo la misma imagen.
const demo = readdirSync(join(ROOT, "studio/demo"), { recursive: true }).map(String).filter((f) => /\.jpe?g$/i.test(f)).map((f) => join(ROOT, "studio/demo", f));
const photo = (name = `IMG_${++serial}.jpg`) => save(name, Buffer.concat([demo.length ? readFileSync(demo[serial % demo.length]) : fixture("con-fecha.jpg"), Buffer.from(`${name}${Math.random()}`)]));
const video = (name, mb, base = "corto-delante.mp4") => {
  const pad = Buffer.alloc(Math.round(mb * 1e6) + 16, 1 + (++serial % 250));
  pad.writeUInt32BE(pad.length, 0); pad.write("free", 4); pad.write(String(Math.random()), 8);
  return save(name, Buffer.concat([fixture(base), pad]));
};

// ── Arranque ──
const sb = await supabaseFalso();
const r2 = r2Falso({ origins: [SITE] });
const SUPABASE_URL = await sb.listen(), R2_ENDPOINT = await r2.listen();
const W = "a1000000-0000-4000-8000-000000000001", USER = "c1000000-0000-4000-8000-000000000001", LUIS = "c1000000-0000-4000-8000-000000000003";
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const cfg = JSON.parse(readFileSync(join(ROOT, "plantillas/editorial/config.json"), "utf8"));
Object.assign(cfg.event, { couple: ["Lucía", "Marcos"], date: `${today}T18:00:00+02:00`, end: `${today}T23:59:00+02:00` });
cfg.theme = "editorial";
await sb.db.query("insert into auth.users (id, email) values ($1,'ana@example.com'), ($2,'luis@example.com')", [USER, LUIS]);
await sb.db.query("insert into public.staff (user_id, email, name, role) values ($1,'luis@example.com','Luis','owner')", [LUIS]);
await sb.db.query("insert into public.weddings (id, slug, template, config, status, features) values ($1,'lucia-y-marcos','editorial',$2,'publicada','{\"album_invitados\":true}')", [W, JSON.stringify(cfg)]);
await sb.db.query("insert into public.couple_users (wedding_id, user_id, email) values ($1,$2,'ana@example.com')", [W, USER]);
await sb.db.query("insert into public.guest_albums (wedding_id) values ($1)", [W]);
await sb.db.query("update public.weddings set retire_at = wedding_date + 365 where id = $1", [W]);
const CODE = (await sb.db.query("select code from public.guest_albums")).rows[0].code;
const site = spawn(process.execPath, [join(ROOT, "scripts/servidor-local.mjs")], {
  env: { ...process.env, PORT: String(PORT), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: sb.SECRET, SUPABASE_ANON_KEY: sb.PUBLIC, SITE_URL: SITE, WEDDING_DOMAIN: "",
    R2_ENDPOINT, R2_BUCKET: r2.bucket, R2_ACCESS_KEY_ID: r2.keyId, R2_SECRET_ACCESS_KEY: r2.secret, RESEND_API_KEY: "", STRIPE_SECRET_KEY: "" }, stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((r) => site.stdout.once("data", r));

const rows = async (where = "true") => (await sb.db.query(`select * from public.guest_media where ${where} order by created_at`)).rows;
const inStore = (path) => { const h = sha(readFileSync(path)); return [...r2.objects].filter(([, o]) => sha(o.body) === h).length; };
const reset = async () => { await sb.db.exec("delete from public.guest_media; delete from public.storage_purge; delete from public.rate_limits;").catch(async () => sb.db.exec("delete from public.guest_media; delete from public.storage_purge;")); r2.objects.clear(); r2.uploads.clear(); Object.assign(r2.caos, { fallos: 0, cortes: 0, perdidas: 0, bajadas: 0, lento: 0 }); r2.gets.length = 0; };

const pw = process.env.PLAYWRIGHT ? await import(pathToFileURL(join(process.env.PLAYWRIGHT, "index.mjs")).href) : await playwright();
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: "es-ES", timezoneId: "Europe/Madrid" };

const tests = {
  async "sube fotos y vídeos mezclados y llegan intactos"({ page, shot }) {
    await page.getByRole("heading", { name: /Lucía.*Marcos/ }).waitFor();
    await shot("1-portada");
    await page.fill("#who", "Tía Marta");
    const files = [photo(), video("VID_1.mp4", 20), photo(), join(FIX, "corto.mov"), photo(), photo()];
    await page.setInputFiles("#files", files);
    await page.getByRole("heading", { name: /Subiendo/ }).waitFor();
    await wait(250); await shot("2-subiendo");
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 60000 });
    await page.getByText("Gracias, Tía Marta. Nos han llegado 4 fotos y 2 vídeos.").waitFor();
    await shot("3-gracias");
    for (const f of files) assert.equal(inStore(f), 1, f);
    const all = await rows();
    assert.equal(all.filter((m) => m.status === "lista").length, 6);
    assert.ok(all.every((m) => m.guest_name === "Tía Marta"));
    assert.ok(all.filter((m) => m.kind === "foto").every((m) => m.has_thumb), "todas las fotos con miniatura");
    assert.equal(r2.uploads.size, 0);
  },
  async "lo que no vale se explica y no para lo demás"({ page, shot }) {
    const long = join(FIX, "largo.mp4"), pdf = save("menu.pdf", "%PDF-1.7 no soy una foto, soy un PDF"), good = photo(), empty = save("vacia.jpg", "");
    await page.setInputFiles("#files", [long, pdf, empty, good]);
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 30000 });
    await page.getByText("Estos 3 no se han podido subir").waitFor();
    await page.getByText(/Dura 1:15 y el máximo es 1 minuto/).waitFor();
    await page.getByText("No es una foto ni un vídeo.").waitFor();
    await page.getByText(/Está vacío/).waitFor();
    await shot("4-no-valen");
    assert.equal((await rows("status = 'lista'")).length, 1);
    assert.equal((await rows()).length, 1, "lo rechazado ni se reserva");
  },
  async "la misma foto dos veces no se duplica, ni volviendo a entrar"({ page }) {
    const f = [photo(), photo()];
    await page.setInputFiles("#files", [f[0], f[0], f[1]].slice(0, 3));
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor();
    await page.setInputFiles("#files", f);
    await page.getByText(/ya las habías elegido/).waitFor();
    await page.reload();
    await page.setInputFiles("#files", f);
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor();
    assert.equal((await rows("status = 'lista'")).length, 2);
    assert.equal([...r2.objects.keys()].filter((k) => !k.endsWith(".mini.jpg")).length, 2);
  },
  async "wifi mala: cortes, errores y respuestas perdidas"({ page }) {
    Object.assign(r2.caos, { cortes: 3, fallos: 3, perdidas: 2 });
    const files = [photo(), photo(), photo(), video("VID_2.mp4", 25)];
    await page.setInputFiles("#files", files);
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 90000 });
    for (const f of files) assert.equal(inStore(f), 1, f);
    assert.equal((await rows("status = 'lista'")).length, 4);
    assert.deepEqual([r2.caos.cortes, r2.caos.fallos, r2.caos.perdidas], [0, 0, 0], "han pasado todos los fallos");
  },
  async "sin cobertura a mitad: espera y sigue sola"({ page, context, shot }) {
    r2.caos.lento = 250;
    const big = video("VID_3.mp4", 40), p = photo();
    await page.setInputFiles("#files", [big, p]);
    await page.getByRole("heading", { name: /Subiendo/ }).waitFor();
    await wait(900);
    await context.setOffline(true);
    await page.getByText("Te has quedado sin conexión").waitFor();
    await wait(2500);
    await shot("5-sin-conexion");
    const before = [...r2.uploads.values()][0]?.parts.size || 0;
    await context.setOffline(false);
    r2.caos.lento = 0;
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 60000 });
    assert.equal(inStore(big), 1);
    assert.equal(inStore(p), 1);
    return `(${before} trozos ya estaban antes del corte)`;
  },
  async "cierra la página a medias, vuelve y sigue donde iba"({ page, context, url }) {
    r2.caos.lento = 300;
    const big = video("VID_4.mp4", 50);
    await page.setInputFiles("#files", big);
    for (let i = 0; i < 100 && ([...r2.uploads.values()][0]?.parts.size || 0) < 3; i++) await wait(50);
    await page.close({ runBeforeUnload: false });
    await wait(600);
    r2.caos.lento = 0;
    let sent = 0;
    const again = await context.newPage();
    again.on("request", (r) => { if (r.method() === "PUT" && r.url().includes("partNumber=")) sent++; });
    await again.goto(url);
    await again.getByText(/La última vez se quedó 1 sin subir/).waitFor();
    const had = [...r2.uploads.values()][0].parts.size; // ya no llega nada de la página cerrada
    assert.ok(had >= 3 && had < 8, `trozos antes de cerrar: ${had}`);
    await again.setInputFiles("#files", big);
    await again.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 60000 });
    assert.equal(sent, 8 - had, "solo sube los trozos que faltaban");
    assert.equal(inStore(big), 1);
    assert.equal((await rows()).length, 1);
  },
  async "enlaces caducados: pide otros y sigue"({ page }) {
    const broken = new Set();
    await page.route(/X-Amz-Signature/, (route) => {
      const u = route.request().url();
      if (route.request().method() !== "PUT" || broken.size >= 4 || broken.has(u) || u.includes("mini")) return route.continue();
      broken.add(u);
      // Cloudflare contesta a los enlaces caducados sin permisos (CORS): el navegador lo ve como un corte. De las dos formas tiene que seguir.
      return broken.size % 2 ? route.abort("failed") : route.fulfill({ status: 403, headers: { "Access-Control-Allow-Origin": SITE }, body: "" });
    });
    const files = [photo(), photo(), video("VID_5.mp4", 15)];
    await page.setInputFiles("#files", files);
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 60000 });
    for (const f of files) assert.equal(inStore(f), 1, f);
  },
  async "quitar una que se ha subido sin querer"({ page, shot }) {
    await page.setInputFiles("#files", [photo(), photo()]);
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor();
    await page.locator(".tile__x").first().click();
    await shot("6-quitar");
    await page.getByRole("button", { name: "Sí, quitarla" }).click();
    await page.getByText("Nos ha llegado 1 foto.").waitFor();
    for (let i = 0; i < 40 && (await rows()).length > 1; i++) await wait(50);
    assert.equal((await rows()).length, 1);
  },
  async "quitar sin cobertura: dice que no ha podido y la foto sigue; y el pie no tapa los botones"({ page, context, shot }) {
    await page.setInputFiles("#files", Array.from({ length: 14 }, () => photo()));
    await page.getByText("Nos han llegado 14 fotos.").waitFor({ timeout: 60000 });
    await wait(400); // que acaben las animaciones
    const tile = page.locator(".tile").nth(7);
    // La pregunta sale abajo del todo: con la página al final, justo encima del pie, que la tapaba.
    await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    await tile.locator(".tile__x").evaluate((b) => b.click());
    await wait(100);
    const hits = await tile.evaluate((t) => ["[data-yes]", "[data-no]"].flatMap((s) => { const b = t.querySelector(s).getBoundingClientRect(); return [0.1, 0.5, 0.9].map((k) => { const e = document.elementFromPoint(b.left + b.width * k, b.top + b.height / 2); return e?.matches(s) ? "botón" : e?.className || e?.tagName; }); }));
    await shot("6-quitar-abajo", false);
    assert.deepEqual(hits, Array(6).fill("botón"));
    await context.setOffline(true);
    await tile.locator("[data-yes]").click();
    await tile.getByText(/No se ha podido quitar/).waitFor();
    assert.equal(await page.locator(".tile").count(), 14, "la foto sigue ahí");
    await context.setOffline(false);
    await tile.locator("[data-yes]").click();
    await page.getByText("Nos han llegado 13 fotos.").waitFor();
    assert.equal((await rows()).length, 13);
  },
  async "si hay demasiado subiendo a la vez, espera y sigue sola"({ page }) {
    await sb.db.query(`insert into public.guest_media (wedding_id, kind, ext, mime, key, bytes, uploader, fingerprint)
      select $1, 'video', 'mp4', 'video/mp4', 'bodas/lleno/' || i || '.mp4', 1000000000, repeat('q', 43), 'q' || i from generate_series(1, 20) i`, [W]);
    const f = photo();
    await page.setInputFiles("#files", f);
    await page.getByText("Hay mucha gente subiendo a la vez.").waitFor();
    await sb.db.exec("delete from public.guest_media where key like 'bodas/lleno/%'");
    await page.evaluate(() => dispatchEvent(new Event("online"))); // que no haya que esperar 20 s
    await page.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor();
    assert.equal(inStore(f), 1);
  },
  async "sesenta fotos de golpe"({ page, shot }) {
    const files = Array.from({ length: 60 }, () => photo());
    const t0 = Date.now();
    await page.setInputFiles("#files", files);
    await page.getByText("Nos han llegado 60 fotos.").waitFor({ timeout: 120000 });
    const s = ((Date.now() - t0) / 1000).toFixed(1);
    await shot("7-sesenta");
    assert.equal((await rows("status = 'lista'")).length, 60);
    assert.equal((await rows("has_thumb")).length, 60);
    return `(${s} s)`;
  },
  async "tres invitados a la vez con la misma wifi"({ page, browser, url }) {
    const others = await Promise.all([1, 2].map(async () => { const c = await browser.newContext(PHONE); const p = await c.newPage(); await p.goto(url); return { c, p }; }));
    await Promise.all([page, ...others.map((o) => o.p)].map(async (p) => {
      await p.setInputFiles("#files", [photo(), photo(), video(`VID_${++serial}.mp4`, 13)]);
      await p.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor({ timeout: 60000 });
    }));
    assert.equal((await rows("status = 'lista'")).length, 9);
    assert.equal(new Set((await rows()).map((m) => m.uploader)).size, 3);
    await Promise.all(others.map((o) => o.c.close()));
  },
  async "antes, después, en pausa, llena y con un código falso"({ page, shot }) {
    const set = (sql) => sb.db.exec(`update public.guest_albums set ${sql}`);
    await set("opens_on = current_date + 5");
    await page.reload(); await page.getByRole("heading", { name: "Aún no está abierto" }).waitFor(); await shot("8-pronto");
    await set("opens_on = current_date - 50, closes_on = current_date - 10");
    await page.reload(); await page.getByRole("heading", { name: "Ya no se pueden subir más" }).waitFor();
    await set("opens_on = null, closes_on = null, paused = true");
    await page.reload(); await page.getByRole("heading", { name: "Ahora mismo está en pausa" }).waitFor();
    await set("paused = false, quota_bytes = 1000");
    await page.reload();
    await page.setInputFiles("#files", photo());
    await page.getByText("El álbum está lleno. Avísanos y lo ampliamos.").first().waitFor();
    await set("quota_bytes = 50000000000, alert_level = 0");
    await page.goto(`${SITE}/fotos/ABCDEFGH23`);
    await page.getByRole("heading", { name: "Este enlace no funciona" }).waitFor();
    await shot("9-no-funciona");
  },
};

// ── La pareja en su panel ──
const session = await (await fetch(`${SUPABASE_URL}/auth/v1/token`, { method: "POST", body: JSON.stringify({ email: "ana@example.com" }) })).json();
const luisSession = await (await fetch(`${SUPABASE_URL}/auth/v1/token`, { method: "POST", body: JSON.stringify({ email: "luis@example.com" }) })).json();
const signedIn = (context, s) => context.addInitScript((v) => localStorage.setItem("ww-panel-session", v), JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) + 36000 }));

// Mete archivos ya subidos, sin pasar por la página. Devuelve { id -> sha256 }.
async function seed(photos, videos = 0, { mb = 1 } = {}) {
  const sums = new Map();
  const mini = fixture("sin-fecha.jpg");
  for (let i = 0; i < photos + videos; i++) {
    const isVideo = i >= photos;
    const id = `b${String(i).padStart(7, "0")}-0000-4000-8000-${String(serial++).padStart(12, "0")}`;
    const ext = isVideo ? "mp4" : "jpg", key = `bodas/${W}/${id}.${ext}`;
    const body = readFileSync(isVideo ? video(`s${id}.mp4`, mb) : photo(`s${id}.jpg`));
    r2.objects.set(key, { body, mime: isVideo ? "video/mp4" : "image/jpeg", etag: `"${id}"` });
    r2.objects.set(`${key}.mini.jpg`, { body: isVideo ? mini : body, mime: "image/jpeg", etag: `"m${id}"` });
    sums.set(id, sha(body));
    await sb.db.query(`insert into public.guest_media (id, wedding_id, status, kind, ext, mime, key, has_thumb, bytes, seconds, guest_name, uploader, fingerprint, ready_at, taken_at)
      values ($1,$2,'lista',$3,$4,$5,$6,true,$7,$8,$9,$10,$11, now() + $12 * interval '1 second', now() - $12 * interval '3 minutes')`,
    [id, W, isVideo ? "video" : "foto", ext, isVideo ? "video/mp4" : "image/jpeg", key, body.length, isVideo ? 2 : null, ["Marta", "Tío Paco", null][i % 3], `movil-${i % 5}`, id, i]);
  }
  return sums;
}
const PANEL = `${SITE}/pareja/`;

const couple = {
  async "ve el álbum, pasa las fotos, y la papelera"({ page, shot }) {
    await seed(70, 5);
    await page.goto(`${PANEL}#/fotos`);
    await page.getByText("70 fotos y 5 vídeos").waitFor();
    await page.getByText(/De 5 móviles/).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll(".album-tile img")].slice(0, 6).every((i) => i.complete && i.naturalWidth));
    await shot("p1-album");
    assert.equal(await page.locator(".album-tile").count(), 60);
    await page.getByRole("button", { name: "Ver más" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".album-tile").length === 75);
    await page.locator(".album-tile[data-kind=foto]").first().click();
    await page.waitForFunction(() => { const i = document.querySelector(".viewer img"); return i?.complete && i.naturalWidth > 300; });
    await shot("p2-visor", false);
    await page.keyboard.press("ArrowRight");
    await page.getByRole("button", { name: "A la papelera" }).click();
    await page.getByText(/En la papelera/).waitFor();
    await page.getByRole("button", { name: "Cerrar" }).click();
    await page.getByText("69 fotos y 5 vídeos").waitFor();
    await page.getByRole("button", { name: "Papelera (1)" }).click();
    await page.locator(".album-tile").first().click();
    await page.getByRole("button", { name: "Recuperar" }).click();
    await page.getByText("70 fotos y 5 vídeos").waitFor();
  },
  async "quitar todo lo de un móvil de una vez, y recuperarlo"({ page, shot }) {
    await seed(12);
    await page.goto(`${PANEL}#/fotos`);
    await page.locator(".album-tile").first().click();
    await page.getByRole("button", { name: "Todo lo de este móvil (3)" }).click();
    await page.getByText(/Son 3 archivos/).waitFor();
    await shot("p7-un-movil", false);
    await page.getByRole("button", { name: "A la papelera" }).last().click();
    await page.getByText("9 fotos").waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".album-tile").length === 9);
    await page.getByRole("button", { name: "Papelera (3)" }).click();
    await page.locator(".album-tile").first().click();
    await page.getByRole("button", { name: "Recuperar todo lo de este móvil (3)" }).click();
    await page.getByText("12 fotos").waitFor();
    assert.equal((await rows("status = 'lista'")).length, 12);
  },
  async "con la página abierta desde hace horas, pide enlaces nuevos"({ page }) {
    await seed(3);
    let asked = 0;
    page.on("request", (r) => { if (r.url().endsWith("/api/album") && /"accion":"ver"/.test(r.postData() || "")) asked++; });
    await page.goto(`${PANEL}#/fotos`);
    await page.waitForFunction(() => document.querySelectorAll(".album-tile").length === 3);
    await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 6 * 3600e3; });
    const before = asked;
    await page.locator(".album-tile").nth(1).click();
    await page.waitForFunction(() => { const i = document.querySelector(".viewer img"); return i?.complete && i.naturalWidth > 300; });
    assert.ok(asked > before, "ha pedido enlaces nuevos");
  },
  async "llegan fotos mientras mira"({ page }) {
    await page.goto(`${PANEL}#/fotos`);
    await page.getByText("Aún no ha llegado ninguna foto").waitFor();
    await seed(2);
    await page.getByText("2 fotos").waitFor({ timeout: 25000 });
    // Con el álbum ya empezado no se mueve lo que miran: sale un botón y, al pulsarlo, cambian el número y las fotos.
    await seed(3);
    await page.getByRole("button", { name: "3 nuevas · Ver" }).click({ timeout: 25000 });
    await page.getByText("5 fotos").waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".album-tile").length === 5);
  },
  async "descarga todo: en carpeta (Chrome) o en ZIP (Safari y Firefox), aunque se corte"({ page, name, shot }) {
    const sums = await seed(25, 3, { mb: 9 });
    r2.caos.bajadas = 4;
    await page.addInitScript(() => { if (window.showDirectoryPicker) window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("Fotos de la boda", { create: true }); });
    await page.goto(`${PANEL}#/fotos`);
    await page.getByRole("button", { name: "Descargar todo" }).click();
    if (name === "chromium") {
      await page.getByRole("button", { name: "Elegir la carpeta" }).click();
      await page.getByText("Listo: están los 28 archivos en la carpeta «Fotos de la boda».").waitFor({ timeout: 60000 });
      await shot("p3-descarga", false);
      const saved = await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Fotos de la boda"), out = [];
        for await (const [n, h] of dir.entries()) { const b = await (await h.getFile()).arrayBuffer(); out.push([n, [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("")]); }
        return out;
      });
      assert.deepEqual(saved.map((x) => x[1]).sort(), [...sums.values()].sort(), "todos enteros, ni uno más ni uno menos");
      // Otra vez, con dos nuevas: solo baja las nuevas.
      await page.evaluate(async () => { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Fotos de la boda"); for await (const n of dir.keys()) { await dir.removeEntry(n); break; } });
      r2.gets.length = 0;
      await page.evaluate(() => { document.querySelector("[data-end]").textContent = ""; });
      await page.getByRole("button", { name: "Elegir la carpeta" }).click();
      await page.getByText(/Listo: están los 28/).waitFor({ timeout: 60000 });
      assert.equal(r2.gets.filter((k) => !k.endsWith(".mini.jpg")).length, 1, "solo baja la que faltaba");
      return;
    }
    const wanted = page.waitForEvent("download", { timeout: 60000 });
    await page.getByRole("button", { name: "Descargar", exact: true }).first().click();
    const dl = await wanted;
    await shot("p3-descarga", false);
    assert.match(dl.suggestedFilename(), /^Fotos Lucía y Marcos.*\.zip$/);
    const zip = readFileSync(await dl.path()), end = zip.length - 22, got = [];
    let at = zip.readUInt32LE(end + 16);
    for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
      const size = zip.readUInt32LE(at + 24), nl = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42), start = local + 30 + zip.readUInt16LE(local + 26);
      got.push(sha(zip.subarray(start, start + size)));
      at += 46 + nl;
    }
    assert.deepEqual(got.sort(), [...sums.values()].sort());
  },
  async "probar antes de la boda, pausar, fechas y QR nuevo"({ page, browser }) {
    await sb.db.exec("update public.guest_albums set opens_on = current_date + 20");
    await page.goto(`${PANEL}#/fotos`);
    await page.getByText(/Vuestros invitados podrán subir fotos del/).waitFor();
    await page.getByRole("button", { name: "Probarlo ahora" }).click();
    await page.getByText("Abierto para probar.").waitFor();
    const c = await browser.newContext(PHONE), guest = await c.newPage();
    await guest.goto(`${SITE}/fotos/${CODE}`);
    await guest.setInputFiles("#files", photo());
    await guest.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor();
    await page.locator("summary", { hasText: "Fechas y ajustes" }).click();
    await page.getByRole("button", { name: "Poner en pausa" }).click();
    await page.getByText("Ahora mismo nadie puede subir fotos").waitFor();
    await guest.reload();
    await guest.getByRole("heading", { name: "Ahora mismo está en pausa" }).waitFor();
    await page.getByRole("button", { name: "Volver a abrir" }).click();
    await page.getByText("Abierto para probar.").waitFor();
    await page.locator("summary", { hasText: "Fechas y ajustes" }).click();
    // Cambiar solo el último día no fija el primero: si aplazan la boda, el primero se mueve con ella.
    await sb.db.exec("update public.guest_albums set opens_on = null");
    await page.reload();
    await page.locator("summary", { hasText: "Fechas y ajustes" }).click();
    const last = await page.inputValue("#al-to");
    await page.fill("#al-to", new Date(Date.parse(last) + 5 * 864e5).toISOString().slice(0, 10));
    await page.getByRole("button", { name: "Guardar fechas" }).click();
    await page.getByText("Fechas guardadas.").waitFor();
    const dates = (await sb.db.query("select opens_on, closes_on from public.guest_albums")).rows[0];
    assert.ok(dates.opens_on === null && dates.closes_on, JSON.stringify(dates));
    await page.locator("summary", { hasText: "Fechas y ajustes" }).click();
    await page.fill("#al-to", "2020-01-01");
    await page.getByRole("button", { name: "Guardar fechas" }).click();
    await page.getByText("El álbum no puede cerrar antes de abrir.").waitFor();
    await page.getByRole("button", { name: "Cambiar el QR" }).click();
    await page.getByRole("button", { name: "Cambiarlo" }).click();
    await page.getByText(/QR cambiado/).waitFor();
    await guest.reload();
    await guest.getByRole("heading", { name: "Este enlace no funciona" }).waitFor();
    await c.close();
    await sb.db.query("update public.guest_albums set code = $1, test_until = null, opens_on = null, closes_on = null", [CODE]);
  },
  async "carteles para imprimir"({ page, name, shot }) {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(`${PANEL}#/fotos/carteles`);
    await page.locator(".poster svg").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator(".poster").count(), 4);
    await shot("p4-tarjetas");
    if (name === "chromium" && SHOTS) await page.pdf({ path: join(SHOTS, "tarjetas.pdf"), preferCSSPageSize: true, printBackground: true });
    await page.getByRole("button", { name: "Cartel grande" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".poster").length === 1);
    await shot("p5-cartel");
    // Con cualquier estilo y con nombres largos, todo cabe dentro del cartel.
    if (name === "chromium") {
      const out = await page.evaluate(async () => {
        const styles = await (await fetch("/album/estilos.json")).json(), sheet = document.querySelector(".posters"), p = document.querySelector(".poster"), names = p.querySelector(".poster__names"), bad = [];
        for (const [id, s] of Object.entries(styles)) {
          if (s.fonts && !document.querySelector(`link[href="${s.fonts}"]`)) await new Promise((r) => { const l = Object.assign(document.createElement("link"), { rel: "stylesheet", href: s.fonts, onload: r, onerror: r }); document.head.append(l); });
          if (s.display) sheet.style.setProperty("--p-display", s.display); if (s.body) sheet.style.setProperty("--p-body", s.body);
          for (const [text, size] of [["Lucía y Marcos", 11.5], ["Montserrat y Guillermo", 9.6], ["María del Carmen y Francisco Javier", 8]]) {
            names.textContent = text; p.style.setProperty("--names", size);
            p.getBoundingClientRect(); await document.fonts.ready;
            const box = p.getBoundingClientRect();
            for (const c of p.children) { const b = c.getBoundingClientRect(); if (b.top < box.top + 4 || b.bottom > box.bottom - 4 || b.left < box.left || b.right > box.right || c.scrollWidth > c.clientWidth + 1) bad.push(`${id}: ${text} (${c.className} ${Math.round(b.top - box.top)}…${Math.round(box.bottom - b.bottom)})`); }
          }
        }
        return { bad, n: Object.keys(styles).length };
      });
      assert.deepEqual(out.bad, []); assert.ok(out.n > 50);
    }
    if (name === "chromium" && SHOTS) await page.pdf({ path: join(SHOTS, "cartel.pdf"), preferCSSPageSize: true, printBackground: true });
  },
  async "sin el extra no sale nada de fotos; con él, el inicio lleva hasta ahí"({ page }) {
    await page.goto(`${PANEL}#/`);
    await page.getByRole("link", { name: "Ver el QR y las fotos" }).click();
    await page.getByText("Aún no ha llegado ninguna foto").waitFor();
    await sb.db.query("update public.weddings set features = '{}' where id = $1", [W]);
    try {
      await page.goto(`${PANEL}?otra=1#/`);
      await page.getByRole("heading", { name: "Vuestra web" }).waitFor();
      assert.equal(await page.getByText("Fotos", { exact: true }).count(), 0);
      assert.equal(await page.getByText("Fotos de vuestros invitados").count(), 0);
      await page.goto(`${PANEL}#/fotos`);
      await wait(600);
      assert.equal(await page.getByRole("button", { name: "Descargar todo" }).count(), 0);
    } finally { await sb.db.query("update public.weddings set features = '{\"album_invitados\":true}' where id = $1", [W]); }
  },
  async "en el ordenador se ve bien"({ page, shot }) {
    await seed(18, 2);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${PANEL}#/fotos`);
    await page.waitForFunction(() => [...document.querySelectorAll(".album-tile img")].length === 20 && [...document.querySelectorAll(".album-tile img")].slice(0, 6).every((i) => i.complete && i.naturalWidth));
    await shot("p6-ordenador");
  },
};

// ── Luis en su panel ──
const LUIS_PANEL = `${SITE}/panel/`;
const luis = {
  async "ve cuánto ocupa cada boda y activa o quita el extra"({ page, shot, browser }) {
    await seed(12, 2);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${LUIS_PANEL}#/bodas`);
    await page.getByText(/14 fotos y vídeos de invitados: .* de 50 GB/).waitFor();
    await page.getByText(/Las fotos de los invitados ocupan .* en total/).waitFor();
    await shot("l1-bodas");
    await page.goto(`${LUIS_PANEL}#/bodas/${W}`);
    await page.locator('details[data-part="acceso"] > summary').click();
    await page.getByText(/Han llegado 12 fotos y 2 vídeos/).waitFor();
    await page.locator('details[data-part="acceso"]').screenshot(SHOTS ? { path: join(SHOTS, "l2-ficha.png") } : {});
    const c = await browser.newContext(PHONE), guest = await c.newPage();
    try {
      await page.selectOption("#f-album", "no");
      await page.waitForFunction(() => document.querySelector('[data-ext-now="album_invitados"]').textContent === "desactivado");
      assert.equal(await page.locator('[data-ext-now="rsvp_ampliado"]').textContent(), "desactivada", "no toca la lista de invitados");
      await guest.goto(`${SITE}/fotos/${CODE}`);
      await guest.getByRole("heading").first().waitFor();
      assert.equal(await guest.locator("#files").isVisible().catch(() => false), false, "sin el extra no se puede subir");
      await page.selectOption("#f-album", "si");
      await page.waitForFunction(() => document.querySelector('[data-ext-now="album_invitados"]').textContent === "activado");
      await guest.reload();
      await guest.locator("#files").waitFor({ state: "attached" });
      await guest.setInputFiles("#files", photo());
      await guest.getByRole("heading", { name: "¡Ya las tenemos!" }).waitFor();
      assert.equal((await rows("status = 'lista'")).length, 15, "lo que ya había sigue ahí");
    } finally {
      await c.close();
      await sb.db.query("update public.weddings set features = '{\"album_invitados\":true}' where id = $1", [W]);
    }
  },
  async "al borrar una boda avisa de las fotos que se pierden"({ page }) {
    await seed(12, 2);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${LUIS_PANEL}#/bodas/${W}`);
    await page.locator("[data-delete]").evaluate((b) => { for (let d = b.closest("details"); d; d = d.parentElement.closest("details")) d.open = true; b.click(); });
    await page.getByText(/También las fotos y los vídeos que han subido sus invitados \(14\)/).waitFor();
    await page.getByRole("button", { name: "Cancelar" }).last().click();
    assert.equal((await rows()).length, 14);
  },
  async "desde la ficha entra en el álbum y le da más espacio"({ page }) {
    await seed(1);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${SITE}/pareja/?boda=${W}#/fotos`);
    await page.locator("summary", { hasText: "Fechas y ajustes" }).click();
    await page.fill("#al-q", "120");
    await page.locator("[data-quota]").getByRole("button", { name: "Cambiar" }).click();
    await page.getByText("Espacio cambiado.").waitFor();
    assert.equal(Number((await sb.db.query("select quota_bytes from public.guest_albums")).rows[0].quota_bytes), 120e9);
    await sb.db.exec("update public.guest_albums set quota_bytes = 50000000000");
  },
  async "comprobar el almacén: bien, y sin permiso para subir"({ page }) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${LUIS_PANEL}#/ajustes`);
    const run = async () => {
      await page.getByRole("button", { name: "Comprobar el almacén" }).click();
      await page.waitForFunction(() => /Todo listo|Todavía no/.test(document.querySelector("[data-store-out]").textContent), null, { timeout: 30000 });
      return page.locator("[data-store-out] li").evaluateAll((l) => l.map((x) => [x.dataset.how, x.textContent]));
    };
    const good = await run();
    assert.deepEqual(good.map((x) => x[0]), Array(8).fill("bien"), JSON.stringify(good));
    assert.equal(r2.objects.size + r2.uploads.size, 0, "no deja nada de prueba");
    const was = r2.origins.splice(0);
    const noCors = await run();
    r2.origins.push(...was);
    assert.match(JSON.stringify(noCors), /CORS/);
    assert.equal(noCors.at(-1)[0], "mal");
    assert.equal(r2.objects.size + r2.uploads.size, 0);
  },
  async "tarifas: guardar no apaga lo de las fotos"({ page }) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${LUIS_PANEL}#/ajustes`);
    const before = (await sb.db.query("select code, features, active from public.products order by code")).rows;
    await page.getByRole("button", { name: "Guardar tarifas" }).click();
    await page.getByText(/Tarifas guardadas/).waitFor();
    const after = (await sb.db.query("select code, features, active from public.products order by code")).rows;
    const on = (list) => list.map((p) => [p.code, p.active, Boolean(p.features?.album_invitados), Boolean(p.features?.rsvp_ampliado)]);
    assert.deepEqual(on(after), on(before));
    assert.equal(after.find((p) => p.code === "fotos-invitados").features.album_invitados, true);
  },
};

const GROUPS = { invitado: { list: tests, start: (c) => c }, pareja: { list: couple, start: (c) => signedIn(c, session) }, luis: { list: luis, start: (c) => signedIn(c, luisSession) } };
const wantedGroups = args.find((a) => a.startsWith("--grupo="))?.slice(8).split(",") || Object.keys(GROUPS);

let failed = 0;
try {
  for (const name of names.length ? names : ["chromium", "webkit", "firefox"]) {
    const browser = await pw[name].launch();
    for (const g of wantedGroups) {
    console.log(`── ${name} · ${g}`);
    for (const [title, fn] of Object.entries(GROUPS[g].list)) {
      if (only && !title.includes(only)) continue;
      await reset();
      const context = await browser.newContext({ ...PHONE, ...(name === "firefox" ? {} : { isMobile: true }) });
      await GROUPS[g].start(context);
      const page = await context.newPage();
      if (g === "pareja") await page.addInitScript(() => { const f = window.setInterval; window.setInterval = (fn, ms, ...a) => f(fn, ms === 20000 ? 2000 : ms, ...a); }); // que no haya que esperar 20 s
      const errors = [];
      // Safari llama «error» a que el almacén diga que no (una prueba lo hace a propósito); si pasara sin querer, la subida fallaría.
      page.on("pageerror", (e) => { if (!/access control checks/.test(e.message)) errors.push(e.message); });
      const url = `${SITE}/fotos/${CODE.toLowerCase()}`;
      try {
        if (g === "invitado") await page.goto(url);
        const extra = await fn({ page, context, browser, name, url, shot: async (n, fullPage = true) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}-${n}.png`), fullPage }); } });
        assert.deepEqual(errors, [], "errores de JavaScript en la página");
        ok(`${title}${extra ? ` ${extra}` : ""}`);
      } catch (e) {
        failed++;
        console.log(`  ✗ ${title}\n    ${e.message.split("\n").slice(0, 6).join("\n    ")}`, errors);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}-FALLO-${failed}.png`), fullPage: true }).catch(() => {});
      }
      await context.close();
    }
    }
    await browser.close();
  }
} finally {
  site.kill();
  await Promise.all([r2.close(), sb.close()]);
  rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `✗ ${failed} fallos` : `✓ ${steps} pruebas del álbum`);
process.exit(failed ? 1 : 0);
