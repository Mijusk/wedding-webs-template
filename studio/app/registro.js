// Registro propio de cada visita al escaparate, guardado en nuestra base de datos (Supabase) y no
// solo en Umami. Se ve en Panel › Registro, por día y por mes, y se exporta en Markdown.
//
// Qué apunta, con la analítica aceptada en el aviso de cookies:
//   · De dónde llega (utm, fbclid/gclid, web de origen), dispositivo, navegador, país (lo pone el servidor).
//   · Páginas, secciones que llega a ver, capas que abre («Probar», el juego, su web, el móvil…) y cuánto rato.
//   · Cada clic: qué elemento, en qué parte y en qué punto de la pantalla; clics sin efecto y clics con rabia.
//   · Los pasos de «Probar» y el resto de eventos del escaparate (los mismos que van a Umami: analytics.js).
//   · Errores de la web y cuándo se va o cambia de pestaña.
// Nunca lo que escriben (nombres, móvil, email): los textos que coinciden con lo escrito se tapan.
//
// Sin la analítica aceptada no se guarda nada en el navegador ni se identifica la visita: al irse se
// manda un único recuento anónimo (página, origen, tipo de dispositivo, si rechazaron o no contestaron
// y hasta qué paso de «Probar» llegaron), para saber cuánta gente no sale en el detalle.
// Las visitas desde un navegador donde se ha abierto el panel (el equipo) no se registran.
// Guía: docs/REGISTRO.md
import { allowed, consent, onConsentChange } from "./consent.js";
import { stepOf, sourceOf, isBot } from "/lib/registro.js";

const URL_API = "/api/registro";
const VISIT_KEY = "ww-visita";      // sessionStorage: la visita (se corta tras 30 min sin actividad)
const VISITOR_KEY = "ww-visitante"; // localStorage: para saber si vuelven (solo con la analítica aceptada)
const TEAM_KEY = "ww-equipo";       // localStorage: lo pone el panel; estas visitas no cuentan
const IDLE_MS = 30 * 60 * 1000;
const MAX_EVENTS_PAGE = 800;
const LAYERS = ["gate", "keep", "share-pop", "edit-panel", "quiz", "picker", "builder", "loading", "stage"];
const LAYER_NAMES = {
  gate: "tarjeta del móvil", keep: "me la quedo", "share-pop": "compartir", "edit-panel": "sus datos",
  quiz: "juego de estilo", picker: "cuadrícula de estilos", builder: "nombres", loading: "cargando", stage: "su web",
};

const forced = /[?&]registro=forzar\b/.test(location.search);
let landing = null;     // de dónde llega esta página (se mira al cargar, antes de que se limpie la dirección)
let on = false;         // registrando con detalle
let visit = null;       // { id, last, active, n }
let visitor = null;     // { id, n }
let queue = [];
let sent = 0;
let timer = 0;
let metaPending = true; // la primera tanda de cada página lleva los datos de la visita
let maxStep = 1;
let lastAction = "";
let maxScroll = 0;
let anonSent = false;
let lastInput = Date.now();
const clicks = [];
const layerSince = {};

