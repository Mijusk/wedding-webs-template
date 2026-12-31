// /api/album contra una base de datos con las migraciones de verdad y un almacén de mentira que
// comprueba las firmas. Necesita PGlite (PGLITE=<carpeta donde está instalado>); sin él, se salta.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { r2Falso } from "../r2-falso.mjs";
import { supabaseFalso } from "../supabase-falso.mjs";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/album");
const file = (n) => readFileSync(join(DIR, n));
const skip = !process.env.PGLITE && "falta PGLITE";
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const W1 = "a1000000-0000-4000-8000-000000000001", W2 = "a1000000-0000-4000-8000-000000000002";
let sb, r2, api, server, code, coupleToken, otherToken, album;

const post = async (data, headers = {}) => {
  const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof data === "string" ? data : JSON.stringify(data) });
  return { status: r.status, data: await r.json(), headers: r.headers };
};
const phone = () => randomBytes(24).toString("base64url");
const fp = (b) => createHash("sha256").update(b).digest("base64url");
const put = (url, body, headers) => fetch(url, { method: "PUT", body, headers });
const login = async (email) => (await (await fetch(`${process.env.SUPABASE_URL}/auth/v1/token`, { method: "POST", body: JSON.stringify({ email }) })).json()).access_token;
const one = async (sql, args) => (await sb.db.query(sql, args)).rows[0];

// Lo que hace el móvil de un invitado con un archivo, de principio a fin.
async function upload(u, body, ext, { nombre = "", mini = null, lie = {} } = {}) {
  const p = await post({ accion: "preparar", c: code, u, nombre, archivos: [{ ref: 0, fp: fp(body), ext, bytes: body.length, ...lie }] });
  const a = p.data.archivos?.[0];
  if (!a?.id || a.estado === "ya") return { a, p };
  if (a.entera) assert.equal((await put(a.entera.url, body, { "Content-Type": a.entera.tipo, "If-None-Match": "*" })).status, 200);
  else for (const t of a.trozos.faltan) assert.equal((await put(t.url, body.subarray((t.n - 1) * a.trozos.tam, t.n * a.trozos.tam))).status, 200);
  return { a, c: await post({ accion: "confirmar", c: code, u, id: a.id, mini: mini && mini.toString("base64") }) };
}

before(async () => {
  if (skip) return;
  sb = await supabaseFalso();
  r2 = r2Falso();
  Object.assign(process.env, { SUPABASE_URL: await sb.listen(), SUPABASE_SERVICE_ROLE_KEY: sb.SECRET, SUPABASE_ANON_KEY: sb.PUBLIC,
    R2_ENDPOINT: await r2.listen(), R2_BUCKET: r2.bucket, R2_ACCESS_KEY_ID: r2.keyId, R2_SECRET_ACCESS_KEY: r2.secret, SITE_URL: "https://ejemplo.es" });
  for (const k of ["RESEND_API_KEY", "EMAIL_FROM", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]) delete process.env[k];
  const cfg = (a, b) => JSON.stringify({ event: { couple: [a, b], date: `${today}T18:00:00+02:00` }, theme: "editorial" }).replace(/'/g, "''");
  await sb.db.exec(`insert into auth.users (id, email) values ('c1000000-0000-4000-8000-000000000001','ana@example.com'),('c1000000-0000-4000-8000-000000000002','eva@example.com');
    insert into public.weddings (id, slug, template, config, status, features) values ('${W1}','ana-y-leo','editorial','${cfg("Ana", "Leo")}','publicada','{"album_invitados":true}'), ('${W2}','eva-y-pau','editorial','${cfg("Eva", "Pau")}','publicada','{"album_invitados":true}');
    insert into public.couple_users (wedding_id, user_id, email) values ('${W1}','c1000000-0000-4000-8000-000000000001','ana@example.com'),('${W2}','c1000000-0000-4000-8000-000000000002','eva@example.com');
    insert into public.guest_albums (wedding_id) values ('${W1}'), ('${W2}');`);
  code = (await one("select code from public.guest_albums where wedding_id = $1", [W1])).code;
  const { default: handler } = await import("../../api/album.js");
  album = await import("../../api/_lib/album.js");
  server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  api = `http://127.0.0.1:${server.address().port}/api/album`;
  coupleToken = await login("ana@example.com");
  otherToken = await login("eva@example.com");
});
after(async () => { if (skip) return; server.closeAllConnections(); server.close(); await r2.close(); await sb.close(); });

test("abrir: solo lo necesario, y un código falso no dice nada", { skip }, async () => {
  const r = await post({ accion: "abrir", c: code.toLowerCase() });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.state, r.data.couple, r.data.template], ["abierto", ["Ana", "Leo"], "editorial"]);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.ok(!JSON.stringify(r.data).includes(W1), "no enseña el número de la boda");
  assert.equal((await post({ accion: "abrir", c: "ABCDEFGH23" })).status, 404);
  assert.equal((await post({ accion: "abrir", c: "x" })).status, 404);
});

