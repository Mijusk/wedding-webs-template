import { $, esc, priceLabel, launchLabel } from "./util.js";
import { renderExtras, chosenExtras, totalLine } from "./extras.js";
import { phoneProblem } from "./gate.js";
import { goToTracking } from "./leads.js";
import { sendTrialPhotos } from "./trial-photos.js";
import { setRef, wireRefField } from "./referral.js";

// «Me la quedo»: se reserva ahí mismo, encima de su web. Eligen tarifa (la recomendada, marcada), y
// el móvil solo si aún no lo tenemos (enlace de su pareja). No se paga nada aún: al reservar se crea su
// pedido y les llevamos a su página de seguimiento (Esencial, a pagar; Completa y Atelier, a pedir
// cambios). Sin base de datos (demo o solo la hoja), se quedan aquí y les escribimos.
// Debajo de las tarifas, los extras opcionales (extras.js), con el total si marcan alguno.
let ctx = null;
let opener = null;
let reserved = null; // { phone, tier } tras reservar

export function setupKeep(context) {
  ctx = context; // { studio, getState, contact(): { phone } | null, onOpen(), onReserve(contact, tier, state, extras), onPay(state, tierId), onShare() }
  const { tiers, currency, recommended } = ctx.studio.pricing;
  const form = $("#keep-form"), err = $("#keep-error"), btn = $("#keep-submit");

  const paint = () => {
    $("#keep-tiers").innerHTML = tiers.map((t) => `
      <label class="keep-tier${t.id === recommended ? " is-rec" : ""}">
        <input type="radio" name="tier" value="${esc(t.id)}" ${t.id === recommended ? "checked" : ""}>
        <span class="keep-tier__body">
          <span class="keep-tier__name">${esc(t.name)}${t.id === recommended ? ` <em>${esc(ctx.studio.pricing.recommendedLabel || "Recomendada")}</em>` : ""}</span>
          <small>${esc(t.summary)}</small>
        </span>
        <span class="keep-tier__price">${esc(priceLabel(t.price, currency))}${t.launch ? `<small class="keep-tier__launch">${esc(launchLabel(ctx.studio))}</small>` : ""}</span>
      </label>`).join("");
    syncPay();
  };
  const tierOf = () => tiers.find((t) => t.id === form.elements.tier?.value) || tiers[0];
  const extrasBox = $("#keep-extras");
  const syncTotal = () => {
    const line = totalLine(ctx.studio, tierOf(), chosenExtras(extrasBox));
    $("#keep-total").innerHTML = line;
    $("#keep-total").hidden = !line;
  };
  const syncPay = () => {
    const t = tierOf();
    renderExtras(extrasBox, ctx.studio, t?.id, { hint: false });
    syncTotal();
    $("#keep-pay").hidden = !t?.checkout;
    if (t?.checkout) $("#keep-pay").textContent = `Prefiero pagar ya los ${priceLabel(t.price, currency)} (tarjeta o Bizum)`;
  };
  setupKeep.refresh = () => { const v = form.elements.tier?.value; paint(); if (v) form.elements.tier.value = v; syncPay(); };
  paint();
  wireRefField($("#k-ref"), $("#k-ref-hint"));
  form.addEventListener("change", (e) => (e.target.name === "extra" ? syncTotal() : syncPay()));
  form.addEventListener("input", () => { err.textContent = ""; });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    let contact = ctx.contact();
    if (!contact) {
      const phone = String(d.phone || "").trim();
      const problem = phoneProblem(phone);
      if (problem) { err.textContent = problem; return $("#k-phone").focus(); }
      if (!d.consent) { err.textContent = "Marcad la casilla para que podamos escribiros."; return $("#k-consent").focus(); }
      contact = { phone };
    }
    if (d.website) return; // campo trampa
    if (d.ref) setRef(d.ref); // el código de un profesional viaja con la reserva (leads.js)
    const tier = tierOf();
    btn.disabled = true; btn.textContent = "Reservando…";
    try {
      const state = ctx.getState();
      const page = await ctx.onReserve(contact, tier, state, chosenExtras(extrasBox));
      // Las fotos que pusieron al probar, a su pedido (si no, en su página salían las de ejemplo).
      let photos = 0;
      if (page && state.wedding?.photos?.length) {
        photos = await sendTrialPhotos(page, state.wedding.photos, { onStep: (i, n) => { btn.textContent = `Subiendo vuestras fotos (${i} de ${n})…`; } });
      }
      reserved = { phone: contact.phone, tier, page, photos };
      thanks();
      if (page) return goToTracking(page);
    } catch {
      err.textContent = "No hemos podido reservarla. Revisad la conexión y volved a intentarlo.";
    } finally {
      btn.disabled = false; btn.textContent = "Reservarla · 0 € ahora";
    }
  });
  $("#keep-pay").addEventListener("click", () => { const s = ctx.getState(), id = tierOf().id; closeKeep({ restoreFocus: false }); ctx.onPay(s, id); });
  $("#keep [data-close]").addEventListener("click", () => closeKeep());
  $("#keep").addEventListener("click", (e) => { if (e.target === $("#keep")) closeKeep(); });
}

