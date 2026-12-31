// POST /api/album  ·  fotos y vídeos de los invitados (el QR de las mesas).  {"accion": ..., ...}
//
//   Invitados (sin sesión; <c> = código del QR, <u> = clave al azar que guarda su móvil):
//     abrir       {c}                          de quién es el álbum y si está abierto
//     preparar    {c, u, nombre, archivos}     reserva sitio y da los enlaces firmados para subir
//     partes      {c, u, id}                   enlaces nuevos de lo que falta (caducados o subida cortada)
//     confirmar   {c, u, id, mini}             comprueba en el almacén que ha llegado bien, y entonces la guarda
//                                              (mini: la miniatura, un JPEG pequeño en base64)
//     quitar      {c, u, id}                   quita algo que ha subido ese mismo móvil
//   Pareja o equipo (con su sesión):
//     ver         {boda, filtro, orden, desde, limite}   una página del álbum con enlaces para verlo y bajarlo
//   Solo equipo:
//     comprobar   {paso, id, subida}           prueba el almacén de verdad (Panel › Ajustes › Almacén de las fotos)
//
// Los archivos van directos del móvil al almacén (api/_lib/r2.js). Un archivo solo se da por guardado cuando
// el servidor ha comprobado que está entero, que es una foto o un vídeo de verdad y que no pasa de 1 minuto.
// Cómo funciona todo: docs/ALBUM.md.
import { createHash, randomUUID } from "node:crypto";
import { rpc, rpcAs, isConfigured } from "./_lib/supabase.js";
import { sendJson, readJson, clientIp, ipHash, origin, HttpError } from "./_lib/http.js";
import { callerToken, isStaff } from "./_lib/acceso.js";
import { r2Config, r2Configured, presign, viewUrl, head, range, put, createMultipart, listParts, completeMultipart, abortMultipart, deleteObjects } from "./_lib/r2.js";
import { alertSpace } from "./_lib/album.js";
import { LIMITS, TYPES, CODE, normCode, sniffMedia, whyNot, isTooLong } from "../lib/album.js";
import { videoInfo } from "../lib/video.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECRET = /^[A-Za-z0-9_-]{22,100}$/;
const PRINT = /^[A-Za-z0-9_-]{16,80}$/;
const URL_SECONDS = 2 * 3600; // si cambia, cambia también las 3 horas de app.guest_media_purge
const MINI = ".mini.jpg";

const GUEST = { abrir, preparar, partes, confirmar, quitar };

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { ok: false }, { Allow: "POST" });
  if (!isConfigured()) return sendJson(res, 503, { ok: false, error: "no_configurado" });
  let body;
  try { body = await readJson(req, 480 * 1024); } // la miniatura va dentro: 300 KB como mucho, en base64
  catch (e) { return sendJson(res, e instanceof HttpError ? e.status : 400, { ok: false, error: e.code || "json" }); }
  try {
    if (body.accion === "ver") return await ver(req, res, body);
    if (body.accion === "comprobar") return await comprobar(req, res, body);
    const action = Object.hasOwn(GUEST, body.accion) ? GUEST[body.accion] : null;
    if (!action) return sendJson(res, 400, { ok: false, error: "accion" });
    const ip = ipHash(clientIp(req));
    const code = normCode(body.c);
    if (!CODE.test(code)) return await unknownCode(res, ip);
    if (action === abrir) return await abrir(res, code, ip);
    if (!SECRET.test(String(body.u || ""))) return sendJson(res, 400, { ok: false, error: "datos" });
    if (!r2Configured()) return sendJson(res, 503, { ok: false, error: "no_configurado" });
    // La base guarda solo la huella de la clave del móvil: con ella no se puede quitar nada.
    const uploader = createHash("sha256").update(`album:${body.u}`).digest("base64url");
    return await action(res, { body, code, uploader, ip, req });
  } catch (e) {
    console.error("album", body.accion, e.status, e.message);
    return sendJson(res, 503, { ok: false, error: "error" });
  }
}

// Quien prueba códigos al azar se queda fuera enseguida; un invitado normal no pasa por aquí.
async function unknownCode(res, ip) {
  const ok = await rpc("api_hit_rate_limit", { p_key: `album-codigo:${ip}`, p_max: 60, p_window_seconds: 600 });
  return ok ? sendJson(res, 404, { ok: false, error: "no_existe" }) : sendJson(res, 429, { ok: false, error: "demasiadas" }, { "Retry-After": "600" });
}

async function abrir(res, code, ip) {
  const a = await rpc("api_album_open", { p_code: code });
  if (!a?.ok) return unknownCode(res, ip);
  const state = a.state === "abierto" && !r2Configured() ? "sin_activar" : a.state;
  return sendJson(res, 200, { ...a, state });
}