test("peticiones raras: contesta con un error, no se rompe", { skip }, async () => {
  assert.equal((await fetch(api)).status, 405);
  assert.equal((await post("no es json")).status, 400);
  assert.equal((await post({ accion: "toString", c: code })).status, 400);
  assert.equal((await post({ accion: "preparar", c: code, u: "corto", archivos: [] })).status, 400);
  assert.equal((await post({ accion: "preparar", c: code, u: phone(), archivos: Array(21).fill({}) })).status, 400);
  assert.equal((await post({ accion: "preparar", c: code, u: phone(), archivos: [{ ref: 0, fp: "../../x", ext: "jpg", bytes: 1 }] })).status, 400);
  assert.equal((await post({ accion: "confirmar", c: code, u: phone(), id: "x' or 1=1" })).status, 404);
  const r = await post({ accion: "preparar", c: code, u: phone(), archivos: [{ ref: 5, fp: fp("a"), ext: "__proto__", bytes: 10 }, { ref: 6, fp: fp("b"), ext: "jpg", bytes: -4 }, { ref: 7, fp: fp("c"), ext: "mov", bytes: 100, seconds: 300 }] });
  assert.deepEqual(r.data.archivos.map((a) => [a.ref, a.estado]), [[5, "tipo"], [6, "vacio"], [7, "largo"]]);
});

test("una foto y un vídeo, de principio a fin: la pareja los ve y los puede bajar", { skip }, async () => {
  const u = phone(), jpg = file("con-fecha.jpg"), mov = file("corto.mov");
  const f = await upload(u, jpg, "jpg", { nombre: "  Tía <b>Mª</b>\u202e  ", mini: file("sin-fecha.jpg") });
  assert.deepEqual([f.c.status, f.c.data], [200, { ok: true }]);
  assert.equal((await upload(u, mov, "mov")).c.status, 200);
  const list = await post({ accion: "ver", boda: W1 }, { Authorization: `Bearer ${coupleToken}` });
  assert.equal(list.data.items.length, 2);
  const [v, p] = list.data.items;
  assert.equal(v.kind, "video");
  assert.equal(Number(v.seconds), 3);
  assert.equal(v.mini, null);
  assert.equal(p.guest_name, "Tía b Mª /b");
  assert.ok(!("key" in p));
  assert.ok(Buffer.from(await (await fetch(p.url)).arrayBuffer()).equals(jpg), "la foto llega intacta, byte a byte");
  assert.equal((await fetch(p.mini)).headers.get("content-type"), "image/jpeg");
  assert.ok(Buffer.from(await (await fetch(v.url)).arrayBuffer()).equals(mov));
});

