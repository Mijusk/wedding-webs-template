// POST /api/lead  ·  lo manda el escaparate (studio/app/leads.js) en cada prueba y en cada reserva.
// Guarda el lead con su atribución de publicidad y su consentimiento, y avisa a Luis.
// Responde {"ok":true} solo cuando está guardado.
//
// GET  /api/lead?prueba=<clave>        la web que probó un lead (para el enlace de su email de bienvenida)
// GET  /api/lead?baja=<…>&t=<firma>    página para darse de baja de los emails comerciales
// POST /api/lead?baja=<…>&t=<firma>    la baja (botón de esa página o «darse de baja» del programa de correo)
// GET  /api/lead?escribir=<lead>&t=<firma>   el botón «Escribir por WhatsApp» del aviso a Luis: abre WhatsApp
//                                            con el primer mensaje ya escrito (lib/primer-mensaje.js)
// POST /api/lead?escribir=<lead>&t=<firma>   lo manda esa página al abrir WhatsApp: el lead pasa a contactado
import { rpc, isConfigured } from "./_lib/supabase.js";
import { sendJson, sendHtml, readJson, queryOf, clientIp, ipHash, origin, forwardToSheet, HttpError, esc } from "./_lib/http.js";
import { notifyLead, writeLinkOk, waNumber } from "./_lib/avisos.js";
import { firstMessage, trialWebData, validWhen } from "../lib/primer-mensaje.js";
import { runEvent, unsubscribeEmail } from "./_lib/automatizaciones.js";
import { sendMetaEvent } from "./_lib/meta.js";
import { validRef } from "./_lib/profesionales.js";

const FIELDS = ["type", "email", "name", "nameA", "nameB", "weddingDate", "venue", "city", "style", "photos", "tier",
  "phone", "message", "wedding", "sections", "weddingWhen", "consent", "consentText", "page", "attribution", "cookieConsent", "sentAt", "extras", "ref"];
// Extras al reservar (códigos de products kind = 'extra'): como mucho 8, solo letras, números y guiones.
const cleanExtras = (x) => (Array.isArray(x) ? [...new Set(x.map(String).filter((c) => /^[a-z0-9-]{1,40}$/.test(c)))].slice(0, 8) : []);

