// Cosas a medida de UNA boda, sin tocar la plantilla que usan todas.
// Todas las plantillas cargan este archivo; si el config de la boda no trae nada a medida, no hace nada.
//
// A) Bloques a medida: título, texto y una lista con enlaces (hoteles, autobuses, dónde aparcar...).
//    Se pintan con las letras y colores de la plantilla (los copia de lo que ya hay en la página).
//    "extras": [{
//      "id": "hoteles",                 // nombre corto, sin espacios
//      "after": "schedule",             // detrás de qué sección va (o "before": "gifts"). Sin nada: antes del cierre
//      "eyebrow": "Dónde dormir", "title": "Hoteles cerca", "text": "Si venís de fuera...",
//      "items": [{ "title": "Hotel X", "text": "A 5 min", "url": "https://...", "link": "Ver el hotel",
//                  "email": "reservas@...", "phone": "+34 ..." }]
//    }]
// B) Código propio de esa boda (solo lo escribimos nosotros desde el Panel; la pareja no edita el config):
//    - un bloque con "html" en vez de title/items: se pone ese HTML tal cual, en el mismo sitio.
//    - "customCss": "..." en la raíz del config: estilos solo para esta web.

const STYLE_ID = "ww-a-medida-css";
const BASE_CSS = `
.ww-extra { padding-block: clamp(64px, 11vh, 128px); }
:where(.ww-extra__in) { width: min(100% - 40px, 1100px); margin-inline: auto; }
.ww-extra__head { display: grid; gap: 16px; margin-bottom: clamp(28px, 5vh, 48px); }
.ww-extra__eyebrow { margin: 0; font-size: 12px; letter-spacing: .2em; text-transform: uppercase; opacity: .75; }
.ww-extra__title { margin: 0; font-size: clamp(32px, 4vw, 52px); line-height: 1.08; font-weight: 400; }
.ww-extra__text { margin: 0; max-width: 52ch; opacity: .8; }
.ww-extra__list { list-style: none; margin: 0; padding: 0; border-bottom: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
.ww-extra__item { display: grid; gap: 6px; padding-block: 26px; border-top: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
.ww-extra__name { margin: 0; font-size: clamp(22px, 2.3vw, 30px); line-height: 1.2; }
.ww-extra__note { margin: 0; opacity: .75; }
.ww-extra__links { display: flex; flex-wrap: wrap; gap: 6px 22px; margin: 6px 0 0; overflow-wrap: anywhere; }
.ww-extra__links a { color: var(--ww-link, inherit); text-underline-offset: 4px; }
@media (min-width: 900px) {
  .ww-extra__in--split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr); gap: clamp(32px, 6vw, 96px); align-items: start; }
  .ww-extra__in--split .ww-extra__head { position: sticky; top: 18vh; margin-bottom: 0; }
}
`;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeUrl = (u) => (/^(https?:|tel:|mailto:)/i.test(String(u || "").trim()) ? String(u).trim() : "");
const slugId = (s, i) => String(s || `bloque-${i + 1}`).toLowerCase().replace(/[^a-z0-9-]+/g, "-");

let current = null;

function blockHtml(x, i) {
  const id = slugId(x.id, i);
  const open = `<section class="section ww-extra ww-extra--${id}" id="extra-${id}" data-ww-extra="${id}">`;
  if (typeof x.html === "string") return `${open}${x.html}</section>`;
  const items = (x.items || []).filter((it) => it && (it.title || it.text));
  const head = `<header class="ww-extra__head">
      ${x.eyebrow ? `<p class="ww-extra__eyebrow eyebrow">${esc(x.eyebrow)}</p>` : ""}
      ${x.title ? `<h2 class="ww-extra__title">${esc(x.title)}</h2>` : ""}
      ${x.text ? `<p class="ww-extra__text">${esc(x.text)}</p>` : ""}
    </header>`;
  const list = items.length ? `<ul class="ww-extra__list">${items.map((it) => {
    const links = [
      safeUrl(it.url) ? `<a href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener">${esc(it.link || x.link || "Ver web")} →</a>` : "",
      it.email ? `<a href="mailto:${esc(it.email)}">${esc(it.email)}</a>` : "",
      it.phone ? `<a href="tel:${esc(String(it.phone).replace(/[^\d+]/g, ""))}">${esc(it.phone)}</a>` : "",
    ].filter(Boolean).join("");
    return `<li class="ww-extra__item">
        ${it.title ? `<p class="ww-extra__name">${esc(it.title)}</p>` : ""}
        ${it.text ? `<p class="ww-extra__note">${esc(it.text)}</p>` : ""}
        ${links ? `<p class="ww-extra__links">${links}</p>` : ""}
      </li>`;
  }).join("")}</ul>` : "";
  return `${open}<div class="wrap ww-extra__in${list ? " ww-extra__in--split" : ""}">${head}${list}</div></section>`;
}

// Busca la sección de la plantilla con ese nombre (los mismos de config.sections).
function findSection(root, name) {
  if (!name) return null;
  const n = CSS.escape(name);
  return root.querySelector(`section.${n}, #${n}, [data-section="${n}"]`)?.closest("#app > *") || null;
}

