// /api/cron  ·  lo llama Vercel Cron cada mañana (vercel.json > crons) y hace:
//   · el resumen de respuestas de cada pareja (diario, o semanal los lunes);
//   · las automatizaciones que toquen (emails, tareas y retención de datos; Panel › Automatizaciones);
//   · el álbum de los invitados: avisos a la pareja, borrar lo que ha cumplido su plazo (_lib/album.js);
//   · el aviso «Buenos días» a Luis con las parejas de anoche que aún esperan su primer WhatsApp.
// ?tarea=resumen, ?tarea=automatizaciones o ?tarea=album para hacer solo una parte.
// ?tarea=recordar (cada 5 min, desde pg_cron en Supabase): segundo aviso a Luis de las parejas que llevan
// 15 minutos sin que nadie les escriba. Se identifica con la clave de settings «recordar_aviso» (x-recordar).
// ?tarea=probar-aviso (desde Panel › Ajustes, con sesión de administrador): manda a Luis un aviso de
// prueba por email y Telegram y dice qué ha salido; si falta el chat de Telegram, lo busca.
//
// Protegido con CRON_SECRET: Vercel lo envía solo como "Authorization: Bearer <CRON_SECRET>".
// El panel también puede lanzar las automatizaciones («Revisar ahora»), con la sesión de un administrador.
import { timingSafeEqual } from "node:crypto";
import { rpc, rpcAs, select, isConfigured } from "./_lib/supabase.js";
import { sendJson, origin } from "./_lib/http.js";
import { sendEmail, telegram, writeUrl, notifyTo, notifyLead, remindLead } from "./_lib/avisos.js";
import { whenLabel, isNight } from "../lib/primer-mensaje.js";
import { digestEmail } from "./_lib/emails.js";
import { callerToken } from "./_lib/acceso.js";
import { runDue } from "./_lib/automatizaciones.js";
import { albumDaily } from "./_lib/album.js";

export default async function handler(req, res) {
  if (!isConfigured()) return sendJson(res, 503, { ok: false, error: "no_configurado" });
  const secret = process.env.CRON_SECRET;
  const tarea = new URL(req.url, "http://x").searchParams.get("tarea") || "todo";
  if (!["todo", "resumen", "automatizaciones", "album", "probar-aviso", "recordar"].includes(tarea)) return sendJson(res, 400, { ok: false, error: "tarea" });

  if (tarea === "recordar") {
    const cron = secret && req.headers.authorization === `Bearer ${secret}`;
    if (!cron && !(await remindKeyOk(req.headers["x-recordar"]))) return sendJson(res, 401, { ok: false });
    return sendJson(res, 200, { ok: true, ...(await remindWaiting(req)) });
  }

  // Desde el panel: solo administradores, solo automatizaciones, y una vez por minuto.
  if (!(secret && req.headers.authorization === `Bearer ${secret}`)) {
    const token = await callerToken(req);
    const fromPanel = tarea === "automatizaciones" || tarea === "probar-aviso";
    if (!token || req.method !== "POST" || !fromPanel || (await rpcAs(token, "soy_admin")) !== true) {
      return sendJson(res, 401, { ok: false });
    }
    if (tarea === "probar-aviso") {
      if (!(await rpc("api_hit_rate_limit", { p_key: "panel:probar-aviso", p_max: 3, p_window_seconds: 300 }))) {
        return sendJson(res, 429, { ok: false, error: "demasiadas" });
      }
      return sendJson(res, 200, { ok: true, ...(await testAlert(req)) });
    }
    if (!(await rpc("api_hit_rate_limit", { p_key: "panel:automatizaciones", p_max: 1, p_window_seconds: 60 }))) {
      return sendJson(res, 429, { ok: false, error: "demasiadas" });
    }
    return sendJson(res, 200, { ok: true, automatizaciones: await runDue(origin(req)) });
  }

  // Vercel avisa de que a veces lanza la misma tarea dos veces: solo una por hora.
  if (!(await rpc("api_hit_rate_limit", { p_key: `cron:${tarea}`, p_max: 1, p_window_seconds: 3600 }))) {
    return sendJson(res, 200, { ok: true, repetida: true });
  }
  const out = { ok: true };
  if (tarea === "todo" || tarea === "resumen") out.resumen = await digests(req);
  if (tarea === "todo") out.esperando = await waitingLeads(req);
  if (tarea === "todo" || tarea === "album") out.album = await albumDaily(origin(req));
  if (tarea === "todo" || tarea === "automatizaciones") {
    try { out.automatizaciones = await runDue(origin(req)); }
    catch (e) { console.error("automatizaciones", e.message); out.automatizaciones = { error: e.message }; }
  }
  return sendJson(res, 200, out);
}

