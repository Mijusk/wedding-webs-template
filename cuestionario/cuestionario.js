// Cuestionario de la pareja: /cuestionario/<código del pedido>.
// Luis les manda este enlace (panel › cliente o boda › «Mandar el cuestionario») para que cuenten cómo
// quieren su web: estilo, datos del día, secciones, detalles y su toque. A la derecha (arriba en el
// móvil) ven SU web en un móvil, con su estilo, que cambia mientras escriben.
//
// Sin cambios en la base de datos: se manda como un mensaje más del pedido (/api/pedido, accion
// «cambio», tipo «correccion», que nunca cuenta como ronda), empezando por «Cuestionario de la pareja».
// El panel lo enseña en la boda › «Lo que nos han contado» y va entero en «Pedir a Claude»
// (panel/js/claude.js). Mientras lo rellenan, se guarda en este navegador por si cierran la página.
import { makeCatalog } from "/studio/app/catalog.js";
import { showInFrame } from "/studio/app/preview.js";

export const PREFIX = "Cuestionario de la pareja";
const CODE = /^[2-9A-HJKMNP-Z]{8}$/;
const app = document.getElementById("app");
const params = new URLSearchParams(location.search);
const norm = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const pretty = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const code = norm(decodeURIComponent(location.pathname.replace(/^\/cuestionario\/?/, "").replace(/\/$/, "")) || params.get("c"));
const KEY = `ww-cuestionario-${code}`;

const COLORS = [
  ["Blanco y oro", "#e9dcc0"], ["Verde salvia", "#9fae95"], ["Terracota", "#c47a5a"], ["Azul marino", "#22344f"],
  ["Rosa empolvado", "#e2bcbc"], ["Burdeos", "#6e2338"], ["Lavanda", "#b7a9cf"], ["Negro", "#1d1b1f"],
];
const GIFTS = ["Número de cuenta", "Lista de bodas", "Sin regalo", "Aún no lo sabemos"];
const STEPS = ["estilo", "dia", "secciones", "detalles", "toque", "fotos"];

let studio, catalog, order, state, step = 0, frame, previewTimer;

start();

async function start() {
  if (!CODE.test(code)) return fatal("Este enlace no parece completo. Pedidnos otro y os lo mandamos.");
  try {
    const [res, st] = await Promise.all([
      fetch(`/api/pedido?c=${code}`, { cache: "no-store" }),
      fetch("/studio/studio.json").then((r) => r.json()),
    ]);
    if (res.status === 404) return fatal("No encontramos este pedido. Revisad que el enlace esté entero.");
    if (!res.ok) throw new Error(res.status);
    order = (await res.json()).pedido;
    studio = absolute(st);
    catalog = makeCatalog(studio);
  } catch {
    return fatal("Ahora mismo no podemos abrir el cuestionario. Volved a intentarlo en un rato.");
  }
  state = load() || initial();
  render();
}

// studio.json trae direcciones relativas a /studio/: aquí estamos en otra carpeta.
function absolute(st) {
  const base = new URL("/studio/", location.origin);
  const templates = Object.fromEntries(Object.entries(st.templates).map(([k, t]) => [k, { ...t, url: new URL(t.url, base).href }]));
  return { ...st, templates, demoPhotos: { ...st.demoPhotos, folder: new URL(st.demoPhotos?.folder || "demo/", base).href } };
}

const available = () => studio.styles.filter((s) => s.status === "available");
const styleById = (id) => available().find((s) => s.id === id);
const startStyle = () => styleById(order.style) || available().find((s) => s.template === order.template && s.theme === order.theme) || available()[0];
const isAtelier = () => order.plan?.code === "a-medida";
const sectionList = () => studio.sections?.list || {};
const fixed = (id) => Boolean(sectionList()[id]?.fixed);

function initial() {
  const [a = "", b = ""] = String(order.names || "").split(/\s+y\s+/);
  const style = startStyle();
  return {
    style: style.id, original: style.id,
    a, b, date: order.wedding_date || "", time: "", venue: "", city: "", party: "", bus: "", busText: "", deadline: "",
    sections: (order.sections || []).length ? [...order.sections] : null,
    schedule: "", story: "", travel: "", dresscode: "", liturgy: "", gift: "", giftText: "",
    colors: [], colorsText: "", phrase: "", dream: "", refs: "", avoid: "", other: "",
  };
}
function load() { try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); return s?.style ? s : null; } catch { return null; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sin guardar: no pasa nada */ } }

