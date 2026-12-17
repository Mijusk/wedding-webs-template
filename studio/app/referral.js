// Código de un profesional (finca, wedding planner, fotógrafo…): la pareja llega con
// /studio/?ref=CODIGO (el enlace o el QR de su tarjeta) o lo escribe al reservar.
//
//   · El código viaja con cada envío (leads.js) y el servidor lo guarda en su contacto y en su pedido,
//     con el descuento que toque (api/lead.js, api/pedido.js). Lo decide la base de datos, no esto.
//   · Arriba sale una barra: «Os recomienda Masia X: 10 € menos al reservar».
//   · Se recuerda como la atribución (attribution.js): en memoria siempre; con el permiso de
//     publicidad, también en el navegador (60 días), por si vuelven otro día.
import { adsAllowed, onConsentChange } from "./consent.js";
import { esc } from "./util.js";

const KEY = "ww-ref";
const MAX_AGE_DAYS = 60;
const VALID = /^[A-Za-z0-9 -]{3,24}$/;
const norm = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
let memory = null; // { code, at }
let checked = null; // promesa con lo que da el código

const store = {
  get(s) { try { return JSON.parse(s.getItem(KEY) || "null"); } catch { return null; } },
  set(s, v) { try { s.setItem(KEY, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
  del(s) { try { s.removeItem(KEY); } catch { /* sin almacenamiento */ } },
};

function remember(code) {
  memory = { code, at: new Date().toISOString() };
  checked = null;
  if (!adsAllowed()) return;
  store.set(sessionStorage, memory);
  store.set(localStorage, memory);
}

onConsentChange((c) => {
  if (c.publicidad) { if (memory) remember(memory.code); }
  else { store.del(localStorage); store.del(sessionStorage); }
});

export function getRef() {
  if (memory) return memory.code;
  if (!adsAllowed()) return null;
  const kept = store.get(sessionStorage) || store.get(localStorage);
  if (kept?.code && Date.now() - Date.parse(kept.at) < MAX_AGE_DAYS * 864e5) { memory = kept; return kept.code; }
  return null;
}

// Lo que escriben en el campo «Código de un profesional» al reservar.
export function setRef(value) {
  const code = norm(value);
  if (code.length >= 3 && code !== memory?.code) remember(code);
}

// { ok, codigo, nombre, ventaja: { kind: "descuento" | "incluida" | "nada", discount_cents, tier_name } }
export function checkRef(code = getRef()) {
  if (!code) return Promise.resolve(null);
  if (checked && checked.code === code) return checked.promise;
  const promise = fetch(`/api/productos?ref=${encodeURIComponent(code)}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  checked = { code, promise };
  return promise;
}

const euros = (cents) => `${(cents / 100).toLocaleString("es-ES", { maximumFractionDigits: 2 })} €`;

// «10 € menos al reservar» / «vuestra web Esencial está incluida».
export function perkText(r) {
  const v = r?.ventaja;
  if (v?.kind === "descuento" && v.discount_cents > 0) return `${euros(v.discount_cents)} menos al reservar`;
  if (v?.kind === "incluida") return `vuestra web ${v.tier_name || ""} está incluida`.replace(/\s+/g, " ");
  return "";
}

export const whoText = (r) => (r?.nombre ? `Os recomienda ${r.nombre}` : `Código ${r?.codigo || ""}`);

function banner(r) {
  const perk = perkText(r);
  if (!r?.ok || !perk || document.getElementById("ref-bar")) return;
  const bar = document.createElement("div");
  bar.id = "ref-bar";
  bar.className = "ref-bar";
  bar.setAttribute("role", "status");
  bar.innerHTML = `<span><span aria-hidden="true">🤝</span> ${esc(whoText(r))}: <b>${esc(perk)}</b>.</span>
    <button type="button" class="ref-bar__close" aria-label="Cerrar">×</button>`;
  bar.querySelector("button").addEventListener("click", () => bar.remove());
  document.body.prepend(bar);
}

// Al cargar: ?ref= (o ?codigo=) en la dirección.
(function capture() {
  try {
    const q = new URLSearchParams(location.search);
    const raw = q.get("ref") || q.get("codigo");
    if (raw && VALID.test(raw.trim())) remember(norm(raw));
  } catch { /* sin location */ }
  if (getRef()) checkRef().then(banner);
})();

// Campo «¿Os ha recomendado un profesional?» de un formulario de reserva: se rellena con el código
// que traen y dice qué les da al escribirlo.
export function wireRefField(input, hint) {
  if (!input) return;
  const code = getRef();
  if (code && !input.value) {
    input.value = code;
    input.closest("details")?.setAttribute("open", "");
  }
  const say = async () => {
    const v = norm(input.value);
    if (!hint) return;
    if (v.length < 3) { hint.textContent = ""; return; }
    const r = await checkRef(v);
    if (norm(input.value) !== v) return;
    hint.textContent = r?.ok ? (perkText(r) ? `${whoText(r)}: ${perkText(r)}.` : `${whoText(r)}.`) : "No encontramos ese código. Revisadlo o dejadlo en blanco.";
    hint.classList.toggle("is-bad", !r?.ok);
  };
  let t = 0;
  input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(say, 450); });
  if (input.value) say();
}
