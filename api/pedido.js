// /api/pedido  ·  pagar desde el escaparate y la página de seguimiento (sin contraseña: con el
// código del pedido, p. ej. K7M3-Q9TX).
//
//   GET  ?c=<código>             datos para /seguimiento/<código>
//   GET  ?c=<código>&pagar=1&acepto=1  lleva a la página de pago de Stripe (o de vuelta, si ya está
//                                pagado). acepto=1: han marcado la casilla de las condiciones; sin ella, de vuelta.
//   POST {accion: "aceptar", c}  la pareja marca la casilla de las condiciones: se guarda y devuelve los
//                                datos de Bizum y transferencia (hasta entonces no salen del servidor)
//   POST {accion: "confirmar", c, acepto: true}  pedido a 0 € (web incluida): aceptan las condiciones y queda
//                                confirmado, sin pasar por Stripe. El total lo dice la base de datos, nunca el navegador
//   POST {accion: "reservar", …}                          escaparate: crea el pedido y devuelve la página de pago
//   POST {accion: "cambio", c, tipo, mensaje, propuesta}  la pareja pide cambios o una corrección
//   POST {accion: "aprobar", c, propuesta}                la pareja aprueba una propuesta
//   POST {accion: "tarifa", c, tarifa}                    la pareja cambia de tarifa antes de pagar
//   POST {accion: "codigo", c, codigo}                    la pareja pone el código de un profesional antes de pagar
//   POST {accion: "ejemplo", c, si}                       la pareja nos deja (o no) enseñar su web como ejemplo
//   POST {accion: "extras", c, extras: [códigos]}          la pareja deja su pedido con esos extras antes de pagar
//   POST {accion: "panel", c}                             manda a la pareja el enlace a su panel de invitados
//   POST {accion: "datos", c, programa, mostrar_programa, fecha_limite}  la pareja pone su programa y su fecha límite
//   POST {accion: "foto", c, paso: "pedir" | "lista" | "portada" | "quitar", …}  la pareja sube, ordena y quita sus fotos
//   POST {accion: "propuesta", wedding_id, nota, resolver}  solo el equipo: manda una propuesta y avisa
//   POST {accion: "publicada", wedding_id}  solo el equipo: tras publicar, el email «web publicada» si toca
//   POST {accion: "pago", order_id, importe, forma, fecha}  solo el equipo: apunta un pago (Bizum,
//        transferencia…); si queda pagado, la pareja recibe la confirmación con la factura
//
// (Todo en una función para no pasar del límite de funciones del plan de Vercel.)
import { randomUUID } from "node:crypto";
import { rpc, rpcAs, select, update, insert, isConfigured, SupabaseError, signedUploadUrl, publicObjectUrl, publicObjectHead, removeObject, config as supabaseConfig } from "./_lib/supabase.js";
import { sendJson, readJson, queryOf, clientIp, ipHash, origin, HttpError } from "./_lib/http.js";
import { stripeConfigured, createCheckout, expireCheckout, formatCode, StripeError } from "./_lib/stripe.js";
import { callerToken, isStaff, magicLink, keyLink } from "./_lib/acceso.js";
import { sendEmail, notifyLuis } from "./_lib/avisos.js";
import { accessEmail, proposalEmail } from "./_lib/emails.js";
import { trackingUrl, afterPayment, afterFree, isFree, promisedDelivery } from "./_lib/cobros.js";
import { runEvent } from "./_lib/automatizaciones.js";
import { validNif } from "../lib/nif.js";
import { consentRecord, isAccepted } from "../lib/condiciones.js";
import { deviceOf, isBot } from "../lib/registro.js";
import { validRef } from "./_lib/profesionales.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[2-9A-HJKMNP-Z]{8}$/;
const EMAIL = /^\S+@\S+\.\S+$/;
const NO_INDEX = { "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
const norm = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const FIELDS = ["email", "name", "nameA", "nameB", "phone", "tier", "style", "weddingDate", "venue", "city", "message",
  "wedding", "sections", "billing", "startNow", "startNowText", "consent", "consentText", "page", "attribution", "ref"];

export default async function handler(req, res) {
  if (!isConfigured()) return sendJson(res, 503, { ok: false, error: "no_configurado" });
  try {
    if (req.method === "GET") return await get(req, res);
    if (req.method !== "POST") return sendJson(res, 405, { ok: false }, { Allow: "GET, POST" });
    let body;
    try { body = await readJson(req, 96 * 1024); }
    catch (e) { return sendJson(res, e instanceof HttpError ? e.status : 400, { ok: false, error: e.code || "json" }); }
    switch (body.accion) {
      case "reservar": return await reservar(req, res, body);
      case "aceptar": return await aceptar(req, res, body);
      case "confirmar": return await confirmar(req, res, body);
      case "cambio": return await cambio(req, res, body);
      case "aprobar": return await aprobar(req, res, body);
      case "tarifa": return await tarifa(req, res, body);
      case "ejemplo": return await ejemplo(req, res, body);
      case "extras": return await extrasPedido(req, res, body);
      case "codigo": return await codigo(req, res, body);
      case "panel": return await panel(req, res, body);
      case "datos": return await datos(req, res, body);
      case "foto": return await foto(req, res, body);
      case "propuesta": return await propuesta(req, res, body);
      case "pago": return await pago(req, res, body);
      case "publicada": return await publicada(req, res, body);
      default: return sendJson(res, 400, { ok: false, error: "accion" });
    }
  } catch (e) {
    console.error("pedido", e.status, e.message);
    if (e instanceof StripeError) return sendJson(res, 502, { ok: false, error: "stripe" });
    return sendJson(res, 503, { ok: false, error: "error" });
  }
}

// Un intento con un código que no existe cuenta para el límite: así no se pueden ir probando.
async function limited(req) {
  return !(await rpc("api_hit_rate_limit", { p_key: `seguimiento:${ipHash(clientIp(req))}`, p_max: 120, p_window_seconds: 600 }));
}

async function get(req, res) {
  const q = queryOf(req);
  const code = norm(q.get("c"));
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" }, { ...NO_INDEX, "Retry-After": "600" });
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" }, NO_INDEX);

  if (q.get("pagar")) return pay(req, res, code);
  // Han abierto su página: se apunta en su pedido (una vez cada 30 min como mucho). No cuentan el
  // equipo (?equipo=1, desde un navegador donde se ha abierto el panel), los bots ni las vistas previas.
  const ua = String(req.headers["user-agent"] || "");
  const opened = q.get("equipo") || q.get("refresco") || isBot(ua) || !ua || process.env.VERCEL_ENV !== "production" ? null
    : rpc("api_tracking_open", { p_code: code, p_device: deviceOf(ua).device }).catch((e) => console.warn("apertura", e.message));
  const data = await rpc("api_tracking", { p_code: code });
  await opened;
  if (!data) return sendJson(res, 404, { ok: false, error: "no_existe" }, NO_INDEX);
  // El teléfono de Bizum y el IBAN no salen del servidor hasta que aceptan las condiciones: solo se dice
  // qué formas hay (manual_bloqueado).
  data.gratis = isFree(data) && Boolean(data.plan);
  if (data.payable || data.gratis) {
    data.condiciones_aceptadas = await hasAccepted(code);
    const m = data.manual_payment;
    if (m && !data.condiciones_aceptadas) {
      data.manual_bloqueado = { bizum: Boolean(m.bizum), iban: Boolean(m.iban) };
      data.manual_payment = null;
    }
  }
  // Las tarifas entre las que pueden moverse antes de pagar (si aún no está la migración, no salen).
  data.tarifas = await rpc("api_tracking_tiers", { p_code: code }).catch(() => null);
  // Precio de lanzamiento y la casilla «podéis enseñarla como ejemplo».
  data.lanzamiento = await rpc("api_tracking_launch", { p_code: code }).catch(() => null);
  // Extras que pueden añadir o quitar hasta que pagan (si aún no está la migración del 16/12, no salen).
  data.extras = await rpc("api_tracking_extras", { p_code: code })
    .then((x) => (x?.ok ? { editable: x.editable, options: x.options } : null)).catch(() => null);
  return sendJson(res, 200, { ok: true, pedido: data, pagos: stripeConfigured() }, NO_INDEX);
}

function redirect(res, url) {
  res.statusCode = 303;
  res.setHeader("Location", url);
  res.setHeader("Cache-Control", "no-store");
  for (const [k, v] of Object.entries(NO_INDEX)) res.setHeader(k, v);
  res.end();
}

async function checkoutFor(o, site) {
  const s = await createCheckout(o, site);
  if (o.checkout_session_id && o.checkout_session_id !== s.id) await expireCheckout(o.checkout_session_id);
  await rpc("api_checkout_session", { p_order_id: o.order_id, p_session_id: s.id, p_url: s.url, p_expires_at: new Date(s.expires_at * 1000).toISOString() });
  return s;
}

async function pay(req, res, code) {
  const site = origin(req);
  const back = trackingUrl(site, code);
  const o = await rpc("api_order_for_payment", { p_code: code });
  if (!o) return redirect(res, `${site}/seguimiento/`);
  if (isFree(o)) return redirect(res, `${back}?pago=gratis#pago`);
  if (!o.payable) return redirect(res, back);
  if (!stripeConfigured()) return redirect(res, `${back}?pago=no_disponible`);
  // Sin la casilla de las condiciones (enlace viejo, o sin JavaScript) no se va a pagar: de vuelta a su
  // página, donde está la casilla encima del botón.
  if (queryOf(req).get("acepto") !== "1") return redirect(res, `${back}?pago=condiciones#pago`);
  await savePayConsent(req, o);
  const s = await checkoutFor(o, site);
  return redirect(res, s.url);
}

// ¿Consta en su pedido que aceptaron las condiciones de ahora? Si no se puede saber, no: marcan la casilla.
async function hasAccepted(code) {
  try { return isAccepted((await select(`orders?tracking_code=eq.${code}&select=start_now_text`))?.[0]?.start_now_text); }
  catch (e) { console.error("pedido: no se pudo leer la aceptación de las condiciones", e.message); return false; }
}

// Marcan la casilla en su página: queda guardado y reciben los datos para pagar por Bizum o transferencia.
async function aceptar(req, res, body) {
  const code = norm(body.c);
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" }, { ...NO_INDEX, "Retry-After": "600" });
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" }, NO_INDEX);
  const o = await rpc("api_order_for_payment", { p_code: code });
  if (!o) return sendJson(res, 404, { ok: false, error: "no_existe" }, NO_INDEX);
  if (!o.payable) return sendJson(res, 400, { ok: false, error: "pagado" }, NO_INDEX);
  if (!(await hasAccepted(code))) await savePayConsent(req, o);
  const data = await rpc("api_tracking", { p_code: code });
  return sendJson(res, 200, { ok: true, manual_payment: data?.manual_payment || null }, NO_INDEX);
}

// Pedido a 0 €: la misma casilla y la misma prueba que en un pago, y queda confirmado. El cambio lleva sus
// condiciones en la propia consulta (sigue pendiente y a 0 €), así que dos clics a la vez lo confirman una
// sola vez, y si entre medias el total sube (un extra), no se confirma.
async function confirmar(req, res, body) {
  const code = norm(body.c);
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" }, { ...NO_INDEX, "Retry-After": "600" });
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" }, NO_INDEX);
  if (body.acepto !== true) return sendJson(res, 400, { ok: false, error: "condiciones" }, NO_INDEX);
  const o = await rpc("api_order_for_payment", { p_code: code });
  if (!o) return sendJson(res, 404, { ok: false, error: "no_existe" }, NO_INDEX);
  if (CONFIRMED.includes(o.status)) return sendJson(res, 200, { ok: true, repetido: true }, NO_INDEX);
  const data = isFree(o) ? await rpc("api_tracking", { p_code: code }) : null;
  if (!data?.plan) return sendJson(res, 400, { ok: false, error: o.payable ? "pago" : "cerrado" }, NO_INDEX);

  const now = new Date(), text = consentRecord();
  const promised = data.promised_delivery_at || await promisedDelivery(now);
  const [row] = await update(`orders?id=eq.${o.order_id}&status=eq.pendiente_pago&total_cents=lte.0&paid_cents=eq.0&select=client_id,lead_id,wedding_id`,
    { status: "pagado", paid_at: now.toISOString(), promised_delivery_at: promised, start_now_at: now.toISOString(), start_now_text: text });
  if (!row) {
    const again = await rpc("api_order_for_payment", { p_code: code });
    return CONFIRMED.includes(again?.status) ? sendJson(res, 200, { ok: true, repetido: true }, NO_INDEX)
      : sendJson(res, 409, { ok: false, error: "total" }, NO_INDEX);
  }
  await insertConsent(req, o, row, text).catch((e) => console.error("pedido: no se pudo guardar la aceptación en consents", o.number, e.message));
  if (row.lead_id) await update(`leads?id=eq.${row.lead_id}&status=neq.ganado&select=id`, { status: "ganado" }).catch((e) => console.error("contacto ganado", e.message));
  // Si antes de tener el código fueron a pagar, esa página de Stripe ya no vale.
  if (o.checkout_session_id) await expireCheckout(o.checkout_session_id);
  await afterFree({ ...row, order_id: o.order_id, number: o.number, tracking_code: code, email: o.email, names: o.names, plan: data.plan.name, promised }, origin(req));
  return sendJson(res, 200, { ok: true }, NO_INDEX);
}
const CONFIRMED = ["pagado", "en_produccion", "entregado"];

// Prueba de que aceptaron las condiciones y pidieron empezar ya (pierden el desistimiento al entregar la
// web; art. 103 a) TRLGDCU): en el pedido y en consents, como hace el pago desde el escaparate. Si falla,
// no se les deja sin pagar: se apunta el error y siguen (Stripe guarda además la fecha y la IP del pago).
async function savePayConsent(req, o) {
  const text = consentRecord();
  try {
    const [row] = await update(`orders?id=eq.${o.order_id}&select=client_id,lead_id`, { start_now_at: new Date().toISOString(), start_now_text: text });
    await insertConsent(req, o, row, text);
  } catch (e) {
    console.error("pedido: no se pudo guardar la aceptación de las condiciones", o.number, e.message);
  }
}

const insertConsent = (req, o, row, text) => insert("consents", [{
  client_id: row?.client_id || null, lead_id: row?.lead_id || null, email: o.email || null,
  purpose: "inicio_inmediato", granted: true, text, source: `pago ${o.number} · seguimiento`,
  ip: clientIp(req) || null, user_agent: String(req.headers["user-agent"] || "").slice(0, 300),
}]);

async function reservar(req, res, body) {
  if (body.website) return sendJson(res, 400, { ok: false, error: "datos" }); // campo trampa: un bot
  if (!stripeConfigured()) return sendJson(res, 503, { ok: false, error: "sin_pagos" });
  const email = String(body.email || "").trim();
  if (!EMAIL.test(email) || email.length > 200) return sendJson(res, 400, { ok: false, error: "email" });
  if (body.billing?.nif && !validNif(body.billing.nif)) return sendJson(res, 400, { ok: false, error: "nif" });
  const ipRaw = clientIp(req);
  if (!(await rpc("api_hit_rate_limit", { p_key: `reservar:${ipHash(ipRaw)}`, p_max: 10, p_window_seconds: 900 }))) {
    return sendJson(res, 429, { ok: false, error: "demasiadas" }, { "Retry-After": "900" });
  }
  const p = Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  const r = await rpc("api_checkout_start", { p, p_ip: ipRaw || null, p_user_agent: String(req.headers["user-agent"] || "").slice(0, 300) });
  if (!r?.ok) return sendJson(res, 400, { ok: false, error: r?.error || "error" });
  // Extras elegidos al reservar: entran en el pedido antes de calcular lo que se paga.
  const extras = cleanExtras(body.extras);
  if (extras.length) await rpc("api_tracking_extras", { p_code: r.tracking_code, p_extras: extras, p_only_add: true });
  // Código de un profesional: su descuento entra antes de ir a pagar.
  if (validRef(body.ref)) {
    await rpc("api_partner_attach", { p_code: String(body.ref), p_order_id: r.order_id }).catch((e) => console.error("código profesional", e.message));
  }
  const o = await rpc("api_order_for_payment", { p_code: r.tracking_code });
  // Con el código, la web les sale a 0 €: nada que cobrar. Van a su página a confirmarla (accion: "confirmar").
  if (isFree(o)) {
    return sendJson(res, 200, { ok: true, gratis: true, url: `${trackingUrl(origin(req), r.tracking_code)}?pago=gratis#pago`, codigo: formatCode(r.tracking_code), pedido: r.number });
  }
  const s = await checkoutFor(o, origin(req));
  return sendJson(res, 200, { ok: true, url: s.url, codigo: formatCode(r.tracking_code), pedido: r.number });
}

// «¿Os ha recomendado alguien?» desde su página, antes de pagar: el código de un profesional.
async function codigo(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code) || !validRef(body.codigo)) return sendJson(res, 400, { ok: false, error: "codigo" });
  if (!(await rpc("api_hit_rate_limit", { p_key: `codigo:${code}`, p_max: 10, p_window_seconds: 3600 }))) {
    return sendJson(res, 429, { ok: false, error: "demasiadas" });
  }
  const r = await rpc("api_tracking_partner", { p_code: code, p_partner_code: String(body.codigo).trim() });
  if (!r?.ok) return sendJson(res, 400, { ok: false, error: r?.error || "codigo" });
  return sendJson(res, 200, { ok: true, nombre: r.name || null, codigo: r.code, total_cents: r.total_cents });
}