test("elegir la misma foto otra vez no la duplica", { skip }, async () => {
  const u = phone(), b = Buffer.concat([file("foto.png"), randomBytes(50)]);
  assert.equal((await upload(u, b, "png")).c.status, 200);
  assert.equal((await upload(u, b, "png")).a.estado, "ya");
  const dup = await post({ accion: "preparar", c: code, u, archivos: [{ ref: 0, fp: fp("z"), ext: "jpg", bytes: 9 }, { ref: 1, fp: fp("z"), ext: "jpg", bytes: 9 }] });
  assert.deepEqual(dup.data.archivos.map((a) => a.estado).sort(), ["nueva", "ya"]);
});

test("no nos creemos lo que dice el móvil: lo que no vale se borra", { skip }, async () => {
  const u = phone();
  const html = Buffer.from("<!doctype html><script>alert(document.cookie)</script>" + randomBytes(8).toString("hex"));
  const web = await upload(u, html, "jpg");
  assert.deepEqual([web.c.status, web.c.data.error], [422, "tipo"], "una página web que dice ser una foto");
  const long = await upload(u, Buffer.concat([file("largo.mp4"), Buffer.alloc(0)]), "mp4", { lie: { seconds: 20 } });
  assert.deepEqual([long.c.status, long.c.data.error, Math.round(long.c.data.seconds)], [422, "largo", 75], "un vídeo de 75 s que dice durar 20");
  const swap = await upload(u, Buffer.concat([file("foto.png"), randomBytes(9)]), "mp4", { lie: { seconds: 2 } });
  assert.equal(swap.c.data.error, "tipo", "una foto que dice ser un vídeo");
  assert.equal(Number((await one("select count(*) n from public.guest_media where uploader = $1", [createHash("sha256").update(`album:${u}`).digest("base64url")])).n), 0);
  assert.ok(Number((await one("select count(*) n from public.storage_purge")).n) >= 6, "y se apunta para borrarlo del almacén");
});

test("confirmar sin haber subido, o antes de tiempo, no cuela", { skip }, async () => {
  const u = phone(), b = randomBytes(500);
  const p = await post({ accion: "preparar", c: code, u, archivos: [{ ref: 0, fp: fp(b), ext: "jpg", bytes: 500 }] });
  const { id } = p.data.archivos[0];
  assert.deepEqual([(await post({ accion: "confirmar", c: code, u, id })).status], [409]);
  assert.equal((await post({ accion: "confirmar", c: code, u: phone(), id })).status, 404, "desde otro móvil");
  const other = (await one("select code from public.guest_albums where wedding_id = $1", [W2])).code;
  assert.equal((await post({ accion: "confirmar", c: other, u, id })).status, 404, "con el código de otra boda");
});

test("vídeo grande por trozos: se corta, sigue donde iba y queda entero", { skip }, async () => {
  const u = phone();
  // Un MP4 de verdad con relleno detrás («free»), para que pese 14 MB.
  const base = file("corto-delante.mp4"), pad = Buffer.alloc(14e6, 5);
  pad.writeUInt32BE(pad.length, 0); pad.write("free", 4);
  const big = Buffer.concat([base, pad]);
  const ask = () => post({ accion: "preparar", c: code, u, archivos: [{ ref: 3, fp: fp(big), ext: "mp4", bytes: big.length, seconds: 2 }] });
  const one1 = (await ask()).data.archivos[0];
  assert.equal(one1.trozos.total, 3);
  const send = (t, tam) => put(t.url, big.subarray((t.n - 1) * tam, t.n * tam));
  assert.equal((await send(one1.trozos.faltan[1], one1.trozos.tam)).status, 200);
  const early = await post({ accion: "confirmar", c: code, u, id: one1.id });
  assert.deepEqual([early.status, early.data.trozos.faltan.map((t) => t.n)], [409, [1, 3]]);
  const again = (await ask()).data.archivos[0]; // cierra la página y vuelve
  assert.deepEqual([again.estado, again.id, again.trozos.faltan.map((t) => t.n)], ["sigue", one1.id, [1, 3]]);
  for (const t of again.trozos.faltan) await send(t, again.trozos.tam);
  assert.equal((await post({ accion: "partes", c: code, u, id: one1.id })).data.trozos.faltan.length, 0);
  // Dos confirmaciones a la vez (doble toque, o respuesta perdida): una sola foto y ningún error que asuste.
  const both = await Promise.all([1, 2].map(() => post({ accion: "confirmar", c: code, u, id: one1.id })));
  assert.ok(both.every((r) => r.status === 200), JSON.stringify(both.map((r) => [r.status, r.data])));
  assert.equal((await post({ accion: "confirmar", c: code, u, id: one1.id })).status, 200);
  assert.equal((await post({ accion: "partes", c: code, u, id: one1.id })).data.estado, "ya");
  const { items } = (await post({ accion: "ver", boda: W1, filtro: "video" }, { Authorization: `Bearer ${coupleToken}` })).data;
  assert.ok(Buffer.from(await (await fetch(items[0].url)).arrayBuffer()).equals(big));
});

