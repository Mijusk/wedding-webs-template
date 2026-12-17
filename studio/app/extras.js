import { esc } from "./util.js";

// Extras opcionales al reservar (studio.json > extras): invitación con QR, dominio propio, segundo
// idioma, entrega en 24 h. Nombre y precio de verdad, de la base de datos (catalog.js > applyLivePrices
// los cambia en su sitio); si la API no responde, los de studio.json. Se pintan como casillas en «Me la
// quedo» (keep.js) y en el formulario de tarifas (pricing.js); al reservar viajan como códigos y el
// servidor los pone en el pedido con su precio (nunca el del navegador).

const fmt = (n) => `${String(n).replace(".", ",")} €`;

// Los que se ofrecen con esa tarifa (notFor: tarifas donde no tiene sentido, como 24 h en Atelier).
export function extrasFor(studio, tierId) {
  return (studio.extras?.items || []).filter((x) => !x.off && !(x.notFor || []).includes(tierId));
}

export function chosenExtras(box) {
  return box && !box.hidden ? [...box.querySelectorAll('input[name="extra"]:checked')].map((i) => i.value) : [];
}

export function extrasTotal(studio, codes) {
  return (studio.extras?.items || []).filter((x) => codes.includes(x.id)).reduce((s, x) => s + Number(x.price || 0), 0);
}

// Pinta (o vuelve a pintar, al cambiar de tarifa o de precios) las casillas, sin perder lo marcado.
export function renderExtras(box, studio, tierId, { hint = true } = {}) {
  if (!box) return;
  const before = new Set(chosenExtras(box));
  const items = extrasFor(studio, tierId);
  box.hidden = !items.length;
  if (!items.length) return;
  box.querySelector(".extras__title").textContent = studio.extras.title || "Extras";
  const h = box.querySelector(".extras__hint");
  if (h) { h.textContent = hint ? studio.extras.hint || "" : ""; h.hidden = !hint || !studio.extras.hint; }
  box.querySelector(".extras__list").innerHTML = items.map((x) => `
    <label class="extra">
      <input type="checkbox" name="extra" value="${esc(x.id)}"${before.has(x.id) ? " checked" : ""}>
      <span class="extra__body"><span class="extra__name">${esc(x.name)}</span>${x.short ? `<small>${esc(x.short)}</small>` : ""}</span>
      <span class="extra__price">+${esc(fmt(x.price))}</span>
    </label>`).join("");
}

// «Total: 154 € (139 € + extras)». Sin extras marcados, nada. Con precio «desde», «desde …».
export function totalLine(studio, tier, codes) {
  const add = extrasTotal(studio, codes);
  if (!add || !tier) return "";
  const base = Number(tier.price?.[0] || 0);
  const from = tier.price?.[1] == null ? "desde " : "";
  return `Total: <b>${from}${esc(fmt(base + add))}</b> <span>(${esc(fmt(base))} + ${codes.length === 1 ? "1 extra" : `${codes.length} extras`})</span>`;
}