async function cambio(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" });
  if (!(await rpc("api_hit_rate_limit", { p_key: `cambio:${code}`, p_max: 20, p_window_seconds: 86400 }))) {
    return sendJson(res, 429, { ok: false, error: "demasiadas" });
  }
  const kind = ["cambio", "consulta"].includes(body.tipo) ? body.tipo : "correccion";
  const proposal = Number.isInteger(body.propuesta) ? body.propuesta : null;
  const r = await rpc("api_tracking_request", { p_code: code, p_kind: kind, p_message: String(body.mensaje || "").slice(0, 4000), p_proposal: proposal });
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  const site = origin(req);
  await notifyLuis({
    subject: `${kind === "cambio" ? "Cambios pedidos" : kind === "consulta" ? "Os han escrito" : "Corrección pedida"}: ${r.names}${r.proposal ? ` (propuesta ${r.proposal})` : ""}${r.paid === false ? " · aún sin pagar" : ""}`,
    lines: [String(body.mensaje || "").slice(0, 1500)],
    panelUrl: r.wedding_id ? `${site}/panel/#/bodas/${r.wedding_id}` : `${site}/panel/#/clientes/${r.client_id}`,
  }).catch((e) => console.error("aviso cambio", e.message));
  return sendJson(res, 200, { ok: true });
}

