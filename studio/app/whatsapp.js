// Botón fijo de WhatsApp (abajo a la derecha) del escaparate.
//
// Al pulsarlo se abre una tarjetita con un mensaje ya escrito («¿me pasáis más información?»), que
// pueden cambiar. «Enviar por WhatsApp» abre WhatsApp (wa.me) con ese mensaje listo para mandar.
//
// Se configura en studio.json > whatsapp: number (con prefijo, solo cifras, p. ej. 34600111222),
// message (el mensaje predeterminado) y reply (la línea pequeña bajo el nombre). Sin número no sale.
//
// Medición: track() lo apunta en el Registro propio (y en Umami si la analítica está aceptada), y
// conversion("contacto") manda el evento Contact al píxel de Meta solo con la publicidad aceptada.
// Nunca se manda el texto del mensaje.
import { $, esc } from "./util.js";
import { track } from "./analytics.js";
import { conversion } from "./ads.js";

// Capas a pantalla completa: con ellas abiertas el botón sobra.
const LAYERS = ["#builder", "#picker", "#quiz", "#stage", "#loading", "#keep", "#gate"];

const ICON = `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false"><path fill="currentColor" d="M16.04 3C8.86 3 3.02 8.83 3.02 16c0 2.29.6 4.53 1.74 6.5L3 29l6.68-1.75A13 13 0 0 0 16.04 29C23.2 29 29.05 23.17 29.05 16S23.2 3 16.04 3Zm0 23.8c-1.95 0-3.86-.52-5.53-1.51l-.4-.24-3.96 1.04 1.06-3.86-.26-.4A10.76 10.76 0 0 1 5.26 16c0-5.94 4.84-10.77 10.78-10.77S26.8 10.06 26.8 16s-4.83 10.8-10.77 10.8Zm5.91-8.07c-.32-.16-1.92-.95-2.22-1.06-.3-.1-.51-.16-.73.17-.21.32-.84 1.05-1.03 1.27-.19.21-.38.24-.7.08-.33-.16-1.38-.51-2.62-1.62a9.8 9.8 0 0 1-1.81-2.25c-.19-.33-.02-.5.14-.66.15-.15.33-.38.49-.57.16-.19.21-.32.32-.54.11-.21.05-.4-.03-.57-.08-.16-.73-1.76-1-2.41-.26-.63-.53-.55-.73-.56h-.62c-.21 0-.56.08-.86.4-.3.33-1.13 1.11-1.13 2.7 0 1.6 1.16 3.13 1.32 3.35.16.21 2.28 3.48 5.52 4.88.77.33 1.37.53 1.84.68.77.25 1.48.21 2.03.13.62-.09 1.92-.78 2.19-1.54.27-.76.27-1.41.19-1.54-.08-.14-.3-.22-.62-.38Z"/></svg>`;

export function setupWhatsApp(studio) {
  const cfg = studio?.whatsapp || {};
  const number = String(cfg.number || "").replace(/\D/g, "");
  if (!number) return;
  const brand = studio?.brand?.name || "WeddingWebs";
  const message = cfg.message || "¡Hola! He visto vuestras webs de boda y me gustaría que me pasarais más información 😊";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "wa-btn";
  btn.setAttribute("aria-label", "Escribirnos por WhatsApp");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "wa-pop");
  btn.innerHTML = ICON;

  const pop = document.createElement("div");
  pop.className = "wa-pop";
  pop.id = "wa-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-labelledby", "wa-pop-title");
  pop.hidden = true;
  pop.innerHTML = `
    <div class="wa-pop__head">
      <span class="wa-pop__avatar" aria-hidden="true">${ICON}</span>
      <div>
        <p class="wa-pop__title" id="wa-pop-title">${esc(brand)}</p>
        <p class="wa-pop__sub">${esc(cfg.reply || "Os contestamos en el mismo día")}</p>
      </div>
      <button class="wa-pop__close" type="button" aria-label="Cerrar">×</button>
    </div>
    <div class="wa-pop__chat">
      <p class="wa-pop__hint">Os dejamos el mensaje escrito. Solo tenéis que darle a enviar:</p>
      <textarea class="wa-pop__bubble" rows="3" maxlength="600" aria-label="Vuestro mensaje">${esc(message)}</textarea>
    </div>
    <a class="wa-pop__send" target="_blank" rel="noopener">${ICON}<span>Enviar por WhatsApp</span></a>`;

  document.body.append(pop, btn);
  const text = $("textarea", pop);
  const send = $(".wa-pop__send", pop);
  const link = () => `https://wa.me/${number}?text=${encodeURIComponent(text.value.trim() || message)}`;
  const grow = () => { text.style.height = "auto"; text.style.height = `${text.scrollHeight}px`; };
  send.href = link();
  text.addEventListener("input", () => { send.href = link(); grow(); });

  const open = (v) => {
    pop.hidden = !v;
    btn.setAttribute("aria-expanded", String(v));
    btn.classList.toggle("is-open", v);
    if (v) { grow(); track("whatsapp_abierto"); }
  };
  btn.addEventListener("click", () => open(pop.hidden));
  $(".wa-pop__close", pop).addEventListener("click", () => { open(false); btn.focus(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) { open(false); btn.focus(); } });
  send.addEventListener("click", () => {
    send.href = link();
    conversion("contacto", { canal: "whatsapp", editado: text.value.trim() !== message ? "si" : "no" });
    setTimeout(() => open(false), 300);
  });

  // Fuera mientras está el aviso de cookies (ocupa la misma esquina) o una capa a pantalla completa.
  const update = () => {
    const busy = LAYERS.some((id) => { const el = $(id); return el && !el.hidden; });
    const hide = busy || !!document.querySelector(".cookies, .cookies-settings[open]");
    btn.hidden = hide;
    if (hide && !pop.hidden) open(false);
  };
  new MutationObserver(update).observe(document.body, { childList: true });
  LAYERS.forEach((id) => { const el = $(id); if (el) new MutationObserver(update).observe(el, { attributes: true, attributeFilter: ["hidden"] }); });
  update();
}