function fatal(msg) {
  app.className = "boot";
  app.removeAttribute("aria-busy");
  app.innerHTML = `<div><p>${esc(msg)}</p><p style="margin-top:16px"><a class="btn" href="/studio/">Ir a WeddingWebs</a></p></div>`;
}

// ── Pintar ──
function render() {
  app.className = "";
  app.removeAttribute("aria-busy");
  const paid = ["pagado", "en_produccion", "entregado"].includes(order.status);
  document.title = `${state.a || "Vuestra web"}${state.b ? ` y ${state.b}` : ""} · cuestionario · WeddingWebs`;
  app.innerHTML = `
    <header class="q-top"><a class="q-brand" href="/studio/"><img src="/studio/icono.svg" alt="">WeddingWebs</a>
      <span>Pedido ${esc(order.number)}</span></header>
    <section class="q-hero">
      <p class="eyebrow">${order.plan ? `Web de boda ${esc(order.plan.name)}` : "Vuestra web de boda"}</p>
      <h1 class="q-names" data-names></h1>
      <p class="q-lead">Contadnos cómo queréis vuestra web. Son 6 pasos cortos, unos 4 minutos, y la vais viendo cambiar en el móvil mientras contestáis.</p>
    </section>
    ${!paid && !["cancelado", "reembolsado"].includes(order.status) ? `<div class="q-notice"><p>Podéis rellenarlo ya. Para enviarlo, antes tiene que estar hecho el pago: <a href="/seguimiento/${pretty(code)}">ver vuestro pedido</a>.</p></div>` : ""}
    <main class="q-main">
      <div class="q-form" data-form></div>
      <aside class="q-stage" aria-label="Así va quedando vuestra web">
        <div class="phone" data-phone><div class="phone__screen"><span class="phone__notch"></span>
          <iframe title="Vuestra web" tabindex="-1" data-frame data-still></iframe><span class="phone__loading">Cargando vuestra web…</span></div>
          <span class="phone__flash"></span></div>
        <p class="q-stage__caption" data-caption></p>
        <button class="q-stage__close btn" type="button" data-close-big>Seguir</button>
        <span class="q-stage__tag" aria-hidden="true">Ver cómo queda</span>
      </aside>
    </main>`;
  frame = app.querySelector("[data-frame]");
  const stage = app.querySelector(".q-stage");
  stage.addEventListener("click", (e) => {
    if (!("mini" in stage.dataset)) return;
    if ("big" in stage.dataset && !e.target.closest("[data-close-big]") && e.target.closest(".phone")) return;
    if ("big" in stage.dataset) delete stage.dataset.big; else stage.dataset.big = "";
  });
  names();
  renderStep();
  preview(true);
}

function names() {
  const el = app.querySelector("[data-names]");
  if (el) el.innerHTML = state.a || state.b ? `${esc(state.a)}${state.b ? ` <span class="amp">&amp;</span> ${esc(state.b)}` : ""}` : "Vuestra web";
}

function renderStep() {
  const box = app.querySelector("[data-form]");
  const id = STEPS[step];
  box.innerHTML = `
    <p class="q-progress__label">Paso ${step + 1} de ${STEPS.length}</p>
    <div class="q-progress" aria-hidden="true">${STEPS.map((_, i) => `<span ${i <= step ? "data-on" : ""}></span>`).join("")}</div>
    <section class="q-step" data-step="${id}">${VIEWS[id]()}</section>
    <p class="q-error" role="alert" data-err></p>
    <div class="q-nav">
      ${step < STEPS.length - 1 ? `<button class="btn btn--primary" type="button" data-next>${step === 0 ? "Nos quedamos con este" : "Siguiente"}</button>`
        : `<button class="btn btn--primary" type="button" data-send>Enviar el cuestionario</button>`}
      ${step > 0 ? `<button class="btn btn--quiet" type="button" data-back>Atrás</button>` : ""}
    </div>
    <p class="q-saved">Se guarda solo en este móvil u ordenador mientras lo rellenáis.</p>`;
  bind(box);
  caption();
}

