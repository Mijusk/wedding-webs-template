import { $ } from "./util.js";
import { showInFrame } from "./preview.js";
import { sameCouple } from "./wedding.js";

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
    showInFrame(frame, url, config).catch(() => {}); // si tarda, la carga sigue y se pinta al llegar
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
  // En el móvil, con el teclado abierto no se ve el móvil de la portada. Cuando lo cierran (sale el
  // foco de los nombres y no pasa al otro) con algún nombre puesto, la página baja una vez hasta su
  // web con sus nombres, sin tapar el botón.
  let shownPhone = false;
  const revealPhone = () => {
    if (shownPhone || matchMedia("(min-width: 701px)").matches || !(a.value.trim() || b.value.trim())) return;
    if (form.contains(document.activeElement)) return;
    shownPhone = true;
    const phone = frame.closest(".phone").getBoundingClientRect(), go = form.querySelector(".quick__go").getBoundingClientRect();
    const cookies = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--cookies-h")) || 0; // aviso sin contestar
    const need = phone.bottom - 8 - (innerHeight - cookies);
    if (need > 0) scrollBy({ top: Math.min(need, go.top - 66), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  [a, b].forEach((i) => i.addEventListener("blur", () => setTimeout(revealPhone, 350)));
  form.addEventListener("submit", () => { shownPhone = true; }); // han pulsado «Crear nuestra web»: nada de bajar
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
  [a, b].forEach((i) => i.addEventListener("input", () => { if (!missing()) { label.textContent = labelText; form.classList.remove("is-missing"); } syncGo(); }));

  // Ya tienen su web y la han cerrado: la portada la recuerda y el botón vuelve a ella (antes empezaba
  // otra vez el juego). Si cambian un nombre, vuelve a ser «Crear nuestra web».
  const go = form.querySelector(".quick__go"), goText = go.innerHTML;
  const hereText = "Vuestra web sigue aquí";
  let made = null; // los nombres de su web
  const isMade = () => sameCouple(made, names());
  function syncGo() {
    if (!made) return;
    go.innerHTML = isMade() ? 'Volver a nuestra web <span aria-hidden="true">→</span>' : goText;
    if (isMade()) label.textContent = hereText;
    else if (label.textContent === hereText) label.textContent = labelText;
  }
  return {
    paint,
    names,
    isMade,
    remember: (couple) => {
      made = couple;
      [a.value, b.value] = couple;
      form.classList.remove("is-missing");
      syncGo();
      paint().catch(() => {});
    },
    ready: () => !missing(),
    focus: () => focusName(missing() || a),
  };
}