export default async function handler(req, res) {
  const q = queryOf(req);
  if (q.has("baja")) return baja(req, res, q);
  if (q.has("escribir")) return escribir(req, res, q);
  if (req.method === "GET" && q.has("prueba")) return prueba(req, res, q.get("prueba"));
  if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "metodo" }, { Allow: "POST" });

  let body;
  try {
    body = await readJson(req, 96 * 1024);
  } catch (e) {
    return sendJson(res, e instanceof HttpError ? e.status : 400, { ok: false, error: e.code || "json" });
  }
  if (body.website) return sendJson(res, 200, { ok: true }); // campo trampa: un bot

  const ipRaw = clientIp(req);
  const payload = Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  const extras = payload.type === "reserva" ? cleanExtras(payload.extras) : [];
  delete payload.extras;

  // Durante la transición, copia en la hoja de Google de siempre (LEADS_SHEET_ENDPOINT).
  const sheet = process.env.LEADS_SHEET_ENDPOINT;

  if (!isConfigured()) {
    // Sin base de datos todavía: que el escaparate siga funcionando como hoy, solo con la hoja.
    const ok = await forwardToSheet(sheet, body, 8000);
    return sendJson(res, ok ? 200 : 503, ok ? { ok: true } : { ok: false, error: "no_configurado" });
  }

  try {
    if (!(await rpc("api_hit_rate_limit", { p_key: `lead:${ipHash(ipRaw)}`, p_max: 12, p_window_seconds: 600 }))) {
      return sendJson(res, 429, { ok: false, error: "demasiadas" }, { "Retry-After": "600" });
    }
    if (!(await turnstileOk(body.turnstileToken, ipRaw))) return sendJson(res, 403, { ok: false, error: "verificacion" });

    // Extras elegidos: también en su mensaje, para que Luis los vea en el aviso y en la ficha aunque
    // el pedido no se llegue a crear. Los nombres y precios, de la base de datos (no del navegador).
    if (extras.length) {
      const all = await rpc("api_products").catch(() => []);
      const named = (all || []).filter((p) => p.kind === "extra" && extras.includes(p.code))
        .map((p) => `${p.name} (${String(p.price_cents / 100).replace(".", ",")} €)`);
      if (named.length) payload.message = [payload.message, `Extras: ${named.join(", ")}.`].filter(Boolean).join("\n");
    }
    const r = await rpc("api_submit_lead", {
      p: payload, p_ip: ipRaw || null, p_user_agent: String(req.headers["user-agent"] || "").slice(0, 300),
    });
    if (!r?.ok) return sendJson(res, 400, { ok: false, error: r?.error || "error" });
    // Código de un profesional (enlace ?ref= o escrito al reservar): a su contacto, antes de crear el
    // pedido, para que el pedido nazca con su descuento. Sin la migración del 16/12, se sigue.
    if (validRef(payload.ref)) {
      const p = await rpc("api_partner_attach", { p_code: payload.ref, p_lead_id: r.lead_id })
        .catch((e) => { console.error("código profesional", e.message); return null; });
      payload.partner = p?.ok ? `${p.name || p.code} (código ${p.code})` : `código «${payload.ref}» (no existe)`;
    }
    // «¿Para cuándo es la boda?» (studio/app/after.js): llega en un segundo envío, justo después del móvil.
    if (validWhen(payload.weddingWhen)) {
      await rpc("api_lead_when", { p_lead_id: r.lead_id, p_when: payload.weddingWhen })
        .catch((e) => console.error("para cuándo", e.message)); // sin la migración del 13/12, se sigue
    }

    const tasks = [forwardToSheet(sheet, body)];
    // Elección del aviso de cookies: constancia en consents, como el consentimiento comercial.
    // Aviso v1: { granted } (solo publicidad). Aviso v2 (por categorías): { choices: { analitica, publicidad }, method }.
    const cc = payload.cookieConsent;
    const choices = {
      cookies_publicidad: typeof cc?.choices?.publicidad === "boolean" ? cc.choices.publicidad : cc?.granted,
      cookies_analitica: cc?.choices?.analitica,
    };
    for (const [purpose, granted] of Object.entries(choices)) {
      if (!cc?.text || typeof granted !== "boolean") continue;
      tasks.push(rpc("api_record_cookie_consent", {
        p_lead_id: r.lead_id, p_granted: granted, p_text: String(cc.text).slice(0, 2000), p_purpose: purpose,
        p_page: payload.page || null, p_ip: ipRaw || null, p_user_agent: String(req.headers["user-agent"] || "").slice(0, 300),
      }).catch((e) => console.error("cookies", purpose, e.message)));
    }
    // Aviso a Luis: lead nuevo o reserva (una pareja que repite la prueba no vuelve a avisar).
    if (r.is_new || r.type === "reserva") {
      tasks.push(notifyLead({ lead: r, payload, site: origin(req), panelUrl: `${origin(req)}/panel/#/leads/${r.lead_id}` })
        .catch((e) => console.error("aviso", e.message)));
    }
    // Bienvenida con su web guardada (si está activa en Panel › Automatizaciones).
    if (r.is_new && r.type === "prueba") tasks.push(runEvent("lead_bienvenida", r.lead_id, origin(req)));
    // A Meta desde el servidor (API de conversiones), con el mismo eventID que el píxel del navegador.
    // Solo con el permiso de publicidad y si están META_CAPI_TOKEN y el píxel (ver _lib/meta.js).
    if ((r.is_new && r.type === "prueba") || r.type === "reserva") {
      tasks.push(sendMetaEvent({
        kind: r.type === "reserva" ? "reserva" : "lead", eventId: body.eventId, payload,
        ip: ipRaw, userAgent: String(req.headers["user-agent"] || "").slice(0, 300), cookies: req.headers.cookie, siteOrigin: origin(req),
      }));
    }
    // Reserva: su ficha y su pedido se crean ya, y el escaparate les lleva a su página de seguimiento
    // (Esencial, a pagar; Completa y Atelier, a pedir cambios). Si falla, la reserva queda guardada igual.
    let seguimiento;
    if (r.type === "reserva" && r.lead_id) {
      tasks.push(rpc("api_reservation_order", { p_lead_id: r.lead_id }).then(async (o) => {
        const code = String(o?.tracking_code || "");
        if (o?.ok && /^[A-Z0-9]{8}$/.test(code)) seguimiento = `/seguimiento/${code.slice(0, 4)}-${code.slice(4)}`;
        // Los extras, al pedido (solo se añaden: si ya tenían pedido, no se les quita ninguno).
        if (o?.ok && code && extras.length) {
          await rpc("api_tracking_extras", { p_code: code, p_extras: extras, p_only_add: true })
            .catch((e) => console.error("extras de la reserva", e.message)); // sin la migración del 16/12, quedan en el mensaje
        }
      }).catch((e) => console.error("pedido de la reserva", e.message)));
    }
    await Promise.all(tasks);
    return sendJson(res, 200, seguimiento ? { ok: true, seguimiento } : { ok: true });
  } catch (e) {
    console.error("lead", e.status, e.message);
    return sendJson(res, 503, { ok: false, error: "no_guardado" });
  }
}