const field = (k, label, { hint = "", type = "text", rows = 0, ph = "", max = 600 } = {}) => `
  <div class="field"><label for="f-${k}">${label}${hint ? ` <span class="hint">${hint}</span>` : ""}</label>
    ${rows ? `<textarea id="f-${k}" data-k="${k}" rows="${rows}" maxlength="${max}" placeholder="${esc(ph)}">${esc(state[k])}</textarea>`
      : `<input id="f-${k}" data-k="${k}" type="${type}" maxlength="${max}" placeholder="${esc(ph)}" value="${esc(state[k])}">`}</div>`;
const chips = (k, options, { multi = false } = {}) => `<div class="chips" role="group">${options.map((o) => {
  const [label, color] = Array.isArray(o) ? o : [o];
  const on = multi ? state[k].includes(label) : state[k] === label;
  return `<button type="button" class="chip" aria-pressed="${on}" data-chip="${k}" data-v="${esc(label)}" ${multi ? "data-multi" : ""}>${color ? `<span class="chip__dot" style="background:${color}"></span>` : ""}${esc(label)}</button>`;
}).join("")}</div>`;

const VIEWS = {
  estilo() {
    const cur = styleById(state.style);
    const first = available().slice(0, 9);
    const list = first.some((s) => s.id === cur.id) ? first : [cur, ...first.slice(0, 8)];
    const groups = Object.fromEntries((studio.groups || []).map((g) => [g.id, g.name]));
    return `<h2>Vuestro estilo</h2>
      <p class="q-step__intro">${state.style === state.original ? "Este es el que elegisteis." : "Este es el que acabáis de elegir."} <b>${esc(cur.name)}</b>: ${esc(cur.description || "")}</p>
      <p class="q-step__intro">¿Os sigue gustando? Si queréis ver cómo quedaría otro, tocadlo y cambia en el móvil.</p>
      <div class="styles">${list.map((s) => `<button type="button" class="style-card" aria-pressed="${s.id === state.style}" data-style="${esc(s.id)}" style="--a:${s.swatch?.[0] || "#eee"};--b:${s.swatch?.[1] || "#333"}">
        ${s.id === state.original ? `<span class="style-card__now">El vuestro</span>` : ""}
        <span class="style-card__shot"><iframe title="Estilo ${esc(s.name)}" tabindex="-1" aria-hidden="true" data-thumb="${esc(s.id)}" data-still></iframe></span><span class="style-card__body"><span class="style-card__name">${esc(s.name)}</span>
        <span class="style-card__group">${esc(groups[s.group] || "")}</span></span></button>`).join("")}</div>
      <p class="q-more">¿Ninguno? <a href="/studio/plantillas.html" target="_blank" rel="noopener">Ver los ${available().length} estilos</a> y escribidnos el nombre en el último paso.</p>`;
  },
  dia() {
    return `<h2>El gran día</h2>
      <p class="q-step__intro">Lo básico que verán vuestros invitados. Si algo aún no lo sabéis, dejadlo en blanco.</p>
      <div class="q-fields">
        <div class="q-row">${field("a", "Nombre 1", { max: 40 })}${field("b", "Nombre 2", { max: 40 })}</div>
        <div class="q-row">${field("date", "Fecha", { type: "date" })}${field("time", "Hora de la ceremonia", { type: "time" })}</div>
        <div class="q-row">${field("venue", "Dónde es la ceremonia", { ph: "Iglesia de San Pedro, Finca El Olivar…", max: 120 })}${field("city", "Pueblo o ciudad", { max: 80 })}</div>
        ${field("party", "¿El convite es en otro sitio?", { hint: "(si es en el mismo, dejadlo en blanco)", ph: "Nombre y pueblo", max: 160 })}
        <div class="field"><span class="label">¿Habrá autobús para los invitados?</span>${chips("bus", ["Sí", "No", "Aún no lo sabemos"])}</div>
        <div data-if-bus ${state.bus === "Sí" ? "" : "hidden"}>${field("busText", "Horarios y paradas del autobús", { rows: 2, ph: "Sale a las 17:00 de la plaza Mayor y vuelve a las 3:00 y a las 6:00", max: 400 })}</div>
        ${field("deadline", "¿Hasta qué día pueden confirmar si van?", { type: "date", hint: "(normalmente un mes antes)" })}
      </div>`;
  },
  secciones() {
    const base = sectionsOrder();
    const on = chosenSections();
    return `<h2>¿Qué queréis en la web?</h2>
      <p class="q-step__intro">Tocad para poner o quitar. Lo veis al momento en el móvil. Podéis cambiarlo luego.
        La portada, la fecha y el lugar van siempre.</p>
      <div class="secs q-fields">${base.filter((id) => !fixed(id)).map((id) => {
        const s = sectionList()[id] || { name: id };
        const lock = fixed(id);
        return `<button type="button" class="sec-card" data-sec="${esc(id)}" aria-pressed="${on.includes(id)}" ${lock ? 'aria-disabled="true"' : ""}>
          <span class="sec-card__tick" aria-hidden="true">${on.includes(id) ? "✓" : ""}</span>
          <span class="sec-card__name">${esc(s.name)}${lock ? ` <span class="hint">· siempre</span>` : ""}</span>
          <span class="sec-card__hint">${esc(s.hint || (lock ? "Va en todas las webs" : ""))}</span></button>`;
      }).join("")}</div>`;
  },
  detalles() {
    const on = chosenSections();
    const parts = [];
    if (on.includes("schedule")) parts.push(field("schedule", "El horario del día", { rows: 4, ph: "18:00 Ceremonia\n19:30 Cóctel\n21:00 Cena\n00:00 Fiesta", max: 600 }));
    if (on.includes("story")) parts.push(field("story", "Vuestra historia", { hint: "(cómo os conocisteis, la pedida… unas líneas bastan)", rows: 4, max: 900 }));
    if (on.includes("travel")) parts.push(field("travel", "Cómo llegar y dónde dormir", { rows: 3, ph: "Hoteles cercanos, aparcamiento, aeropuerto…", max: 600 }));
    if (on.includes("dresscode")) parts.push(field("dresscode", "Cómo queréis que vayan vestidos", { rows: 2, ph: "Formal, de cóctel, tonos tierra, nada de blanco…", max: 300 }));
    if (on.includes("liturgy")) parts.push(field("liturgy", "Lecturas y música de la ceremonia", { rows: 3, max: 600 }));
    if (on.includes("gifts")) {
      parts.push(`<div class="field"><span class="label">El regalo</span>${chips("gift", GIFTS)}
        <span class="hint">El número de cuenta no lo pongáis aquí: os lo pedimos al revisar la propuesta.</span></div>`);
      parts.push(field("giftText", "Algo que queráis decir sobre el regalo", { hint: "(opcional)", rows: 2, ph: "«Vuestra presencia es el mejor regalo, pero si queréis…»", max: 300 }));
    }
    return `<h2>Los detalles</h2>
      <p class="q-step__intro">${parts.length ? "Solo de las partes que habéis elegido." : "Con las partes que habéis elegido no hace falta nada más aquí. ¡Siguiente!"}</p>
      <div class="q-fields">${parts.join("")}</div>`;
  },
  toque() {
    return `<h2>Vuestro toque</h2>
      <p class="q-step__intro">Lo que hace que la web sea vuestra y no de cualquiera.</p>
      <div class="q-fields">
        <div class="field"><span class="label">Los colores de vuestra boda <span class="hint">(los que queráis)</span></span>${chips("colors", COLORS, { multi: true })}</div>
        ${field("colorsText", "¿Otros colores o algún detalle?", { ph: "Las flores son paniculata y eucalipto…", max: 200 })}
        ${field("phrase", "Una frase, una canción o algo muy vuestro", { rows: 2, ph: "Nuestra canción, una frase que siempre decimos, el perro, el pueblo…", max: 400 })}
        ${isAtelier() ? field("dream", "¿Cómo os imagináis vuestra web?", { hint: "(Atelier: la hacemos a medida)", rows: 4, ph: "Como nuestra invitación de papel, muy floral, que se note que es en la playa…", max: 900 }) : ""}
        ${field("refs", "Algo que os guste como referencia", { hint: "(opcional: enlaces de Pinterest, Instagram, la invitación…)", rows: 2, max: 500 })}
        ${field("avoid", "Lo que no queréis de ninguna manera", { hint: "(opcional)", rows: 2, max: 300 })}
      </div>`;
  },
  fotos() {
    const photos = (studio.demoPhotos?.files || []).slice(0, 4).map((f) => `${studio.demoPhotos.folder}${f}`);
    const labels = ["Una para la portada", "Riendo, natural", "Vuestro sitio", "De detalle"];
    const contact = order.contact || {};
    const wa = contact.telefono ? `https://wa.me/${contact.telefono.replace(/\D/g, "").replace(/^(?!34)(\d{9})$/, "34$1")}?text=${encodeURIComponent(`Hola, os mando las fotos para la web del pedido ${order.number}.`)}` : null;
    return `<h2>Las fotos</h2>
      <p class="q-step__intro">Con 3 a 6 fotos vuestras basta. Así se ven en la web:</p>
      <div class="photos">${photos.map((src, i) => `<figure><img src="${esc(src)}" alt="" loading="lazy"><figcaption>${labels[i] || ""}</figcaption></figure>`).join("")}</div>
      <ul class="tips">
        <li>Las originales, mejor por email o con un enlace de Google Drive o WeTransfer: WhatsApp las comprime.</li>
        <li>Una horizontal y con aire alrededor para la portada.</li>
        <li>Con buena luz y en la que os guste cómo salís los dos.</li>
      </ul>
      <div class="q-nav" style="margin-top:16px">
        ${contact.email ? `<a class="btn" href="mailto:${esc(contact.email)}?subject=${encodeURIComponent(`Fotos para la web · pedido ${order.number}`)}">Mandarlas por email</a>` : ""}
        ${wa ? `<a class="btn" href="${wa}" target="_blank" rel="noopener">Por WhatsApp</a>` : ""}
      </div>
      <div class="q-fields">${field("other", "¿Algo más que debamos saber?", { hint: "(opcional)", rows: 3, max: 600 })}</div>`;
  },
};

