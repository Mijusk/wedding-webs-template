import { refreshViewport } from "./viewport.js";

export const $ = (sel, root = document) => root.querySelector(sel);

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Contacto para los mensajes de error: el de studio.json > legal.email, o este si ni eso carga.
export const CONTACT_EMAIL = "weddingwebstudios@gmail.com";

// Error amable para la persona; el detalle técnico, solo a la consola.
export function friendlyError(what, error, email = CONTACT_EMAIL) {
  console.error(`[WeddingWebs] ${what}:`, error);
  const mail = esc(email);
  return `<div class="load-error" role="alert">
    <p><strong>Vaya, no hemos podido cargar ${esc(what)}.</strong></p>
    <p>Suele ser un problema pasajero de conexión. <button class="btn btn--small btn--ghost" type="button" onclick="location.reload()">Recargar la página</button></p>
    <p>Si sigue sin salir, escribidnos a <a href="mailto:${mail}">${mail}</a> y os ayudamos.</p>
  </div>`;
}

// sessionStorage puede no existir o lanzar (modo privado, vista previa): todo es opcional.
export const session = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
};

// "Entrega en {deliveryDays} días" + { deliveryDays: 3 } → "Entrega en 3 días". Lo que no está, se deja igual.
export const fill = (text, vars = {}) =>
  String(text ?? "").replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? "") !== "" ? String(vars[k]) : m);

// Rondas de cambios de una tarifa (studio.json > pricing.roundsText).
export const roundsLine = (n, texts = {}) =>
  n == null ? "" : n === 0 ? texts.none || "" : n === 1 ? texts.one || "" : fill(texts.many, { n });

// «ninguna en Esencial (se entrega tal cual se ha probado), 2 en Completa y 3 en Atelier»
export function roundsSummary(tiers = []) {
  const parts = tiers.filter((t) => t.rounds != null)
    .map((t) => t.rounds === 0 ? `ninguna en ${t.name} (se entrega tal cual se ha probado)` : `${t.rounds} en ${t.name}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts[0] || "";
}

// Cómo se puede pagar ahora: con tarjeta solo si Stripe está activo (studio.pagos, de /api/productos);
// si no, lo de siempre (Bizum o transferencia). Los textos, en studio.json > payments.
export function payWays(studio) {
  const p = studio.payments || {};
  return studio.pagos ? p.withCard || "Con tarjeta en la página segura de Stripe, o por Bizum o transferencia."
    : p.withoutCard || "Por Bizum o transferencia.";
}

// Preguntas frecuentes de studio.json > faq, con los huecos rellenos ({onlineMonths}, {rounds}, {payWays}…).
export function faqItems(studio) {
  const g = studio.guarantee;
  const vars = {
    ...studio.legal,
    payWays: payWays(studio),
    rounds: roundsSummary(studio.pricing?.tiers),
    guarantee: g?.enabled ? fill(g.conditions, { days: g.days }) : "",
  };
  return (studio.faq?.items || [])
    .filter((i) => i.q && i.a && (i.needs !== "guarantee" || g?.enabled))
    .map((i) => ({ q: fill(i.q, vars), a: fill(i.a, vars) }));
}

// Cómo se llama el precio rebajado (studio.json > pricing.launchLabel): «Precio de Navidad» (Luis,
// 15/12/2026: «lanzamiento» suena a novatos) hasta Reyes (7 de enero); después, aunque la promoción
// siga (Luis la alargó al 31 de enero), launchLabelLater («Precio especial»).
export function launchLabel(studio, now = new Date()) {
  const p = studio?.pricing || {};
  const reyes = new Date(Date.UTC(now.getUTCFullYear() + (now.getUTCMonth() === 11 ? 1 : 0), 0, 7, 23));
  const xmasSeason = now.getUTCMonth() === 11 || now <= reyes;
  return xmasSeason ? p.launchLabel || "Precio de Navidad" : p.launchLabelLater || "Precio especial";
}

// «31 de diciembre»
export const longDay = (iso) => {
  const d = new Date(iso || "");
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "long" }).format(d);
};

// [79, 79] → "79 €" · [60, 80] → "60 – 80 €" · [249, null] → "desde 249 €"
export const priceLabel = ([min, max], currency) =>
  max == null ? `desde ${min} ${currency}` : min === max ? `${min} ${currency}` : `${min} – ${max} ${currency}`;

// Mientras haya una capa abierta: sin scroll detrás, y la página de fondo inerte para que
// el teclado y los lectores de pantalla se queden dentro de la capa.
export function syncScrollLock() {
  const open = ["#builder", "#picker", "#quiz", "#loading", "#stage"].some((id) => $(id) && !$(id).hidden);
  document.body.classList.toggle("locked", open);
  document.querySelectorAll("body > header, body > main, body > footer, #nudge").forEach((el) => { el.inert = open; });
}
