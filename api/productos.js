// GET /api/productos  ·  tarifas activas (los precios viven en la base de datos, tabla products).
// El escaparate las usa para pintar sus precios; si esto falla, se queda con los de studio.json.
// "pagos": si se puede pagar al momento (Stripe configurado). Si no, el escaparate reserva sin pagar.
//
// GET /api/productos?ref=<código>  ·  el código de un profesional: a quién pertenece (si quiere salir)
// y qué ventaja da a la pareja (descuento o web incluida). Nunca datos de contacto del profesional.
//
// GET /api/panel-config  ·  llega aquí con ?panel=1 (vercel.json). Ver _lib/panel-config.js.
import { rpc, isConfigured } from "./_lib/supabase.js";
import { sendJson, queryOf, clientIp, ipHash } from "./_lib/http.js";
import { stripeConfigured } from "./_lib/stripe.js";
import { validRef } from "./_lib/profesionales.js";
import { panelConfig } from "./_lib/panel-config.js";

export default async function handler(req, res) {
  if (queryOf(req).get("panel") === "1") return panelConfig(req, res);
  if (req.method !== "GET") return sendJson(res, 405, { ok: false }, { Allow: "GET" });
  if (!isConfigured()) return sendJson(res, 503, { ok: false, error: "no_configurado" });
  const ref = queryOf(req).get("ref");
  if (ref != null) return partner(req, res, ref);
  try {
    const products = await rpc("api_products");
    // Precio de lanzamiento: cuántas plazas quedan (si aún no está la migración, no sale).
    const lanzamiento = await rpc("api_launch").catch(() => null);
    return sendJson(res, 200, { ok: true, products, lanzamiento, pagos: stripeConfigured() }, { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" });
  } catch (e) {
    console.error("productos", e.message);
    return sendJson(res, 503, { ok: false });
  }
}

async function partner(req, res, ref) {
  if (!validRef(ref)) return sendJson(res, 404, { ok: false, error: "codigo" });
  try {
    // Un límite, para que no se puedan ir probando códigos.
    if (!(await rpc("api_hit_rate_limit", { p_key: `ref:${ipHash(clientIp(req))}`, p_max: 30, p_window_seconds: 600 }))) {
      return sendJson(res, 429, { ok: false, error: "demasiadas" }, { "Retry-After": "600" });
    }
    const r = await rpc("api_partner_code", { p_code: ref });
    if (!r?.ok) return sendJson(res, 404, { ok: false, error: "codigo" }, { "Cache-Control": "no-store" });
    return sendJson(res, 200, { ok: true, codigo: r.code, nombre: r.name || null, tipo: r.kind, ventaja: r.offer }, { "Cache-Control": "no-store" });
  } catch (e) {
    console.error("código profesional", e.message);
    return sendJson(res, 503, { ok: false });
  }
}