async function aprobar(req, res, body) {
  const code = norm(body.c);
  // Sin propuesta (null): se la quedan tal cual la probaron en el escaparate.
  const proposal = Number.isInteger(body.propuesta) ? body.propuesta : null;
  if (!CODE.test(code) || (body.propuesta != null && proposal === null)) return sendJson(res, 400, { ok: false, error: "datos" });
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" });
  const r = await rpc("api_tracking_approve", { p_code: code, p_proposal: proposal });
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  if (!r.repetido) {
    const site = origin(req);
    const what = r.proposal ? `propuesta ${r.proposal}` : "tal cual la probaron";
    const euros = (cents) => (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
    // A 0 € (web incluida) no hay pago, pero falta que acepten las condiciones: que nadie publique antes.
    const o = r.total_cents <= 0 ? await rpc("api_order_for_payment", { p_code: code }).catch(() => null) : null;
    const free = isFree(o);
    if (free) {
      await rpc("api_auto_task", { p_key: `publicar:${o.order_id}`, p_title: `Publicar la web de ${r.names} cuando la confirmen (0 €)`,
        p_notes: "Se la quedan y va incluida: no pagan nada. Espera a que acepten las condiciones en su página; te llega un aviso.", p_order_id: o.order_id })
        .catch((e) => console.error("tarea publicar", e.message));
    }
    const lines = [free ? "Va incluida (0 €). Falta que acepten las condiciones en su página: te avisamos. No publiques todavía." : r.paid === false ? "Van a pagar desde su página de seguimiento. No publiques hasta que el pedido esté pagado." : "Ya puedes publicar su web."];
    if (r.repriced) lines.unshift(`Sin cambios de diseño: pasan de ${r.repriced.from} a ${r.repriced.to}. Ahora el pedido es de ${euros(r.total_cents)}.`);
    await notifyLuis({
      subject: free ? `«Me la quedo»: ${r.names} (${what}), falta que confirmen (0 €)` : r.paid === false ? `«Me la quedo»: ${r.names} (${what}), falta el pago${r.repriced ? ` de ${euros(r.total_cents)}` : ""}` : `¡Aprobada! ${r.names} (${what})`,
      lines,
      panelUrl: r.wedding_id ? `${site}/panel/#/bodas/${r.wedding_id}` : r.client_id ? `${site}/panel/#/clientes/${r.client_id}` : null,
    }).catch((e) => console.error("aviso aprobada", e.message));
  }
  return sendJson(res, 200, { ok: true, total_cents: r.total_cents ?? null });
}

// Cambiar de tarifa antes de pagar (Esencial, Completa, Atelier). Volver a una con cambios reabre la revisión.
async function tarifa(req, res, body) {
  const code = norm(body.c);
  const tier = String(body.tarifa || "");
  if (!CODE.test(code) || !/^[a-z0-9-]{1,40}$/.test(tier)) return sendJson(res, 400, { ok: false, error: "datos" });
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" });
  const r = await rpc("api_tracking_tier", { p_code: code, p_tier: tier });
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  if (!r.repetido) {
    const site = origin(req);
    const euros = (cents) => (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
    const lines = [`Ahora el pedido ${r.number} es de ${r.from_price ? "desde " : ""}${euros(r.total_cents)}.`];
    if (r.reopened) lines.push("Habían dicho «Me la quedo»: vuelven a revisar y pueden pedir cambios. No cobres ni publiques todavía.");
    if (r.from_price) lines.push(`${r.to} tiene precio «desde»: habla con ellos y, si hace falta, ajusta el pedido antes de que paguen.`);
    await notifyLuis({
      subject: `Cambio de tarifa: ${r.names} pasan de ${r.from} a ${r.to}`,
      lines,
      panelUrl: r.wedding_id ? `${site}/panel/#/bodas/${r.wedding_id}` : r.client_id ? `${site}/panel/#/clientes/${r.client_id}` : null,
    }).catch((e) => console.error("aviso tarifa", e.message));
  }
  return sendJson(res, 200, { ok: true, reabierta: Boolean(r.reopened), total_cents: r.total_cents ?? null });
}

// «Podéis enseñar nuestra web como ejemplo»: 10 € menos si aún no han pagado; se puede quitar cuando quieran.
const EXAMPLE_TEXT = "Podéis enseñar nuestra web como ejemplo (capturas o vídeo, con nuestras fotos y el diseño) en la web de WeddingWebs, en Instagram y en anuncios. Nunca los datos de los invitados ni nuestros contactos; los nombres se cambian salvo que digamos lo contrario. Lo podemos quitar cuando queramos.";
async function ejemplo(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code) || typeof body.si !== "boolean") return sendJson(res, 400, { ok: false, error: "datos" });
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" });
  const r = await rpc("api_tracking_example", { p_code: code, p_on: body.si, p_text: EXAMPLE_TEXT,
    p_ip: clientIp(req) || null, p_user_agent: String(req.headers["user-agent"] || "").slice(0, 300) });
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  // Si lo quitan, Luis tiene que dejar de usarla: se le avisa (además de la tarea en el panel).
  if (!r.repetido && !r.on) {
    const site = origin(req);
    await notifyLuis({
      subject: `${r.names} ya no quieren que enseñemos su web como ejemplo`,
      lines: [`Pedido ${r.number}. Quítala de la web de WeddingWebs, no la uses en nada nuevo (Instagram, anuncios) y, si lo piden, borra lo ya publicado.`],
      panelUrl: r.wedding_id ? `${site}/panel/#/bodas/${r.wedding_id}` : r.client_id ? `${site}/panel/#/clientes/${r.client_id}` : null,
    }).catch((e) => console.error("aviso ejemplo", e.message));
  }
  return sendJson(res, 200, { ok: true, si: Boolean(r.on), total_cents: r.total_cents ?? null });
}

