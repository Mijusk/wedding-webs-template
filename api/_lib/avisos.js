// Avisos a Luis y emails transaccionales. Todo es opcional: sin claves, no se envía nada y se apunta
// como "simulado" en email_log, sin romper la petición.
//
//   RESEND_API_KEY   clave de Resend (o el proveedor que se elija; el resto del código no cambia)
//   EMAIL_FROM       remitente verificado, p. ej. "WeddingWebs <hola@tudominio.es>"
//   NOTIFY_EMAIL     a quién avisar de leads nuevos (Luis). Admite varias direcciones separadas por comas
//                    (p. ej. el Gmail del negocio y el personal que se mira en el móvil).
//   TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID   aviso instantáneo al móvil por Telegram (opcional)
//
// Aviso de una pareja nueva: Telegram (lo inmediato, con sonido; de 23 a 9 h no suena, a las 8:00 llega
// el resumen de /api/cron) y email (siempre, de respaldo). Los dos llevan «Escribir por WhatsApp»:
// abre WhatsApp con el primer mensaje ya escrito (lib/primer-mensaje.js); Luis solo pulsa enviar.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { insert, config, select, isConfigured } from "./supabase.js";
import { ROOT } from "./render.js";
import { whenLabel, isNight } from "../../lib/primer-mensaje.js";

const MAX_WAIT_MS = 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Resend admite pocos envíos por segundo. Si pide ir más despacio (429) no ha mandado nada: se espera lo que
// diga y se reintenta (dos veces como mucho), en vez de dar por perdido un email que no se repetirá.
async function resend(body, key, timeoutMs) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status !== 429 || attempt >= 2) return res;
    const seconds = Number(res.headers.get("retry-after"));
    await sleep(Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000, MAX_WAIT_MS));
  }
}

