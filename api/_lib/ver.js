// GET /v/<código>  ·  el enlace de «su web» que Luis manda en el primer contacto (vercel.json lo
// reescribe a /api/boda?ver=<código>: va dentro de api/boda.js porque el plan gratis de Vercel
// tiene un máximo de 12 funciones).
//   · Corto (10 letras y números): el panel sube su tarjeta como tarjetas/<código>.<datos>.jpg y
//     aquí se busca por el código; <datos> es lo mismo que el #boda= del escaparate (nombres,
//     fecha, lugar y estilo, en base64url). Sin tablas nuevas.
//   · Largo (los primeros enlaces): /v/<datos>, con la tarjeta en «i» si la había.
//
// WhatsApp no ejecuta JavaScript: para que la vista previa salga con sus nombres, el título y la
// imagen tienen que ir escritos en el HTML. La persona que lo abre va directa a su web en el escaparate.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sendHtml, origin, esc } from "./http.js";
import { isConfigured, publicObjectUrl, listObjects } from "./supabase.js";
import { ROOT } from "./render.js";

const BUCKET = "wedding-assets";

let styleNames = null;
async function styleName(id) {
  if (!styleNames) {
    try {
      const studio = JSON.parse(await readFile(join(ROOT, "studio/studio.json"), "utf8"));
      styleNames = Object.fromEntries((studio.styles || []).map((s) => [s.id, s.name]));
    } catch { styleNames = {}; }
  }
  return styleNames[id] || "";
}

// Los datos del enlace, o null si no valen (mismas reglas que weddingFromHash del escaparate).
export function readData(d) {
  if (!/^[\w-]{10,1200}$/.test(d || "")) return null;
  try {
    const j = JSON.parse(Buffer.from(d, "base64url").toString("utf8"));
    const str = (v, n = 80) => String(v ?? "").trim().slice(0, n);
    const couple = Array.isArray(j.c) ? j.c.slice(0, 2).map((x) => str(x, 24)) : [];
    if (couple.length !== 2 || !couple[0] || !couple[1]) return null;
    return {
      couple,
      date: /^\d{4}-\d{2}-\d{2}$/.test(j.d) ? j.d : "",
      city: str(j.ci) || str(j.v),
      style: str(j.s, 40),
      card: /^[a-z0-9-]{8,60}$/.test(j.i || "") ? `tarjetas/${j.i}.jpg` : null,
    };
  } catch { return null; }
}

const fmtDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const SHORT = /^[A-Za-z0-9]{10}$/;

// El enlace corto: busca tarjetas/<código>.<datos>.jpg. Devuelve { d, card } o null.
export async function findShort(code) {
  if (!SHORT.test(code || "") || !isConfigured()) return null;
  try {
    const list = await listObjects(BUCKET, "tarjetas", `${code}.`);
    const name = (Array.isArray(list) ? list : []).map((o) => o?.name || "").find((n) => n.startsWith(`${code}.`) && n.endsWith(".jpg"));
    if (!name) return null;
    return { d: name.slice(code.length + 1, -4), card: `tarjetas/${name}` };
  } catch { return null; }
}

export async function serveTrialLink(req, res, raw) {
  const code = String(raw || "").replace(/\/+$/, "");
  let d = code, data = SHORT.test(code) ? null : readData(code);
  if (!data) {
    const short = await findShort(code);
    if (short) { d = short.d; data = readData(d); if (data) data.card = short.card; }
  }
  const site = origin(req);
  const target = data ? `/studio/#boda=${d}` : "/studio/";
  if (!data) return redirect(res, target);

  const [a, b] = data.couple;
  const style = await styleName(data.style);
  const title = `${a} & ${b} · vuestra web de boda`;
  const description = [data.date ? fmtDate(data.date) : "", data.city, style ? `Estilo ${style}` : ""].filter(Boolean).join(" · ")
    || "Vuestra web de boda, para mirarla con calma y enseñársela a quien queráis.";
  const image = data.card && isConfigured() ? publicObjectUrl(BUCKET, data.card) : `${site}/studio/compartir.jpg`;

  sendHtml(res, 200, `<!doctype html>
<html lang="es"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="es_ES">
<meta property="og:site_name" content="WeddingWebs">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(`${site}/v/${code}`)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(`${a} & ${b}`)}">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
<link rel="icon" href="/studio/favicon.png">
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;font:17px/1.5 system-ui,sans-serif;background:#f6f3ef;color:#1f1a24}a{color:#7a2a4a}</style>
</head><body>
<p>Abriendo vuestra web… <a href="${esc(target)}">Abrirla</a></p>
<script>location.replace(${JSON.stringify(target)});</script>
</body></html>`, { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "public, max-age=0, s-maxage=86400" });
}

function redirect(res, url) {
  res.statusCode = 302;
  res.setHeader("Location", url);
  res.end();
}