const sectionsOrder = () => Object.keys(sectionList());
function chosenSections() {
  if (!state.sections) return defaultSections();
  return [...new Set([...sectionsOrder().filter(fixed), ...state.sections])];
}
let defaults = null;
function defaultSections() { return defaults || sectionsOrder().filter(fixed); }

// Las tarjetas de estilo llevan un trocito de su web de verdad, con sus nombres. De dos en dos,
// para no cargar el móvil.
let thumbRun = 0;
async function thumbs(box) {
  const run = ++thumbRun;
  const frames = [...box.querySelectorAll("[data-thumb]")];
  const fit = () => frames.forEach((f) => f.style.setProperty("--k", f.parentElement.offsetWidth / 390));
  fit();
  new ResizeObserver(fit).observe(box);
  const queue = [...frames];
  const worker = async () => {
    while (queue.length && run === thumbRun) {
      const f = queue.shift();
      const style = styleById(f.dataset.thumb);
      try {
        const config = await catalog.previewFor(style, { couple: [state.a, state.b], date: state.date, time: state.time, venue: state.venue, city: state.city, photos: [] });
        await showInFrame(f, studio.templates[style.template].url, config);
        f.closest(".style-card__shot").dataset.ready = "";
      } catch { /* se queda el color del estilo */ }
    }
  };
  await Promise.all([worker(), worker()]);
}

