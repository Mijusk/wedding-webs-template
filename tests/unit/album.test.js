// Fotos y vídeos de los invitados: piezas que no necesitan navegador ni base de datos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LIMITS, TYPES, sniffMedia, whyNot, isTooLong, sizeText, countText, CODE, normCode, albumUrl, downloadName, longDate } from "../../lib/album.js";
import { videoInfo, blobReader } from "../../lib/video.js";
import { photoDate } from "../../lib/fecha-foto.js";
import { crc32, makeZip, splitBySize } from "../../lib/zip.js";
import { LANGS, pickLang, why, dayText } from "../../album/js/textos.js";
import { build } from "../../scripts/estilos-album.mjs";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/album");
const file = (n) => new Uint8Array(readFileSync(join(DIR, n)));
const reader = (b) => blobReader(new Blob([b]));

test("reconoce qué es cada archivo por dentro, no por el nombre", () => {
  assert.equal(sniffMedia(file("con-fecha.jpg")), "jpg");
  assert.equal(sniffMedia(file("foto.png")), "png");
  assert.equal(sniffMedia(file("foto.webp")), "webp");
  assert.equal(sniffMedia(file("corto-delante.mp4")), "mp4");
  assert.equal(sniffMedia(file("corto.mov")), "mov");
  const ftyp = (brand) => new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode(`ftyp${brand}`), 0, 0, 0, 0]);
  assert.equal(sniffMedia(ftyp("heic")), "heic");
  assert.equal(sniffMedia(ftyp("mif1")), "heic");
  assert.equal(sniffMedia(ftyp("3gp5")), "mp4");
  assert.equal(sniffMedia(ftyp("M4A ")), null, "un audio no");
  assert.equal(sniffMedia(new TextEncoder().encode("<!doctype html><script>alert(1)</script>")), null, "una página web no");
  assert.equal(sniffMedia(new TextEncoder().encode("%PDF-1.7 .........")), null, "un PDF no");
  assert.equal(sniffMedia(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">')), null, "un SVG no (puede llevar código)");
  assert.equal(sniffMedia(new Uint8Array(3)), null);
});

test("la duración de los vídeos sale de sus primeros bytes", async () => {
  for (const [name, seconds] of [["corto-delante.mp4", 2], ["corto-detras.mp4", 2], ["corto.mov", 3], ["largo.mp4", 75], ["justo.mp4", 60.9]]) {
    const b = file(name);
    let read = 0;
    const info = await videoInfo(async (from, n) => { read += n; return b.subarray(from, from + n); }, b.length);
    assert.ok(Math.abs(info.seconds - seconds) < 0.15, `${name}: ${info.seconds}`);
    assert.ok(read < 400, `${name}: ha leído ${read} bytes`);
  }
  const { takenAt } = await videoInfo(reader(file("corto-delante.mp4")), file("corto-delante.mp4").length);
  assert.equal(takenAt.toISOString(), "2027-05-22T16:42:07.000Z");
});

test("un vídeo roto o que no lo dice no rompe nada", async () => {
  const b = file("corto-detras.mp4");
  assert.equal((await videoInfo(reader(b.subarray(0, 60)), 60)).seconds, null);
  assert.equal((await videoInfo(reader(new Uint8Array(5000)), 5000)).seconds, null);
  assert.equal((await videoInfo(async () => { throw new Error("red"); }, 100)).seconds, null);
  // Cajas que mienten: tamaño cero, tamaño enorme, bucle.
  const lie = new Uint8Array(64); lie.set([0, 0, 0, 0], 0); lie.set(new TextEncoder().encode("moov"), 4);
  assert.equal((await videoInfo(reader(lie), 64)).seconds, null);
  const f = file("fragmentado.mp4");
  const { seconds } = await videoInfo(reader(f), f.length);
  assert.ok(seconds === null || Math.abs(seconds - 75) < 1, `fragmentado: ${seconds}`);
});

test("límites: 1 minuto con un pelín de margen, y pesos", () => {
  assert.equal(isTooLong(60), false);
  assert.equal(isTooLong(60.9), false);
  assert.equal(isTooLong(63), true);
  assert.equal(isTooLong(null), false);
  assert.equal(whyNot({ ext: "jpg", bytes: 5e6 }), null);
  assert.equal(whyNot({ ext: "jpg", bytes: LIMITS.photoBytes + 1 }), "foto_grande");
  assert.equal(whyNot({ ext: "jpg", bytes: 0 }), "vacio");
  assert.equal(whyNot({ ext: null, bytes: 10 }), "tipo");
  assert.equal(whyNot({ ext: "mov", bytes: 4e8, seconds: 59 }), null);
  assert.equal(whyNot({ ext: "mov", bytes: 4e8, seconds: 90 }), "largo");
  assert.equal(whyNot({ ext: "mp4", bytes: LIMITS.videoBytes + 1, seconds: 10 }), "video_grande");
  assert.ok(Object.values(TYPES).every((t) => ["foto", "video"].includes(t.kind)));
  assert.ok(LIMITS.videoBytes / LIMITS.partBytes < 1000, "todos los trozos caben en una página de la lista");
});

test("la fecha de la foto sale de la cámara", () => {
  assert.equal(photoDate(file("con-fecha.jpg")).toISOString(), "2027-05-22T16:42:07.000Z");
  assert.equal(photoDate(file("sin-fecha.jpg")), null);
  assert.equal(photoDate(file("con-fecha.jpg").subarray(0, 60)), null, "cortada");
  assert.equal(photoDate(new Uint8Array(100)), null);
});

