// GET /api/panel-config  ·  (vercel.json lo lleva a api/productos.js?panel=1: el plan Hobby solo deja 12 funciones,
// contando middleware.js.) Lo que el panel necesita para hablar con Supabase desde el navegador:
// la URL del proyecto y la clave PUBLICABLE (pensada para estar en el navegador; los datos los
// protege la seguridad por filas). La clave secreta nunca sale de aquí.
import { config } from "./supabase.js";
import { sendJson, origin } from "./http.js";
import { cleanDomain } from "../../lib/direccion.js";

export function panelConfig(req, res) {
  const { url, anonKey } = config();
  if (!url || !anonKey) return sendJson(res, 503, { ok: false, error: "no_configurado" });
  // Qué está conectado (sin dar ninguna clave): para avisar en el panel de lo que aún es simulado.
  const emails = Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
  const pagos = Boolean(process.env.STRIPE_SECRET_KEY);
  // Dominio de las webs de boda (maria-y-pablo.<dominio>), si está activado. Ver docs/DOMINIOS.md.
  const weddingDomain = cleanDomain(process.env.WEDDING_DOMAIN);
  return sendJson(res, 200, { ok: true, supabaseUrl: url, supabaseKey: anonKey, siteUrl: origin(req), emails, pagos, weddingDomain },
    { "Cache-Control": "public, max-age=60" });
}
