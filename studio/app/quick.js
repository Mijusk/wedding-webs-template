import { $ } from "./util.js";
import { showInFrame } from "./preview.js";

// Portada: según escriben sus nombres, el móvil de al lado ya es su web. Solo cambian los
// nombres (el resto es la web de ejemplo tal cual); al pulsar, sigue el paso a paso con ellos.
export function setupQuick({ style, url, withTheme, onStart }) {
  const form = $("#quick"), a = $("#q-a"), b = $("#q-b"), frame = $("#intro-frame");
  let base = null, timer = 0, shown = "";

  const names = () => [a.value.trim(), b.value.trim()];
  const paint = async (force = false) => {
    const [x, y] = names();
    const key = `${x}|${y}`;
    if (key === shown && !force) return;
    shown = key;
    base ||= await withTheme(style);
    const config = structuredClone(base);
    const couple = [x || base.event.couple[0], y || base.event.couple[1]];
    config.event.couple = couple;
    config.event.photoAlt = couple.join(" y ");
    showInFrame(frame, url, config).catch((e) => console.error("[WeddingWebs] móvil de la portada:", e));
    frame.title = `Vuestra web: ${couple.join(" y ")}`;
  };
  // En pantallas grandes el móvil queda por debajo del pliegue: con la primera letra, la página
  // baja lo justo para verlo sin perder de vista el campo. En el móvil no (el teclado manda).
  let revealed = false;
  const reveal = () => {
    if (revealed || !matchMedia("(min-width: 701px)").matches) return;
    revealed = true;
    const phone = frame.closest(".phone").getBoundingClientRect(), box = form.getBoundingClientRect();
    const need = phone.top + phone.height * 0.82 - innerHeight;
    if (need > 0) scrollBy({ top: Math.min(need, box.top - 90), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const later = () => { reveal(); clearTimeout(timer); timer = setTimeout(() => paint().catch(() => {}), 450); }; // en cuanto hacen una pausa, no a cada letra
  a.addEventListener("input", later);
  b.addEventListener("input", later);
  // Enter en el primer nombre pasa al segundo, no envía.
  a.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); b.focus(); } });

  // Se escriben aquí mismo (también en el móvil) y el botón lleva directo al juego. Si falta un
  // nombre, el campo vacío se marca y recibe el foco, sin salir de la portada.
  const label = $("#quick-label"), labelText = label.textContent;
  const missing = () => [a, b].find((i) => !i.value.trim());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const empty = missing();
    if (!empty) { label.textContent = labelText; form.classList.remove("is-missing"); return onStart(names()); }
    focusName(empty);
  });
  const focusName = (input) => {
    label.textContent = input === a && !b.value.trim() ? "Escribid vuestros dos nombres" : `Falta ${input === a ? "el primer" : "el segundo"} nombre`;
    form.classList.remove("is-missing"); void form.offsetWidth; form.classList.add("is-missing");
    form.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    input.focus({ preventScroll: true });
  };
  [a, b].forEach((i) => i.addEventListener("input", () => { if (!missing()) { label.textContent = labelText; form.classList.remove("is-missing"); } }));
  return {
    paint,
    names,
    ready: () => !missing(),
    focus: () => focusName(missing() || a),
  };
}