// Anti-bots de Cloudflare Turnstile, solo si está configurado (TURNSTILE_SECRET_KEY). Aún NO está el
// widget en el escaparate: no pongas esta variable hasta añadirlo, o se rechazarían todos los leads.
// Mientras tanto protegen el campo trampa y el límite de peticiones.
async function turnstileOk(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: String(token), remoteip: ip || "" }),
      signal: AbortSignal.timeout(5000),
    });
    return (await res.json()).success === true;
  } catch {
    return false;
  }
}

// La web que probó: nombres, fecha, lugar y estilo (sin fotos: nunca salieron de su móvil).
async function prueba(req, res, token) {
  if (!isConfigured() || !/^[A-Za-z0-9_-]{20,80}$/.test(token || "")) return sendJson(res, 404, { ok: false });
  try {
    if (!(await rpc("api_hit_rate_limit", { p_key: `prueba:${ipHash(clientIp(req))}`, p_max: 60, p_window_seconds: 600 }))) {
      return sendJson(res, 429, { ok: false, error: "demasiadas" });
    }
    const data = await rpc("api_lead_preview", { p_token: token });
    if (!data) return sendJson(res, 404, { ok: false });
    return sendJson(res, 200, { ok: true, prueba: data }, { "X-Robots-Tag": "noindex, nofollow" });
  } catch (e) {
    console.error("prueba", e.message);
    return sendJson(res, 503, { ok: false });
  }
}