// Extras (invitación con QR, dominio propio…) desde su página, antes de pagar. Luis recibe un aviso.
const cleanExtras = (x) => (Array.isArray(x) ? [...new Set(x.map(String).filter((c) => /^[a-z0-9-]{1,40}$/.test(c)))].slice(0, 8) : []);
async function extrasPedido(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code) || !Array.isArray(body.extras)) return sendJson(res, 400, { ok: false, error: "datos" });
  if (await limited(req)) return sendJson(res, 429, { ok: false, error: "demasiadas" });
  const r = await rpc("api_tracking_extras", { p_code: code, p_extras: cleanExtras(body.extras), p_only_add: false });
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  if (r.added?.length || r.removed?.length) {
    const site = origin(req);
    const euros = (cents) => (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
    await notifyLuis({
      subject: `${r.names}: ${r.added?.length ? `añaden ${r.added.join(", ")}` : `quitan ${r.removed.join(", ")}`}`,
      lines: [
        r.added?.length ? `Añaden: ${r.added.join(", ")}.` : "",
        r.removed?.length ? `Quitan: ${r.removed.join(", ")}.` : "",
        `Ahora el pedido ${r.number} es de ${euros(r.total_cents)}.`,
      ].filter(Boolean),
      panelUrl: r.client_id ? `${site}/panel/#/clientes/${r.client_id}` : null,
    }).catch((e) => console.error("aviso extras", e.message));
  }
  return sendJson(res, 200, { ok: true, extras: r.options, total_cents: r.total_cents });
}