test("se unió el vídeo pero se perdió la respuesta: al volver, se da por bueno", { skip }, async () => {
  const u = phone(), pad = Buffer.alloc(13e6, 6); pad.writeUInt32BE(pad.length, 0); pad.write("free", 4);
  const big = Buffer.concat([file("corto-delante.mp4"), pad]);
  const files = [{ ref: 0, fp: fp(big), ext: "mp4", bytes: big.length }];
  const a = (await post({ accion: "preparar", c: code, u, archivos: files })).data.archivos[0];
  for (const t of a.trozos.faltan) await put(t.url, big.subarray((t.n - 1) * a.trozos.tam, t.n * a.trozos.tam));
  const m = await one("select key, upload_id from public.guest_media where id = $1", [a.id]);
  const lib = await import("../../api/_lib/r2.js");
  await lib.completeMultipart(m.key, m.upload_id, await lib.listParts(m.key, m.upload_id));
  const again = (await post({ accion: "preparar", c: code, u, archivos: files })).data.archivos[0];
  assert.deepEqual(again.trozos.faltan, []);
  assert.equal((await post({ accion: "confirmar", c: code, u, id: a.id })).status, 200);
});

test("nadie más ve el álbum: ni sin sesión, ni otra pareja, ni un invitado", { skip }, async () => {
  assert.equal((await post({ accion: "ver", boda: W1 })).status, 401);
  assert.equal((await post({ accion: "ver", boda: W1 }, { Authorization: "Bearer a.b.c" })).status, 401);
  assert.equal((await post({ accion: "ver", boda: W1 }, { Authorization: `Bearer ${otherToken}` })).status, 403);
  assert.equal((await post({ accion: "ver", c: code, u: phone(), boda: W1 })).status, 401);
});

test("quitar algo que has subido tú; lo de otros, no", { skip }, async () => {
  const u = phone(), b = Buffer.concat([file("foto.png"), randomBytes(70)]);
  const { a } = await upload(u, b, "png");
  await post({ accion: "quitar", c: code, u: phone(), id: a.id });
  assert.ok(await one("select 1 from public.guest_media where id = $1", [a.id]));
  await post({ accion: "quitar", c: code, u, id: a.id });
  assert.equal(await one("select 1 from public.guest_media where id = $1", [a.id]), undefined);
});