function place(root, el, x) {
  const after = findSection(root, x.after);
  if (after) return after.after(el);
  const before = findSection(root, x.before) || findSection(root, "closing") || root.querySelector(":scope > footer");
  if (before) return before.before(el);
  root.append(el);
}

const rgb = (c) => (String(c).match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
const lum = (c) => {
  const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const clear = (c) => !c || /rgba\(0, 0, 0, 0\)|transparent/.test(c);
// Fondo real detrás del bloque (sube por los padres hasta encontrar uno con color).
function backgroundOf(el) {
  for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!clear(c)) return c; }
  return "rgb(255, 255, 255)";
}

// Copia el aspecto de la plantilla: letra de los títulos, de las etiquetas, color de los enlaces.
function adopt(el) {
  const page = document.getElementById("app") || document.body;
  const pick = (sel) => [...page.querySelectorAll(sel)].find((n) => !n.closest(".ww-extra") && n.offsetParent !== null);
  const set = (target, src, props) => {
    if (!target || !src) return;
    const cs = getComputedStyle(src);
    props.forEach((p) => { target.style[p] = cs[p]; });
  };
  // Fondo y color del vecino de arriba si lo tiene propio (plantillas con secciones de colores).
  const prev = el.previousElementSibling;
  if (prev && !prev.matches(".ww-extra")) {
    const cs = getComputedStyle(prev);
    if (cs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor)) {
      el.style.backgroundColor = cs.backgroundColor;
      el.style.color = cs.color;
    }
    if (prev.dataset.tone) el.dataset.tone = prev.dataset.tone;
  }
  const h2 = pick("section h2");
  el.querySelectorAll(".ww-extra__title").forEach((t) => set(t, h2, ["fontFamily", "fontStyle", "fontWeight", "letterSpacing", "textTransform"]));
  el.querySelectorAll(".ww-extra__name").forEach((t) => set(t, h2, ["fontFamily", "fontStyle", "fontWeight"]));
  const eyebrow = pick(".eyebrow, .label, .kicker");
  el.querySelectorAll(".ww-extra__eyebrow").forEach((t) => {
    set(t, eyebrow, ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "textTransform"]);
    const c = eyebrow && getComputedStyle(eyebrow).color;
    if (c && contrast(c, backgroundOf(el)) >= 3) t.style.color = c;
  });
  // Letra y color de los enlaces de texto de la plantilla (no los botones con fondo: en otro sitio no se leerían).
  const link = [...page.querySelectorAll("section a.link, section a")].find((n) => !n.closest(".ww-extra") && n.offsetParent !== null
    && /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(n).backgroundColor));
  if (link) {
    const cs = getComputedStyle(link);
    if (contrast(cs.color, backgroundOf(el)) >= 3) el.style.setProperty("--ww-link", cs.color);
    el.querySelectorAll(".ww-extra__links a").forEach((a) => {
      ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "textTransform"].forEach((p) => { a.style[p] = cs[p]; });
    });
  }
}

function apply() {
  const config = current;
  if (!config) return;
  let style = document.getElementById(STYLE_ID);
  const extras = Array.isArray(config.extras) ? config.extras.filter((x) => x && x.hidden !== true) : [];
  const css = typeof config.customCss === "string" ? config.customCss : "";
  if (!extras.length && !css) { style?.remove(); return; }
  if (!style) {
    style = Object.assign(document.createElement("style"), { id: STYLE_ID });
    document.head.append(style);
  }
  const text = BASE_CSS + "\n" + css.replace(/<\/style/gi, "");
  if (style.textContent !== text) style.textContent = text;

  const root = document.getElementById("app") || document.querySelector("main") || document.body;
  if (!root.children.length) return; // la plantilla aún no ha pintado
  root.querySelectorAll(":scope > .ww-extra").forEach((n) => n.remove());
  extras.forEach((x, i) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = blockHtml(x, i).trim();
    const el = tpl.content.firstElementChild;
    place(root, el, x);
    adopt(el);
  });
}

// La plantilla puede volver a pintarse (vista previa): si borra los bloques, se vuelven a poner.
let pending = false;
function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; const r = document.getElementById("app"); if (current && r && r.children.length && !r.querySelector(":scope > .ww-extra") && hasExtras()) apply(); });
}
const hasExtras = () => Array.isArray(current?.extras) && current.extras.some((x) => x && x.hidden !== true);

function start(config) {
  current = config;
  apply();
  const root = document.getElementById("app");
  if (root) new MutationObserver(schedule).observe(root, { childList: true });
}

async function boot() {
  const inline = document.getElementById("wedding-config");
  if (inline) {
    try { start(JSON.parse(inline.textContent)); } catch {}
  } else if (location.hash === "#preview" && window.parent !== window) {
    // Vista previa del panel o del escaparate: el config llega por mensaje (el mismo que lee la plantilla).
    let observing = false;
    addEventListener("message", (e) => {
      if (e.source !== window.parent || e.origin !== location.origin || e.data?.type !== "wedding:config") return;
      current = e.data.config;
      setTimeout(() => {
        apply();
        if (!observing) { observing = true; const r = document.getElementById("app"); if (r) new MutationObserver(schedule).observe(r, { childList: true }); }
      }, 0);
    });
  } else {
    try {
      const res = await fetch("config.json", { cache: "no-store" });
      if (res.ok) start(await res.json());
    } catch {}
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
