// Registro propio de visitas: lo que comparten el escaparate (studio/app/registro.js), el panel
// (panel/js/views/registro.js) y las pruebas. Sin dependencias: funciona en el navegador y en Node.
//
//   · STEPS y stepOf(): los pasos del embudo de «Probar» y qué evento cuenta como cada paso.
//   · sourceOf(): de dónde llega la visita (anuncio de Meta, Google, Instagram, directo…).
//   · deviceOf(): móvil, tableta u ordenador, sistema y navegador, a partir del navegador.
//   · monthMarkdown() y dayMarkdown(): el informe en Markdown para pegárselo a Claude.
// Guía: docs/REGISTRO.md

// Pasos del embudo, en orden. Una visita «llega» al paso más alto que haya tocado.
export const STEPS = [
  { n: 1, id: "llega", label: "Entra en la web" },
  { n: 2, id: "probar", label: "Abre «Probar»" },
  { n: 3, id: "nombres", label: "Pone los nombres" },
  { n: 4, id: "estilo", label: "Tiene su estilo (juego o cuadrícula)" },
  { n: 5, id: "movil_visto", label: "Ve la tarjeta del móvil" },
  { n: 6, id: "movil", label: "Deja el móvil (lead)" },
  { n: 7, id: "me_la_quedo", label: "Pulsa «Me la quedo»" },
  { n: 8, id: "reserva", label: "Reserva" },
];

// Eventos del escaparate (los mismos nombres que en Umami, ver docs/ANUNCIOS.md) -> paso.
const STEP_OF_EVENT = {
  probar_abierto: 2, estilos_abiertos: 2,
  paso_generador: 3, juego_abierto: 3, juego_respuesta: 3,
  juego_resultado: 4, prueba_generada: 4, estilo_elegido: 4, prueba_abierta_compartida: 4, web_vista_libre: 4,
  movil_pedido: 5,
  movil_dejado: 6, lead_prueba: 6,
  me_la_quedo: 7, pagar_ya: 7,
  reserva_desde_web: 8, reserva_enviada: 8,
};

export const stepOf = (eventName) => STEP_OF_EVENT[eventName] || 0;
export const stepLabel = (n) => STEPS.find((s) => s.n === Number(n))?.label || "—";

// ── Origen ────────────────────────────────────────────────

export const SOURCES = {
  meta_ads: "Anuncio de Meta (Instagram/Facebook)",
  google_ads: "Anuncio de Google",
  instagram: "Instagram (sin anuncio)",
  facebook: "Facebook (sin anuncio)",
  tiktok: "TikTok",
  google: "Google (búsqueda)",
  buscador: "Otro buscador",
  whatsapp: "WhatsApp",
  web_boda: "Pie de una web de boda",
  compartida: "Enlace compartido por su pareja",
  email: "Email",
  otra_web: "Otra web",
  directo: "Directo (sin origen)",
};
export const sourceLabel = (id) => SOURCES[id] || id || SOURCES.directo;

const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
};

// touch: { utm_source, utm_medium, utm_campaign, utm_content, fbclid, gclid, referrer, shared }
export function sourceOf(touch = {}) {
  const src = String(touch.utm_source || "").toLowerCase();
  const med = String(touch.utm_medium || "").toLowerCase();
  const ref = hostOf(touch.referrer);
  const paid = /cpc|ppc|paid|ads?$|anuncio|social_paid|paidsocial/.test(med);
  if (touch.gclid || (/google/.test(src) && paid)) return "google_ads";
  if (/^(fb|facebook|ig|instagram|meta|an|msg)$/.test(src) && (paid || touch.utm_content || touch.utm_campaign)) return "meta_ads";
  if (src === "web-boda") return "web_boda";
  if (touch.shared) return "compartida";
  if (/instagram/.test(src) || /instagram\.com$/.test(ref)) return "instagram";
  if (/^(fb|facebook)$/.test(src) || /facebook\.com$|fb\.com$|fb\.me$/.test(ref)) return touch.fbclid && !ref ? "meta_ads" : "facebook";
  if (/tiktok/.test(src) || /tiktok\.com$/.test(ref)) return "tiktok";
  if (/whatsapp/.test(src) || /whatsapp\.(com|net)$|wa\.me$/.test(ref)) return "whatsapp";
  if (/mail|newsletter|resend/.test(src + med)) return "email";
  if (/(^|\.)google\./.test(ref)) return "google";
  if (/bing\.com$|duckduckgo\.com$|yahoo\.|ecosia\.org$|qwant\.com$/.test(ref)) return "buscador";
  // fbclid sin más: casi siempre un anuncio de Meta abierto en su navegador interno.
  if (touch.fbclid) return "meta_ads";
  if (ref) return "otra_web";
  if (src) return "otra_web";
  return "directo";
}