const store = {
  get(s, k) { try { return JSON.parse(s.getItem(k) || "null"); } catch { return null; } },
  set(s, k, v) { try { s.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
  del(s, k) { try { s.removeItem(k); } catch { /* sin almacenamiento */ } },
};
const uuid = () => globalThis.crypto?.randomUUID?.()
  || "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (Math.random() * 16) >> (c / 4)).toString(16));
const team = () => { try { return localStorage.getItem(TEAM_KEY) === "1"; } catch { return false; } };
const disabled = () => !forced && (navigator.webdriver || isBot(navigator.userAgent) || team()
  || !/^https?:$/.test(location.protocol));

// La dirección sin datos personales: sin #boda=… (lleva los nombres) ni la clave de ?prueba=.
function cleanPath() {
  const q = new URLSearchParams(location.search);
  const keep = [];
  for (const [k, v] of q) {
    if (/^utm_|^(probar|ver)$/.test(k)) keep.push(`${k}=${v.slice(0, 80)}`);
    else if (["fbclid", "gclid", "prueba"].includes(k)) keep.push(`${k}=…`);
  }
  const s = keep.join("&");
  return (pathOnly() + (s ? `?${s}` : "")).slice(0, 300);
}

// Su página de seguimiento lleva su código en la dirección (es la llave de su pedido): nunca se guarda.
const AREA = /^\/seguimiento(\/|$)/.test(location.pathname) ? "seguimiento" : "escaparate";
const pathOnly = () => (AREA === "seguimiento" ? "/seguimiento" : location.pathname);

function readLanding() {
  const q = new URLSearchParams(location.search);
  const get = (k) => (q.get(k) || "").slice(0, 200) || undefined;
  let referrer;
  try { if (document.referrer && new URL(document.referrer).origin !== location.origin) referrer = document.referrer; } catch { /* sin referrer */ }
  const touch = {
    utm_source: get("utm_source"), utm_medium: get("utm_medium"), utm_campaign: get("utm_campaign"),
    utm_content: get("utm_content"), utm_term: get("utm_term"),
    fbclid: q.has("fbclid") || undefined, gclid: q.has("gclid") || undefined,
    referrer, shared: /^#boda=/.test(location.hash) || undefined,
  };
  let refHost;
  try { refHost = referrer ? new URL(referrer).hostname.replace(/^www\./, "") : undefined; } catch { /* nada */ }
  return { ...touch, referrer: undefined, referrer_host: refHost, source: sourceOf(touch), page: cleanPath() };
}

// ── Visita ────────────────────────────────────────────────

function startVisit() {
  const saved = store.get(sessionStorage, VISIT_KEY);
  // Una visita nueva si no hay, si lleva 30 min parada o si llega desde otro anuncio u otra web.
  const fromOutside = landing.source !== "directo" && landing.referrer_host !== location.hostname.replace(/^www\./, "");
  // Pasar del escaparate a su página de seguimiento (o al revés) también empieza otra: se cuentan aparte.
  const fresh = saved?.id && Date.now() - saved.last < IDLE_MS && !(fromOutside && landing.source !== saved.source)
    && (saved.area || "escaparate") === AREA;
  visitor = store.get(localStorage, VISITOR_KEY);
  // Como mucho 13 meses: después cuenta como alguien nuevo.
  if (!visitor?.id || !(Date.now() - Date.parse(visitor.first) < 395 * 864e5)) visitor = { id: uuid(), n: 0, first: new Date().toISOString().slice(0, 10) };
  if (fresh) visit = saved;
  else {
    visitor.n += 1;
    visit = { id: uuid(), last: Date.now(), active: 0, n: visitor.n, source: landing.source, area: AREA };
  }
  store.set(localStorage, VISITOR_KEY, visitor);
  saveVisit();
}

const saveVisit = () => { if (visit) { visit.last = Date.now(); store.set(sessionStorage, VISIT_KEY, visit); } };

function meta() {
  const nav = performance.getEntriesByType?.("navigation")?.[0];
  return {
    source: landing.source,
    utm_source: landing.utm_source, utm_medium: landing.utm_medium, utm_campaign: landing.utm_campaign,
    utm_content: landing.utm_content, utm_term: landing.utm_term,
    click_id: landing.fbclid ? "fbclid" : landing.gclid ? "gclid" : undefined,
    referrer_host: landing.referrer_host,
    landing_page: landing.page,
    screen: `${screen.width}x${screen.height}`,
    viewport: `${innerWidth}x${innerHeight}`,
    lang: (navigator.language || "").slice(0, 12),
    visit_number: visit.n,
    first_seen: visitor.first,
    nav_type: nav?.type,
  };
}

// ── Envío ─────────────────────────────────────────────────

function push(kind, name, data, { page = location.pathname } = {}) {
  if (!on || sent + queue.length >= MAX_EVENTS_PAGE) return;
  const d = data && Object.keys(data).length ? data : undefined;
  queue.push({ k: kind, n: name == null ? undefined : String(name).slice(0, 140), p: page, l: layer(), d, t: Date.now() });
  saveVisit();
  if (queue.length >= 40) flush();
  else if (!timer) timer = setTimeout(() => flush(), 4000);
}

function flush(beacon = false) {
  clearTimeout(timer); timer = 0;
  if (!on || (!queue.length && !metaPending)) return;
  const now = Date.now();
  const batch = queue.splice(0, 80);
  sent += batch.length;
  const body = JSON.stringify({
    v: 1, sid: visit.id, vid: visitor.id, active: Math.round(visit.active),
    visit: metaPending ? meta() : undefined,
    events: batch.map(({ t, ...e }) => ({ ...e, ago: now - t })),
  });
  metaPending = false;
  send(body, beacon);
  if (queue.length) timer = setTimeout(() => flush(), 1000);
}

function send(body, beacon) {
  try {
    if (beacon && navigator.sendBeacon?.(URL_API, new Blob([body], { type: "text/plain;charset=UTF-8" }))) return;
    fetch(URL_API, { method: "POST", body, keepalive: body.length < 60000, headers: { "Content-Type": "text/plain;charset=UTF-8" } }).catch(() => {});
  } catch { /* el registro nunca rompe la web */ }
}

// Sin la analítica aceptada: un único número al irse, sin identificar la visita.
function sendAnon() {
  if (anonSent || on || disabled()) return;
  anonSent = true;
  const c = consent();
  send(JSON.stringify({
    v: 1,
    anon: {
      consent: c ? "rechazada" : "sin_contestar", source: landing.source, page: location.pathname.slice(0, 120),
      width: innerWidth, step: maxStep,
    },
  }), true);
}

// ── Qué se apunta ─────────────────────────────────────────

function layer() {
  if (document.querySelector("dialog.cookies-settings[open]")) return "cookies";
  for (const id of LAYERS) {
    const el = document.getElementById(id);
    if (el && !el.hidden) return LAYER_NAMES[id] || id;
  }
  return "pagina";
}

// Lo que han escrito en la página (nombres, móvil, email…), para que nunca aparezca en un texto.
// También lo que la página ya sabe de ellos y enseña (su página de seguimiento: sus nombres, su
// código, su pedido), que la página avisa con hideWords().
let hiddenRe = null;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function hideWords(...words) {
  const list = [...new Set(words.flat().map((w) => String(w ?? "").trim()).filter((v) => v.length >= 2))].sort((a, b) => b.length - a.length);
  // Palabras enteras («Ana» no tapa «mañana»), sin importar mayúsculas.
  hiddenRe = list.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${list.map(escRe).join("|")})(?![\\p{L}\\p{N}])`, "giu") : null;
}
function typed() {
  return [...document.querySelectorAll("input, textarea")]
    .filter((i) => !["checkbox", "radio", "submit", "button", "hidden", "range"].includes(i.type))
    .map((i) => i.value.trim()).filter((v) => v.length >= 2);
}
function redact(text) {
  let t = text;
  for (const v of typed()) t = t.split(v).join("…");
  if (hiddenRe) t = t.replace(hiddenRe, "…");
  return t.replace(/\+?\d[\d\s]{7,}\d/g, "…").replace(/\S+@\S+\.\S+/g, "…");
}

const INTERACTIVE = "a, button, summary, label, input, select, textarea, [role=button], [role=tab], [role=option], [onclick], [data-try], [data-demo], [data-pick], [data-choice], [tabindex]:not([tabindex='-1'])";

function describe(target) {
  const hit = target.closest(INTERACTIVE);
  const el = hit || target;
  let label = "";
  if (el.matches("input, select, textarea")) label = `campo ${el.name || el.id || el.type}`;
  else if (el.closest("[data-registro-oculto]")) label = el.id ? `#${el.id}` : el.tagName.toLowerCase();
  else {
    // En lo que no es un botón, solo su propio texto (no el de todo lo que contiene).
    const own = hit ? el.innerText : [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(" ");
    label = el.getAttribute("aria-label") || el.getAttribute("title") || own || el.getAttribute("alt") || "";
    if (!hit && !label.trim()) {
      const cls = typeof el.className === "string" ? el.className.split(" ")[0] : "";
      label = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : cls ? `.${cls}` : ""} (vacío)`;
    }
    label = redact(label.replace(/\s+/g, " ").trim()).slice(0, 70);
    if (!label) label = el.id ? `#${el.id}` : el.tagName.toLowerCase();
  }
  const dataAttr = [...el.attributes].find((a) => /^data-(try|demo|pick|choice|nav|open|insert|tier|style|share|mood|q|o|keep|view|device|mini|write|paid|back|unpick|panel|pay)/.test(a.name));
  const zone = (el.closest("section[id], [role=dialog][id], dialog, header, footer, nav, form[id]") || el.closest("[id]"));
  return {
    label,
    interactive: Boolean(hit),
    zona: zone ? (zone.id || zone.className?.toString().split(" ")[0] || zone.tagName.toLowerCase()).slice(0, 40) : undefined,
    el: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${dataAttr ? `[${dataAttr.name}=${String(dataAttr.value).slice(0, 30)}]` : ""}`,
  };
}

function onClick(e) {
  lastInput = Date.now();
  if (!(e.target instanceof Element)) return;
  const d = describe(e.target);
  const x = Math.round((e.clientX / innerWidth) * 100), y = Math.round((e.clientY / innerHeight) * 100);
  const page = document.documentElement.scrollHeight || 1;
  // Rabia: 3 o más clics en menos de 1 s y a menos de 40 px.
  const now = Date.now();
  clicks.push({ t: now, x: e.clientX, y: e.clientY });
  while (clicks.length && now - clicks[0].t > 1000) clicks.shift();
  const rage = clicks.length >= 3 && clicks.every((c) => Math.hypot(c.x - e.clientX, c.y - e.clientY) < 40);
  if (rage) clicks.length = 0;
  lastAction = `clic en «${d.label}»`;
  push("clic", d.label, {
    zona: d.zona, el: d.el, x, y,
    py: Math.round(((scrollY + e.clientY) / page) * 100),
    muerto: d.interactive ? undefined : 1,
    rabia: rage ? 1 : undefined,
  });
}

function onScroll() {
  lastInput = Date.now();
  const h = document.documentElement.scrollHeight - innerHeight;
  const p = h > 0 ? Math.round((scrollY / h) * 100) : 100;
  if (p > maxScroll) maxScroll = Math.min(100, p);
}

// Cada sección se apunta una vez por página, la primera vez que se ve.
const seenSections = new Set();
let sectionIO = null;
function watchSections(selector = "main section[id], body > section[id], footer[id]") {
  if (typeof IntersectionObserver !== "function") return;
  sectionIO ||= new IntersectionObserver((entries) => {
    for (const en of entries) {
      const id = en.target.id;
      if (!on || !en.isIntersecting || seenSections.has(id)) continue;
      seenSections.add(id);
      push("seccion", id);
    }
  }, { threshold: 0.35 });
  // Volver a observarlas hace que el navegador diga otra vez cuáles están a la vista (las de antes de aceptar).
  document.querySelectorAll(selector).forEach((s) => { if (seenSections.has(s.id)) return; sectionIO.unobserve(s); sectionIO.observe(s); });
}

// Las páginas que se pintan después de cargar (su página de seguimiento) avisan al pintar.
export function scanSections(selector) {
  if (started && !disabled()) watchSections(selector);
}

function watchLayers() {
  const ids = LAYERS.filter((id) => document.getElementById(id));
  if (!ids.length) return;
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      const id = m.target.id;
      const open = !m.target.hidden;
      if (open && !layerSince[id]) { layerSince[id] = Date.now(); push("capa", LAYER_NAMES[id] || id, { accion: "abre" }); }
      else if (!open && layerSince[id]) {
        push("capa", LAYER_NAMES[id] || id, { accion: "cierra", segundos: Math.round((Date.now() - layerSince[id]) / 1000) });
        delete layerSince[id];
      }
    }
  });
  ids.forEach((id) => mo.observe(document.getElementById(id), { attributes: true, attributeFilter: ["hidden"] }));
}

let errors = 0;
function logError(name, where) {
  if (++errors > 25) return;
  lastAction = `error: ${name}`;
  push("error", redact(String(name || "error")).slice(0, 200), where ? { donde: String(where).slice(0, 120) } : undefined);
}

function watchErrors() {
  addEventListener("error", (e) => {
    const t = e.target;
    if (t && t !== window && t.tagName) {
      // Una foto, un script o una hoja de estilos que no carga.
      const src = (t.currentSrc || t.src || t.href || "").split("?")[0].split("/").slice(-2).join("/");
      return logError(`no carga ${t.tagName.toLowerCase()} ${src}`);
    }
    logError(e.message, e.filename ? `${e.filename.split("/").pop()}:${e.lineno}` : "");
  }, true);
  addEventListener("unhandledrejection", (e) => logError(`promesa: ${e.reason?.message || e.reason}`));
  // Los fallos que la web ya captura (console.error("[WeddingWebs] …", e)) también cuentan.
  const orig = console.error.bind(console);
  console.error = (...args) => {
    try { logError(args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : "")).filter(Boolean).join(" ")); } catch { /* nada */ }
    orig(...args);
  };
}

function watchVisibility() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (on) {
        push("salida", null, { ultimo: lastAction || undefined, scroll: maxScroll });
        flush(true);
      } else sendAnon();
    } else if (on) push("vuelve");
  });
  addEventListener("pagehide", () => { if (on) flush(true); else sendAnon(); });
}

// Tiempo activo: con la pestaña a la vista y algún movimiento en el último minuto.
function tickActive() {
  setInterval(() => {
    if (!on || document.visibilityState !== "visible" || Date.now() - lastInput > 60000) return;
    visit.active += 5;
    saveVisit();
  }, 5000);
  ["pointerdown", "keydown", "touchstart", "wheel", "mousemove"].forEach((ev) => addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true }));
}

function begin(late = false) {
  if (on || disabled()) return;
  on = true;
  startVisit();
  metaPending = true;
  push("pagina", cleanPath(), {
    titulo: AREA === "seguimiento" ? undefined : document.title.slice(0, 80), // el de su página lleva sus nombres
    tarde: late ? 1 : undefined,
  }, { page: location.pathname });
  // Cuánto tarda en cargar (importa en el navegador de Instagram y Facebook, donde se abren los anuncios).
  const loaded = () => { const n = performance.getEntriesByType?.("navigation")?.[0]; if (n?.loadEventEnd) push("evento", "carga", { ms: Math.round(n.loadEventEnd) }); };
  if (!late) { if (document.readyState === "complete") setTimeout(loaded, 0); else addEventListener("load", () => setTimeout(loaded, 0), { once: true }); }
  if (maxStep > 1) push("paso", "hasta_ahora", { paso: maxStep });
  flush();
}

function stop() {
  on = false;
  queue = [];
  clearTimeout(timer);
  store.del(sessionStorage, VISIT_KEY);
  store.del(localStorage, VISITOR_KEY);
  visit = null;
}

// ── Para el resto del escaparate ──────────────────────────

// Cada evento de analytics.track() pasa por aquí (también sin Umami): los pasos de «Probar» y el resto.
export function logEvent(name, data) {
  const step = stepOf(name);
  if (step > maxStep) maxStep = step;
  if (!on) return;
  const clean = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v == null || v === "") continue;
    if (typeof v === "number" || typeof v === "boolean") clean[k] = v;
    else clean[k] = redact(String(v)).slice(0, 80);
  }
  lastAction = name;
  push(step ? "paso" : "evento", name, clean);
}

let started = false;
export function initRegistro() {
  if (started) return;
  started = true;
  landing = readLanding();
  if (disabled()) return;
  watchVisibility();
  addEventListener("click", onClick, true);
  addEventListener("scroll", onScroll, { passive: true });
  tickActive();
  watchErrors();
  onConsentChange((c, before) => {
    if (c.analitica) {
      const wasOn = on;
      begin(true);
      if (!wasOn || !before) push("consentimiento", `analítica sí, publicidad ${c.publicidad ? "sí" : "no"}`);
    } else if (on) stop();
  });
  if (allowed("analitica")) begin();
  // Secciones y capas, cuando el HTML ya está.
  const ready = () => { watchSections(); watchLayers(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true }); else ready();
}