function bind(box) {
  if (box.querySelector("[data-thumb]")) thumbs(box);
  box.querySelectorAll("[data-k]").forEach((i) => i.addEventListener("input", () => {
    state[i.dataset.k] = i.value;
    save();
    if (["a", "b"].includes(i.dataset.k)) names();
    if (["a", "b", "date", "time", "venue", "city"].includes(i.dataset.k)) preview();
  }));
  box.querySelectorAll("[data-chip]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.chip, v = b.dataset.v;
    if ("multi" in b.dataset) state[k] = state[k].includes(v) ? state[k].filter((x) => x !== v) : [...state[k], v];
    else state[k] = state[k] === v ? "" : v;
    save();
    box.querySelectorAll(`[data-chip="${k}"]`).forEach((c) => c.setAttribute("aria-pressed", "multi" in c.dataset ? state[k].includes(c.dataset.v) : state[k] === c.dataset.v));
    if (k === "bus") box.querySelector("[data-if-bus]").hidden = state.bus !== "Sí";
  }));
  box.querySelectorAll("[data-style]").forEach((b) => b.addEventListener("click", () => {
    state.style = b.dataset.style;
    save();
    box.querySelector(".q-step").innerHTML = VIEWS.estilo();
    bind(box.querySelector(".q-step"));
    preview(true);
    caption();
    if (matchMedia("(max-width: 900px)").matches) app.querySelector("[data-phone]").scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  box.querySelectorAll("[data-sec]").forEach((b) => b.addEventListener("click", () => {
    if (fixed(b.dataset.sec)) return;
    const cur = chosenSections();
    state.sections = cur.includes(b.dataset.sec) ? cur.filter((x) => x !== b.dataset.sec) : [...cur, b.dataset.sec];
    save();
    const on = chosenSections().includes(b.dataset.sec);
    b.setAttribute("aria-pressed", on);
    b.querySelector(".sec-card__tick").textContent = on ? "✓" : "";
    preview();
  }));
  box.querySelector("[data-next]")?.addEventListener("click", () => go(step + 1));
  box.querySelector("[data-back]")?.addEventListener("click", () => go(step - 1));
  box.querySelector("[data-send]")?.addEventListener("click", send);
}

function go(n) {
  step = Math.max(0, Math.min(STEPS.length - 1, n));
  renderStep();
  mini();
  app.querySelector(".q-main").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

// En el móvil, a partir del paso 2 la web va en pequeñito en una esquina; al tocarla se ve en grande.
function mini() {
  const stage = app.querySelector(".q-stage");
  if (step > 0) stage.dataset.mini = ""; else { delete stage.dataset.mini; delete stage.dataset.big; }
}

function caption() {
  const s = styleById(state.style);
  const el = app.querySelector("[data-caption]");
  if (el) el.innerHTML = `Estilo <b>${esc(s.name)}</b>${state.style !== state.original ? " (el que estáis mirando ahora)" : ""}. Así va quedando vuestra web.`;
}

// ── La web en el móvil ──
async function preview(now = false) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const style = styleById(state.style);
    try {
      const config = await catalog.previewFor(style, {
        couple: [state.a, state.b], date: state.date, time: state.time, venue: state.venue, city: state.city, photos: [],
      });
      if (!state.sections && !defaults) defaults = (config.sections || []).filter((id) => id in sectionList());
      const on = chosenSections();
      config.sections = (config.sections || []).filter((id) => on.includes(id) || fixed(id) || !(id in sectionList()))
        .concat(on.filter((id) => !fixed(id) && !(config.sections || []).includes(id)));
      await showInFrame(frame, studio.templates[style.template].url, config);
      const phone = app.querySelector("[data-phone]");
      phone.dataset.ready = "";
      phone.dataset.flash = "";
      requestAnimationFrame(() => requestAnimationFrame(() => delete phone.dataset.flash));
    } catch (e) { console.warn("[cuestionario] vista previa", e); }
  }, now ? 0 : 350);
}