// Los límites por conexión son altos a propósito: en una boda, cien invitados comparten el wifi de la finca.
async function preparar(res, { body, code, uploader, ip, req }) {
  const list = Array.isArray(body.archivos) ? body.archivos : [];
  if (!list.length || list.length > LIMITS.perRequest) return sendJson(res, 400, { ok: false, error: "datos" });
  const [byPhone, byIp] = await Promise.all([
    rpc("api_hit_rate_limit", { p_key: `album:${uploader}`, p_max: 600, p_window_seconds: 600 }),
    rpc("api_hit_rate_limit", { p_key: `album-ip:${ip}`, p_max: 6000, p_window_seconds: 600 }),
  ]);
  if (!byPhone || !byIp) return sendJson(res, 429, { ok: false, error: "demasiadas" }, { "Retry-After": "60" });

  const refused = [], files = [], seen = new Set();
  for (const f of list) {
    const ref = Number.isInteger(f?.ref) ? f.ref : null;
    const ext = Object.hasOwn(TYPES, f?.ext) ? f.ext : null;
    const bytes = Number.isSafeInteger(f?.bytes) ? f.bytes : 0;
    const seconds = Number.isFinite(f?.seconds) ? Math.min(Math.max(f.seconds, 0), 99999) : null;
    if (ref === null || !PRINT.test(String(f?.fp || ""))) return sendJson(res, 400, { ok: false, error: "datos" });
    const why = whyNot({ ext, bytes, seconds });
    if (why) { refused.push({ ref, estado: why }); continue; }
    if (seen.has(f.fp)) { refused.push({ ref, estado: "ya" }); continue; } // la misma foto dos veces en la misma tanda
    seen.add(f.fp);
    files.push({ ref, fp: f.fp, ext, bytes, seconds, kind: TYPES[ext].kind, mime: TYPES[ext].mime, taken_at: goodDate(f.taken_at) });
  }
  if (!files.length) return sendJson(res, 200, { ok: true, archivos: refused });

  const r = await rpc("api_album_prepare", { p_code: code, p_uploader: uploader, p_guest: cleanName(body.nombre), p_files: files, p_conn: ip });
  if (!r?.ok) return r?.error === "no_existe" ? unknownCode(res, ip) : sendJson(res, 400, { ok: false, error: r?.error || "datos" });
  const [out] = await Promise.all([
    Promise.all(r.files.map(async (f) => (["nueva", "sigue"].includes(f.estado)
      ? { ref: f.ref, id: f.id, estado: f.estado, ...(await ticket(f)) } : { ref: f.ref, id: f.id, estado: f.estado }))),
    r.alert ? alertSpace({ level: r.alert, names: r.names, weddingId: r.wedding_id, site: origin(req) }) : null,
  ]);
  return sendJson(res, 200, { ok: true, state: r.state, archivos: [...refused, ...out] });
}