// Programa del día y fecha límite desde su seguimiento: van a su pedido y, si ya tiene web, a su borrador.
async function datos(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" });
  if (!(await rpc("api_hit_rate_limit", { p_key: `datos:${code}`, p_max: 60, p_window_seconds: 86400 }))) {
    return sendJson(res, 429, { ok: false, error: "demasiadas" });
  }
  const patch = {};
  if (Array.isArray(body.programa)) {
    patch.schedule = body.programa.slice(0, 21).map((x) => ({
      time: String(x?.time || "").slice(0, 5), label: String(x?.label || "").slice(0, 200),
      ...(x?.place ? { place: String(x.place).slice(0, 200) } : {}), ...(x?.tone ? { tone: String(x.tone).slice(0, 10) } : {}),
    }));
    if (body.mostrar_programa === true) patch.show_schedule = true;
  }
  if (typeof body.fecha_limite === "string") patch.rsvp_deadline = body.fecha_limite.slice(0, 10);
  const r = await rpc("api_tracking_data", { p_code: code, p_patch: patch });
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  return sendJson(res, 200, { ok: true, en_web: Boolean(r.in_web) });
}

// Sus fotos. La foto no pasa por aquí: «pedir» da una URL firmada para subirla directamente a
// Supabase Storage (ya preparada en el móvil, ≤ 2560 px), «lista» comprueba que está y la apunta.
const BUCKET = "wedding-assets";
const PHOTO_PATH = /^(pedidos|weddings)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|webp)$/;
async function foto(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" });
  if (!(await rpc("api_hit_rate_limit", { p_key: `fotos:${code}`, p_max: 150, p_window_seconds: 86400 }))) {
    return sendJson(res, 429, { ok: false, error: "demasiadas" });
  }
  if (body.paso === "pedir") {
    const slot = await rpc("api_tracking_photo_slot", { p_code: code });
    if (!slot?.ok) return sendJson(res, 400, slot || { ok: false });
    const webp = body.tipo === "image/webp";
    const path = `${slot.folder}/${randomUUID()}.${webp ? "webp" : "jpg"}`;
    // La clave publicable (la misma que ya lleva el panel) por si el gateway la pide; la URL firmada es la que da permiso.
    const anon = supabaseConfig().anonKey;
    return sendJson(res, 200, { ok: true, path, url: await signedUploadUrl(BUCKET, path), tipo: webp ? "image/webp" : "image/jpeg",
      cabeceras: anon && !anon.startsWith("sb_secret") ? { apikey: anon } : {} });
  }
  if (body.paso === "lista") {
    const path = String(body.path || "");
    if (!PHOTO_PATH.test(path)) return sendJson(res, 400, { ok: false, error: "ruta" });
    const head = await publicObjectHead(BUCKET, path);
    if (!head) return sendJson(res, 400, { ok: false, error: "no_subida" });
    const int = (v) => (Number.isInteger(v) && v > 0 && v < 100000 ? v : null);
    const r = await rpc("api_tracking_photo_add", { p_code: code, p_path: path, p_url: publicObjectUrl(BUCKET, path),
      p_meta: { width: int(body.ancho), height: int(body.alto), bytes: head.bytes, mime: head.mime, name: String(body.nombre || "").slice(0, 200) } });
    if (!r?.ok) {
      // Solo con «limite» la ruta ya está comprobada como suya: nunca se borra la foto de otro pedido.
      if (r?.error === "limite") await removeObject(BUCKET, path).catch(() => {});
      return sendJson(res, 400, r || { ok: false });
    }
    return sendJson(res, 200, { ok: true, fotos: r.photos });
  }
  if (body.paso === "portada" || body.paso === "quitar") {
    if (!UUID.test(body.id || "")) return sendJson(res, 400, { ok: false, error: "foto" });
    const r = await rpc(body.paso === "portada" ? "api_tracking_photo_cover" : "api_tracking_photo_delete", { p_code: code, p_id: body.id });
    if (!r?.ok) return sendJson(res, 400, r || { ok: false });
    if (r.remove_file) await removeObject(r.bucket, r.path).catch((e) => console.error("borrar foto", e.message));
    return sendJson(res, 200, { ok: true, fotos: r.photos });
  }
  return sendJson(res, 400, { ok: false, error: "paso" });
}

