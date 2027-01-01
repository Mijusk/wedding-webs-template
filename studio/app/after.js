import { $, esc, launchLabel, longDay, payWays } from "./util.js";
import { isNight, monthChoices } from "../../lib/primer-mensaje.js";

// Justo después de dejar el móvil (panel de expertos del 13/12/2026: los 8 contactos de Meta de
// diciembre se perdieron aquí). En vez del aviso pequeño «¡Guardada!», una hoja abajo que dice qué
// pasa ahora (Luis les escribe por WhatsApp; de noche, mañana a partir de las 9:00), pregunta
// «¿Para cuándo es la boda?» con un toque (mes y año) y deja escribir a Luis o ver las dudas.
// Textos en studio.json > afterContact. Regla: una sola capa encima de la web a la vez.
//
// «Dudas» (botón de la barra y de esta hoja): 5 preguntas para quien llega del anuncio y no ve la
// portada, quién está detrás y los datos legales. Textos en studio.json > dudas.
let ctx = null;
let onClose = null;

const fill = (s, vars) => String(s || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

export function setupAfter(context) {
  ctx = context; // { studio, onWhen: async (when) => {}, track(name, data), writeUrl(text) }
  const copy = ctx.studio.afterContact || {};
  $("#after-when-title").textContent = copy.question || "¿Para cuándo es la boda?";
  $("#after-chips").innerHTML = [
    ...monthChoices().map((m) => `<button type="button" class="chip" data-when="${m.value}">${esc(m.label)}</button>`),
    `<button type="button" class="chip" data-when="mas_adelante">${esc(copy.later || "Más adelante")}</button>`,
    `<button type="button" class="chip" data-when="no_sabemos">${esc(copy.unknown || "Aún no lo sabemos")}</button>`,
  ].join("");
  $("#after-chips").addEventListener("click", async (e) => {
    const chip = e.target.closest("[data-when]");
    if (!chip) return;
    const when = chip.dataset.when;
    ctx.track("boda_cuando", { cuando: when });
    $("#after-chips").querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
    $("#after-when").classList.add("is-done");
    $("#after-thanks").textContent = copy.thanks || "¡Apuntado! Gracias.";
    ctx.onWhen(when).catch(() => {}); // si falla, Luis lo pregunta por WhatsApp
    setTimeout(() => closeAfter("fecha"), 900);
  });
  $("#after-skip").addEventListener("click", () => { ctx.track("despues_movil", { accion: "saltar" }); closeAfter("saltar"); });
  $("#after-close").addEventListener("click", () => { ctx.track("despues_movil", { accion: "cerrar" }); closeAfter("cerrar"); });
  $("#after-dudas").addEventListener("click", () => { ctx.track("despues_movil", { accion: "dudas" }); closeAfter("dudas", { quiet: true }); openDudas("despues_movil"); });
  $("#after-write").addEventListener("click", () => { ctx.track("despues_movil", { accion: "escribir" }); });

  // Dudas
  renderDudas();
  $("#stage-dudas").addEventListener("click", () => openDudas("barra"));
  $("#dudas-close").addEventListener("click", closeDudas);
  $("#dudas").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeDudas(); });
  $("#dudas-write").addEventListener("click", () => ctx.track("dudas", { accion: "escribir" }));
  $("#dudas-list").addEventListener("toggle", (e) => { if (e.target.open) ctx.track("dudas", { accion: "pregunta", pregunta: e.target.querySelector("summary").textContent.slice(0, 60) }); }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("#dudas").hidden) { e.stopPropagation(); closeDudas(); }
    else if (!$("#after").hidden) { e.stopPropagation(); closeAfter("cerrar"); }
  }, true);
}

