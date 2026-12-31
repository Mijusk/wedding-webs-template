// Almacén de las fotos y vídeos de los invitados: Cloudflare R2, por su API compatible con S3 y sin
// librerías. Los archivos van directos del móvil al almacén con enlaces firmados (Vercel corta las
// peticiones a 4,5 MB); por aquí solo pasan las firmas y las comprobaciones.
//
// Variables de entorno (Vercel). Paso a paso en docs/ALBUM.md:
//   R2_ACCOUNT_ID          el número de cuenta de Cloudflare
//   R2_BUCKET              el nombre del almacén (creado con jurisdicción «eu»: los datos no salen de la UE)
//   R2_ACCESS_KEY_ID       clave de acceso, con permiso «Object Read & Write» SOLO en ese almacén
//   R2_SECRET_ACCESS_KEY   su secreto (márcalo como «Sensitive»)
//   R2_JURISDICTION        opcional: «eu» si falta; «default» si el almacén no tiene jurisdicción
//   R2_ENDPOINT            solo para las pruebas (tests/r2-falso.mjs)
import { createHash, createHmac } from "node:crypto";

export function r2Config() {
  const e = process.env;
  const account = (e.R2_ACCOUNT_ID || "").trim();
  const zone = (e.R2_JURISDICTION || "eu").trim();
  return {
    bucket: (e.R2_BUCKET || "").trim(),
    keyId: (e.R2_ACCESS_KEY_ID || "").trim(),
    secret: (e.R2_SECRET_ACCESS_KEY || "").trim(),
    endpoint: (e.R2_ENDPOINT || (account ? `https://${account}.${zone === "default" ? "" : `${zone}.`}r2.cloudflarestorage.com` : "")).replace(/\/+$/, ""),
  };
}
export const r2Configured = () => { const c = r2Config(); return Boolean(c.bucket && c.keyId && c.secret && c.endpoint); };

export class R2Error extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

// ── Firma AWS Signature V4 ────────────────────────────────────

const sha256 = (v) => createHash("sha256").update(v).digest("hex");
const hmac = (key, v) => createHmac("sha256", key).update(v).digest();
// encodeURIComponent deja sin codificar !'()* y la firma los quiere codificados.
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encPath = (p) => p.split("/").map(enc).join("/");
const amzDate = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");

export function signature({ method, path, query, headers, payloadHash, date, region = "auto", service = "s3", keyId, secret }) {
  const day = date.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")]));
  const signed = names.join(";");
  const canonicalQuery = Object.entries(query).map(([k, v]) => [enc(k), enc(String(v))])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [method, encPath(path), canonicalQuery, ...names.map((n) => `${n}:${lower[n]}`), "", signed, payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), service), "aws4_request");
  return { signature: createHmac("sha256", key).update(toSign).digest("hex"), signed, scope, canonicalQuery };
}

