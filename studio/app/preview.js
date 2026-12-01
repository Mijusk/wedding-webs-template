// Pinta una plantilla dentro de un iframe pasándole el config por postMessage
// (ver isPreview en js/config.js de la plantilla). El iframe avisa con "wedding:ready"
// al cargar; a partir de ahí, cambiar de config o de estilo es un mensaje, sin recargar.
const configs = new Map(); // iframe -> último config pedido
const waiting = new Map(); // iframe -> { done, timer } de la promesa de showInFrame
const TIMEOUT_MS = 20000;  // con mala conexión: mejor un aviso que una espera sin fin

addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.data?.type !== "wedding:ready") return;
  for (const [frame, config] of configs) {
    if (frame.contentWindow !== e.source) continue;
    frame.dataset.ready = "1";
    send(frame, config);
    waiting.get(frame)?.done();
  }
});

function send(frame, config) {
  frame.contentWindow?.postMessage({ type: "wedding:config", config }, location.origin);
}

// Las vistas previas que cambian mientras escriben (data-still: la del paso a paso y la de la
// portada) se pintan de nuevo con cada cambio, y la plantilla repetía su entrada (los nombres que
// suben, la foto que se asienta) a cada letra. La primera vez se ve la entrada; después, quieta.
function holdStill(frame) {
  if (!("still" in frame.dataset)) return;
  try {
    const doc = frame.contentDocument;
    if (!doc?.head || doc.getElementById("ww-still")) return;
    const style = doc.createElement("style");
    style.id = "ww-still";
    style.textContent = "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important}";
    doc.head.append(style);
  } catch { /* otra página: se deja como está */ }
}

// El tiempo de espera cuenta solo con la página a la vista: con la pestaña de fondo (el navegador de
// Instagram al volver a la app, el selector de fotos…) el móvil congela la carga, y al volver daba
// por perdidas webs que estaban cargando bien.
let shownMs = 0, shownSince = document.visibilityState === "visible" ? performance.now() : 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") shownSince = performance.now();
  else if (shownSince) { shownMs += performance.now() - shownSince; shownSince = 0; }
});
const visibleMs = () => shownMs + (shownSince ? performance.now() - shownSince : 0);

// Devuelve una promesa que se cumple cuando la plantilla ya tiene el config, o falla si no llega a cargar.
export function showInFrame(frame, templateUrl, config) {
  configs.set(frame, config);
  const target = new URL(templateUrl, location.href);
  target.hash = "preview";
  if (frame.dataset.src === target.href && frame.dataset.ready) {
    holdStill(frame);
    send(frame, config);
    return Promise.resolve();
  }
  frame.dataset.ready = "";
  frame.dataset.src = target.href;
  frame.src = target.href;
  clearTimeout(waiting.get(frame)?.timer); // si se pide otra antes de acabar, manda la última
  return new Promise((resolve, reject) => {
    const start = visibleMs();
    const entry = { reject };
    const check = () => {
      const used = visibleMs() - start;
      if (used < TIMEOUT_MS) { entry.timer = setTimeout(check, TIMEOUT_MS - used + 50); return; }
      waiting.delete(frame);
      frame.dataset.src = ""; // para que otro intento la vuelva a cargar
      reject(new Error(`La plantilla no ha cargado a tiempo: ${target.pathname}`));
    };
    entry.timer = setTimeout(check, TIMEOUT_MS);
    entry.done = () => { clearTimeout(entry.timer); waiting.delete(frame); resolve(); };
    waiting.set(frame, entry);
  });
}

// Vacía un iframe (libera la memoria de esa web). Si estaba cargando, su promesa falla con
// AbortError, que no es un error de la web: se descargó a propósito.
export function emptyFrame(frame) {
  const entry = waiting.get(frame);
  waiting.delete(frame);
  if (entry) { clearTimeout(entry.timer); entry.reject(Object.assign(new Error("descargada"), { name: "AbortError" })); }
  configs.delete(frame);
  frame.dataset.src = "";
  frame.dataset.ready = "";
  // A una página en blanco (no basta con quitar el src: el iPhone se quedaba la web en memoria).
  if (frame.getAttribute("src")) frame.src = "about:blank";
}

// Miniaturas: el iframe se pinta a tamaño real (data-base-width/height) y se escala al hueco.
const observer = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const base = Number(target.dataset.baseWidth);
    target.style.setProperty("--s", target.clientWidth / base);
  }
});

export function fitScaled(box) {
  const frame = box.querySelector("iframe");
  frame.style.width = `${box.dataset.baseWidth}px`;
  frame.style.height = `${box.dataset.baseHeight}px`;
  observer.observe(box);
}
