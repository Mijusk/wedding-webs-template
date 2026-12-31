// GET /v/<datos>           -> «su web» para el primer contacto: tarjeta de WhatsApp con sus nombres (_lib/ver.js)
// GET /b/<slug>            -> la web publicada de esa boda (vercel.json la reescribe a /api/boda?slug=<slug>)
// GET /b/<slug>?idioma=de -> la misma web en otro idioma (en el subdominio: <slug>.weddingwebstudio.es/de)
// GET /b/<slug>?vista=<k>  -> vista previa del borrador (la clave está en el panel: "Enlace de vista previa")
// GET /b/<slug>?i=<k>      -> enlace personal de un grupo de invitados (RSVP ampliado): saluda y sabe sus plazas
// GET /b/<slug>?propuesta=<n>&c=<código> -> una propuesta tal como se mandó a la pareja (página de seguimiento)
//
// Una sola ruta sirve todas las bodas con cualquiera de las 27 plantillas. La plantilla no cambia:
// solo recibe su config desde aquí en vez de desde config.json.
import { rpc, isConfigured } from "./_lib/supabase.js";
import { sendHtml, queryOf, origin, clientIp, ipHash, weddingLink } from "./_lib/http.js";
import { renderWedding, renderNotFound } from "./_lib/render.js";
import { serveTrialLink } from "./_lib/ver.js";
import { deviceOf } from "../lib/registro.js";
import { countsAsOpen, networkOf } from "../lib/muestra.js";

const NO_INDEX = { "X-Robots-Tag": "noindex, nofollow" };

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    return res.end();
  }
  const q = queryOf(req);
  // /v/<datos>: el enlace de «su web» del primer contacto (api/_lib/ver.js).
  if (q.get("ver")) return serveTrialLink(req, res, q.get("ver"));
  const slug = String(q.get("slug") || "").toLowerCase().replace(/\/+$/, "");
  const vista = q.get("vista");
  const invite = /^[A-Za-z0-9_-]{24,80}$/.test(q.get("i") || "") ? q.get("i") : null;
  const idioma = /^[a-z]{2}$/.test(q.get("idioma") || "") ? q.get("idioma") : null; // /de, /en… (config.idiomas)
  const host = q.get("host"); // dominio propio de la pareja (plan alto), si se configura

  if (!host && !/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(slug)) return notFound(res);
  if (!isConfigured()) return notFound(res, 503);

  const proposal = /^\d{1,3}$/.test(q.get("propuesta") || "") && q.get("c") ? Number(q.get("propuesta")) : null;

  let data;
  try {
    // Las propuestas se abren con el código del pedido: mismo límite de intentos que el seguimiento.
    if (proposal && !(await rpc("api_hit_rate_limit", { p_key: `seguimiento:${ipHash(clientIp(req))}`, p_max: 120, p_window_seconds: 600 }))) {
      return notFound(res, 429);
    }
    data = proposal
      ? await rpc("api_public_proposal", { p_code: q.get("c"), p_number: proposal })
      : await rpc("api_public_wedding", { p_slug: slug, p_preview_token: vista || null, p_host: host || null, p_invite: invite });
    if (proposal && data && data.slug !== slug) data = null;
  } catch (e) {
    console.error("api_public_wedding", e.status, e.message);
    return sendHtml(res, 503, await renderNotFound({
      title: "Ahora mismo no podemos abrir esta web",
      text: "Vuelve a intentarlo en unos minutos.",
    }), { ...NO_INDEX, "Cache-Control": "no-store", "Retry-After": "60" });
  }
  if (!data) return notFound(res);
  if (data.status === "retirada") {
    return sendHtml(res, 410, await renderNotFound({
      title: "Esta web de boda ya no está publicada",
      text: "Las webs se retiran un tiempo después de la boda. Si necesitas algo, escribe a los novios.",
    }), { ...NO_INDEX, "Cache-Control": "public, max-age=0, s-maxage=3600" });
  }

  const base = origin(req);
  const lang = idioma && data.config?.idiomas?.[idioma] ? idioma : null;
  const pageUrl = weddingLink(base, data.slug) + (lang ? `/${lang}` : "");
  let html;
  try {
    html = await renderWedding(data, { origin: base, pageUrl, lang });
  } catch (e) {
    console.error("renderWedding", data.slug, e.message);
    return notFound(res, 500);
  }
  // Han abierto su muestra: se apunta en su boda y se ve en el panel (lib/muestra.js). Si falla, la web sale igual.
  if (vista && data.draft && process.env.VERCEL_ENV === "production" && countsAsOpen(req)) {
    const ua = String(req.headers["user-agent"]);
    const { device, os, browser } = deviceOf(ua);
    await rpc("api_preview_open", { p_wedding: data.id, p_visitor: ipHash(`${networkOf(clientIp(req))}|${ua}`), p_device: device, p_os: os, p_browser: browser })
      .catch((e) => console.warn("muestra", e.message));
  }
  sendHtml(res, 200, html, {
    ...NO_INDEX,
    // Publicada: se sirve desde la caché de Vercel y se refresca en segundo plano (un cambio
    // publicado tarda como mucho un minuto en verse). Vista previa: nunca se cachea.
    // El enlace personal lleva datos del grupo: nunca a la caché compartida.
    "Cache-Control": data.draft || invite ? "private, no-store" : "public, max-age=0, s-maxage=60, stale-while-revalidate=86400",
  });
}

async function notFound(res, status = 404) {
  return sendHtml(res, status, await renderNotFound(), {
    ...NO_INDEX,
    "Cache-Control": status === 404 ? "public, max-age=0, s-maxage=60" : "no-store",
  });
}