// "Abrir el panel de invitados": el enlace va al email de la pareja, nunca se enseña aquí.
async function panel(req, res, body) {
  const code = norm(body.c);
  if (!CODE.test(code)) return sendJson(res, 404, { ok: false, error: "no_existe" });
  if (!(await rpc("api_hit_rate_limit", { p_key: `panel:${code}`, p_max: 3, p_window_seconds: 3600 }))) {
    return sendJson(res, 429, { ok: false, error: "demasiadas" });
  }
  const c = await rpc("api_tracking_couple", { p_code: code });
  const emails = (c?.emails || []).filter((e) => EMAIL.test(e));
  if (!emails.length) return sendJson(res, 409, { ok: false, error: "sin_panel" });
  const site = origin(req);
  const results = await Promise.all(emails.map(async (email) => {
    // Su enlace de siempre (sin la migración del enlace de siempre, el de un solo uso, como antes).
    const key = (await rpc("api_couple_access", { p_email: email }))?.access_key;
    const link = key ? keyLink(key, site) : await magicLink(email, site);
    const r = await sendEmail({ to: email, template: "acceso_pareja", weddingId: c.wedding_id,
      ...accessEmail({ link, couple: String(c.names || "").split(" y "), forever: Boolean(key) }) });
    return { email: mask(email), status: r.status };
  }));
  return sendJson(res, 200, { ok: true, enviados: results });
}

