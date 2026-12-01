import { $, esc, syncScrollLock } from "./util.js";
import { showInFrame, fitScaled, emptyFrame } from "./preview.js";
import { setupFilters, replayIn } from "./filters.js";

// «Probar», paso 2: todos los estilos en tarjetas (en el móvil, dos por fila), cada una con un
// trocito de su web ya con los nombres de la pareja. Al tocar una, se abre esa web entera.
// Se vuelve aquí desde la vista previa con «Ver todas».
//
// Cada tarjeta sale al momento con la foto fija de su estilo (studio/miniaturas, ver
// scripts/miniaturas.mjs). Encima se carga la web de verdad, con sus nombres, pero solo en las
// tarjetas que están a la vista cuando dejan de deslizar, de una en una en el móvil y como mucho
// unas pocas abiertas a la vez: al bajar, las de arriba se vacían. Con 47 webs abiertas, el
// navegador de Instagram y Facebook del iPhone se quedaba sin memoria y recargaba la página.
let ctx = null;
let wedding = null;   // la boda que se enseña en las tarjetas (null: el ejemplo de cada plantilla)
let current = "";     // el estilo que están viendo, si vienen de la vista previa
let opener = null;
let filters = null;    // los botones de tipo (app/filters.js)
const coarse = matchMedia("(pointer: coarse)").matches;
const MAX_LIVE = coarse ? 4 : 10;    // webs abiertas a la vez en las tarjetas
const MAX_LOADING = coarse ? 1 : 3;  // cargando a la vez
const visible = new Set();            // tarjetas a la vista ahora
let live = [];                        // tarjetas con su web cargada o cargando (la más antigua, primero)
let loading = 0;
let settle = 0;

export function setupPicker(context) {
  ctx = context; // { studio, configFor, onPick(style, { position }), onClose() }
  const available = ctx.studio.styles.filter((s) => s.status === "available");
  const grid = $("#picker-grid");
  grid.innerHTML = available.map((s, i) => `
    <li><button type="button" class="pick-card" data-style="${esc(s.id)}" style="--i:${Math.min(i, 8)}">
      <span class="pick-card__shot scaled has-poster" data-base-width="390" data-base-height="560">
        <img class="pick-card__poster" src="miniaturas/${esc(s.id)}.webp" alt="" width="390" height="560" loading="lazy" decoding="async">
        <iframe title="Estilo ${esc(s.name)}" tabindex="-1" aria-hidden="true"></iframe>
        <span class="pick-card__now">Lo estáis viendo</span>
      </span>
      <span class="pick-card__label">
        <span class="swatch" style="--sw-a:${esc(s.swatch[0])};--sw-b:${esc(s.swatch[1])}" aria-hidden="true"></span>
        <span class="pick-card__name">${esc(s.name)}</span>
      </span>
    </button></li>`).join("");
  const boxes = [...grid.querySelectorAll(".scaled")];
  boxes.forEach(fitScaled);
  // Sin foto fija (un estilo nuevo sin miniatura): la web en vivo, como antes.
  grid.querySelectorAll(".pick-card__poster").forEach((img) => img.addEventListener("error", () => {
    const box = img.closest(".scaled");
    box.classList.remove("has-poster");
    img.remove();
    schedule(0);
  }, { once: true }));
  // Filtrar por tipo: las que no son del tipo se esconden (y así ni se cargan ni ocupan memoria).
  filters = setupFilters($("#picker-filters"), {
    studio: ctx.studio, styles: available, desde: "probar",
    onChange: () => {
      const shown = [];
      for (const li of grid.children) {
        li.hidden = !filters.matches(li.firstElementChild.dataset.style);
        if (!li.hidden) shown.push(li.firstElementChild);
      }
      replayIn(shown);
      // Si ya habían bajado, al principio de la cuadrícula, con los botones a la vista.
      const top = grid.offsetTop - $("#picker-filters").offsetHeight - 10;
      if ($("#picker").scrollTop > top) $("#picker").scrollTop = top;
    },
  });

  grid.addEventListener("click", (e) => {
    const card = e.target.closest("[data-style]");
    if (!card) return;
    const style = available.find((s) => s.id === card.dataset.style);
    card.classList.add("is-opening");
    ctx.onPick(style, { position: available.indexOf(style) + 1 }).finally(() => card.classList.remove("is-opening"));
  });
  $("#picker [data-close]").addEventListener("click", () => closePicker());
  $("#picker-names").addEventListener("click", () => { closePicker(); ctx.onNames?.(); });

  if (!("IntersectionObserver" in window)) return;
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? visible.add(e.target) : visible.delete(e.target);
    schedule();
  }, { root: $("#picker"), threshold: 0.3 });
  boxes.forEach((b) => seen.observe(b));
}

