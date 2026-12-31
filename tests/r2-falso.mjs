#!/usr/bin/env node
// Un Cloudflare R2 de mentira para las pruebas del álbum de los invitados: habla el mismo idioma (S3) y es
// igual de estricto. Comprueba las firmas con su propio código (no usa el de api/_lib/r2.js: si los dos se
// equivocaran igual, no se vería), las caducidades, el tipo y el tamaño firmados, el CORS y las reglas de
// los trozos (todos iguales y de 5 MB o más, salvo el último).
//
//   node tests/r2-falso.mjs          -> http://localhost:9099 (R2_PUERTO), almacén «ww-invitados»
//
// Además se le puede pedir que se porte mal, como el wifi de una finca:
//   POST /_caos  {"fallos": 3, "estado": 503}    las 3 siguientes subidas contestan 503
//   POST /_caos  {"cortes": 2}                   corta a medias las 2 siguientes subidas
//   POST /_caos  {"perdidas": 1}                 guarda la siguiente subida, pero la respuesta no llega
//   POST /_caos  {"lento": 200}                  espera 200 ms antes de contestar
//   POST /_caos  {"bajadas": 3}                  corta a medias las 3 siguientes descargas
//   POST /_caos  {"borradosMal": true}           no deja borrar
//   caos.lecturas = 2                          deja leer 2 veces y después contesta 503 hasta ponerlo en -1
//   GET  /_estado                                lo que hay guardado (sin el contenido)
import http from "node:http";
import { createHash, createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";

const MIN_PART = 5 * 1024 * 1024;
const hex = (v) => createHash("sha256").update(v).digest("hex");
const mac = (k, v) => createHmac("sha256", k).update(v).digest();
const uri = (s) => [...Buffer.from(s, "utf8")].map((c) => (/[A-Za-z0-9_.~-]/.test(String.fromCharCode(c)) ? String.fromCharCode(c) : `%${c.toString(16).toUpperCase().padStart(2, "0")}`)).join("");

export function r2Falso({ bucket = "ww-invitados", keyId = "clave-prueba", secret = "secreto-prueba", origins = ["http://localhost:3000"], corsHeaders = ["content-type", "if-none-match"], quiet = true } = {}) {
  const objects = new Map();  // clave -> { body, mime, etag }
  const uploads = new Map();  // id -> { key, mime, parts: Map(n -> { body, etag }) }
  const caos = { fallos: 0, estado: 503, cortes: 0, perdidas: 0, bajadas: 0, lento: 0, borradosMal: false, lecturas: -1 };
  const log = [], gets = [];
  let seq = 0;

  const xml = (res, status, body) => { res.statusCode = status; res.setHeader("Content-Type", "application/xml"); res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`); };
  // Los errores van SIN permisos CORS, como avisa Cloudflare para los enlaces caducados: el navegador ve un corte de red.
  const fail = (res, status, code, message = code) => { res.removeHeader("Access-Control-Allow-Origin"); log.push({ status, code }); if (!quiet) console.log("  r2:", status, code); xml(res, status, `<Error><Code>${code}</Code><Message>${message}</Message></Error>`); };

  // Devuelve null si la firma vale, o [estado, código].
  function badSignature(req, url, body) {
    const q = url.searchParams;
    const presigned = q.has("X-Amz-Signature");
    let credential, signedHeaders, given, date, payload;
    if (presigned) {
      credential = q.get("X-Amz-Credential"); signedHeaders = q.get("X-Amz-SignedHeaders"); given = q.get("X-Amz-Signature"); date = q.get("X-Amz-Date");
      payload = "UNSIGNED-PAYLOAD";
      const at = Date.parse(date.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
      const life = Number(q.get("X-Amz-Expires"));
      if (!(life >= 1 && life <= 604800)) return [400, "AuthorizationQueryParametersError"];
      if (Date.now() > at + life * 1000) return [403, "AccessDenied"];
      if (Date.now() < at - 15 * 60000) return [403, "RequestNotYetValid"];
    } else {
      const m = /^AWS4-HMAC-SHA256 Credential=([^,]+), ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(req.headers.authorization || "");
      if (!m) return [403, "AccessDenied"];
      [, credential, signedHeaders, given] = m;
      date = req.headers["x-amz-date"];
      payload = req.headers["x-amz-content-sha256"];
      if (payload !== hex(body)) return [400, "XAmzContentSHA256Mismatch"];
    }
    const [id, day, region, service] = credential.split("/");
    if (id !== keyId) return [403, "InvalidAccessKeyId"];
    if (service !== "s3" || region !== "auto") return [403, "SignatureDoesNotMatch"];
    const rawQuery = url.search.slice(1).split("&").filter(Boolean).map((p) => { const i = p.indexOf("="); return i < 0 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)]; })
      .map(([k, v]) => [uri(decodeURIComponent(k)), uri(decodeURIComponent(v))]).filter(([k]) => k !== "X-Amz-Signature")
      .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : 1)).map((p) => p.join("=")).join("&");
    const names = signedHeaders.split(";");
    if (!names.includes("host")) return [403, "SignatureDoesNotMatch"];
    const canonical = [req.method, decodeURIComponent(url.pathname).split("/").map(uri).join("/"), rawQuery,
      ...names.map((n) => `${n}:${String(req.headers[n] ?? "").trim()}`), "", signedHeaders, payload].join("\n");
    const key = ["aws4_request"].reduce((k, v) => mac(k, v), mac(mac(mac(`AWS4${secret}`, day), region), service));
    const want = createHmac("sha256", key).update(["AWS4-HMAC-SHA256", date, `${day}/${region}/${service}/aws4_request`, hex(canonical)].join("\n")).digest("hex");
    return want === given ? null : [403, "SignatureDoesNotMatch"];
  }

  function cors(req, res) {
    const o = req.headers.origin;
    if (!o || !origins.includes(o)) return false;
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    return true;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === "/_estado") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ archivos: [...objects].map(([key, o]) => ({ key, bytes: o.body.length, mime: o.mime, sha256: hex(o.body) })), subidas: [...uploads].map(([id, u]) => ({ id, key: u.key, trozos: u.parts.size })), registro: log.slice(-200), caos }));
    }
    if (req.method === "OPTIONS") {
      const wants = String(req.headers["access-control-request-headers"] || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
      if (!cors(req, res) || !["GET", "HEAD", "PUT"].includes(req.headers["access-control-request-method"]) || wants.some((h) => !corsHeaders.includes(h))) { res.statusCode = 403; return res.end(); }
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, PUT");
      res.setHeader("Access-Control-Allow-Headers", corsHeaders.join(", "));
      res.setHeader("Access-Control-Max-Age", "3600");
      res.statusCode = 204;
      return res.end();
    }
    const isUpload = req.method === "PUT";
    if (isUpload && caos.cortes > 0) {
      caos.cortes--;
      let n = 0;
      req.on("data", (c) => { n += c.length; if (n > 20000) req.destroy(); });
      req.on("end", () => req.destroy());
      req.on("error", () => {});
      return;
    }
    const chunks = [];
    try { for await (const c of req) chunks.push(c); } catch { return; } // el móvil ha cortado
    const body = Buffer.concat(chunks);
    if (url.pathname === "/_caos") { Object.assign(caos, JSON.parse(body.toString() || "{}")); res.end("{}"); return; }
    cors(req, res);
    if (caos.lento) await new Promise((r) => setTimeout(r, caos.lento));
    if (isUpload && caos.fallos > 0) { caos.fallos--; return fail(res, caos.estado, "InternalError"); }

    const bad = badSignature(req, url, body);
    if (bad) return fail(res, ...bad);
    const path = decodeURIComponent(url.pathname);
    if (path !== `/${bucket}` && !path.startsWith(`/${bucket}/`)) return fail(res, 404, "NoSuchBucket");
    const key = path.slice(bucket.length + 2);
    const q = url.searchParams;
    const lost = () => { if (caos.perdidas > 0) { caos.perdidas--; req.socket.destroy(); return true; } return false; };

    if (req.method === "PUT" && q.has("uploadId")) {
      const u = uploads.get(q.get("uploadId"));
      if (!u || u.key !== key) return fail(res, 404, "NoSuchUpload");
      const n = Number(q.get("partNumber"));
      if (!(n >= 1 && n <= 10000)) return fail(res, 400, "InvalidArgument");
      const etag = `"${createHash("md5").update(body).digest("hex")}"`;
      u.parts.set(n, { body, etag });
      if (lost()) return;
      res.setHeader("ETag", etag);
      return res.end();
    }
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] === "*" && objects.has(key)) return fail(res, 412, "PreconditionFailed");
      objects.set(key, { body, mime: req.headers["content-type"] || "binary/octet-stream", etag: `"${createHash("md5").update(body).digest("hex")}"` });
      if (lost()) return;
      res.setHeader("ETag", objects.get(key).etag);
      return res.end();
    }
    if (req.method === "POST" && q.has("uploads")) {
      const id = `subida+/${++seq}=${"x".repeat(40)}`; // con caracteres que hay que codificar, como los de R2
      uploads.set(id, { key, mime: req.headers["content-type"], parts: new Map() });
      return xml(res, 200, `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (req.method === "POST" && q.has("uploadId")) {
      const u = uploads.get(q.get("uploadId"));
      if (!u || u.key !== key) return fail(res, 404, "NoSuchUpload");
      const want = [...body.toString().matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>(.*?)<\/ETag><\/Part>/g)].map((m) => ({ n: Number(m[1]), etag: m[2].replace(/&quot;/g, '"') }));
      const parts = want.map((w) => u.parts.get(w.n));
      if (!want.length || want.some((w, i) => !parts[i] || parts[i].etag !== w.etag)) return fail(res, 400, "InvalidPart");
      if (want.some((w, i) => i && w.n <= want[i - 1].n)) return fail(res, 400, "InvalidPartOrder");
      if (parts.slice(0, -1).some((p) => p.body.length < MIN_PART)) return fail(res, 400, "EntityTooSmall");
      if (parts.slice(0, -1).some((p) => p.body.length !== parts[0].body.length)) return fail(res, 400, "InvalidPart", "All non-trailing parts must have the same length.");
      objects.set(key, { body: Buffer.concat(parts.map((p) => p.body)), mime: u.mime, etag: `"multi-${parts.length}"` });
      uploads.delete(q.get("uploadId"));
      return xml(res, 200, `<CompleteMultipartUploadResult><Key>${key}</Key></CompleteMultipartUploadResult>`);
    }
    if (req.method === "POST" && q.has("delete")) {
      if (req.headers["content-md5"] !== createHash("md5").update(body).digest("base64")) return fail(res, 400, "BadDigest");
      const keys = [...body.toString().matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1]);
      if (keys.length > 1000) return fail(res, 400, "MalformedXML");
      if (caos.borradosMal) return xml(res, 200, `<DeleteResult>${keys.map((k) => `<Error><Key>${k}</Key><Code>InternalError</Code></Error>`).join("")}</DeleteResult>`);
      keys.forEach((k) => objects.delete(k));
      return xml(res, 200, "<DeleteResult></DeleteResult>");
    }
    if (req.method === "DELETE" && q.has("uploadId")) {
      if (!uploads.delete(q.get("uploadId"))) return fail(res, 404, "NoSuchUpload");
      res.statusCode = 204;
      return res.end();
    }
    if (req.method === "GET" && q.has("uploadId")) {
      const u = uploads.get(q.get("uploadId"));
      if (!u || u.key !== key) return fail(res, 404, "NoSuchUpload");
      const after = Number(q.get("part-number-marker") || 0), max = Math.min(Number(q.get("max-parts") || 1000), 1000);
      const all = [...u.parts].sort((a, b) => a[0] - b[0]).filter(([n]) => n > after);
      const page = all.slice(0, max);
      return xml(res, 200, `<ListPartsResult><IsTruncated>${all.length > page.length}</IsTruncated><NextPartNumberMarker>${page.at(-1)?.[0] || 0}</NextPartNumberMarker>${page.map(([n, p]) => `<Part><PartNumber>${n}</PartNumber><ETag>${p.etag.replace(/"/g, "&quot;")}</ETag><Size>${p.body.length}</Size></Part>`).join("")}</ListPartsResult>`);
    }
    if (req.method === "GET" || req.method === "HEAD") {
      if (caos.lecturas === 0) return fail(res, 503, "InternalError");
      if (caos.lecturas > 0) caos.lecturas--;
      const o = objects.get(key);
      if (!o) { if (req.method === "HEAD") { res.statusCode = 404; return res.end(); } return fail(res, 404, "NoSuchKey"); }
      res.setHeader("Content-Type", o.mime);
      res.setHeader("ETag", o.etag);
      res.setHeader("Accept-Ranges", "bytes");
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
      if (m) {
        const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : Infinity, o.body.length - 1);
        if (from >= o.body.length) return fail(res, 416, "InvalidRange");
        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${from}-${to}/${o.body.length}`);
        res.setHeader("Content-Length", to - from + 1);
        return res.end(req.method === "HEAD" ? undefined : o.body.subarray(from, to + 1));
      }
      res.setHeader("Content-Length", o.body.length);
      if (req.method === "GET") gets.push(key);
      if (req.method === "GET" && caos.bajadas > 0) { caos.bajadas--; res.write(o.body.subarray(0, Math.floor(o.body.length / 2))); setTimeout(() => req.socket.destroy(), 20); return; }
      return res.end(req.method === "HEAD" ? undefined : o.body);
    }
    return fail(res, 405, "MethodNotAllowed");
  });
  return { server, gets, objects, uploads, caos, log, bucket, keyId, secret, origins,
    listen: (port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = process.env.SITE || "http://localhost:3000";
  const f = r2Falso({ origins: [site], quiet: false });
  f.server.listen(Number(process.env.R2_PUERTO || 9099), () => console.log(`R2 de mentira en http://localhost:${process.env.R2_PUERTO || 9099} (almacén ${f.bucket}, desde ${site})`));
}