test("con el álbum lleno se dice; y reservar sin subir no deja sin sitio a los demás", { skip }, async () => {
  const { used } = await one("select sum(bytes)::bigint used from public.guest_media where wedding_id = $1 and status <> 'subiendo'", [W1]);
  const ask = (bytes, ext = "jpg", n = 1) => post({ accion: "preparar", c: code, u: phone(), archivos: Array.from({ length: n }, (_, ref) => ({ ref, fp: fp(randomBytes(9)), ext, bytes, seconds: 9 })) });
  await sb.db.query("update public.guest_albums set quota_bytes = $2 where wedding_id = $1", [W1, Number(used) + 5000]);
  assert.equal((await ask(6000)).data.archivos[0].estado, "lleno");
  const all = await Promise.all(Array.from({ length: 100 }, () => ask(4000)));
  assert.ok(all.every((r) => r.data.archivos[0].estado === "nueva"), "caben según lo que ha llegado");
  await sb.db.query("update public.guest_albums set quota_bytes = 50000000000, alert_level = 0 where wedding_id = $1", [W1]);
  const greedy = await Promise.all(Array.from({ length: 12 }, () => ask(900e6, "mp4", 20)));
  const states = greedy.flatMap((r) => r.data.archivos.map((x) => x.estado));
  assert.ok(states.includes("espera") && !states.includes("lleno"));
  assert.ok(Number((await one("select sum(bytes)::bigint n from public.guest_media where wedding_id = $1 and status = 'subiendo'", [W1])).n) <= 15e9 + 1e6);
  assert.equal((await post({ accion: "abrir", c: code })).data.full, false);
  await sb.db.query("delete from public.guest_media where wedding_id = $1 and status = 'subiendo' and bytes in (900000000, 4000)", [W1]);
});

test("la miniatura: solo un JPEG pequeño, y no hay ningún enlace para subirla", { skip }, async () => {
  const u = phone(), make = () => Buffer.concat([file("foto.png"), randomBytes(30)]);
  for (const [mini, want] of [[file("sin-fecha.jpg"), true], [Buffer.from("<script>alert(1)</script>"), false], [Buffer.concat([file("sin-fecha.jpg"), Buffer.alloc(310 * 1024)]), false]]) {
    const { a, c } = await upload(u, make(), "png", { mini });
    assert.equal(c.status, 200, "sin miniatura también vale");
    assert.ok(!JSON.stringify(a).includes(".mini"));
    assert.equal((await one("select has_thumb from public.guest_media where id = $1", [a.id])).has_thumb, want);
  }
});

test("llegó, pero el móvil no se enteró: al preguntar, no hay nada que subir", { skip }, async () => {
  const u = phone(), b = Buffer.concat([file("foto.png"), randomBytes(31)]);
  const a = (await post({ accion: "preparar", c: code, u, archivos: [{ ref: 0, fp: fp(b), ext: "png", bytes: b.length }] })).data.archivos[0];
  assert.ok((await post({ accion: "partes", c: code, u, id: a.id })).data.entera.url, "aún no ha llegado");
  await put(a.entera.url, b, { "Content-Type": a.entera.tipo, "If-None-Match": "*" });
  assert.equal((await post({ accion: "partes", c: code, u, id: a.id })).data.entera, null);
  assert.equal((await post({ accion: "confirmar", c: code, u, id: a.id })).status, 200);
  // Y una vez dentro, el enlace viejo no sirve para cambiarla.
  assert.equal((await put(a.entera.url, Buffer.alloc(b.length), { "Content-Type": a.entera.tipo, "If-None-Match": "*" })).status, 412);
});

test("si el almacén falla al mirar cuánto dura un vídeo, no se da por bueno", { skip }, async () => {
  const u = phone(), b = file("corto.mov"), v = Buffer.concat([b, Buffer.from([0, 0, 0, 12, 102, 114, 101, 101]), randomBytes(4)]);
  const p = (await post({ accion: "preparar", c: code, u, archivos: [{ ref: 0, fp: fp(v), ext: "mov", bytes: v.length, seconds: 1 }] })).data.archivos[0];
  await put(p.entera.url, v, { "Content-Type": p.entera.tipo, "If-None-Match": "*" });
  r2.caos.lecturas = 2; // mira que está y lee el principio; después, se cae
  const bad = await post({ accion: "confirmar", c: code, u, id: p.id }).finally(() => { r2.caos.lecturas = -1; });
  assert.ok(bad.status >= 500, String(bad.status));
  assert.equal((await one("select status from public.guest_media where id = $1", [p.id])).status, "subiendo");
  assert.equal((await post({ accion: "confirmar", c: code, u, id: p.id })).status, 200, "a la siguiente, sí");
  assert.equal(Number((await one("select seconds from public.guest_media where id = $1", [p.id])).seconds), 3, "los segundos son los del archivo");
});