// Las webs, cuando dejan de deslizar (mientras deslizan, solo las fotos).
function schedule(ms = 280) {
  clearTimeout(settle);
  settle = setTimeout(pump, ms);
}

// Hace falta la web en vivo: con sus nombres, o sin foto fija. Sin nombres, la foto ya es el ejemplo.
const wantsLive = (box) => !box.closest("li").hidden && (Boolean(wedding) || !box.classList.contains("has-poster"));

function pump() {
  if (!pickerOpen()) return;
  const order = [...visible].filter((b) => wantsLive(b) && !b.dataset.state)
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  for (const box of order) {
    if (loading >= MAX_LOADING) return;
    if (live.length >= MAX_LIVE) {
      // Se vacía la más antigua que ya no está a la vista; si todas lo están, no cabe otra.
      const old = live.find((b) => !visible.has(b));
      if (!old) return;
      unload(old);
    }
    loading++;
    load(box).finally(() => { loading--; schedule(60); });
  }
}

async function load(box) {
  box.dataset.state = "loading";
  if (!live.includes(box)) live.push(box);
  const style = ctx.studio.styles.find((s) => s.id === box.closest("[data-style]").dataset.style);
  try {
    await showInFrame(box.querySelector("iframe"), ctx.studio.templates[style.template].url, await ctx.configFor(style, wedding));
    if (box.dataset.state === "loading") box.dataset.state = "ready";
  } catch (e) {
    if (box.dataset.state === "loading") { delete box.dataset.state; live = live.filter((b) => b !== box); }
    // Descargada a propósito, o sin web pero con su foto fija: nada que ver para la pareja.
    if (e?.name !== "AbortError" && !box.classList.contains("has-poster")) console.error("[WeddingWebs] tarjeta", style.id, e);
  }
}

function unload(box) {
  live = live.filter((b) => b !== box);
  if (!box.dataset.state) return;
  delete box.dataset.state;
  emptyFrame(box.querySelector("iframe"));
}

// Las tarjetas que ya están cargadas, con los nombres nuevos (sin recargarlas).
function repaint() {
  live.filter((box) => box.dataset.state === "ready").forEach((box) => load(box));
}

// w: la boda (con sus nombres) o null para los ejemplos. now: el estilo que están viendo.
export function openPicker(w, { now = "" } = {}) {
  opener = document.activeElement;
  const changed = JSON.stringify(w) !== JSON.stringify(wedding);
  wedding = w;
  current = now;
  const [a, b] = w?.couple || [];
  $("#picker-title").textContent = a && b ? `${a} & ${b}, ¿qué estilo os pega?` : "¿Qué estilo os pega?";
  $("#picker-lead").textContent = a && b
    ? "Tocad uno y lo veis entero, con vuestros nombres."
    : "Tocad uno y lo veis entero.";
  $("#picker-names").hidden = !(a && b) || Boolean(now);
  $("#picker-step").hidden = Boolean(now);
  if (now && !filters.matches(now)) filters.select(""); // el que están viendo, siempre a la vista
  document.querySelectorAll("#picker-grid [data-style]").forEach((c) => {
    c.classList.toggle("is-current", c.dataset.style === now);
    c.setAttribute("aria-current", c.dataset.style === now ? "true" : "false");
  });
  $("#picker").hidden = false;
  syncScrollLock();
  if (changed) repaint();
  if (!wedding) [...live].forEach(unload); // sin nombres, las fotos fijas ya son el ejemplo
  // El que están viendo, a la vista; si vienen de los nombres, desde arriba.
  const card = now && $(`#picker-grid [data-style="${CSS.escape(now)}"]`);
  if (card) card.scrollIntoView({ block: "center" });
  else $("#picker").scrollTop = 0;
  schedule(350);
  $("#picker [data-close]").focus({ preventScroll: true });
}

export function closePicker({ restoreFocus = true } = {}) {
  if ($("#picker").hidden) return;
  $("#picker").hidden = true;
  syncScrollLock();
  // Mientras ven su web, ni una web de las tarjetas abierta (al volver, salen las fotos al momento).
  clearTimeout(settle);
  [...live].forEach(unload);
  ctx.onClose?.();
  if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
}

export const pickerOpen = () => !$("#picker").hidden;
