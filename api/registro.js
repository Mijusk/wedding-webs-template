// POST /api/registro  ·  lo manda el escaparate (studio/app/registro.js): tandas de lo que pasa en cada
// visita (con la analítica aceptada) o un recuento anónimo (sin ella). Lo guarda api_registro en
// Supabase y se ve en Panel › Registro. Guía: docs/REGISTRO.md
//
// Responde siempre rápido y sin detalles: el navegador no espera la respuesta (sendBeacon).
// Lo que añade el servidor: país (cabecera de Vercel), dispositivo y navegador (user-agent), si es
// un bot y si viene de una vista previa (VERCEL_ENV distinto de production: no se mezcla con lo real).
import { rpc, isConfigured } from "./_lib/supabase.js";
import { sendJson, readJson, clientIp, ipHash, HttpError } from "./_lib/http.js";
import { deviceOf, isBot, fromTracking, stripTracking } from "../lib/registro.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { ok: false }, { Allow: "POST" });
  if (!isConfigured()) return sendJson(res, 202, { ok: false, error: "no_configurado" });

  // Solo desde nuestras propias páginas.
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
  const from = String(req.headers.origin || req.headers.referer || "");
  try { if (from && new URL(from).host !== host) return sendJson(res, 403, { ok: false }); } catch { return sendJson(res, 403, { ok: false }); }

  let body;
  try {
    body = await readJson(req, 64 * 1024);
  } catch (e) {
    return sendJson(res, e instanceof HttpError ? e.status : 400, { ok: false });
  }
  if (body.v !== 1 || (!body.anon && !body.sid)) return sendJson(res, 400, { ok: false });

  // Su página de seguimiento: se guarda aparte del escaparate y sin su código (es la llave de su
  // pedido) ni el título (lleva sus nombres). Sin la analítica aceptada no se cuenta aquí: sus
  // aperturas ya las apunta /api/pedido en su pedido.
  const area = fromTracking(body) ? "seguimiento" : "escaparate";
  if (area === "seguimiento") {
    if (body.anon) return sendJson(res, 202, { ok: true });
    stripTracking(body);
  }

  const ua = String(req.headers["user-agent"] || "");
  const width = Number(body.anon?.width) || Number(String(body.visit?.viewport || "").split("x")[0]) || 0;
  const meta = {
    ...deviceOf(ua, width),
    country: String(req.headers["x-vercel-ip-country"] || "").slice(0, 4) || undefined,
    bot: isBot(ua) || !ua,
    preview: process.env.VERCEL_ENV !== "production",
    area,
  };

  try {
    if (!(await rpc("api_hit_rate_limit", { p_key: `registro:${ipHash(clientIp(req))}`, p_max: 300, p_window_seconds: 600 }))) {
      return sendJson(res, 429, { ok: false }, { "Retry-After": "600" });
    }
    const r = await rpc("api_registro", { p: body, p_meta: meta });
    return sendJson(res, 200, { ok: Boolean(r?.ok) });
  } catch (e) {
    console.error("registro", e.status, e.message);
    return sendJson(res, 503, { ok: false });
  }
}
