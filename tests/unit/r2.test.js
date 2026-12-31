// El almacén de las fotos de los invitados: la firma, contra los ejemplos publicados por Amazon, y todo lo
// demás contra un almacén de mentira que comprueba las firmas por su cuenta (tests/r2-falso.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { r2Falso } from "../r2-falso.mjs";
import * as r2 from "../../api/_lib/r2.js";

// Claves de ejemplo de la documentación de Amazon S3 (no son de nadie).
const DOC = { keyId: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", date: "20130524T000000Z" };
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

test("firma: ejemplo de Amazon con cabeceras (GET con Range)", () => {
  const s = r2.signature({ ...DOC, method: "GET", path: "/test.txt", query: {}, payloadHash: EMPTY,
    headers: { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": EMPTY, "x-amz-date": DOC.date } });
  assert.equal(s.signature, "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
});
test("firma: ejemplo de Amazon en la dirección (enlace firmado)", () => {
  const s = r2.signature({ ...DOC, method: "GET", path: "/test.txt", payloadHash: "UNSIGNED-PAYLOAD", headers: { host: "examplebucket.s3.amazonaws.com" },
    query: { "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${DOC.keyId}/20130524/us-east-1/s3/aws4_request`, "X-Amz-Date": DOC.date, "X-Amz-Expires": "86400", "X-Amz-SignedHeaders": "host" } });
  assert.equal(s.signature, "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
});
test("firma: ejemplo de Amazon con parámetros (lista de archivos)", () => {
  const s = r2.signature({ ...DOC, method: "GET", path: "/", query: { "max-keys": 2, prefix: "J" }, payloadHash: EMPTY,
    headers: { host: "examplebucket.s3.amazonaws.com", "x-amz-content-sha256": EMPTY, "x-amz-date": DOC.date } });
  assert.equal(s.signature, "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
});

const fake = r2Falso();
before(async () => {
  Object.assign(process.env, { R2_BUCKET: fake.bucket, R2_ACCESS_KEY_ID: fake.keyId, R2_SECRET_ACCESS_KEY: fake.secret });
  delete process.env.R2_ACCOUNT_ID;
  assert.equal(r2.r2Configured(), false);
  process.env.R2_ENDPOINT = await fake.listen();
});
after(() => fake.close());

const put = (url, body, headers = {}) => fetch(url, { method: "PUT", body, headers });

test("dirección del almacén: en la UE por defecto", () => {
  const { R2_ENDPOINT: e } = process.env;
  delete process.env.R2_ENDPOINT;
  process.env.R2_ACCOUNT_ID = "abc123";
  assert.equal(r2.r2Config().endpoint, "https://abc123.eu.r2.cloudflarestorage.com");
  process.env.R2_JURISDICTION = "default";
  assert.equal(r2.r2Config().endpoint, "https://abc123.r2.cloudflarestorage.com");
  delete process.env.R2_JURISDICTION; delete process.env.R2_ACCOUNT_ID;
  process.env.R2_ENDPOINT = e;
});

test("subir una foto con enlace firmado: solo con el tipo y el tamaño firmados, y sin pisar la que hay", async () => {
  const key = "bodas/a b/ñ(1)'!*.jpg", body = Buffer.alloc(1000, 7);
  const url = r2.presign("PUT", key, { headers: { "content-type": "image/jpeg", "content-length": 1000, "if-none-match": "*" } });
  const h = { "Content-Type": "image/jpeg", "If-None-Match": "*" };
  assert.equal((await put(url, Buffer.alloc(1001), h)).status, 403, "más grande de lo firmado");
  assert.equal((await put(url, body, { ...h, "Content-Type": "text/html" })).status, 403, "otro tipo");
  assert.equal((await put(url.replace("bodas", "otras"), body, h)).status, 403, "otra ruta");
  assert.equal((await put(url, body, h)).status, 200);
  assert.equal((await put(url, Buffer.alloc(1000, 9), h)).status, 412, "no se pisa");
  assert.deepEqual(await r2.head(key), { bytes: 1000, mime: "image/jpeg" });
  assert.equal(await r2.head("bodas/no-esta.jpg"), null);
  assert.deepEqual(await r2.range(key, 0, 4), new Uint8Array([7, 7, 7, 7]));
  assert.equal((await r2.range(key, 5000, 4)).length, 0);
  assert.equal((await r2.range(key, 998, 50)).length, 2);
});

test("un enlace caducado no vale", async () => {
  const url = r2.presign("PUT", "bodas/c.jpg", { expires: 60, now: new Date(Date.now() - 61_000) });
  assert.equal((await put(url, "x")).status, 403);
});

test("el enlace para ver es el mismo durante horas (para que el navegador lo guarde) y nunca caduca enseguida", async () => {
  const t = Date.UTC(2027, 4, 22, 12, 0, 1);
  assert.equal(r2.viewUrl("a.jpg", t), r2.viewUrl("a.jpg", t + 5 * 3600e3));
  assert.notEqual(r2.viewUrl("a.jpg", t), r2.viewUrl("a.jpg", t + 6 * 3600e3));
  await put(r2.presign("PUT", "ver.jpg"), "hola");
  assert.equal(await (await fetch(r2.viewUrl("ver.jpg"))).text(), "hola");
});

test("subida por trozos: se reanuda, se une y queda entera", async () => {
  const key = "bodas/v.mov", part = 6 * 1024 * 1024;
  const all = Buffer.concat([Buffer.alloc(part, 1), Buffer.alloc(part, 2), Buffer.alloc(12345, 3)]);
  const id = await r2.createMultipart(key, "video/quicktime");
  const up = (n) => put(r2.presign("PUT", key, { query: { partNumber: n, uploadId: id }, headers: { "content-length": Math.min(part, all.length - (n - 1) * part) } }), all.subarray((n - 1) * part, n * part));
  assert.equal((await up(3)).status, 200);
  assert.equal((await up(1)).status, 200);
  assert.deepEqual((await r2.listParts(key, id)).map((p) => [p.n, p.bytes]), [[1, part], [3, 12345]]);
  await assert.rejects(r2.completeMultipart(key, id, [{ n: 1, etag: '"otro"' }]), /InvalidPart/);
  assert.equal((await up(2)).status, 200);
  await r2.completeMultipart(key, id, await r2.listParts(key, id));
  assert.equal((await r2.head(key)).bytes, all.length);
  assert.ok(Buffer.from(await (await fetch(r2.viewUrl(key))).arrayBuffer()).equals(all));
  assert.equal(await r2.listParts(key, id), null, "ya cerrada");
  await r2.abortMultipart(key, id); // no falla aunque ya no exista
});

test("borrar en lote: devuelve lo que no se ha podido", async () => {
  await put(r2.presign("PUT", "b/1&<2>.jpg"), "x");
  await put(r2.presign("PUT", "b/2.jpg"), "x");
  assert.deepEqual(await r2.deleteObjects(["b/2.jpg", "b/no-existe.jpg"]), []);
  assert.equal(await r2.head("b/2.jpg"), null);
  fake.caos.borradosMal = true;
  assert.deepEqual(await r2.deleteObjects(["b/3.jpg"]), [{ key: "b/3.jpg", code: "InternalError" }]);
  fake.caos.borradosMal = false;
  assert.deepEqual(await r2.deleteObjects([]), []);
});

test("con las claves mal, lo dice y no se queda reintentando", async () => {
  process.env.R2_SECRET_ACCESS_KEY = "otra";
  await assert.rejects(r2.head("a"), (e) => e.status === 403);
  await assert.rejects(r2.createMultipart("a", "video/mp4"), (e) => e.code === "SignatureDoesNotMatch");
  process.env.R2_SECRET_ACCESS_KEY = fake.secret;
});