test("el extra no funciona hasta que está pagado", { skip }, async () => {
  const w = "a1000000-0000-4000-8000-00000000000a";
  await sb.db.exec(`insert into public.weddings (id, slug, template, config, status) values ('${w}','paga-luego','editorial','{"event":{"couple":["A","B"],"date":"${today}T18:00:00+02:00"}}','publicada');
    insert into public.clients (id, display_name) values ('d1000000-0000-4000-8000-00000000000a','A y B');
    insert into public.orders (id, client_id, wedding_id, status) values ('e1000000-0000-4000-8000-00000000000a','d1000000-0000-4000-8000-00000000000a','${w}','pendiente_pago');
    insert into public.order_lines (order_id, product_id, description, quantity, unit_price_cents) select 'e1000000-0000-4000-8000-00000000000a', id, name, 1, price_cents from public.products where code = 'fotos-invitados';`);
  const on = async () => (await one("select app.album_enabled($1) x", [w])).x;
  assert.equal(await on(), false);
  await sb.db.exec("update public.orders set status = 'pagado' where id = 'e1000000-0000-4000-8000-00000000000a'");
  assert.equal(await on(), true);
  await sb.db.exec("update public.orders set status = 'reembolsado' where id = 'e1000000-0000-4000-8000-00000000000a'");
  assert.equal(await on(), false);
});

test("probar códigos al azar se corta; los invitados de la misma wifi siguen entrando", { skip }, async () => {
  let blocked = 0;
  for (let i = 0; i < 70; i++) if ((await post({ accion: "abrir", c: "ZZZZZZZZ" + String(22 + i) })).status === 429) blocked++;
  assert.ok(blocked >= 5, `cortadas ${blocked}`);
  assert.equal((await post({ accion: "abrir", c: code })).status, 200);
});

test("cada mañana: cancela lo que quedó a medias, vacía el almacén y no borra nada bueno", { skip }, async () => {
  const good = (await sb.db.query("select key from public.guest_media where status = 'lista'")).rows.map((r) => r.key);
  await sb.db.exec("update public.guest_media set created_at = now() - interval '3 days' where status = 'subiendo'; ");
  const u = phone();
  const half = (await post({ accion: "preparar", c: code, u, archivos: [{ ref: 0, fp: fp("half"), ext: "mp4", bytes: 20e6 }] })).data.archivos[0];
  await put(half.trozos.faltan[0].url, Buffer.alloc(half.trozos.tam));
  await sb.db.query("update public.guest_media set created_at = now() - interval '3 days' where id = $1", [half.id]);
  const first = await album.albumDaily("https://ejemplo.es");
  assert.ok(first.limpieza.a_medias >= 1, JSON.stringify(first));
  await sb.db.exec("update public.storage_purge set not_before = now()"); // han pasado las 3 horas
  r2.caos.borradosMal = true;
  assert.equal((await album.purge()).borrados, 0);
  assert.ok(Number((await one("select count(*) n from public.storage_purge")).n) > 0, "si el almacén falla, no se olvida");
  r2.caos.borradosMal = false;
  await sb.db.exec("update public.storage_purge set not_before = now()");
  const done = await album.purge();
  assert.ok(done.borrados > 0 && done.fallidos === 0, JSON.stringify(done));
  assert.equal(Number((await one("select count(*) n from public.storage_purge")).n), 0);
  assert.equal(r2.uploads.size, 0, "no quedan subidas a medias ocupando sitio");
  const left = [...r2.objects.keys()].filter((k) => !k.endsWith(".mini.jpg")).sort();
  assert.deepEqual(left, good.sort(), "solo queda lo bueno");
});