const mask = (email) => email.replace(/^(.)(.*)(@.*)$/, (_, a, b, d) => `${a}${"•".repeat(Math.min(b.length, 6))}${d}`);

async function propuesta(req, res, body) {
  const token = await callerToken(req);
  if (!token || !(await isStaff(token))) return sendJson(res, 403, { ok: false, error: "permiso" });
  if (!UUID.test(body.wedding_id || "")) return sendJson(res, 400, { ok: false, error: "datos" });
  let r;
  try {
    r = await rpcAs(token, "send_proposal", { p_wedding_id: body.wedding_id, p_note: body.nota || null, p_resolve: body.resolver !== false });
  } catch (e) {
    if (e instanceof SupabaseError && e.status < 500) {
      return sendJson(res, 409, { ok: false, error: e.body?.hint || "error", message: e.message });
    }
    throw e;
  }
  const site = origin(req);
  const url = trackingUrl(site, r.tracking_code);
  const emails = await Promise.all((r.emails || []).filter((e) => EMAIL.test(e)).map(async (email) => {
    const m = await sendEmail({ to: email, template: "propuesta", weddingId: body.wedding_id, meta: { propuesta: r.number },
      ...proposalEmail({ names: r.names, number: r.number, note: r.note, trackingUrl: url }) });
    return { email, status: m.status };
  }));
  return sendJson(res, 200, { ok: true, number: r.number, resolved: r.resolved, url, code: formatCode(r.tracking_code), names: r.names, emails });
}