// La clave que manda pg_cron (settings «recordar_aviso».token), comparada sin dar pistas por el tiempo.
async function remindKeyOk(got) {
  if (typeof got !== "string" || got.length < 32) return false;
  try {
    const token = (await select("settings?select=value&key=eq.recordar_aviso"))?.[0]?.value?.token;
    if (typeof token !== "string" || token.length < 32) return false;
    const a = Buffer.from(got), b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch (e) {
    console.error("recordar: clave", e.message);
    return false;
  }
}

export const REMIND_AFTER_MS = 15 * 60 * 1000;
const REMIND_LOOKBACK_MS = 3 * 3600 * 1000; // más atrás ya lo cubre el resumen de las 8:00

// Las parejas sin contestar de las últimas 3 horas que ya llevan 15 minutos esperando: un aviso por pareja,
// una sola vez (api_hit_rate_limit con su id hace de marca). De 23 a 9 h no se avisa.
async function remindWaiting(req, now = new Date()) {
  if (isNight(now)) return { noche: true };
  if (!(await rpc("api_hit_rate_limit", { p_key: "cron:recordar", p_max: 1, p_window_seconds: 240 }))) return { repetida: true };
  const list = await rpc("api_leads_waiting", { p_since: new Date(now - REMIND_LOOKBACK_MS).toISOString() });
  const due = (Array.isArray(list) ? list : []).filter((l) => now - new Date(l.created_at) >= REMIND_AFTER_MS);
  const site = origin(req);
  let avisadas = 0;
  for (const lead of due) {
    if (!(await rpc("api_hit_rate_limit", { p_key: `recordar:${lead.id}`, p_max: 1, p_window_seconds: 86400 }))) continue;
    await remindLead({ lead, site, now });
    avisadas++;
  }
  return { esperando: due.length, avisadas };
}

// Un aviso de pareja nueva de mentira, igual que los de verdad (sin móvil ni botón de WhatsApp).
async function testAlert(req) {
  const site = origin(req);
  const r = await notifyLead({
    lead: { lead_id: null, names: "Prueba y Prueba", type: "prueba" },
    payload: { message: "Aviso de prueba desde Panel › Ajustes. Si lo ves en el móvil, los avisos funcionan." },
    panelUrl: `${site}/panel/#/ajustes`, site,
  });
  return { destinos: await notifyTo(), email: r.email, telegram: r.telegram, telegramChat: await findTelegramChat() };
}

// Con TELEGRAM_BOT_TOKEN y sin TELEGRAM_CHAT_ID: el número de chat de quien haya escrito al bot,
// para copiarlo en Vercel. Solo se lee (getUpdates), no se toca nada.
async function findTelegramChat() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { estado: "sin_bot" };
  if (process.env.TELEGRAM_CHAT_ID) return { estado: "configurado" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, { signal: AbortSignal.timeout(4000) });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) return { estado: "bot_no_valido" };
    const chats = new Map();
    for (const u of data.result || []) {
      const c = (u.message || u.my_chat_member || u.edited_message)?.chat;
      if (c?.type === "private") chats.set(c.id, c.first_name || c.username || "");
    }
    if (!chats.size) return { estado: "escribe_al_bot" };
    return { estado: "chat_encontrado", chats: [...chats].map(([id, nombre]) => ({ id: String(id), nombre })) };
  } catch {
    return { estado: "sin_respuesta" };
  }
}

async function digests(req) {
  try { return await sendDigests(req); }
  catch (e) { console.error("resumen", e.message); return { error: e.message }; } // que no impida lo demás del aviso
}

async function sendDigests(req) {
  const due = await rpc("api_digests_due");
  let enviados = 0, simulados = 0, fallidos = 0;
  for (const d of due) {
    const r = await sendEmail({
      to: d.email, template: `resumen_${d.digest}`, weddingId: d.wedding_id,
      ...digestEmail({ couple: d.couple, nuevas: d.nuevas, stats: d.stats, link: `${origin(req)}/pareja/#/respuestas` }),
    });
    // Solo se marca como enviado si ha salido de verdad: si el email aún no está configurado, se
    // mandará cuando lo esté (con todo lo acumulado). Uno a uno: si la función se corta a medias, los
    // que ya han salido no se repiten al día siguiente.
    if (r.status === "enviado") {
      enviados++;
      await rpc("api_digest_sent", { p_ids: [d.couple_user_id] }).catch((e) => console.error("resumen", e.message));
    } else if (r.status === "simulado") simulados++;
    else fallidos++;
  }
  return { pendientes: due.length, enviados, simulados, fallidos };
}

// Las parejas que dejaron su móvil desde ayer a las 19:00 (hora de Madrid, más o menos) y siguen sin su
// primer WhatsApp: un aviso a Luis con un botón por pareja. Sin ninguna, nada.
async function waitingLeads(req) {
  try {
    const since = new Date(Date.now() - 14 * 3600 * 1000).toISOString();
    const list = await rpc("api_leads_waiting", { p_since: since });
    if (!Array.isArray(list) || !list.length) return { parejas: 0 };
    const site = origin(req);
    const title = list.length === 1 ? "Buenos días. Una pareja de anoche espera tu mensaje:" : `Buenos días. ${list.length} parejas de anoche esperan tu mensaje:`;
    const lines = list.map((l) => `${l.names || l.phone}${l.reserva ? " (han reservado)" : ""}${l.wedding_when ? ` (boda ${whenLabel(l.wedding_when)})` : ""}`);
    const tg = await telegram([title, ...lines].join("\n"), {
      buttons: list.slice(0, 8).map((l) => ({ text: `💬 ${l.names || l.phone}`, url: writeUrl(site, l.id) })),
    });
    const to = await notifyTo();
    const mail = to.length ? await sendEmail({
      to, template: "aviso_luis", subject: title.replace(":", ""),
      text: [title, "", ...list.map((l, i) => `${lines[i]}\nEscribir por WhatsApp: ${writeUrl(site, l.id)}`)].join("\n"),
    }) : null;
    return { parejas: list.length, telegram: tg, email: mail?.status || "sin_configurar" };
  } catch (e) {
    console.error("esperando", e.message); // sin la migración del 13/12 todavía: no pasa nada
    return { error: e.message };
  }
}