export function openKeep() {
  opener = document.activeElement;
  ctx.onOpen?.();
  const { wedding, style } = ctx.getState();
  const [a, b] = wedding?.couple || [];
  $("#keep-title").textContent = a && b ? `¡Es vuestra, ${a} & ${b}!` : "¡Es vuestra!";
  $("#keep-lead").textContent = `Estilo ${style.name}, tal cual la estáis viendo. Elegid cómo la queréis y os la reservamos.`;
  const known = Boolean(ctx.contact());
  $("#keep-contact").hidden = known;
  $("#k-phone").required = !known;
  $("#keep-error").textContent = "";
  if (reserved) thanks(); else { $("#keep-main").hidden = false; $("#keep-thanks").hidden = true; }
  $("#keep").hidden = false;
  requestAnimationFrame(() => $("#keep .close").focus({ preventScroll: true }));
}

export function closeKeep({ restoreFocus = true } = {}) {
  if ($("#keep").hidden) return;
  $("#keep").hidden = true;
  if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
}

export const keepOpen = () => !$("#keep").hidden;

function thanks() {
  const { style } = ctx.getState();
  $("#keep-main").hidden = true;
  const box = $("#keep-thanks");
  // Con su página: les llevamos allí (y por si el navegador no salta, el botón).
  if (reserved.page) {
    box.innerHTML = `
      <div class="keep__ring" aria-hidden="true">♥</div>
      <h2>¡Reservada!</h2>
      <p>Os llevamos a vuestra página: ahí veis vuestra web, ${reserved.tier.rounds === 0 ? `${reserved.photos ? "ya lleva vuestras fotos" : "subís vuestras fotos"} y pagáis cuando queráis` : `nos contáis qué cambiar${reserved.photos ? " (ya lleva vuestras fotos)" : " y subís vuestras fotos"}. Pagáis al final`}.</p>
      <div class="keep__thanks-actions">
        <a class="btn btn--wide" href="${esc(reserved.page)}?reservada=1">Ir a vuestra página</a>
      </div>`;
  } else {
    box.innerHTML = `
      <div class="keep__ring" aria-hidden="true">♥</div>
      <h2>¡Reservada!</h2>
      <p>Apuntada con el estilo ${esc(style.name)} y la tarifa ${esc(reserved.tier.name)}. Os escribimos por WhatsApp al <strong>${esc(reserved.phone)}</strong> para lo siguiente. No habéis pagado nada.</p>
      <div class="keep__thanks-actions">
        <button class="btn btn--wide" type="button" data-share>Contárselo a vuestra pareja</button>
        <button class="btn btn--wide btn--ghost" type="button" data-back>Seguir mirando</button>
      </div>`;
    box.querySelector("[data-share]").addEventListener("click", () => { closeKeep({ restoreFocus: false }); ctx.onShare(); });
    box.querySelector("[data-back]").addEventListener("click", () => closeKeep());
  }
  box.hidden = false;
  box.querySelector("a, button")?.focus({ preventScroll: true });
  $("#stage-keep").classList.add("is-done");
  $("#stage-keep").innerHTML = '<span aria-hidden="true">♥</span> Reservada';
}