// ── Enviar ──
function message() {
  const s = styleById(state.style);
  const orig = styleById(state.original);
  const list = sectionList();
  const lines = (pairs) => pairs.filter(([, v]) => String(v || "").trim()).map(([l, v]) => `${l}: ${String(v).trim()}`).join("\n");
  const block = (title, body) => (body.trim() ? `${title}\n${body.trim()}` : "");
  const parts = [
    PREFIX,
    block("Estilo", state.style === state.original ? `${s.name} (el que eligieron)` : `Quieren cambiar a ${s.name} (antes ${orig?.name || state.original})`),
    block("El gran día", lines([
      ["Nombres", [state.a, state.b].filter(Boolean).join(" y ")], ["Fecha", state.date], ["Hora de la ceremonia", state.time],
      ["Ceremonia", [state.venue, state.city].filter(Boolean).join(", ")], ["Convite en otro sitio", state.party],
      ["Autobús", state.bus && `${state.bus}${state.bus === "Sí" && state.busText ? `. ${state.busText}` : ""}`], ["Confirmar asistencia hasta", state.deadline],
    ])),
    block("Partes de la web", chosenSections().filter((id) => !fixed(id)).map((id) => list[id]?.name || id).join(", ")),
    block("Detalles", lines([
      ["Horario", state.schedule && `\n${state.schedule}`], ["Su historia", state.story], ["Cómo llegar y dormir", state.travel],
      ["Vestimenta", state.dresscode], ["Lecturas y música", state.liturgy],
      ["Regalo", [state.gift, state.giftText].filter(Boolean).join(". ")],
    ])),
    block("Su toque", lines([
      ["Colores", [state.colors.join(", "), state.colorsText].filter(Boolean).join(". ")], ["Algo muy suyo", state.phrase],
      ["Cómo se la imaginan", isAtelier() ? state.dream : ""], ["Referencias", state.refs], ["Lo que no quieren", state.avoid],
    ])),
    block("Algo más", state.other || ""),
  ].filter(Boolean);
  return parts.join("\n\n").slice(0, 4000);
}