// ── Dispositivo ───────────────────────────────────────────

export function deviceOf(ua = "", width = 0) {
  const s = String(ua);
  const tablet = /iPad|Tablet|Nexus (7|9|10)|SM-T|Kindle|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s));
  const mobile = !tablet && /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(s);
  const device = tablet ? "tableta" : mobile ? "movil" : width && width < 760 ? "movil" : "ordenador";
  const os = /iPhone|iPad|iPod/i.test(s) ? "iOS" : /Android/i.test(s) ? "Android" : /Windows/i.test(s) ? "Windows"
    : /Mac OS X|Macintosh/i.test(s) ? "Mac" : /Linux/i.test(s) ? "Linux" : "Otro";
  // Navegadores internos de las apps (donde se abren los anuncios): importan para ver si algo falla ahí.
  const browser = /Instagram/i.test(s) ? "Instagram (app)" : /FBAN|FBAV|FB_IAB/i.test(s) ? "Facebook (app)"
    : /TikTok|musical_ly|BytedanceWebview/i.test(s) ? "TikTok (app)" : /Edg\//.test(s) ? "Edge"
    : /SamsungBrowser/.test(s) ? "Samsung" : /OPR\/|Opera/.test(s) ? "Opera" : /Firefox|FxiOS/.test(s) ? "Firefox"
    : /CriOS|Chrome/.test(s) ? "Chrome" : /Safari/.test(s) ? "Safari" : "Otro";
  return { device, os, browser };
}

export const DEVICE_LABELS = { movil: "Móvil", tableta: "Tableta", ordenador: "Ordenador" };

export const isBot = (ua = "") => /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|meta-externalagent|whatsapp\/|curl|wget|python|node-fetch|axios/i.test(String(ua));

// ── Markdown ──────────────────────────────────────────────

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export const monthName = (ym) => { const [y, m] = String(ym).split("-").map(Number); return `${MONTHS[m - 1]} de ${y}`; };
export const dayName = (d) => {
  const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  return `${WEEKDAYS[wd]} ${dd} de ${MONTHS[m - 1]} de ${y}`;
};

