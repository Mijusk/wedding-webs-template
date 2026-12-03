// Pinta una plantilla dentro de un iframe pasándole el config por postMessage
// (ver isPreview en js/config.js de la plantilla). El iframe avisa con "wedding:ready"
// al cargar; a partir de ahí, cambiar de config o de estilo es un mensaje, sin recargar.
const configs = new Map(); // iframe -> último config pedido
const waiting = new Map(); // iframe -> { done, timer, promise, expired } de la promesa de showInFrame
const TIMEOUT_MS = 20000;  // con mala conexión: mejor un aviso que una espera sin fin

// La primera web que se pinta (la del móvil de la portada o la suya) va antes que las miniaturas
// de los estilos: en el navegador de Instagram, cargar varias webs a la vez hacía que ninguna
// llegara a tiempo. firstPaint se cumple con la primera web lista o, como mucho, a los 6 s.
let markFirst;
export const firstPaint = new Promise((r) => { markFirst = r; setTimeout(r, 6000); });

addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.data?.type !== "wedding:ready") return;
  for (const [frame, config] of configs) {
    if (frame.contentWindow !== e.source) continue;
    frame.dataset.ready = "1";
    markFirst();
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

// Devuelve una promesa que se cumple cuando la plantilla ya tiene el config, o falla si no llega a cargar.
// En el navegador de Instagram/Facebook con mala cobertura, una web puede tardar más de 20 s. Antes,
// al pasar el tiempo se borraba la carga y la siguiente petición (cada pausa al escribir los nombres)
// la empezaba otra vez desde cero, así que en esas conexiones no llegaba a verse nunca. Ahora la carga
// sigue: la promesa falla para avisar, pero si la web llega tarde se pinta igual, y solo se vuelve a
// cargar desde cero si ya ha pasado otro plazo entero sin respuesta (la carga se ha quedado colgada).
export function showInFrame(frame, templateUrl, config) {
  configs.set(frame, config);
  const target = new URL(templateUrl, location.href);
  target.hash = "preview";
  if (frame.dataset.src === target.href && frame.dataset.ready) {
    holdStill(frame);
    send(frame, config);
    return Promise.resolve();
  }
  const pending = waiting.get(frame);
  const started = Number(frame.dataset.loadStarted) || 0;
  const stuck = Date.now() - started > TIMEOUT_MS * 2;
  if (frame.dataset.src === target.href && !stuck) {
    // Ya se está cargando esta misma web: se espera a esa carga (el config nuevo irá al llegar).
    if (pending && !pending.expired) return pending.promise;
  } else {
    frame.dataset.ready = "";
    frame.dataset.src = target.href;
    frame.dataset.loadStarted = String(Date.now());
    frame.src = target.href;
  }
  if (pending) clearTimeout(pending.timer); // si se pide otra antes de acabar, manda la última
  let entry;
  const promise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      entry.expired = true; // la carga sigue; la próxima petición espera con un plazo nuevo
      reject(new Error(`La plantilla no ha cargado a tiempo: ${target.pathname}`));
    }, TIMEOUT_MS);
    entry = { timer, done: () => { clearTimeout(timer); waiting.delete(frame); resolve(); } };
  });
  entry.promise = promise;
  waiting.set(frame, entry);
  return promise;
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