// attachments: [{ filename, content: Buffer }] (p. ej. la factura en PDF). meta: datos para el registro.
// replyTo: a quién van las respuestas (p. ej. el email de Luis). headers: cabeceras extra (baja en un clic).
// Los destinatarios de los avisos a Luis: los de NOTIFY_EMAIL (Vercel; una o varias separadas por comas)
// más los de Panel › Ajustes › Avisos (settings «avisos».emails), que se cambian sin tocar Vercel.
export const emailList = (v) => [...new Set((Array.isArray(v) ? v.join(",") : String(v || "")).split(/[,;\s]+/)
  .map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
export async function notifyTo() {
  let extra = [];
  if (isConfigured()) {
    try { extra = (await select("settings?select=value&key=eq.avisos"))?.[0]?.value?.emails || []; }
    catch (e) { console.error("avisos: destinatarios del panel", e.message); }
  }
  return emailList([...emailList(process.env.NOTIFY_EMAIL), ...emailList(extra)]);
}

// to: una dirección o varias (un solo email con todas en «Para»).
export async function sendEmail({ to, subject, text, html, template, leadId, clientId, weddingId, attachments, meta, replyTo, headers }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  let status = "simulado", providerId = null, error = null;
  const toList = (Array.isArray(to) ? to : [to]).filter(Boolean);
  to = toList.join(", ");
  if (key && from && toList.length) {
    try {
      const res = await resend(JSON.stringify({
        from, to: toList, subject, text, html,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(headers ? { headers } : {}),
        ...(attachments?.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") })) } : {}),
      }), key, attachments?.length ? 10000 : 5000);
      const data = await res.json().catch(() => ({}));
      if (res.ok) { status = "enviado"; providerId = data.id || null; }
      else { status = "fallido"; error = data.message || `HTTP ${res.status}`; }
    } catch (e) {
      status = "fallido"; error = e.message;
    }
  }
  try {
    await insert("email_log", {
      to_email: to || "(sin destinatario)", template, subject, provider: key ? "resend" : null, provider_id: providerId,
      status, error, lead_id: leadId || null, client_id: clientId || null, wedding_id: weddingId || null,
      meta: { ...(meta || {}), ...(attachments?.length ? { adjuntos: attachments.map((a) => a.filename) } : {}) },
    });
  } catch (e) {
    console.error("email_log", e.message);
  }
  return { ok: status === "enviado", status, error };
}

// buttons: [{ text, url }] debajo del mensaje (p. ej. «Escribir por WhatsApp»). silent: sin sonido.
export async function telegram(text, { buttons = [], silent = false } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  const urls = buttons.filter((b) => /^https:\/\//.test(b.url || ""));
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chat, text, disable_web_page_preview: true, disable_notification: silent,
        ...(urls.length ? { reply_markup: { inline_keyboard: urls.map((b) => [{ text: b.text, url: b.url }]) } } : {}),
      }),
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const fecha = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

// "600 11 22 33" -> "34600112233" para el enlace de WhatsApp (sin prefijo, se supone España).
export const waNumber = (phone) => {
  const d = String(phone || "").replace(/\D/g, "").replace(/^00/, "");
  return d.length === 9 ? `34${d}` : d;
};

// Nombres públicos de estilos y tarifas (studio.json): «Galería de arte», «Completa». Si no se puede leer, el id.
let catalogNames = null;
async function publicNames() {
  if (!catalogNames) {
    try {
      const studio = JSON.parse(await readFile(join(ROOT, "studio/studio.json"), "utf8"));
      catalogNames = {
        style: Object.fromEntries((studio.styles || []).map((s) => [s.id, s.name])),
        tier: Object.fromEntries((studio.pricing?.tiers || []).map((t) => [t.id, t.name])),
      };
    } catch { catalogNames = { style: {}, tier: {} }; }
  }
  return catalogNames;
}

// «Escribir por WhatsApp» del aviso: /api/lead?escribir=<lead>&t=<firma>. La firma evita que otro
// abra la ficha de una pareja cambiando el número.
function writeKey() {
  return createHash("sha256").update(`escribir:${process.env.UNSUBSCRIBE_SECRET || config().serviceKey || ""}`).digest();
}
const writeSig = (id) => createHmac("sha256", writeKey()).update(String(id)).digest("base64url").slice(0, 22);
export const writeUrl = (site, leadId) => `${site}/api/lead?escribir=${encodeURIComponent(leadId)}&t=${writeSig(leadId)}`;
export function writeLinkOk(id, t) {
  if (!/^[0-9a-f-]{36}$/i.test(id || "")) return false;
  const expected = Buffer.from(writeSig(id));
  const got = Buffer.from(String(t || ""));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// El email del aviso: una línea, un botón grande y lo demás debajo.
function alertHtml({ first, button, buttonUrl, lines, panelUrl }) {
  const btn = (href, text, bg) => `<a href="${escHtml(href)}" style="display:inline-block;background:${bg};color:#fff;text-decoration:none;font-weight:600;border-radius:999px;padding:14px 26px;font-size:17px">${escHtml(text)}</a>`;
  return `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f7f4f1;font:16px/1.5 system-ui,-apple-system,sans-serif;color:#1f1a24">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:24px">
<p style="margin:0 0 16px;font-size:18px"><strong>${escHtml(first)}</strong></p>
${buttonUrl ? `<p style="margin:0 0 20px">${btn(buttonUrl, button, "#1f8f4e")}</p>` : ""}
<p style="margin:0 0 16px;color:#5b5363">${lines.map(escHtml).join("<br>")}</p>
<p style="margin:0"><a href="${escHtml(panelUrl)}" style="color:#7d2a4b">Ver su ficha en el panel</a></p>
</div></body></html>`;
}

// De qué anuncio viene (si aceptó cookies de publicidad): el nombre del anuncio va en utm_content
// (en Meta, utm_content={{ad.name}}, p. ej. «VID11_invitaciones_voz»). Sin anuncio, la fuente y el medio.
export function adLabel(a) {
  if (!a || typeof a !== "object") return "";
  const clean = (v) => String(v || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const ad = clean(a.utm_content), campaign = clean(a.utm_campaign);
  if (ad) return `anuncio ${ad}${campaign ? ` (${campaign})` : ""}`;
  const via = [clean(a.utm_source), clean(a.utm_medium)].filter(Boolean).join(" / ");
  return via || (a.fbclid ? "un anuncio de Meta" : a.gclid ? "un anuncio de Google" : "");
}

// Aviso de lead nuevo o reserva, en menos de un minuto. site: el origen de la web (para el botón).
export async function notifyLead({ lead, payload, panelUrl, site = "" }) {
  const names = lead.names || payload.name || payload.email || payload.phone;
  const nm = await publicNames();
  const tierName = nm.tier[payload.tier] || payload.tier;
  const styleName = nm.style[payload.style] || payload.style;
  const reserva = lead.type === "reserva";
  const when = payload.weddingDate ? `el ${fecha(payload.weddingDate)}` : whenLabel(payload.weddingWhen);
  // 🔔 delante: que salte a la vista entre los demás correos del móvil.
  const subject = reserva
    ? `🔔 Reserva: ${names}${payload.tier ? ` (${tierName})` : ""}. Escríbeles ya`
    : `🔔 Escribe ya a ${names}${when ? ` (boda ${when})` : ""}`;
  const write = payload.phone && lead.lead_id && site ? writeUrl(site, lead.lead_id) : "";
  const first = reserva
    ? `${names} han reservado${payload.tier ? ` la ${tierName}` : ""}. Escríbeles ya:`
    : `${names} acaban de dejar su móvil. Escríbeles ya: pulsa y envía.`;
  const hora = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const lines = [
    [when && `Boda: ${when}`, payload.style && `Estilo: ${styleName}`, hora].filter(Boolean).join(" · "),
    payload.phone && `Móvil: ${payload.phone}`,
    payload.email && `Email: ${payload.email}`,
    payload.venue && `Lugar: ${payload.venue}`,
    payload.message && `Mensaje: ${payload.message}`,
    payload.partner && `Les recomienda: ${payload.partner}`,
    adLabel(payload.attribution) && `Llega de: ${adLabel(payload.attribution)}`,
  ].filter(Boolean);
  const plainWa = payload.phone ? `https://wa.me/${waNumber(payload.phone)}` : "";
  const text = [
    [first, write && `Escribir por WhatsApp (mensaje ya escrito): ${write}`],
    lines,
    [plainWa && `WhatsApp sin mensaje: ${plainWa}`, `Ficha en el panel: ${panelUrl}`],
  ].map((block) => block.filter(Boolean).join("\n")).join("\n\n");
  const html = alertHtml({ first, button: "Escribir por WhatsApp", buttonUrl: write || plainWa, lines, panelUrl });
  const to = await notifyTo();
  // De 23 a 9 h, Telegram sin sonido (el resumen de las 8:00 lo recuerda); las reservas siempre suenan.
  const silent = !reserva && isNight();
  const [mail, tg] = await Promise.all([
    to.length ? sendEmail({ to, subject, text, html, template: "aviso_lead", leadId: lead.lead_id }) : Promise.resolve(null),
    telegram([first, ...lines].join("\n"), {
      silent,
      buttons: [write || plainWa ? { text: "💬 Escribir por WhatsApp", url: write || plainWa } : null,
        { text: "Ver en el panel", url: panelUrl }].filter(Boolean),
    }),
  ]);
  return { email: mail?.status || "sin_configurar", telegram: tg };
}

// Aviso a Luis (email y Telegram) de algo que ha pasado sin él: un pago, cambios pedidos…
export async function notifyLuis({ subject, lines = [], panelUrl }) {
  const text = [subject, ...lines.filter(Boolean), panelUrl ? `\nEn el panel: ${panelUrl}` : ""].filter(Boolean).join("\n");
  const to = await notifyTo();
  const [mail, tg] = await Promise.all([
    to.length ? sendEmail({ to, subject, text, template: "aviso_luis" }) : Promise.resolve(null),
    telegram(text),
  ]);
  return { email: mail?.status || "sin_configurar", telegram: tg };
}

// Segundo aviso: una pareja que lleva 15 minutos o más sin que nadie le escriba (/api/cron?tarea=recordar,
// cada 5 min desde Supabase). Suena siempre: si ha llegado aquí, el primer aviso no se ha visto.
export async function remindLead({ lead, site, now = new Date() }) {
  const names = lead.names || lead.phone;
  const min = Math.max(15, Math.round((now - new Date(lead.created_at)) / 60000));
  const subject = `⏰ ${names} lleva ${min} min sin tu mensaje`;
  const first = lead.reserva
    ? `${names} reservaron hace ${min} min y nadie les ha escrito todavía.`
    : `${names} dejaron su móvil hace ${min} min y nadie les ha escrito todavía.`;
  const write = lead.id && site ? writeUrl(site, lead.id) : "";
  const panelUrl = `${site}/panel/#/leads/${lead.id}`;
  const lines = [lead.wedding_when && `Boda: ${whenLabel(lead.wedding_when)}`, lead.phone && `Móvil: ${lead.phone}`].filter(Boolean);
  const text = [first, write && `Escribir por WhatsApp (mensaje ya escrito): ${write}`, ...lines, `Ficha en el panel: ${panelUrl}`]
    .filter(Boolean).join("\n");
  const html = alertHtml({ first, button: "Escribir por WhatsApp", buttonUrl: write, lines, panelUrl });
  const to = await notifyTo();
  const [mail, tg] = await Promise.all([
    to.length ? sendEmail({ to, subject, text, html, template: "aviso-recordar", leadId: lead.id }) : Promise.resolve(null),
    telegram([first, ...lines].join("\n"), {
      buttons: [write && { text: "💬 Escribir por WhatsApp", url: write }, { text: "Ver en el panel", url: panelUrl }].filter(Boolean),
    }),
  ]);
  return { email: mail?.status || "sin_configurar", telegram: tg };
}