test("los avisos a la pareja: si el email no sale, no se da por avisada", { skip }, async () => {
  await sb.db.query("update public.weddings set wedding_date = $2, retire_at = $3 where id = $1", [W1, "2026-01-10", today]);
  const r = await album.albumDaily("https://ejemplo.es");
  assert.equal(r.avisos.enviados, 0, "sin email conectado no cuenta");
  assert.equal(r.limpieza.albumes, 0);
  assert.equal(r.limpieza.sin_avisar, 1);
  assert.ok(await one("select 1 from public.guest_media where wedding_id = $1 and status = 'lista'", [W1]), "no se ha borrado nada");
  for (const kind of ["recordar", "borrado", "borrado_ultimo"]) {
    const e = album.noticeEmail({ kind, names: "Ana & Leo <x>", files: 1, deletes_on: today, closes_on: today, opens_on: today, open: false }, "https://ejemplo.es");
    assert.ok(e.subject && e.text.includes("https://ejemplo.es/pareja/#/fotos") && !e.html.includes("<x>"), kind);
    assert.doesNotMatch(e.text, /undefined|null|NaN/);
  }
});

test("comprobar el almacén: solo el equipo, y dice qué clave está mal", { skip }, async () => {
  const ask = (data, token) => post({ accion: "comprobar", ...data }, token ? { Authorization: `Bearer ${token}` } : {});
  assert.equal((await ask({ paso: "abrir" })).status, 401);
  assert.equal((await ask({ paso: "abrir" }, coupleToken)).status, 403);
  await sb.db.exec("insert into auth.users (id, email) values ('c1000000-0000-4000-8000-000000000009','luis@example.com') on conflict do nothing; insert into public.staff (user_id, email, name, role) values ('c1000000-0000-4000-8000-000000000009','luis@example.com','Luis','owner') on conflict do nothing;");
  const luis = await login("luis@example.com");
  const t = await ask({ paso: "abrir" }, luis);
  assert.equal(t.data.ok, true);
  assert.doesNotMatch(JSON.stringify(t.data), new RegExp(process.env.R2_SECRET_ACCESS_KEY), "el secreto no sale nunca");
  assert.equal((await ask({ paso: "borrar", id: t.data.id, subida: t.data.subida }, luis)).data.ok, true);
  assert.equal((await ask({ paso: "borrar", id: "../bodas/x" }, luis)).status, 400);
  for (const [name, value, want] of [["R2_SECRET_ACCESS_KEY", "otro", "SignatureDoesNotMatch"], ["R2_ACCESS_KEY_ID", "otra", "InvalidAccessKeyId"], ["R2_BUCKET", "otro-almacen", "NoSuchBucket"]]) {
    const was = process.env[name];
    process.env[name] = value;
    const r = await ask({ paso: "abrir" }, luis);
    process.env[name] = was;
    assert.deepEqual([r.data.ok, r.data.codigo], [false, want]);
  }
  const was = process.env.R2_BUCKET;
  process.env.R2_BUCKET = "";
  assert.deepEqual((await ask({ paso: "abrir" }, luis)).data.faltan, ["R2_BUCKET"]);
  process.env.R2_BUCKET = was;
});
test("sin almacén configurado: lo dice, y la página sale como «aún no»", { skip }, async () => {
  const { R2_BUCKET } = process.env;
  await sb.db.query("update public.weddings set wedding_date = $2, retire_at = null where id = $1", [W1, today]);
  process.env.R2_BUCKET = "";
  assert.equal((await post({ accion: "abrir", c: code })).data.state, "sin_activar");
  assert.equal((await post({ accion: "preparar", c: code, u: phone(), archivos: [{ ref: 0, fp: fp("q"), ext: "jpg", bytes: 5 }] })).status, 503);
  process.env.R2_BUCKET = R2_BUCKET;
});