// Enlace firmado para que el navegador suba o vea UN archivo durante un rato. <headers>: las que el
// navegador tiene que mandar exactamente igual (tipo y tamaño), o el almacén lo rechaza.
export function presign(method, key, { expires = 3600, query = {}, headers = {}, now = new Date() } = {}) {
  const c = r2Config();
  const url = new URL(c.endpoint);
  const path = `/${c.bucket}/${key}`;
  const date = amzDate(now);
  const all = { ...headers, host: url.host };
  const signedNames = Object.keys(all).map((h) => h.toLowerCase()).sort().join(";");
  const q = {
    ...query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${c.keyId}/${date.slice(0, 8)}/auto/s3/aws4_request`,
    "X-Amz-Date": date,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": signedNames,
  };
  const s = signature({ method, path, query: q, headers: all, payloadHash: "UNSIGNED-PAYLOAD", date, keyId: c.keyId, secret: c.secret });
  return `${url.origin}${encPath(path)}?${s.canonicalQuery}&X-Amz-Signature=${s.signature}`;
}

// Para ver o descargar. La firma es la misma durante 6 horas: así el navegador guarda las miniaturas en
// su caché y no las vuelve a bajar cada vez que la pareja abre el álbum. Vale entre 6 y 12 horas.
const WINDOW_MS = 6 * 3600 * 1000;
export const viewUrl = (key, now = Date.now()) => presign("GET", key, { expires: 12 * 3600, now: new Date(Math.floor(now / WINDOW_MS) * WINDOW_MS) });

// ── Peticiones del servidor ───────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const xmlValue = (xml, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? null;
const unxml = (s) => String(s ?? "").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function call(method, key, { query = {}, headers = {}, body = "", timeoutMs = 10000, tries = 3, ok = [] } = {}) {
  const c = r2Config();
  if (!r2Configured()) throw new R2Error("Falta configurar el almacén (R2_…).", 503, "no_configurado");
  const url = new URL(c.endpoint);
  const path = `/${c.bucket}${key ? `/${key}` : ""}`;
  for (let attempt = 1; ; attempt++) {
    const date = amzDate(new Date());
    const payloadHash = sha256(body);
    const h = { ...headers, host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": date };
    const s = signature({ method, path, query, headers: h, payloadHash, date, keyId: c.keyId, secret: c.secret });
    delete h.host;
    let res = null, error = null;
    try {
      res = await fetch(`${url.origin}${encPath(path)}${s.canonicalQuery ? `?${s.canonicalQuery}` : ""}`, {
        method, headers: { ...h, Authorization: `AWS4-HMAC-SHA256 Credential=${c.keyId}/${s.scope}, SignedHeaders=${s.signed}, Signature=${s.signature}` },
        body: body || undefined, signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok || ok.includes(res.status)) return res;
    } catch (e) { error = e; }
    // Un fallo pasajero (red, 429 o 5xx) se reintenta; un «no» del almacén, no.
    if (attempt < tries && (error || res.status === 429 || res.status >= 500)) { await sleep(150 * 2 ** attempt + Math.random() * 100); continue; }
    if (error) throw new R2Error(`El almacén no responde: ${error.message}`, 504, "red");
    const text = method === "HEAD" ? "" : await res.text().catch(() => "");
    throw new R2Error(unxml(xmlValue(text, "Message")) || `El almacén respondió ${res.status}`, res.status, xmlValue(text, "Code"));
  }
}

// Tamaño y tipo de un archivo ya subido, o null si no está.
export async function head(key) {
  const res = await call("HEAD", key, { ok: [404] });
  if (res.status === 404) return null;
  return { bytes: Number(res.headers.get("content-length")), mime: (res.headers.get("content-type") || "").split(";")[0].trim() };
}

// Unos bytes de un archivo (para comprobar qué es y cuánto dura, sin bajarlo).
export async function range(key, from, length) {
  const res = await call("GET", key, { headers: { range: `bytes=${from}-${from + length - 1}` }, ok: [416] });
  if (res.status === 416) return new Uint8Array(0);
  return new Uint8Array(await res.arrayBuffer()).subarray(0, length);
}

export const put = (key, mime, body) => call("PUT", key, { headers: { "content-type": mime }, body });

export async function createMultipart(key, mime) {
  const res = await call("POST", key, { query: { uploads: "" }, headers: { "content-type": mime } });
  const id = unxml(xmlValue(await res.text(), "UploadId"));
  if (!id) throw new R2Error("El almacén no ha abierto la subida.", 502, "sin_id");
  return id;
}

// Los trozos que ya han llegado: [{ n, etag, bytes }]. null si esa subida ya no existe.
export async function listParts(key, uploadId) {
  const parts = [];
  let marker = 0;
  for (let page = 0; page < 20; page++) {
    const res = await call("GET", key, { query: { uploadId, "max-parts": 1000, ...(marker ? { "part-number-marker": marker } : {}) }, ok: [404] });
    if (res.status === 404) return null;
    const xml = await res.text();
    for (const m of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
      parts.push({ n: Number(xmlValue(m[1], "PartNumber")), etag: unxml(xmlValue(m[1], "ETag")), bytes: Number(xmlValue(m[1], "Size")) });
    }
    if (xmlValue(xml, "IsTruncated") !== "true") break;
    marker = Number(xmlValue(xml, "NextPartNumberMarker")) || parts.at(-1)?.n || 0;
  }
  return parts.sort((a, b) => a.n - b.n);
}

export async function completeMultipart(key, uploadId, parts) {
  const body = `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${xmlEsc(p.etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
  const res = await call("POST", key, { query: { uploadId }, headers: { "content-type": "application/xml" }, body, timeoutMs: 25000 });
  const xml = await res.text(); // puede contestar 200 y llevar un error dentro
  if (/<Error>/.test(xml)) throw new R2Error(unxml(xmlValue(xml, "Message")) || "No se ha podido unir el vídeo.", 502, xmlValue(xml, "Code"));
}

export const abortMultipart = (key, uploadId) => call("DELETE", key, { query: { uploadId }, ok: [404] });

// Borra hasta 1000 archivos de una vez. Devuelve los que NO se han podido borrar: [{ key, code }].
export async function deleteObjects(keys) {
  if (!keys.length) return [];
  const body = `<Delete><Quiet>true</Quiet>${keys.map((k) => `<Object><Key>${xmlEsc(k)}</Key></Object>`).join("")}</Delete>`;
  const res = await call("POST", "", {
    query: { delete: "" }, body, timeoutMs: 25000,
    headers: { "content-type": "application/xml", "content-md5": createHash("md5").update(body).digest("base64") },
  });
  const xml = await res.text();
  return [...xml.matchAll(/<Error>([\s\S]*?)<\/Error>/g)].map((m) => ({ key: unxml(xmlValue(m[1], "Key")), code: xmlValue(m[1], "Code") }));
}