const n = (v) => Number(v) || 0;
export const pct = (a, b) => (n(b) ? `${Math.round((n(a) / n(b)) * 1000) / 10}%`.replace(".", ",") : "—");
export const secs = (s) => {
  s = Math.round(n(s));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
};
// Una celda de tabla Markdown: sin barras ni saltos de línea que rompan la tabla.
const cell = (v) => String(v ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim() || "—";
const table = (head, rows) => rows.length
  ? [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n")
  : "_Nada todavía._";
const hhmm = (iso) => {
  try { return new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Madrid" }); } catch { return ""; }
};

// Tabla del embudo: cuántas visitas llegan a cada paso y cuántas se pierden respecto al anterior.
function funnelTable(funnel) {
  const by = Object.fromEntries((funnel || []).map((f) => [Number(f.step), n(f.visits)]));
  const first = by[1] || 0;
  return table(["Paso", "Visitas", "% del total", "% del paso anterior", "Se pierden aquí"],
    STEPS.map((s, i) => {
      const v = by[s.n] || 0, prev = i ? by[STEPS[i - 1].n] || 0 : v;
      return [`${s.n}. ${s.label}`, v, pct(v, first), i ? pct(v, prev) : "—", i ? Math.max(prev - v, 0) : "—"];
    }));
}

// El paso donde se pierde más gente (en número, no en porcentaje: con pocas visitas, el % engaña).
function biggestLeak(funnel) {
  const by = Object.fromEntries((funnel || []).map((f) => [Number(f.step), n(f.visits)]));
  let worst = null;
  for (let i = 1; i < STEPS.length; i++) {
    const prev = by[STEPS[i - 1].n] || 0, now = by[STEPS[i].n] || 0;
    const lost = prev - now;
    if (lost > 0 && (!worst || lost > worst.lost)) worst = { from: STEPS[i - 1], to: STEPS[i], lost, prev };
  }
  return worst;
}

const sourceRows = (rows = []) => rows.map((r) => [sourceLabel(r.source), r.visits, r.probar, r.leads, r.reservas, pct(r.leads, r.visits), secs(r.avg_active)]);
const adRows = (rows = []) => rows.map((r) => [r.campaign || "—", r.content || "—", r.visits, r.probar, r.leads, r.reservas, pct(r.leads, r.visits)]);

function common(s) {
  const t = s.totals || {};
  const anon = s.anon || {};
  const anonTotal = n(anon.rechazada) + n(anon.sin_contestar);
  const out = [];
  out.push("## Resumen", "");
  out.push(table(["Dato", "Valor"], [
    ["Visitas con todo el detalle (aceptaron la analítica)", t.visits],
    ["Visitas sin detalle (rechazaron o no contestaron al aviso de cookies)", `${anonTotal} (rechazaron ${n(anon.rechazada)}, no contestaron ${n(anon.sin_contestar)})`],
    ["Visitas en total", n(t.visits) + anonTotal],
    ["Aceptan la analítica", pct(t.visits, n(t.visits) + anonTotal)],
    ["Personas distintas (con detalle)", t.visitors],
    ["Vuelven (2.ª visita o más)", t.returning],
    ["Se van sin hacer nada (1 página, ni un clic)", `${n(t.bounces)} (${pct(t.bounces, t.visits)})`],
    ["Tiempo activo medio por visita", secs(t.avg_active)],
    ["Tiempo activo mediano por visita", secs(t.median_active)],
    ["Páginas por visita", t.pages_per_visit],
    ["Leads (dejan el móvil)", t.leads],
    ["Reservas", t.reservas],
    ["Conversión a lead", pct(t.leads, t.visits)],
    ["Visitas con algún error de la web", t.with_errors],
  ]), "");

  out.push("## Embudo de «Probar» (visitas con detalle)", "", funnelTable(s.funnel), "");
  const leak = biggestLeak(s.funnel);
  if (leak) out.push(`Mayor fuga: entre el paso ${leak.from.n} (${leak.from.label}) y el ${leak.to.n} (${leak.to.label}) se pierden ${leak.lost} de ${leak.prev} visitas (${pct(leak.lost, leak.prev)}).`, "");
  if (anonTotal) {
    out.push("Visitas sin detalle, hasta dónde llegan (solo un número por visita, sin identificar a nadie):", "");
    out.push(funnelTable(s.anon_funnel), "");
  }

  out.push("## De dónde vienen", "", table(["Origen", "Visitas", "Abren «Probar»", "Leads", "Reservas", "Conversión a lead", "Tiempo medio"], sourceRows(s.by_source)), "");
  out.push("### Por anuncio (utm_campaign / utm_content)", "", table(["Campaña", "Anuncio", "Visitas", "Abren «Probar»", "Leads", "Reservas", "Conversión"], adRows(s.by_ad)), "");
  out.push("## Dispositivos y navegadores", "", table(["Dispositivo", "Navegador", "Visitas", "Abren «Probar»", "Leads", "Con errores"],
    (s.by_device || []).map((r) => [DEVICE_LABELS[r.device] || r.device, r.browser, r.visits, r.probar, r.leads, r.errors])), "");

  out.push("## Dónde se quedan (visitas que empezaron «Probar» y no reservaron)", "", table(["Último paso al que llegaron", "Visitas", "Lo último que hicieron (más repetido)"],
    (s.exits || []).map((r) => [`${r.step}. ${stepLabel(r.step)}`, r.visits, r.last_event])), "");
  out.push("## Partes de la página que llegan a ver", "", table(["Sección", "Visitas que la ven", "% de las visitas"],
    (s.sections || []).map((r) => [r.name, r.visits, pct(r.visits, t.visits)])), "");
  out.push("## Lo que más pulsan", "", table(["Elemento", "Dónde", "Clics", "Visitas distintas"],
    (s.top_clicks || []).map((r) => [r.label, r.zone, r.clicks, r.visits])), "");
  out.push("## Clics que no hacen nada o repetidos con rabia", "", table(["Elemento", "Dónde", "Tipo", "Veces", "Visitas"],
    (s.bad_clicks || []).map((r) => [r.label, r.zone, r.kind === "rabia" ? "Rabia (3+ clics seguidos)" : "Clic sin efecto", r.clicks, r.visits])), "");
  out.push("## Eventos del escaparate", "", table(["Evento", "Veces", "Visitas"],
    (s.events || []).map((r) => [r.name, r.times, r.visits])), "");
  out.push("## Errores de la web", "", table(["Error", "Veces", "Visitas", "Navegadores"],
    (s.errors || []).map((r) => [r.name, r.times, r.visits, r.browsers])), "");
  if (s.by_hour?.length) out.push("## Horas (hora de Madrid)", "", table(["Hora", "Visitas", "Leads"], s.by_hour.map((r) => [`${String(r.hour).padStart(2, "0")}:00`, r.visits, r.leads])), "");
  return out;
}

const FOOTER = [
  "---",
  "Notas para leer este informe:",
  "- «Con detalle» = visitas que aceptaron la analítica en el aviso de cookies; de las demás solo hay un recuento anónimo.",
  "- Un lead es una pareja que deja su móvil para ver su web. Una reserva es «Me la quedo» o el formulario de tarifas enviados.",
  "- «Clic sin efecto»: pulsan algo que no es un botón ni un enlace (suelen creer que lo es). «Rabia»: 3 o más clics en el mismo sitio en menos de 1 s.",
  "- Los nombres y datos que escriben las parejas no se guardan en el registro.",
];

// Informe del mes. s = registro_resumen() del mes; days = la lista de días del mes.
export function monthMarkdown({ month, summary: s }) {
  const out = [`# Registro de WeddingWebs · ${monthName(month)}`, "", `Generado el ${new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" })} (hora de Madrid). Web: weddingwebstudio.es/studio/`, ""];
  out.push(...common(s));
  out.push("## Día a día", "", table(["Día", "Visitas", "Sin detalle", "De anuncios", "Abren «Probar»", "Nombres", "Estilo", "Ven móvil", "Leads", "Me la quedo", "Reservas", "Errores"],
    (s.by_day || []).filter((d) => n(d.visits) || n(d.anon)).map((d) => [dayName(d.day), d.visits, d.anon, d.ads, d.probar, d.nombres, d.estilo, d.movil_visto, d.leads, d.me_la_quedo, d.reservas, d.errors])), "");
  out.push(...FOOTER);
  return out.join("\n");
}

// Informe de un día: el resumen y, debajo, cada visita paso a paso.
export function dayMarkdown({ day, summary: s, visits = [] }) {
  const out = [`# Registro de WeddingWebs · ${dayName(day)}`, "", `Generado el ${new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" })} (hora de Madrid).`, ""];
  out.push(...common(s));
  out.push(`## Cada visita (${visits.length})`, "");
  visits.forEach((v, i) => {
    const meta = [
      sourceLabel(v.source),
      v.utm_campaign || v.utm_content ? `anuncio: ${[v.utm_campaign, v.utm_content].filter(Boolean).join(" / ")}` : "",
      `${DEVICE_LABELS[v.device] || v.device || ""} ${v.os || ""} · ${v.browser || ""}`.trim(),
      v.country || "",
      v.visit_number > 1 ? `vuelve (visita n.º ${v.visit_number})` : "primera visita",
    ].filter(Boolean).join(" · ");
    out.push(`### ${i + 1}. ${hhmm(v.started_at)} · ${secs(v.active_seconds)} activos · llega a: ${stepLabel(v.max_step)}${v.reserva ? " · RESERVA" : v.lead ? " · LEAD" : ""}`, "");
    out.push(`${meta}. Entra por ${v.landing_page || "/"}${v.referrer_host ? ` desde ${v.referrer_host}` : ""}.`, "");
    const evs = v.events || [];
    if (!evs.length) { out.push("_Sin acciones registradas._", ""); return; }
    const t0 = Date.parse(v.started_at);
    out.push(...evs.map((e) => `- ${fmtOffset(Date.parse(e.at) - t0)} ${describeEvent(e)}`));
    if (v.events_truncated) out.push(`- … (${v.events_truncated} acciones más sin mostrar)`);
    out.push("");
  });
  out.push(...FOOTER);
  return out.join("\n");
}

const fmtOffset = (ms) => {
  const s = Math.max(0, Math.round(n(ms) / 1000));
  return `+${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Una línea legible por acción: «clic en "Probar con vuestra boda" (tarifas, móvil 52% x 80%)».
export function describeEvent(e) {
  const d = e.data || {};
  const where = [e.layer && e.layer !== "pagina" ? `capa ${e.layer}` : "", d.zona].filter(Boolean).join(", ");
  switch (e.kind) {
    case "pagina": return `abre la página ${e.page || e.name}${d.titulo ? ` («${d.titulo}»)` : ""}`;
    case "clic": {
      const pos = d.x != null ? ` en ${d.x}% × ${d.y}% de la pantalla` : "";
      const tag = d.muerto ? " (no hace nada)" : d.rabia ? " (RABIA: varios clics seguidos)" : "";
      return `clic en «${e.name}»${where ? ` [${where}]` : ""}${pos}${tag}`;
    }
    case "paso": return `PASO ${stepOf(e.name) || ""} · ${e.name}${dataText(d)}`;
    case "evento": return `${e.name}${dataText(d)}`;
    case "seccion": return `ve la sección «${e.name}»`;
    case "capa": return d.accion === "cierra" ? `cierra «${e.name}» (${secs(d.segundos)} dentro)` : `abre «${e.name}»`;
    case "scroll": return `baja hasta el ${d.max}% de la página ${e.page || ""}`.trim();
    case "error": return `ERROR: ${e.name}${d.donde ? ` (${d.donde})` : ""}`;
    case "salida": return `se va o cambia de pestaña${d.ultimo ? ` (lo último: ${d.ultimo})` : ""}${d.scroll != null ? `, había bajado hasta el ${d.scroll}%` : ""}`;
    case "vuelve": return "vuelve a la pestaña";
    case "consentimiento": return `cookies: ${e.name}`;
    default: return `${e.kind} ${e.name || ""}`.trim();
  }
}

const dataText = (d) => {
  const keep = Object.entries(d).filter(([k, v]) => v != null && v !== "" && !["x", "y", "zona"].includes(k));
  return keep.length ? ` (${keep.map(([k, v]) => `${k}: ${v}`).join(", ")})` : "";
};

// ── Su página de seguimiento (/seguimiento/CÓDIGO) ─────────
// Lo que manda el navegador desde su página se guarda aparte del escaparate (área «seguimiento») y sin
// nada que diga de quién es: ni su código (es la llave de su pedido), ni el número del pedido, ni el
// título de la página (lleva sus nombres). Lo usa /api/registro antes de guardar.
const TRACK_PATH = /^\/seguimiento(\/[^?#\s]*)?/;
const TRACK_SECRETS = [/\b[2-9A-HJKMNP-Z]{4}-?[2-9A-HJKMNP-Z]{4}\b/g, /\bP-\d{4}-\d{3,6}\b/g];
const scrub = (s) => TRACK_SECRETS.reduce((t, re) => t.replace(re, "…"), String(s));

export function fromTracking(body = {}) {
  const paths = [body.anon?.page, body.visit?.landing_page, ...(Array.isArray(body.events) ? body.events.map((e) => e?.p) : [])];
  return paths.some((p) => typeof p === "string" && TRACK_PATH.test(p));
}

export function stripTracking(body = {}) {
  const path = (p) => (typeof p === "string" ? p.replace(TRACK_PATH, "/seguimiento") : p);
  if (body.anon) body.anon.page = path(body.anon.page);
  if (body.visit) {
    body.visit.landing_page = path(body.visit.landing_page);
    delete body.visit.referrer_host;
  }
  for (const e of Array.isArray(body.events) ? body.events : []) {
    if (!e || typeof e !== "object") continue;
    e.p = path(e.p);
    if (typeof e.n === "string") e.n = e.k === "pagina" ? path(e.n) : scrub(e.n);
    if (e.d && typeof e.d === "object") {
      delete e.d.titulo;
      for (const [k, v] of Object.entries(e.d)) if (typeof v === "string") e.d[k] = scrub(v);
    }
  }
  return body;
}

// Las partes de su página de seguimiento (los id de seguimiento/seguimiento.js y datos.js), en el
// orden en que salen. Sirven para ver qué ven y qué tocan, y sobre todo qué no.
export const SEG_ZONES = [
  ["couple__head", "Cabecera: su web en pequeño, «Compartir» y «Escribidnos»"],
  ["su-web", "Su web en grande (versiones, otros estilos, móvil u ordenador)"],
  ["me-la-quedo", "«¿Os encanta así?» con «Me la quedo»"],
  ["barra-me-la-quedo", "Barra de abajo con «Me la quedo»"],
  ["preparando", "«Estamos preparando vuestra web»"],
  ["cambios", "«¿Qué queréis cambiar?»"],
  ["tarifa", "Su tarifa (cambiar a Esencial, Completa o Atelier)"],
  ["pago", "Pagar (Bizum o transferencia)"],
  ["es-vuestra", "«¡Es vuestra!»"],
  ["os-falta", "«Os falta» (fotos, programa y fecha sin poner)"],
  ["ejemplo", "Casilla «enseñarla como ejemplo» (10 € menos)"],
  ["datos", "Vuestras fotos y vuestros datos"],
  ["fotos", "Subir sus fotos"],
  ["programa", "El programa del día"],
  ["fecha", "Fecha límite para confirmar"],
  ["recorrido", "Vuestro recorrido (versiones y cambios)"],
  ["invitados", "Invitados y respuestas"],
  ["pedido", "Vuestro pedido"],
  ["dudas", "¿Dudas? (escribirnos)"],
  ["publicada", "«Vuestra web ya está en internet»"],
];
export const segZoneLabel = (id) => SEG_ZONES.find(([z]) => z === id)?.[1] || id;

// Cada parte con cuántas visitas la ven y cuántas pulsan algo en ella (también las que nadie ve).
export function segZones(seg = {}) {
  const by = Object.fromEntries((seg.zones || []).map((z) => [z.zone, z]));
  const known = SEG_ZONES.map(([id, label]) => ({ id, label, seen: n(by[id]?.seen), clicked: n(by[id]?.clicked) }));
  const other = (seg.zones || []).filter((z) => !SEG_ZONES.some(([id]) => id === z.zone))
    .map((z) => ({ id: z.zone, label: z.zone, seen: n(z.seen), clicked: n(z.clicked) }));
  return [...known, ...other];
}

// Informe de su página de seguimiento para pegárselo a Claude: sin nombres (solo el número del pedido).
export function segMarkdown({ seg: g, visits = [] }) {
  if (!g) return "";
  const t = g.totals || {};
  const out = ["## Su página de seguimiento (las parejas que ya tienen pedido)", ""];
  out.push(`- Parejas que la abren: **${n(g.opens?.orders)}** (${n(g.opens?.times)} veces; una cada 30 min como mucho, el equipo no cuenta).`);
  out.push(`- Visitas con detalle (aceptan la analítica): **${n(t.visits)}** de ${n(t.visitors)} personas, ${secs(t.avg_active)} de media dentro (mediana ${secs(t.median_active)}), ${n(t.clicks)} clics${n(t.with_errors) ? `, ${n(t.with_errors)} con errores` : ""}.`, "");
  out.push("### Quién la abre", "", table(["Pedido", "Tarifa", "Estado", "Veces (periodo)", "Veces (total)", "Última", "Dispositivo"],
    (g.couples || []).map((c) => [c.number, c.tier, c.status, c.opens, c.opens_total, c.last_at ? new Date(c.last_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }) : "—", c.devices])), "");
  const never = (g.never || []).filter((x) => x.known);
  out.push("### Pedidos que aún no la han abierto", "", table(["Pedido", "Creado"], never.map((x) => [x.number, new Date(x.created_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })])), "");
  out.push("### Qué partes ven y cuáles tocan", "", table(["Parte", "La ven (visitas)", "Pulsan algo (visitas)"],
    segZones(g).map((z) => [z.label, z.seen, z.clicked])), "");
  out.push("### Lo que más pulsan", "", table(["Elemento", "Parte", "Clics", "Visitas"], (g.top_clicks || []).map((r) => [r.label, segZoneLabel(r.zone), r.clicks, r.visits])), "");
  out.push("### Clics sin efecto o con rabia", "", table(["Elemento", "Parte", "Tipo", "Veces"], (g.bad_clicks || []).map((r) => [r.label, segZoneLabel(r.zone), r.kind, r.clicks])), "");
  out.push("### Lo que hacen", "", table(["Evento", "Veces", "Visitas"], (g.events || []).map((r) => [r.name, r.times, r.visits])), "");
  if ((g.errors || []).length) out.push("### Errores", "", table(["Error", "Veces", "Visitas", "Navegadores"], g.errors.map((r) => [r.name, r.times, r.visits, r.browsers])), "");
  if (visits.length) {
    out.push(`### Cada visita a su página (${visits.length})`, "");
    visits.forEach((v, i) => {
      out.push(`#### ${i + 1}. ${hhmm(v.started_at)} · ${secs(v.active_seconds)} activos · ${DEVICE_LABELS[v.device] || v.device || ""} ${v.browser || ""}`.trim(), "");
      const t0 = Date.parse(v.started_at);
      out.push(...(v.events || []).map((e) => `- ${fmtOffset(Date.parse(e.at) - t0)} ${describeEvent(e)}`), "");
    });
  }
  return out.join("\n");
}