async function send(e) {
  const btn = e.currentTarget;
  const err = app.querySelector("[data-err]");
  err.textContent = "";
  if (!state.a.trim() || !state.b.trim()) { err.textContent = "Faltan vuestros nombres (paso 2)."; return; }
  btn.disabled = true; btn.textContent = "Enviando…";
  try {
    const res = await fetch("/api/pedido", { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ accion: "cambio", c: code, tipo: "correccion", mensaje: message(), propuesta: null }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw Object.assign(new Error(data.error || res.status), { code: data.error || (res.status === 429 ? "demasiadas" : "") });
    try { localStorage.removeItem(KEY); } catch { /* da igual */ }
    done();
  } catch (ex) {
    btn.disabled = false; btn.textContent = "Enviar el cuestionario";
    err.innerHTML = ex.code === "no_pagado" ? `Para enviarlo, antes tiene que estar hecho el pago. Lo que habéis escrito se queda guardado aquí. <a href="/seguimiento/${pretty(code)}">Ver vuestro pedido</a>.`
      : ex.code === "demasiadas" ? "Habéis mandado muchos mensajes hoy. Probad mañana o escribidnos."
      : "No se ha podido enviar. Revisad la conexión y probad otra vez: lo escrito no se pierde.";
  }
}

function done() {
  const colors = ["#7d2a4b", "#e2bcbc", "#e9dcc0", "#9fae95", "#f1e3e8"];
  app.innerHTML = `<header class="q-top"><a class="q-brand" href="/studio/"><img src="/studio/icono.svg" alt="">WeddingWebs</a><span>Pedido ${esc(order.number)}</span></header>
    <section class="q-done">
      <p class="eyebrow">¡Recibido!</p>
      <h1>${esc(state.a)} <span style="color:var(--accent);font-style:italic">&amp;</span> ${esc(state.b)}</h1>
      <p>Gracias. Ya tenemos todo para ponernos con vuestra web. Os avisamos en cuanto esté la primera versión.</p>
      <p>Si aún no nos habéis mandado las fotos, por email o con un enlace de Google Drive o WeTransfer.</p>
      <div class="q-nav"><a class="btn btn--primary" href="/seguimiento/${pretty(code)}">Ver vuestro pedido</a></div>
    </section>
    ${Array.from({ length: 28 }, (_, i) => `<span class="petal" aria-hidden="true" style="left:${(i * 37) % 100}vw;--c:${colors[i % colors.length]};--d:${4 + (i % 5)}s;--delay:${(i % 7) * .25}s;--x:${(i % 2 ? 1 : -1) * (20 + (i * 13) % 60)}px;--r:${200 + i * 23}deg"></span>`).join("")}`;
  scrollTo({ top: 0 });
}