// Darse de baja. Con GET solo se enseña la página (los antivirus del correo abren los enlaces y no
// deben dar de baja a nadie); la baja se hace con POST: el botón o el «darse de baja» del programa de correo.
async function baja(req, res, q) {
  const email = unsubscribeEmail(q.get("baja"), q.get("t"));
  const page = (title, text, form = "") => sendHtml(res, email ? 200 : 400, `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f7f4f1;font:17px/1.6 system-ui,-apple-system,sans-serif;color:#1f1a24;display:grid;place-items:center;min-height:90vh;padding:24px">
<main style="max-width:420px;text-align:center"><h1 style="font-weight:600;font-size:26px">${esc(title)}</h1><p>${text}</p>${form}</main></body></html>`,
  { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
  if (!email) return page("Este enlace no funciona", "Puede que esté incompleto. Si queréis que no os escribamos, contestad a cualquiera de nuestros emails y lo hacemos nosotros.");
  if (req.method === "POST") {
    if (!isConfigured()) return page("Ahora mismo no podemos", "Volved a intentarlo en un rato.");
    try { await rpc("api_optout", { p_email: email, p_source: "enlace del email" }); }
    catch (e) { console.error("baja", e.message); return page("Ahora mismo no podemos", "Volved a intentarlo en un rato."); }
    return page("Listo, no os escribiremos más", `No recibiréis más emails comerciales en <b>${esc(email)}</b>. Si tenéis una web con nosotros, seguiréis recibiendo lo imprescindible sobre ella.`);
  }
  return page("¿Dejamos de escribiros?", `No recibiréis más emails comerciales en <b>${esc(email)}</b>.`,
    `<form method="post"><button style="font:inherit;font-weight:600;background:#7d2a4b;color:#fff;border:0;border-radius:999px;padding:12px 24px;cursor:pointer">Sí, darme de baja</button></form>`);
}

// «Escribir por WhatsApp» del aviso a Luis. Con GET solo se prepara el mensaje (los antivirus del correo
// abren los enlaces y no deben marcar a nadie como contactado); la página lo marca con POST al abrir WhatsApp.
async function escribir(req, res, q) {
  const id = q.get("escribir"), t = q.get("t");
  const page = (status, title, body, extra = "") => sendHtml(res, status, `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f7f4f1;font:17px/1.6 system-ui,-apple-system,sans-serif;color:#1f1a24;display:grid;place-items:center;min-height:90vh;padding:24px">
<main style="max-width:420px;text-align:center"><h1 style="font-weight:600;font-size:24px">${esc(title)}</h1>${body}</main>${extra}</body></html>`,
  { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
  if (!writeLinkOk(id, t)) return page(400, "Este enlace no funciona", "<p>Abre la ficha desde el panel.</p>");
  if (!isConfigured()) return page(503, "Ahora mismo no puedo", "<p>Abre la ficha desde el panel.</p>");
  const panel = `${origin(req)}/panel/#/leads/${encodeURIComponent(id)}`;
  try {
    const mark = req.method === "POST";
    const l = await rpc("api_lead_write", { p_lead_id: id, p_mark: mark });
    if (mark) return sendJson(res, 200, { ok: Boolean(l) });
    if (!l) return page(404, "No encuentro a esta pareja", `<p><a href="${esc(panel)}">Abrir el panel</a></p>`);
    const data = trialWebData(l);
    const web = data ? `${origin(req)}/v/${Buffer.from(JSON.stringify(data)).toString("base64url")}` : "";
    const wa = `https://wa.me/${waNumber(l.phone)}?text=${encodeURIComponent(firstMessage(l, web))}`;
    const self = `/api/lead?escribir=${encodeURIComponent(id)}&t=${encodeURIComponent(t)}`;
    // Se marca y se va a WhatsApp; si el navegador no salta solo, el botón.
    return page(200, "Abriendo WhatsApp…", `<p><a href="${esc(wa)}" id="wa" style="display:inline-block;background:#1f8f4e;color:#fff;text-decoration:none;font-weight:600;border-radius:999px;padding:14px 26px">Abrir WhatsApp</a></p><p style="font-size:15px"><a href="${esc(panel)}" style="color:#7d2a4b">Ver su ficha en el panel</a></p>`,
      `<script>(function(){var u=${JSON.stringify(self)};try{navigator.sendBeacon?navigator.sendBeacon(u):fetch(u,{method:"POST",keepalive:true});}catch(e){}document.getElementById("wa").addEventListener("click",function(){try{navigator.sendBeacon(u);}catch(e){}});setTimeout(function(){location.replace(${JSON.stringify(wa)});},150);})();</script>`);
  } catch (e) {
    console.error("escribir", e.message);
    if (req.method === "POST") return sendJson(res, 503, { ok: false });
    return page(503, "Ahora mismo no puedo", `<p>Ábrela desde el panel: <a href="${esc(panel)}">su ficha</a>.</p>`);
  }
}
