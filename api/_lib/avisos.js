// Avisos a Luis y emails transaccionales. Todo es opcional: sin claves, no se envía nada y se apunta
// como "simulado" en email_log, sin romper la petición.
//
//   RESEND_API_KEY   clave de Resend (o el proveedor que se elija; el resto del código no cambia)
//   EMAIL_FROM       remitente verificado, p. ej. "WeddingWebs <hola@tudominio.es>"
//   NOTIFY_EMAIL     a quién avisar de leads nuevos (Luis)
//   TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID   aviso instantáneo al móvil por Telegram (opcional)
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { insert } from "./supabase.js";
import { ROOT } from "./render.js";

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
export async function sendEmail({ to, subject, text, html, template, leadId, clientId, weddingId, attachments, meta, replyTo, headers }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  let status = "simulado", providerId = null, error = null;
  if (key && from && to) {
    try {
      const res = await resend(JSON.stringify({
        from, to: [to], subject, text, html,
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

export async function telegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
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

// Aviso de lead nuevo o reserva, en menos de un minuto.
export async function notifyLead({ lead, payload, panelUrl }) {
  const names = lead.names || payload.name || payload.email || payload.phone;
  const nm = await publicNames();
  const tierName = nm.tier[payload.tier] || payload.tier;
  const styleName = nm.style[payload.style] || payload.style;
  const subject = lead.type === "reserva"
    ? `Reserva: ${names}${payload.tier ? ` (${tierName})` : ""}`
    : `Nueva prueba: ${names}${payload.weddingDate ? `, boda el ${fecha(payload.weddingDate)}` : ""}`;
  const details = [
    subject,
    payload.phone && `Móvil: ${payload.phone} (WhatsApp: https://wa.me/${waNumber(payload.phone)})`,
    payload.email && `Email: ${payload.email}`,
    payload.venue && `Lugar: ${payload.venue}`,
    payload.style && `Estilo: ${styleName}`,
    payload.message && `Mensaje: ${payload.message}`,
  ].filter(Boolean);
  const text = `${details.join("\n")}\n\nFicha en el panel: ${panelUrl}`;
  const to = process.env.NOTIFY_EMAIL;
  const [mail, tg] = await Promise.all([
    to ? sendEmail({ to, subject, text, template: "aviso_lead", leadId: lead.lead_id }) : Promise.resolve(null),
    telegram(text),
  ]);
  return { email: mail?.status || "sin_configurar", telegram: tg };
}

// Aviso a Luis (email y Telegram) de algo que ha pasado sin él: un pago, cambios pedidos…
export async function notifyLuis({ subject, lines = [], panelUrl }) {
  const text = [subject, ...lines.filter(Boolean), panelUrl ? `\nEn el panel: ${panelUrl}` : ""].filter(Boolean).join("\n");
  const to = process.env.NOTIFY_EMAIL;
  const [mail, tg] = await Promise.all([
    to ? sendEmail({ to, subject, text, template: "aviso_luis" }) : Promise.resolve(null),
    telegram(text),
  ]);
  return { email: mail?.status || "sin_configurar", telegram: tg };
}
