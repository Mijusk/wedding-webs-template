// «Probar»: editar tocando la propia web. Si tocan (sin deslizar) un dato suyo de la web de prueba
// (los nombres, la fecha, la hora, el lugar o la ciudad), se abre el panel de sus datos con el
// cursor en ese campo. Si tocan 2 o 3 veces seguidas en otra parte, vuelve a salir el aviso
// «¿Queréis probarla con vuestros datos?».
//
// Una sola pieza para todas las plantillas: la web va en un iframe del mismo dominio, así que se
// escucha desde aquí, sin tocar el código de cada plantilla. Qué dato es cada cosa se sabe por el
// texto (el mismo config que se le manda por postMessage): así vale para cualquier diseño, aunque
// la plantilla parta los nombres en letras o escriba la fecha a su manera.
//
// Hacer scroll nunca abre nada: solo cuenta un «click» sin movimiento del dedo o del ratón y sin
// que la página (o la caja que tenga scroll) se haya movido entre que se apoya y se levanta. Se mira
// la posición y no los avisos de scroll: hay plantillas que los lanzan solas (animaciones).

const MOVE_PX = 10;       // más que esto entre apoyar y levantar ya es deslizar
const MAX_TAP_MS = 700;   // más que esto es dejar el dedo apoyado (o seleccionar texto)
const MULTI_GAP_MS = 650; // toques seguidos: cada uno, como mucho, esto después del anterior
const MAX_TEXT = 140;     // un bloque con más texto ya no es «un dato», es una sección entera
const INTERACTIVE = "a[href], button, input, select, textarea, label, summary, [role=button], [role=link], [contenteditable], dialog, form, iframe, video, audio";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];

// Minúsculas, sin tildes y con los espacios juntos.
export const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (w) => new RegExp(`(^|[^a-z0-9])${escRe(w)}([^a-z0-9]|$)`);

// Qué dato de la boda dice este texto: "nameA", "nameB", "date", "time", "venue", "city" o null.
export function fieldForText(text, config) {
  const t = norm(text);
  if (!t || t.length > MAX_TEXT) return null;
  const [a, b] = (config?.event?.couple || []).map(norm);
  if (a && a.length > 1 && word(a).test(t)) return "nameA";
  if (b && b.length > 1 && word(b).test(t)) return "nameB";
  const venue = norm(config?.venue?.name);
  if (venue && venue.length > 2 && t.includes(venue)) return "venue";
  const iso = String(config?.event?.date || "");
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso);
  if (m) {
    const [, y, mm, dd, hh, mi] = m;
    const d = Number(dd), mo = Number(mm), h = Number(hh);
    const month = MONTHS[mo - 1];
    const dayMonth = new RegExp(`(^|\\D)0?${d}\\s*[./·|\\-–—]\\s*(0?${mo}|${ROMAN[mo - 1]})(\\D|$)`);
    if (word(y).test(t) || dayMonth.test(t) || (word(String(d)).test(t) && (t.includes(month.slice(0, 3))))) return "date";
    if (hh && new RegExp(`(^|\\D)${h}[:.h]\\s*${mi}(\\D|$)|(^|\\D)${String(h).padStart(2, "0")}[:.]${mi}(\\D|$)`).test(t)) return "time";
    if (t.includes(month) && t.length < 30) return "date";
  }
  const city = norm(config?.venue?.city);
  if (city && city.length > 2 && word(city).test(t)) return "city";
  return null;
}

// El dato que hay bajo el dedo. Solo si han tocado un texto (no un hueco ni un fondo): ese texto o,
// si la plantilla lo parte en trozos (una letra, el día suelto), el bloque corto que lo contiene.
const SHORT = 60;
export function fieldAt(target, config) {
  let el = target?.nodeType === 1 ? target : target?.parentElement;
  const ownText = (n) => [...(n?.childNodes || [])].some((c) => c.nodeType === 3 && c.nodeValue.trim());
  if (!el || !ownText(el)) return null;
  const view = el.ownerDocument?.defaultView;
  for (let i = 0; el && i < 6 && el.tagName !== "BODY"; i++) {
    const text = el.textContent || "";
    if (norm(text).length > MAX_TEXT) return null;
    const f = fieldForText(text, config);
    if (f) return f;
    const up = el.parentElement;
    if (!up) return null;
    const display = view?.getComputedStyle(up).display || "block";
    if (!display.startsWith("inline") && display !== "contents" && norm(up.textContent).length > SHORT) return null;
    el = up;
  }
  return null;
}

// frame: el iframe de la vista previa. getConfig(): el config que tiene ahora. enabled(): si ahora se
// puede (su web, sin otra capa encima). onField(campo) y onTaps() al tocar un dato o varias veces fuera.
export function setupTapEdit({ frame, getConfig, enabled, onField, onTaps }) {
  let down = null;   // { x, y, t, pos }
  let taps = [];     // momentos de los toques seguidos fuera de un dato
  const attach = () => {
    let doc;
    try { doc = frame.contentDocument; } catch { return; }
    if (!doc || doc.__wwTapEdit) return;
    doc.__wwTapEdit = true;
    addHoverStyle(doc);
    doc.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary) return;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), pos: scrollPos(e.target) };
    }, { capture: true, passive: true });
    // La rueda corta la cuenta de toques seguidos.
    doc.addEventListener("wheel", () => { taps = []; }, { capture: true, passive: true });
    doc.addEventListener("pointercancel", () => { down = null; }, { capture: true, passive: true });
    doc.addEventListener("click", (e) => {
      const start = down;
      down = null;
      if (!start || e.button !== 0 || !enabled()) return;
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_PX;
      if (moved || Math.abs(scrollPos(e.target) - start.pos) > 2 || performance.now() - start.t > MAX_TAP_MS) { taps = []; return; }
      if (String(doc.getSelection?.() || "").trim()) return; // estaban seleccionando texto
      const target = e.target;
      if (target.closest?.(INTERACTIVE)) return; // botones, enlaces y el formulario de la web, como siempre
      const field = fieldAt(target, getConfig());
      if (field) { taps = []; onField(field); return; }
      const now = performance.now();
      taps = taps.filter((x) => now - x < MULTI_GAP_MS * 2).concat(now);
      if (taps.length >= 2 && now - taps.at(-2) < MULTI_GAP_MS) { taps = []; onTaps(); }
    }, { capture: true });
    // Con ratón: el cursor de escribir encima de un dato, para que se note que se puede cambiar.
    doc.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse") return;
      const on = enabled() && !e.target.closest?.(INTERACTIVE) && fieldAt(e.target, getConfig());
      doc.documentElement.toggleAttribute("data-ww-editable", Boolean(on));
    }, { passive: true });
  };
  frame.addEventListener("load", attach);
  attach();
}

// Cuánto se ha desplazado la página y cada caja con scroll que contiene al elemento.
function scrollPos(el) {
  const doc = el?.ownerDocument;
  const win = doc?.defaultView;
  let total = (win?.scrollX || 0) + (win?.scrollY || 0);
  for (let n = el?.parentElement; n && n !== doc.documentElement; n = n.parentElement) total += n.scrollTop + n.scrollLeft;
  return total;
}

function addHoverStyle(doc) {
  if (!doc.head || doc.getElementById("ww-tap-edit")) return;
  const style = doc.createElement("style");
  style.id = "ww-tap-edit";
  style.textContent = "html[data-ww-editable], html[data-ww-editable] *{cursor:text!important}";
  doc.head.append(style);
}
