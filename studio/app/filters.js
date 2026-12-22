import { esc } from "./util.js";
import { track } from "./analytics.js";

// Botones para filtrar los estilos por grupo (studio.json > groups y styles[].group): «Elegantes»,
// «Románticos», «De playa y mediterráneos»… Los usan la portada y «Todas las plantillas»
// (app/catalog.js) y la cuadrícula de «Ver todos» de Probar (app/picker.js). Se elige uno cada vez;
// tocar otra vez el elegido vuelve a «Todos». Cada estilo está en un solo grupo.
// (Viene del PR #27, que los hacía con tipos que se solapaban; aquí, un grupo por estilo.)

// Los grupos que tienen algún estilo de `styles`, en el orden de studio.json, con sus estilos.
export function groupsOf(studio, styles) {
  return (studio.groups || [])
    .map((g) => ({ id: g.id, name: g.name, phrase: g.phrase || "", set: new Set(styles.filter((s) => s.group === g.id).map((s) => s.id)) }))
    .filter((g) => g.set.size);
}

// Frase para un enlace: «los 13 estilos elegantes», «los 5 estilos de playa y mediterráneos»; sin
// grupo, «los 55 estilos». A las parejas siempre se les cuentan estilos (lo que eligen), no plantillas
// (las maquetaciones): son menos, porque la Clásica y la Editorial tienen varios estilos.
export const phraseOf = (g, n) => `los ${n} estilos${g ? ` ${g.name.toLowerCase()}` : ""}`;

// el: el contenedor vacío de los botones. onChange(grupo, g) al cambiar (grupo "" = todos).
// desde: para la analítica (portada, plantillas, probar).
export function setupFilters(el, { studio, styles, initial = "", desde, onChange }) {
  const groups = groupsOf(studio, styles);
  let value = groups.some((g) => g.id === initial) ? initial : "";
  const api = {
    get value() { return value; },
    get category() { return groups.find((g) => g.id === value) || null; },
    matches: (id) => !value || api.category.set.has(id),
    select,
  };
  if (!el || !groups.length) { if (el) el.hidden = true; return api; }

  const chip = (id, name, n, phrase = "") => `<button class="chip" type="button" data-tipo="${esc(id)}" aria-pressed="${id === value}"${phrase ? ` title="${esc(phrase)}"` : ""}>`
    + `${esc(name)}<span class="chip__n" aria-hidden="true">${n}</span></button>`;
  el.innerHTML = chip("", "Todos", styles.length) + groups.map((g) => chip(g.id, g.name, g.set.size, g.phrase)).join("");
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", "Filtrar los estilos por grupo");
  el.hidden = false;
  el.querySelectorAll(".chip").forEach((b) => {
    const g = groups.find((x) => x.id === b.dataset.tipo);
    b.setAttribute("aria-label", `${g ? g.name : "Todos"}: ${g ? g.set.size : styles.length} estilos`);
  });

  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tipo]");
    if (!b) return;
    select(b.dataset.tipo === value ? "" : b.dataset.tipo, { user: true });
  });
  if (el.dataset.sticky !== undefined) stickBelowHeader(el.closest(".filters-bar") || el);
  requestAnimationFrame(() => center(false));

  function select(next, { user = false } = {}) {
    if (!groups.some((g) => g.id === next)) next = "";
    if (next === value) return;
    value = next;
    el.querySelectorAll(".chip").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tipo === value)));
    center(true);
    if (user) track("filtro_estilos", { tipo: value || "todos", desde });
    onChange?.(value, api.category);
  }

  // En el móvil los botones van en una fila que se desliza: el elegido, hacia el centro.
  function center(smooth) {
    if (el.scrollWidth <= el.clientWidth + 1) return;
    const b = el.querySelector('[aria-pressed="true"]');
    const r = b.getBoundingClientRect(), box = el.getBoundingClientRect();
    const left = el.scrollLeft + r.left + r.width / 2 - (box.left + box.width / 2);
    el.scrollTo({ left: Math.max(0, left), behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }
  return api;
}

// Las tarjetas que se ven al cambiar de grupo entran suaves, una detrás de otra (studio.css).
export function replayIn(cards) {
  cards.forEach((c, i) => { c.style.setProperty("--fi", Math.min(i, 8)); c.classList.remove("is-filtered"); });
  void cards[0]?.offsetWidth;
  cards.forEach((c) => c.classList.add("is-filtered"));
}

// Fila fija bajo la cabecera de la página (que también es fija y cambia de alto en el móvil).
function stickBelowHeader(el) {
  const top = document.querySelector(".top");
  if (!top) return;
  const set = () => el.style.setProperty("--top-h", `${top.offsetHeight}px`);
  set();
  new ResizeObserver(set).observe(top);
}
