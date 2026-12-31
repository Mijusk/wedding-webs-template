// «Descargar todo» del álbum de los invitados: que no falte ni sobre nada aunque la conexión falle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Downloader, partsOf } from "../../pareja/js/descarga.js";

const album = (n) => Array.from({ length: n }, (_, i) => ({ id: `${i.toString(16).padStart(5, "0")}-x`, kind: "foto", ext: "jpg", mime: "image/jpeg", bytes: 1000 + i, url: `u${i}?v=1`, taken_at: new Date(Date.UTC(2027, 4, 22, 16, i)).toISOString(), at: String(i).padStart(4, "0") }));
const pages = (all, size = 40) => { const f = async (after) => { f.calls++; const from = after ? all.findIndex((m) => m.id === after.id) + 1 : 0; const items = all.slice(from, from + size).map((m) => ({ ...m, url: `${m.url.split("?")[0]}?v=${f.version}` })); return { items, more: items.length === size }; }; f.calls = 0; f.version = 1; return f; };
const body = (m) => new Uint8Array(m.bytes).fill(m.bytes % 251);
const byUrl = (all) => new Map(all.map((m) => [m.url.split("?")[0], m]));

// Una carpeta como la que da el navegador: el archivo no aparece entero hasta cerrar.
function folder() {
  const files = new Map();
  return { files, name: "Boda",
    async getFileHandle(name, { create } = {}) {
      if (!files.has(name)) { if (!create) throw Object.assign(new Error("no"), { name: "NotFoundError" }); files.set(name, new Uint8Array(0)); }
      return { getFile: async () => new Blob([files.get(name)]), createWritable: async () => { const parts = []; return { write: async (c) => { parts.push(c); }, close: async () => { files.set(name, new Uint8Array(await new Blob(parts).arrayBuffer())); }, abort: async () => {} }; } };
    },
    async removeEntry(name) { files.delete(name); } };
}
const make = (all, fetchImpl, page = pages(all)) => new Downloader({ page, fetchImpl, backoff: [1, 1, 1, 1], isOnline: () => true });

test("junta todas las páginas, sin repetir", async () => {
  const all = album(100), page = pages(all);
  assert.equal((await make(all, null, page).list()).length, 100);
  assert.equal(page.calls, 3);
  const exact = album(80);
  assert.equal((await make(exact, null).list()).length, 80);
  assert.equal((await make([], null).list()).length, 0);
});

test("con cortes, respuestas a medias y errores, llega todo entero", async () => {
  const all = album(90), map = byUrl(all), dir = folder();
  let n = 0;
  const d = make(all, async (url) => {
    const m = map.get(url.split("?")[0]);
    n++;
    if (n % 7 === 0) throw new TypeError("Failed to fetch");
    if (n % 11 === 0) return new Response("", { status: 503 });
    if (n % 13 === 0) return new Response(body(m).slice(0, 400)); // se corta y el navegador no avisa
    return new Response(body(m));
  });
  await d.list();
  const out = await d.toFolder(dir);
  assert.deepEqual([out.saved, out.skipped, out.failed.length, dir.files.size], [90, 0, 0, 90]);
  assert.deepEqual([...dir.files.values()].map((b) => b.length).sort((a, b) => a - b), all.map((m) => m.bytes));
  assert.equal(d.bytes, all.reduce((s, m) => s + m.bytes, 0), "la barra acaba justo en el 100 %");
});

test("si se repite, se salta lo que ya está y arregla lo que quedó mal", async () => {
  const all = album(20), map = byUrl(all), dir = folder();
  let n = 0;
  const fetchImpl = async (url) => { n++; return new Response(body(map.get(url.split("?")[0]))); };
  const a = make(all, fetchImpl); await a.list(); await a.toFolder(dir);
  dir.files.set([...dir.files.keys()][3], new Uint8Array(5)); // uno roto
  dir.files.delete([...dir.files.keys()][8]);
  n = 0;
  const b = make(all, fetchImpl); await b.list();
  const out = await b.toFolder(dir);
  assert.deepEqual([out.saved, out.skipped, n], [2, 18, 2]);
});

test("los enlaces caducan a mitad: pide otros y sigue", async () => {
  const all = album(30), map = byUrl(all), page = pages(all), dir = folder();
  let n = 0;
  const d = make(all, async (url) => {
    if (++n === 10) page.version = 2;
    if (Number(url.split("v=")[1]) !== page.version) return new Response("", { status: 403 });
    return new Response(body(map.get(url.split("?")[0])));
  }, page);
  await d.list();
  assert.equal((await d.toFolder(dir)).saved, 30);
  assert.ok(page.calls < 8, `ha pedido la lista ${page.calls} veces`);
});

test("lo que no hay manera de bajar se dice, y lo demás se guarda", async () => {
  const all = album(10), map = byUrl(all), dir = folder();
  const d = make(all, async (url) => (url.startsWith("u4?") ? new Response("", { status: 500 }) : new Response(body(map.get(url.split("?")[0])))));
  await d.list();
  const out = await d.toFolder(dir);
  assert.deepEqual([out.saved, out.failed.map((m) => m.id), dir.files.size], [9, [all[4].id], 9]);
});

test("disco lleno: para y lo dice, no sigue intentándolo", async () => {
  const all = album(30), map = byUrl(all), dir = folder();
  let n = 0;
  dir.getFileHandle = async (name, { create } = {}) => { if (!create) throw new Error("no"); return { createWritable: async () => ({ write: async () => { throw Object.assign(new Error("lleno"), { name: "QuotaExceededError" }); }, abort: async () => {}, close: async () => {} }) }; };
  const d = make(all, async (url) => { n++; return new Response(body(map.get(url.split("?")[0]))); });
  await d.list();
  await assert.rejects(d.toFolder(dir), { name: "QuotaExceededError" });
  assert.ok(n <= 3);
});

test("en ZIP: partes que no pasan del tope y con todo dentro", async () => {
  const all = album(50), map = byUrl(all);
  let n = 0;
  const d = make(all, async (url) => { if (++n % 6 === 0) throw new TypeError("red"); return new Response(body(map.get(url.split("?")[0]))); });
  const parts = partsOf(await d.list(), 10000);
  let files = 0;
  for (const p of parts) {
    const r = await d.toZip(p, "x.zip");
    assert.equal(r.failed.length, 0);
    const z = Buffer.from(await r.blob.arrayBuffer());
    files += z.readUInt16LE(z.length - 12);
  }
  assert.equal(files, 50);
  const single = await d.toZip([all[0]], "x.zip");
  assert.match(single.name, /\.jpg$/, "uno solo va tal cual, sin ZIP");
  assert.equal(single.blob.size, all[0].bytes);
  const p = d.toZip(all, "x.zip"); d.stop();
  assert.equal(await p, null, "se puede parar");
});