async function pago(req, res, body) {
  const token = await callerToken(req);
  if (!token || !(await isStaff(token))) return sendJson(res, 403, { ok: false, error: "permiso" });
  const cents = Math.round(Number(body.importe));
  if (!UUID.test(body.order_id || "") || !Number.isFinite(cents) || cents <= 0) return sendJson(res, 400, { ok: false, error: "datos" });
  let r;
  try {
    r = await rpcAs(token, "record_payment", { p_order_id: body.order_id, p_amount_cents: cents, p_provider: String(body.forma || "otro"),
      p_paid_at: body.fecha || null, p_notes: body.nota || null });
  } catch (e) {
    if (e instanceof SupabaseError && e.status < 500) return sendJson(res, 409, { ok: false, error: "error", message: e.message });
    throw e;
  }
  if (!r?.ok) return sendJson(res, 400, r || { ok: false });
  await afterPayment(r, origin(req), { amountCents: cents });
  return sendJson(res, 200, { ok: true, status: r.status, became_paid: r.became_paid, invoice: r.invoice, promised: r.promised_delivery_at });
}

async function publicada(req, res, body) {
  const token = await callerToken(req);
  if (!token || !(await isStaff(token))) return sendJson(res, 403, { ok: false, error: "permiso" });
  if (!UUID.test(body.wedding_id || "")) return sendJson(res, 400, { ok: false, error: "datos" });
  const r = await runEvent("web_publicada", body.wedding_id, origin(req));
  return sendJson(res, 200, { ok: true, emails: r });
}
