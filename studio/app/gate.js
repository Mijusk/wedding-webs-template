import { $, sleep } from "./util.js";

// «Probar», último paso: la ven unos segundos (main.js > reveal) y después, para seguir viéndola, el
// móvil (os mandamos el enlace por WhatsApp), con la web desenfocada detrás. Siempre, salvo en los
// ejemplos y en los enlaces que les pasa su pareja. Se puede volver atrás, pero no seguir sin dejarlo.
let ctx = null;
let pending = null; // { resolve } mientras la tarjeta está a la vista

export function setupGate(context) {
  ctx = context; // { getState, onSave: async ({ phone }, state) => {}, onBack(), onView(), onShare() }
  const form = $("#gate-form"), err = $("#gate-error"), btn = $("#gate-submit");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const phone = String(d.phone || "").trim();
    const problem = phoneProblem(phone);
    if (problem) { err.textContent = problem; return $("#b-phone").focus(); }
    if (!d.consent) { err.textContent = "Marcad la casilla para que podamos mandárosla."; return $("#b-consent").focus(); }
    err.textContent = "";
    if (d.website) return; // campo trampa: un bot
    btn.disabled = true; btn.textContent = "Guardando…";
    try {
      await ctx.onSave({ phone }, ctx.getState());
      await unlock();
    } catch {
      err.textContent = "No hemos podido guardarla. Revisad la conexión y volved a intentarlo.";
    } finally {
      btn.disabled = false; btn.innerHTML = 'Ver nuestra web <span aria-hidden="true">→</span>';
    }
  });
  form.addEventListener("input", () => { err.textContent = ""; });
  // Tocar la web desenfocada de detrás no hacía nada (el registro lo marcaba como clic sin efecto):
  // ahora lleva al campo del móvil, con un pequeño aviso en la tarjeta.
  $("#gate").addEventListener("click", (e) => {
    if (e.target !== e.currentTarget) return;
    form.classList.remove("is-nudged");
    void form.offsetWidth;
    form.classList.add("is-nudged");
    $("#b-phone").focus();
  });
  // Sin dejar el móvil, se la pueden mandar a su pareja: su enlace se abre sin tarjeta (main.js).
  $("#gate-share").addEventListener("click", () => ctx.onShare?.());
  $("#gate-back").addEventListener("click", () => {
    hide();
    pending?.resolve(false);
    pending = null;
    ctx.onBack?.();
  });
}

// Lo que falla del móvil, o "" si vale (9 a 15 cifras; con prefijo o sin él).
export function phoneProblem(phone) {
  const digits = phone.replace(/\D/g, "");
  if (!phone) return "Dejadnos vuestro móvil: ahí os mandamos el enlace de vuestra web.";
  if (digits.length < 9 || digits.length > 15 || /[^\d\s+().-]/.test(phone)) return "Revisad el móvil: parece que le falta o le sobra algún número.";
  return "";
}

// Abre la tarjeta encima de su web. Devuelve true cuando ya la pueden ver (dejaron el móvil) y
// false si han vuelto atrás.
export function lockStage({ couple, styleName, after = false }) {
  const [a, b] = couple || [];
  // after: ya la han visto unos segundos (main.js > reveal); el título, como para guardarla.
  $("#gate-title").textContent = after
    ? (a && b ? `${a} & ${b}, ¿os la guardamos?` : "¿Os la guardamos?")
    : (a && b ? `${a} & ${b}, vuestra web ya está hecha` : "Vuestra web ya está hecha");
  $("#gate-lead").textContent = after
    ? "Para seguir viéndola, decidnos a qué móvil os la mandamos. Os llega el enlace por WhatsApp para verla y enseñarla cuando queráis."
    : "¿A qué móvil os la mandamos? Os llega el enlace por WhatsApp para verla y enseñarla cuando queráis.";
  $("#gate-kicker").textContent = styleName ? `Estilo ${styleName}` : "Vuestra web";
  $("#gate-error").textContent = "";
  $("#stage").classList.add("is-locked");
  $("#stage").classList.remove("is-unlocking");
  $("#gate").hidden = false;
  // En el móvil, sin abrir el teclado de golpe: primero que vean la tarjeta entera.
  if (!matchMedia("(pointer: coarse)").matches) setTimeout(() => $("#b-phone").focus({ preventScroll: true }), 400);
  return new Promise((resolve) => { pending = { resolve }; });
}

export const gateOpen = () => !$("#gate").hidden;

function hide() {
  $("#gate").hidden = true;
  $("#stage").classList.remove("is-locked");
}

async function unlock() {
  const stage = $("#stage");
  stage.classList.add("is-unlocking");
  $("#gate").classList.add("is-leaving");
  await sleep(matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420);
  $("#gate").hidden = true;
  $("#gate").classList.remove("is-leaving");
  stage.classList.remove("is-locked");
  await sleep(900);
  stage.classList.remove("is-unlocking");
  // «¡Guardada! Os la mando al…» lo dice ya la hoja de después (after.js, desde ctx.onView).
  pending?.resolve(true);
  pending = null;
  ctx.onView?.();
}

// Aviso pequeño arriba que se va solo.
let toastTimer = 0;
export function toast(html, ms = 3800) {
  const el = $("#stage-toast");
  el.innerHTML = html;
  el.hidden = false;
  el.classList.remove("is-out");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.add("is-out"); setTimeout(() => { el.hidden = true; }, 350); }, ms);
}