const cleanName = (s) => String(s || "").normalize("NFC").replace(/[\u0000-\u001f\u007f<>\u200b-\u200f\u202a-\u202e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, LIMITS.nameChars);

// La hora de la foto: la que dice el archivo, si es creíble (hay cámaras que se creen en 1970 o en el futuro).
function goodDate(v) {
  const t = Date.parse(String(v || ""));
  return t > Date.UTC(2015, 0, 1) && t < Date.now() + 36 * 3600 * 1000 ? new Date(t).toISOString() : null;
}

const partCount = (bytes) => Math.ceil(bytes / LIMITS.partBytes);
const partSize = (bytes, n) => Math.min(LIMITS.partBytes, bytes - (n - 1) * LIMITS.partBytes);

// Los enlaces para subir un archivo: entero, o por trozos (solo los que faltan). El almacén rechaza lo que no
// tenga el tipo y el tamaño firmados, y no deja escribir encima de un archivo que ya está.
async function ticket(f) {
  if (f.bytes < LIMITS.multipartFrom) {
    // Si ya llegó y se perdió la respuesta, no hay nada que subir: que lo confirme.
    if (f.estado !== "nueva" && (await head(f.key))?.bytes === f.bytes) return { entera: null };
    return { entera: { url: presign("PUT", f.key, { expires: URL_SECONDS,
      headers: { "content-type": f.mime, "content-length": f.bytes, "if-none-match": "*" } }), tipo: f.mime } };
  }
  let uploadId = f.upload_id, done = [];
  if (!uploadId) uploadId = await rpc("api_album_set_upload", { p_id: f.id, p_upload_id: await createMultipart(f.key, f.mime) });
  else {
    const parts = await listParts(f.key, uploadId);
    // Esa subida ya se cerró (se unió, pero la respuesta se perdió): no falta nada, que lo confirme.
    if (!parts) return { trozos: { tam: LIMITS.partBytes, total: partCount(f.bytes), faltan: [] } };
    done = goodParts(parts, f.bytes);
  }
  return { trozos: { tam: LIMITS.partBytes, total: partCount(f.bytes), faltan: missing(f, uploadId, done) } };
}

const goodParts = (parts, bytes) => (parts || []).filter((p) => p.n >= 1 && p.n <= partCount(bytes) && p.bytes === partSize(bytes, p.n));
function missing(f, uploadId, done) {
  const have = new Set(done.map((p) => p.n));
  const out = [];
  for (let n = 1; n <= partCount(f.bytes); n++) {
    if (!have.has(n)) out.push({ n, url: presign("PUT", f.key, { expires: URL_SECONDS, query: { partNumber: n, uploadId }, headers: { "content-length": partSize(f.bytes, n) } }) });
  }
  return out;
}

const own = async ({ body, code, uploader }) => (UUID.test(String(body.id || "")) ? rpc("api_album_file", { p_code: code, p_uploader: uploader, p_id: body.id }) : null);

async function partes(res, ctx) {
  const f = await own(ctx);
  if (!f) return sendJson(res, 404, { ok: false, error: "no_existe" });
  if (f.status !== "subiendo") return sendJson(res, 200, { ok: true, estado: "ya", id: f.id });
  return sendJson(res, 200, { ok: true, estado: "sigue", id: f.id, ...(await ticket(f)) });
}

async function confirmar(res, ctx) {
  const f = await own(ctx);
  if (!f) return sendJson(res, 404, { ok: false, error: "no_existe" });
  if (f.status !== "subiendo") return sendJson(res, 200, { ok: true }); // ya estaba: la respuesta anterior se perdió por el camino
  const discard = async (error, extra = {}) => {
    await rpc("api_album_discard", { p_id: f.id, p_uploader: ctx.uploader });
    return sendJson(res, 422, { ok: false, error, ...extra });
  };

  if (f.upload_id) {
    const parts = await listParts(f.key, f.upload_id);
    if (parts) {
      const good = goodParts(parts, f.bytes);
      if (good.length < partCount(f.bytes)) return sendJson(res, 409, { ok: false, error: "faltan", trozos: { faltan: missing(f, f.upload_id, good) } });
      // Si otra petición igual la ha unido justo antes (doble toque), no es un fallo: se comprueba abajo.
      await completeMultipart(f.key, f.upload_id, good).catch((e) => { if (e.code !== "NoSuchUpload") throw e; });
    } // null: ya se unió en un intento anterior
  }
  const obj = await head(f.key);
  if (!obj) return f.upload_id ? discard("perdido") : sendJson(res, 409, { ok: false, error: "falta" });
  if (obj.bytes !== f.bytes) return discard("tamano");

  // Qué es de verdad y cuánto dura, leyendo unos pocos bytes: no nos fiamos de lo que diga el navegador.
  const real = sniffMedia(await range(f.key, 0, 64));
  if (!real || TYPES[real].kind !== f.kind) return discard("tipo");
  let info = { seconds: null, takenAt: null };
  if (f.kind === "video") {
    let broken = null; // si falla el almacén no se da por buena: que lo repita
    info = await videoInfo((from, length) => range(f.key, from, length).catch((e) => { broken = e; throw e; }), f.bytes);
    if (broken) throw broken;
    if (isTooLong(info.seconds)) return discard("largo", { seconds: info.seconds });
  }
  const mini = Buffer.from(typeof ctx.body.mini === "string" ? ctx.body.mini : "", "base64");
  const thumb = sniffMedia(mini) === "jpg" && mini.length <= LIMITS.thumbBytes
    && await put(f.key + MINI, "image/jpeg", mini).then(() => true, () => false); // sin miniatura también vale
  const r = await rpc("api_album_ready", { p_id: f.id, p_thumb: thumb,
    p_seconds: info.seconds == null ? null : Math.round(info.seconds * 100) / 100, p_taken_at: goodDate(info.takenAt?.toISOString()) });
  if (!r?.ok) return sendJson(res, 404, { ok: false, error: "no_existe" }); // lo han quitado justo ahora
  return sendJson(res, 200, { ok: true });
}

async function quitar(res, { body, uploader }) {
  if (!UUID.test(String(body.id || ""))) return sendJson(res, 400, { ok: false, error: "datos" });
  await rpc("api_album_discard", { p_id: body.id, p_uploader: uploader });
  return sendJson(res, 200, { ok: true });
}

// Quién puede ver el álbum lo decide la base de datos con la sesión de quien lo pide (app.can_manage_wedding).
async function ver(req, res, body) {
  const token = await callerToken(req);
  if (!token) return sendJson(res, 401, { ok: false, error: "sesion" });
  if (!UUID.test(String(body.boda || ""))) return sendJson(res, 400, { ok: false, error: "datos" });
  if (!r2Configured()) return sendJson(res, 503, { ok: false, error: "no_configurado" });
  const after = body.desde && UUID.test(String(body.desde.id || "")) && !Number.isNaN(Date.parse(body.desde.at)) ? { id: body.desde.id, at: body.desde.at } : null;
  let r;
  try {
    r = await rpcAs(token, "pareja_album_lista", {
      p_wedding_id: body.boda, p_filter: ["foto", "video", "papelera"].includes(body.filtro) ? body.filtro : "todo",
      p_order: body.orden === "hora" ? "hora" : "llegada", p_after: after, p_limit: Math.min(Math.max(Number(body.limite) || 60, 1), 200),
    });
  } catch (e) {
    if (e.status === 401 || e.status === 403) return sendJson(res, 403, { ok: false, error: "permiso" });
    throw e;
  }
  const items = r.items.map(({ key, has_thumb: hasThumb, ...m }) => ({ ...m, url: viewUrl(key), mini: hasThumb ? viewUrl(key + MINI) : null }));
  return sendJson(res, 200, { ok: true, items, more: r.more });
}

// Prueba el almacén de verdad con archivos inventados y los borra al acabar. El navegador hace de móvil: así
// se comprueban también los permisos del almacén (CORS), que desde el servidor no se ven.
const TEST_BYTES = 1000;
async function comprobar(req, res, { paso, id, subida }) {
  const token = await callerToken(req);
  if (!token) return sendJson(res, 401, { ok: false, error: "sesion" });
  if (!(await isStaff(token))) return sendJson(res, 403, { ok: false, error: "permiso" });
  const c = r2Config();
  const missing = [["R2_ACCOUNT_ID", c.endpoint], ["R2_BUCKET", c.bucket], ["R2_ACCESS_KEY_ID", c.keyId], ["R2_SECRET_ACCESS_KEY", c.secret]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return sendJson(res, 200, { ok: false, error: "no_configurado", faltan: missing });
  const mine = paso === "abrir" ? randomUUID() : UUID.test(String(id || "")) ? id : null;
  if (!mine) return sendJson(res, 400, { ok: false, error: "datos" });
  const whole = `pruebas/${mine}.jpg`, parts = `pruebas/${mine}.mp4`, big = `pruebas/${mine}-grande.jpg`;
  try {
    if (paso === "abrir") {
      const uploadId = await createMultipart(parts, "video/mp4");
      const part = (n, bytes) => presign("PUT", parts, { expires: 600, query: { partNumber: n, uploadId }, headers: { "content-length": bytes } });
      return sendJson(res, 200, { ok: true, id: mine, subida: uploadId, bytes: TEST_BYTES, tam: LIMITS.partBytes,
        ...Object.fromEntries([["entera", whole], ["grande", big]].map(([k, key]) => [k, presign("PUT", key, { expires: 600, headers: { "content-type": "image/jpeg", "content-length": TEST_BYTES, "if-none-match": "*" } })])),
        trozos: [part(1, LIMITS.partBytes), part(2, TEST_BYTES)], ver: viewUrl(whole) });
    }
    if (paso === "unir") {
      const got = await listParts(parts, String(subida || ""));
      await completeMultipart(parts, String(subida || ""), got || []);
      const [a, b, some] = await Promise.all([head(whole), head(parts), range(parts, LIMITS.partBytes, 10)]);
      return sendJson(res, 200, { ok: a?.bytes === TEST_BYTES && b?.bytes === LIMITS.partBytes + TEST_BYTES && some.length === 10 });
    }
    if (paso === "borrar") {
      if (subida) await abortMultipart(parts, String(subida)).catch(() => {});
      const bad = await deleteObjects([whole, parts, big]);
      return sendJson(res, 200, { ok: !bad.length && !(await head(whole)) && !(await head(parts)) });
    }
    return sendJson(res, 400, { ok: false, error: "datos" });
  } catch (e) {
    return sendJson(res, 200, { ok: false, error: "almacen", codigo: e.code || null, estado: e.status || null, detalle: String(e.message || "").slice(0, 200) });
  }
}