// Abre la hoja. couple: ["Ana", "Pablo"]. done: se llama al cerrarla (para lo siguiente: avisos, etc.).
export function openAfter({ phone, couple, done }) {
  const copy = ctx.studio.afterContact || {};
  const about = ctx.studio.about || {};
  const night = isNight();
  onClose = done;
  // El móvil, sin partirse en dos líneas.
  const saved = esc(copy.saved || "¡Guardada! Os la mando al {phone}").replace("{phone}", `<span class="nowrap">${esc(phone)}</span>`);
  $("#after-saved").innerHTML = `<span aria-hidden="true">✓</span> ${saved}`;
  $("#after-text").textContent = night
    ? (copy.night || "Ahora es tarde, así que os escribo mañana a partir de las 9:00. Mientras, la web es vuestra: tocad lo que queráis.")
    : (copy.day || "Soy Luis. Os escribo yo mismo por WhatsApp en unos minutos.");
  const photo = $("#after-photo");
  photo.hidden = !about.photo;
  if (about.photo) { photo.src = about.photo; photo.alt = about.photoAlt || ""; }
  const [a, b] = couple || [];
  $("#after-write").href = ctx.writeUrl(fill(copy.writeMessage || "¡Hola, Luis! Somos {a} y {b}, acabamos de probar nuestra web.", { a: a || "", b: b || "" }));
  $("#after-write").hidden = !ctx.writeUrl("x");
  $("#after-when").classList.remove("is-done");
  $("#after-chips").querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
  $("#after-chips").scrollLeft = 0;
  $("#after").hidden = false;
  ctx.track("despues_movil", { accion: "visto", noche: night ? "si" : "no" });
}

export const afterOpen = () => !$("#after").hidden;

function closeAfter(why, { quiet = false } = {}) {
  if ($("#after").hidden) return;
  $("#after").hidden = true;
  const done = onClose;
  onClose = null;
  done?.({ why, quiet });
}

// ── Dudas ──────────────────────────────────────────────────

function renderDudas() {
  const d = ctx.studio.dudas || {};
  const about = ctx.studio.about || {};
  const g = ctx.studio.guarantee;
  const items = (d.items || []).filter((i) => i.q && i.a && (i.needs !== "guarantee" || g?.enabled));
  $("#dudas-title").textContent = d.title || "Lo que nos suelen preguntar";
  $("#dudas-list").innerHTML = items.map((i) => `<details class="faq__item"><summary>${esc(i.q)}</summary><p>${esc(fillDuda(i.a))}</p></details>`).join("");
  $("#dudas-who-text").textContent = d.who || "";
  $("#dudas-who-name").textContent = about.name || "";
  const photo = $("#dudas-photo");
  photo.hidden = !about.photo;
  if (about.photo) { photo.src = about.photo; photo.alt = about.photoAlt || ""; }
  $("#dudas-trust").textContent = d.trust || "";
  $("#dudas-write").href = ctx.writeUrl(d.writeMessage || "¡Hola, Luis! Tengo una duda sobre las webs de boda:");
  $("#dudas-write").hidden = !ctx.writeUrl("x");
}

// Huecos: {prices} (precios de ahora, con el de Navidad si hay plazas), {deliveryDays},
// {guaranteeDays}, {payWays} (con tarjeta solo si Stripe está activo). Los precios llegan de la base de datos después de pintar: se rellenan al abrir.
function fillDuda(text) {
  const s = ctx.studio;
  const cur = s.pricing?.currency || "€";
  const tiers = s.pricing?.tiers || [];
  const price = (t) => (t.price?.[1] == null ? `desde ${t.price?.[0]} ${cur}` : `${t.price[0]} ${cur}`);
  const prices = tiers.map((t) => `${t.name}, ${price(t)}`).join("; ");
  const hasta = longDay(s.launch?.hasta);
  const launch = tiers.some((t) => t.launch) ? ` (${launchLabel(s).toLowerCase()}${hasta ? `, hasta el ${hasta}` : ""})` : "";
  return fill(text, {
    prices: `${prices}${launch}`, deliveryDays: s.legal?.deliveryDays ?? 3, guaranteeDays: s.guarantee?.days ?? 7,
    payWays: payWays(s),
  });
}

export function openDudas(from = "") {
  // Los precios pueden haber cambiado (precio de Navidad): se vuelven a escribir.
  const d = ctx.studio.dudas || {};
  const items = (d.items || []).filter((i) => i.q && i.a && (i.needs !== "guarantee" || ctx.studio.guarantee?.enabled));
  $("#dudas-list").querySelectorAll("p").forEach((p, n) => { if (items[n]) p.textContent = fillDuda(items[n].a); });
  $("#dudas").hidden = false;
  ctx.track("dudas", { accion: "abrir", desde: from });
  $("#dudas-close").focus({ preventScroll: true });
}

export const dudasOpen = () => !$("#dudas").hidden;

function closeDudas() {
  $("#dudas").hidden = true;
}