test("códigos, direcciones y textos", () => {
  assert.match("ABCDEFGH23", CODE);
  assert.doesNotMatch("ABCDEFGH20", CODE);
  assert.equal(normCode(" abcde-fgh23 "), "ABCDEFGH23");
  assert.equal(albumUrl("https://weddingwebstudio.es/", "ABCDEFGH23"), "https://weddingwebstudio.es/fotos/ABCDEFGH23");
  assert.equal(sizeText(0), "0 KB");
  assert.equal(sizeText(350e6), "350 MB");
  assert.equal(sizeText(1.24e9), "1,2 GB");
  assert.equal(countText(1, 0), "1 foto");
  assert.equal(countText(0, 0), "0 fotos");
  assert.equal(countText(0, 2), "2 vídeos");
  assert.equal(countText(12, 1), "12 fotos y 1 vídeo");
  assert.equal(longDate("2027-05-22"), "22 de mayo");
  assert.equal(longDate("2027-05-22T23:30:00Z", { year: true }), "22 de mayo de 2027");
});

test("los nombres de la descarga valen en Windows y van por orden de hora", () => {
  const n = downloadName({ taken_at: "2027-05-22T16:42:07Z", guest_name: "Tía Mª / José: «la* guapa»?", ext: "jpg", id: "3f9a1b2c-0000-4000-8000-000000000001" });
  assert.equal(n.startsWith("2027-05-22 18.42.07 · Tía Mª José «la guapa»"), true, n);
  assert.doesNotMatch(n, /[\\/:*?"<>|]/);
  assert.match(n, / · 3f9a1b2c0000\.jpg$/);
  assert.match(downloadName({ created_at: "2027-05-22T16:42:07Z", guest_name: "..", ext: "mov", id: "00a1b2" }), /^2027-05-22 18\.42\.07 · 00a1b2\.mov$/);
  assert.match(downloadName({ ext: "jpg", id: "abcdef" }), /^sin fecha · abcdef\.jpg$/);
});

test("ZIP: suma de control, varios archivos y nombres con acentos", async () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const half = new TextEncoder().encode("123456789");
  assert.equal(crc32(half.subarray(4), crc32(half.subarray(0, 4))), 0xcbf43926, "por trozos da lo mismo");
  const data = [file("con-fecha.jpg"), file("corto.mov"), new Uint8Array(0)];
  const zip = new Uint8Array(await (await makeZip(data.map((b, i) => ({ name: `Tía Ñ · ${i}.bin`, blob: new Blob([b]), date: new Date("2027-05-22T16:42:07Z") })))).arrayBuffer());
  // Se lee por el índice del final, como hacen Windows y Mac.
  const v = new DataView(zip.buffer), end = zip.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  assert.equal(v.getUint16(end + 10, true), 3);
  let at = v.getUint32(end + 16, true);
  for (let i = 0; i < 3; i++) {
    assert.equal(v.getUint32(at, true), 0x02014b50);
    const size = v.getUint32(at + 24, true), nameLength = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
    assert.equal(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength)), `Tía Ñ · ${i}.bin`);
    assert.equal(size, data[i].length);
    const start = local + 30 + v.getUint16(local + 26, true);
    assert.deepEqual(zip.slice(start, start + size), new Uint8Array(data[i]));
    assert.equal(v.getUint32(at + 16, true), crc32(data[i]));
    at += 46 + nameLength;
  }
});

test("reparte en partes sin pasar del tope y sin perder ninguno", () => {
  const items = Array.from({ length: 100 }, (_, i) => ({ id: i, bytes: (i % 7) * 100 + 50 }));
  const groups = splitBySize(items, 1000);
  assert.ok(groups.every((g) => g.reduce((n, x) => n + x.bytes, 0) <= 1000));
  assert.deepEqual(groups.flat(), items);
  assert.equal(splitBySize([{ bytes: 5000 }, { bytes: 10 }], 1000).length, 2, "uno más grande que el tope va solo");
  assert.deepEqual(splitBySize([], 10), []);
});

test("cada estilo del escaparate tiene sus colores y letras para la página de los invitados", () => {
  const { out, bad } = build();
  assert.deepEqual(bad, []);
  assert.ok(Object.keys(out).length > 50);
  for (const [k, s] of Object.entries(out)) {
    for (const c of ["paper", "ink", "muted", "line", "accent", "on"]) assert.match(s[c], /^#[0-9a-f]{6}$/, `${k}.${c}`);
    assert.ok(s.display && s.body, k);
  }
});

test("la página de los invitados está entera en sus tres idiomas", () => {
  const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}:${typeof v}`])).sort();
  for (const l of Object.keys(LANGS)) assert.deepEqual(keys(LANGS[l]), keys(LANGS.es), l);
  assert.deepEqual([["ca-ES", "es"], ["fr-FR"], ["gl"], ["en-US"], [], ["de", "es"]].map(pickLang), ["ca", "en", "es", "en", "es", "es"]);
  assert.match(why(LANGS.es, "largo", { seconds: 95 }), /1:35/);
  assert.ok(why(LANGS.ca, "no-existe"));
  assert.equal(dayText("2027-06-21", "en"), "21 June");
});
