// Página de seguimiento de un pedido: /seguimiento/K7M3-Q9TX (o /seguimiento/ y escribir el código).
// Sin cuenta ni contraseña: el código es la llave. Habla solo con /api/pedido.
import { html, raw, render, $, $$, toast, fmtDate, fmtDateLong, fmtMoney } from "/panel/js/ui.js";
import { dataBlock, todoBlock, bindData, prepareData, withCoupleData } from "/seguimiento/datos.js";
import { setupConsent, openCookieSettings, allowed, onConsentChange } from "/studio/app/consent.js";
import { initRegistro, logEvent, hideWords, scanSections } from "/studio/app/registro.js";
import { PAY_CONSENT_TEXT } from "/lib/condiciones.js";

// Qué tocan en su página (solo con la analítica aceptada): ver track() más abajo y docs/REGISTRO.md.
const DETAIL = true;

const app = document.getElementById("app");
const CODE = /^[2-9A-HJKMNP-Z]{8}$/;
const norm = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const pretty = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
const params = new URLSearchParams(location.search);
// Recién reservada en el escaparate (?reservada=1): bienvenida y, si es Esencial, directos al pago.
// Se quita de la dirección para que al recargar o compartir no vuelva a salir.
const welcome = params.get("reservada") === "1";
if (welcome) {
  params.delete("reservada");
  const rest = params.toString();
  history.replaceState(null, "", location.pathname + (rest ? `?${rest}` : "") + location.hash);
}
let welcomed = false;
let sentToPay = false;
let catalog = null;

function codeFromUrl() {
  const fromPath = decodeURIComponent(location.pathname.replace(/^\/seguimiento\/?/, "").replace(/\/$/, ""));
  return norm(fromPath || params.get("c"));
}

async function api(body) {
  const res = await fetch("/api/pedido", { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw Object.assign(new Error(data.error || "error"), { code: data.error, data });
  return data;
}

// La primera carga cuenta como «han abierto su página» (se ve en su ficha del panel). Volver a
// cargar tras un cambio no cuenta, y desde un navegador del equipo (ha abierto el panel), tampoco.
let firstLoad = true;
const team = () => { try { return localStorage.getItem("ww-equipo") === "1"; } catch { return false; } };

async function fetchOrder(code) {
  const extra = team() ? "&equipo=1" : firstLoad ? "" : "&refresco=1";
  firstLoad = false;
  const res = await fetch(`/api/pedido?c=${encodeURIComponent(code)}${extra}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (res.status === 429) throw Object.assign(new Error("Demasiados intentos. Esperad unos minutos y volved a probar."), { code: "demasiadas" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Ahora mismo no podemos abrir vuestro pedido. Volved a intentarlo en un rato.");
  return data;
}

async function loadCatalog() {
  try { catalog ||= await fetch("/studio/studio.json").then((r) => r.json()); } catch { catalog = {}; }
  return catalog;
}

// ── Escribir el código ─────────────────────────────────────

function showEntry(error = "", value = "") {
  app.removeAttribute("aria-busy");
  app.className = "";
  document.title = "Seguimiento de vuestra web · WeddingWebs";
  render(app, html`<main class="login"><div class="login__card">
    <img class="login__mark" src="/studio/icono.svg" alt="">
    <div><h1>¿Cómo va vuestra web?</h1>
      <p class="muted">Escribid el código de vuestro pedido. Está en el email de confirmación y en el mensaje que os mandamos.</p></div>
    <form class="code-form" novalidate>
      <label class="sr-only" for="code">Código del pedido</label>
      <input class="code-input" id="code" name="code" placeholder="K7M3-Q9TX" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" value="${value}" required>
      <p class="error" role="alert">${error}</p>
      <button class="btn btn--primary" type="submit">Ver nuestro pedido</button>
    </form>
    <p class="fine">No hace falta cuenta ni contraseña. Si no encontráis el código, escribidnos y os lo volvemos a mandar.</p>
  </div></main>`);
  const input = $("#code");
  input.addEventListener("input", () => {
    const c = norm(input.value).slice(0, 8);
    input.value = c.length > 4 ? pretty(c.padEnd(8, " ")).trim() : c;
  });
  $(".code-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const c = norm(input.value);
    if (!CODE.test(c)) { $(".error").textContent = "El código tiene 8 letras y números, como K7M3-Q9TX."; return input.focus(); }
    history.pushState(null, "", `/seguimiento/${pretty(c)}`);
    start();
  });
  input.focus();
}

// ── El pedido ──────────────────────────────────────────────

async function start(poll = 0) {
  const code = codeFromUrl();
  if (!code) return showEntry();
  if (!CODE.test(code)) return showEntry("Ese código no parece correcto: tiene 8 letras y números, como K7M3-Q9TX.", code);
  let data;
  try {
    [data] = await Promise.all([fetchOrder(code), loadCatalog()]);
  } catch (e) {
    return showEntry(e.message, pretty(code));
  }
  if (!data) return showEntry("No encontramos ningún pedido con ese código. Revisad que esté bien escrito.", pretty(code));
  await prepareData(data.pedido, currentStyle(data.pedido));
  show(code, data.pedido, data.pagos, poll);
}

const STATUS = { pendiente: "Pendiente", hecho: "Hecho", descartado: "No se hará" };
const sectionName = (id) => catalog?.sections?.list?.[id]?.name || null;

// ── Su web, sus cambios y «Me la quedo» ───────────────────────
//
// La pareja ve su web en grande (la última versión que le mandamos o, antes, la que probó en el
// escaparate), puede verla en otro estilo, nos cuenta qué cambiar en una caja bien visible y, cuando
// le encanta, pulsa «Me la quedo» y paga. Antes de pagar puede pedir tantas rondas como incluya su
// tarifa (lo controla la base de datos). La web no se publica hasta que pagan.
// Arriba a la derecha, siempre: su web en pequeño, «Compartir» y «Escribidnos».

const ui = { view: null, device: "movil", picked: null, mode: "revisar", accepted: null };
let previews = [];
let keepWatch = null;
const isPaidStatus = (s) => ["pagado", "en_produccion", "entregado"].includes(s);
// Lo que pagan si se la quedan ahora: Completa sin cambios de diseño pedidos = Esencial (lo decide la base de datos).
const keepPrice = (p) => (p.keep_as_is ? p.keep_as_is.total_cents : Math.max(p.total_cents - p.paid_cents, 0));

function show(code, p, payments, poll) {
  app.removeAttribute("aria-busy");
  app.className = "couple track";
  document.title = `${p.names} · vuestra web · WeddingWebs`;
  previews.forEach((x) => x.destroy());
  previews = [];
  keepWatch?.disconnect();
  keepWatch = null;

  const due = Math.max(p.total_cents - p.paid_cents, 0);
  const paid = isPaidStatus(p.status);
  const closed = ["cancelado", "reembolsado"].includes(p.status);
  const published = Boolean(p.web?.published);
  const latest = p.proposals[p.proposals.length - 1] || null;
  const approved = Boolean(latest?.approved_at || p.approved_at);
  const pago = params.get("pago");
  const waiting = pago === "ok" && !paid && !closed;
  const [a, b] = String(p.names).split(" y ");
  const style = currentStyle(p);
  const contact = p.contact || {};
  if (!ui.view || (typeof ui.view === "number" && !p.proposals.some((x) => x.number === ui.view))) ui.view = defaultView(p);
  // Esencial se entrega tal cual: ya dijeron «Me la quedo» en el escaparate, así que van al pago.
  if (welcome && !welcomed) {
    welcomed = true;
    if (!approved && (p.payable || p.gratis) && p.rounds?.included === 0) ui.mode = "pagar";
  }
  // Vienen de un enlace de pago (/pagar/<código>): se les enseña el pago, con la casilla de las condiciones,
  // aunque aún no hayan pulsado «Me la quedo». Una vez: después pueden volver a los cambios.
  if ((pago === "condiciones" || pago === "gratis") && !sentToPay) {
    sentToPay = true;
    if (p.payable || p.gratis) ui.mode = "pagar";
  }
  const stage = closed ? "cerrado" : published ? "publicada" : (approved || ui.mode === "pagar") && (p.payable || p.gratis) ? "pagar" : approved ? "aprobada" : "revisar";

  render(app, html`
    <header class="couple__head"><div class="couple__inner track__inner">
      <div class="couple__top"><a class="couple__brand" href="/studio/"><img src="/studio/icono.svg" alt="">WeddingWebs</a>
        <span>Pedido ${p.number} · código <b class="track__code">${pretty(code)}</b></span></div>
      <div class="track__hero">
        <div>
          <h1 class="couple__names">${a}${b ? html` <span class="amp">&amp;</span> ${b}` : ""}</h1>
          <p class="couple__when">${p.plan ? html`Web de boda <b>${p.plan.name}</b>` : "Vuestra web de boda"}${style ? html` · estilo ${style.name}` : ""}${p.wedding_date ? html` · boda el ${fmtDateLong(p.wedding_date)}` : ""}</p>
        </div>
        <aside class="mini" aria-label="Vuestra web en pequeño">
          ${hasPreview(p) ? html`<button class="mini__phone" type="button" data-mini-open title="Ver vuestra web en grande"><iframe title="Vuestra web en pequeño" data-mini tabindex="-1" loading="lazy"></iframe></button>` : ""}
          <div class="mini__actions">
            <button class="btn btn--small" type="button" data-share>${raw(ICON.share)} Compartir</button>
            <button class="btn btn--small" type="button" data-write>${raw(ICON.chat)} Escribidnos</button>
          </div>
        </aside>
      </div>
      <div style="height:22px"></div>
    </div></header>

    <main class="couple__body"><div class="couple__inner track__inner track__body">
      ${welcome ? html`<section class="notice notice--ok welcome" id="bienvenida" role="status"><h2>¡Reservada! Esta es vuestra página</h2>
        <p>${p.rounds?.included === 0 ? "Aquí veis vuestra web, subís vuestras fotos y vuestros datos, y pagáis cuando queráis. La publicamos en cuanto esté pagada."
          : "Aquí veis vuestra web y nos contáis qué queréis cambiar. Subid también vuestras fotos y vuestros datos. Pagáis al final, cuando os encante."}
        Guardad este enlace, os sirve siempre: <b>${location.host}/seguimiento/${pretty(code)}</b></p></section>` : ""}
      ${pago === "ok" && paid ? html`<p class="notice notice--ok" role="status">¡Pago recibido! Os hemos mandado un email con la confirmación${p.invoices.length ? " y la factura" : ""}.</p>` : ""}
      ${waiting ? html`<p class="notice" role="status">${poll < 20 ? "Estamos confirmando el pago con el banco… (unos segundos)" : "El pago aún no nos ha llegado. Si en unos minutos no se actualiza, escribidnos."}</p>` : ""}
      ${pago === "cancelado" && !paid ? html`<p class="notice" role="status">No se ha completado el pago. Podéis intentarlo otra vez cuando queráis.</p>` : ""}
      ${pago === "gratis" && p.gratis ? html`<p class="notice notice--ok" role="status">Vuestra web va incluida: no tenéis que pagar nada. Solo falta que la confirméis aquí abajo.</p>` : ""}
      ${pago === "condiciones" && p.payable ? html`<p class="notice" role="status">Para pagar, marcad antes la casilla de las condiciones, justo encima del botón.</p>` : ""}
      ${closed ? html`<p class="notice">Este pedido está ${p.status === "reembolsado" ? "devuelto" : "cancelado"}. Si es un error, escribidnos.</p>` : ""}
      ${stage !== "cerrado" && stage !== "publicada" ? todoBlock(p) : ""}

      ${stage === "pagar" ? p.gratis ? freeBlock(p, approved) : payBlock(code, p, payments, due, approved) : ""}
      ${stage === "pagar" ? exampleBlock(p) : ""}
      ${stage === "pagar" ? extrasBlock(p) : ""}
      ${stage === "pagar" ? dataBlock(code, p) : ""}
      ${stage === "pagar" ? tierBlock(p, stage) : ""}
      ${stage === "publicada" ? html`<section class="keep keep--done" id="publicada"><h2>¡Vuestra web ya está en internet!</h2>
        <p>Ya podéis compartirla por WhatsApp o en la invitación.</p>
        <div class="btn-row"><a class="btn btn--primary" href="/b/${p.web.slug}" target="_blank" rel="noopener">Abrir vuestra web</a></div></section>` : ""}
      ${stage === "aprobada" ? html`<section class="keep keep--done" id="es-vuestra"><h2>¡Es vuestra!</h2>
        <p>${paid ? `Nos dijisteis «Me la quedo» y ya está ${p.total_cents > 0 ? "pagada" : "confirmada"}: la estamos publicando y os avisamos en cuanto esté en internet.` : "Nos dijisteis «Me la quedo». Os escribimos enseguida para el siguiente paso."}</p></section>` : ""}

      ${stage === "revisar" && hasPreview(p) ? reviewBlock(code, p, paid, latest) : ""}
      ${stage === "revisar" && !hasPreview(p) ? html`<section class="keep" id="preparando"><h2>Estamos preparando vuestra web</h2>
        <p>${p.promised_delivery_at ? html`Os mandamos la primera versión como tarde el <b>${fmtDateLong(p.promised_delivery_at)}</b>.` : "Os avisamos en cuanto tengamos la primera versión."} Mientras, contadnos aquí lo que queráis.</p></section>
        ${changesBlock(p, paid, latest)}` : ""}
      ${stage === "revisar" || stage === "aprobada" ? dataBlock(code, p) : ""}
      ${stage === "revisar" ? exampleBlock(p) : ""}
      ${stage === "revisar" ? extrasBlock(p) : ""}
      ${stage === "revisar" ? tierBlock(p, stage) : ""}

      <div class="track__grid">
        ${historyBlock(code, p, latest, stage)}
        <aside class="stack">
          ${p.couple_panel ? html`<section class="panel-block" id="invitados"><h2>Invitados y respuestas</h2>
            <p class="small muted" style="margin-bottom:12px">En vuestro panel apuntáis a los invitados, veis quién viene y descargáis el Excel para el catering. Os mandamos el enlace al email (por seguridad: ahí hay datos de vuestros invitados).</p>
            <button class="btn" type="button" data-panel>Mandadme el enlace a mi email</button>
            <p class="small" data-panel-msg role="status" style="margin-top:8px"></p></section>` : ""}
          ${orderBlock(code, p, paid)}
          ${stage === "aprobada" || stage === "publicada" ? exampleBlock(p, true) : ""}
          <section class="panel-block" id="dudas"><h2>¿Dudas?</h2>
            <p class="small muted" style="margin-bottom:12px">Escribidnos lo que sea y os contestamos enseguida.</p>
            <div class="btn-row">
              <button class="btn btn--small" type="button" data-write>Escribidnos</button>
              ${waUrl(contact) ? html`<a class="btn btn--small" href="${waUrl(contact)}?text=${encodeURIComponent(`Hola, os escribo por el pedido ${p.number}.`)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
              ${contact.email ? html`<a class="btn btn--small" href="mailto:${contact.email}?subject=${encodeURIComponent(`Pedido ${p.number}`)}">Email</a>` : ""}
            </div>
            <p class="fine" style="margin-top:12px">Guardad este enlace: con el código <b class="track__code">${pretty(code)}</b> veis vuestro pedido sin contraseña. No lo publiquéis en grupos.</p>
            ${DETAIL ? html`<p class="fine" style="margin-top:8px"><a href="/studio/legal.html#privacidad" target="_blank" rel="noopener">Privacidad</a> · <a href="#" data-cookies>Configurar cookies</a></p>` : ""}
          </section>
        </aside>
      </div>
    </div></main>

    ${stage === "revisar" && hasPreview(p) ? html`<div class="keep-bar" id="barra-me-la-quedo"><span class="keep-bar__text">${!p.payable ? "¿Os encanta así?" : p.keep_as_is ? html`¿Tal cual, sin cambios? <b>${fmtMoney(keepPrice(p))}</b>` : html`¿Os encanta así? <b>${fmtMoney(keepPrice(p))}</b>`}</span>
      <button class="btn btn--primary" type="button" data-keep>${raw(ICON.heart)} ${p.keep_as_is ? "Me la quedo así" : "Me la quedo"}</button></div>` : ""}`);

  mountPreviews(code, p);
  bind(code, p, latest, payments);
  if (waiting && poll < 20) setTimeout(() => start(poll + 1), 3000);
  if (pago && (paid || closed)) history.replaceState(null, "", location.pathname);
  track(code, p, { stage, paid, a, b });
}

// ── Registro de lo que tocan (Panel › Registro › «Su página de seguimiento») ──
// Solo con la analítica aceptada en el aviso de cookies (el mismo del escaparate) y sin unirlo a su
// pedido: ni sus nombres, ni su código, ni el número del pedido llegan al registro. Cuándo abren la
// página sí se apunta siempre en su pedido (lo hace /api/pedido): es parte del servicio.
let lastState = "", stateNow = null;
function track(code, p, { stage, paid, a, b }) {
  if (!DETAIL) return;
  hideWords(p.names, a, b, code, pretty(code), p.number, p.contact?.email, p.web?.slug);
  scanSections("#app section[id]");
  // En qué punto están al entrar y cada vez que cambia: así se lee qué hacen en cada momento.
  stateNow = { fase: stage, tarifa: p.plan?.name || "", versiones: p.proposals.length, pagada: paid, fotos: (p.photos || []).length };
  sendState();
}
// Solo con la analítica aceptada; si la aceptan después, se manda entonces (ver el arranque).
function sendState() {
  if (!stateNow || !allowed("analitica")) return;
  const key = Object.values(stateNow).join("|");
  if (key !== lastState) { lastState = key; seg("seg_estado", stateNow); }
}
const seg = (name, data) => { try { logEvent(name, data); } catch { /* el registro nunca rompe la página */ } };

// ── Qué se enseña ──────────────────────────────────────────

function currentStyle(p) {
  const all = catalog?.styles || [];
  return all.find((x) => x.id === p.style) || all.find((x) => x.template === p.template && x.theme === p.theme) || null;
}
const swatch = (s) => {
  const [c1, c2] = (Array.isArray(s.swatch) ? s.swatch : [s.swatch]).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c || ""));
  return c1 ? `linear-gradient(135deg, ${c1} 50%, ${c2 || c1} 50%)` : "var(--line-strong)";
};
const styleById = (id) => (catalog?.styles || []).find((x) => x.id === id) || null;
const hasPreview = (p) => Boolean((p.proposals.length && p.web?.slug) || p.trial || currentStyle(p));
function defaultView(p) {
  if (p.proposals.length && p.web?.slug) return p.proposals[p.proposals.length - 1].number;
  return p.trial ? "prueba" : "estilo";
}
function viewLabel(p, view) {
  if (typeof view === "number") return view === p.proposals[p.proposals.length - 1]?.number ? `Versión ${view} · la última` : `Versión ${view}`;
  if (view === "prueba") return "La que probasteis";
  if (String(view).startsWith("estilo:")) return `En estilo ${styleById(view.slice(7))?.name || ""}`;
  return "Vuestra web";
}

// Sus datos para pintar la web en cualquier estilo (con fotos de ejemplo).
function coupleData(p) {
  const c = p.couple || {};
  const [a, b] = String(p.names).split(" y ");
  return {
    couple: [c.a || a || "", c.b || b || ""], date: c.date || p.wedding_date || "2027-06-12", time: c.time || "18:00",
    venue: c.venue || "", city: c.city || "", photos: [],
  };
}

async function sourceFor(code, p, view) {
  const { newWeddingConfig, withSamplePhotos } = await import("/panel/js/catalogo.js");
  if (typeof view === "number") return { url: `/b/${encodeURIComponent(p.web.slug)}?propuesta=${view}&c=${code}` };
  const style = String(view).startsWith("estilo:") ? styleById(view.slice(7)) : currentStyle(p);
  // Lo que han puesto en «Vuestras fotos y vuestros datos» se ve al momento, también en otros estilos.
  if (view === "prueba" && p.trial && style) {
    return { template: style.template, config: withCoupleData(await withSamplePhotos({ ...p.trial, theme: p.trial.theme || style.theme }, style.template), p) };
  }
  if (!style) return null;
  return { template: style.template, config: withCoupleData(await newWeddingConfig(style, coupleData(p)), p) };
}

async function fill(frame, src, view) {
  if (!frame || !src) return;
  if (src.url) { frame.src = src.url; return; }
  const { livePreview } = await import("/panel/js/catalogo.js");
  const prev = livePreview(frame, src.template);
  prev.update(src.config);
  previews.push(Object.assign(prev, { view }));
}

async function mountPreviews(code, p) {
  try {
    const main = $("[data-frame]");
    const mini = $("[data-mini]");
    const [big, small] = await Promise.all([main ? sourceFor(code, p, ui.view) : null, mini ? sourceFor(code, p, defaultView(p)) : null]);
    await Promise.all([fill(main, big, ui.view), fill(mini, small, defaultView(p))]);
  } catch (e) {
    console.error("[WeddingWebs] vista previa", e);
  }
}

// Tras subir fotos o guardar datos: las vistas previas pintadas aquí se actualizan sin recargar.
async function refreshPreviews(code, p) {
  try {
    await Promise.all(previews.map(async (prev) => {
      const src = await sourceFor(code, p, prev.view);
      if (src?.config) prev.update(src.config);
    }));
  } catch (e) {
    console.error("[WeddingWebs] vista previa", e);
  }
}

// ── Revisar: su web en grande + «¿Qué queréis cambiar?» + «Me la quedo» ──

function reviewBlock(code, p, paid, latest) {
  const views = [...p.proposals].reverse().filter(() => p.web?.slug).map((x) => x.number);
  if (p.trial) views.push("prueba");
  if (!views.length) views.push("estilo");
  const isAlt = String(ui.view).startsWith("estilo:");
  const style = currentStyle(p);
  // El suyo primero; luego, en el orden del escaparate (los más bonitos arriba).
  const options = (catalog?.styles || []).filter((s) => s.status === "available").sort((x, y) => (y.id === style?.id) - (x.id === style?.id));
  const due = Math.max(p.total_cents - p.paid_cents, 0);
  return html`<div class="review">
    <section class="viewer" id="su-web" aria-labelledby="viewer-t">
      <div class="viewer__bar">
        <h2 id="viewer-t" class="sr-only">Vuestra web</h2>
        <div class="seg" role="group" aria-label="Qué versión ver">${views.map((v) => html`<button type="button" data-view="${v}" aria-pressed="${String(ui.view === v)}">${viewLabel(p, v)}</button>`)}
          ${isAlt ? html`<button type="button" aria-pressed="true">${viewLabel(p, ui.view)}</button>` : ""}</div>
        <div class="seg seg--device" role="group" aria-label="Cómo verla">
          <button type="button" data-device="movil" aria-pressed="${String(ui.device === "movil")}">Móvil</button>
          <button type="button" data-device="ordenador" aria-pressed="${String(ui.device === "ordenador")}">Ordenador</button></div>
      </div>
      ${isAlt ? html`<p class="viewer__alt"><span>Así quedaría en <b>${styleById(ui.view.slice(7))?.name}</b> ${p.photos?.length ? "con vuestros datos y vuestras fotos." : "con vuestros datos (las fotos son de ejemplo)."}</span>
        <span class="btn-row"><button class="btn btn--small btn--primary" type="button" data-pick="${ui.view.slice(7)}">Quiero este estilo</button>
        <button class="btn btn--small" type="button" data-view="${views[0]}">Volver a la mía</button></span></p>` : ""}
      ${sampleNote(p)}
      <div class="viewer__stage" data-device="${ui.device}"><div class="viewer__frame"><iframe title="Vuestra web" data-frame></iframe></div></div>
      ${options.length > 1 ? html`<div class="styles-strip" aria-label="Verla en otro estilo"><span class="small muted">¿Y en otro estilo?</span>
        <div class="styles-strip__list">${options.map((s) => html`<button type="button" class="chip" data-view="${style?.id === s.id ? views[0] : `estilo:${s.id}`}"
          aria-pressed="${String(ui.view === `estilo:${s.id}`)}"><span class="chip__dot" style="background:${swatch(s)}"></span>${s.name}${style?.id === s.id ? " · el vuestro" : ""}</button>`)}</div></div>` : ""}
    </section>

    <aside class="review__side">
      ${changesBlock(p, paid, latest, true)}
      <section class="keep" id="me-la-quedo" aria-labelledby="keep-t">
        <h2 id="keep-t">¿Os encanta así?</h2>
        ${p.keep_as_is ? html`<p class="keep__price"><b>${fmtMoney(p.keep_as_is.total_cents)}</b> <s>${fmtMoney(due)}</s></p>
          <p>${latest ? `Si os quedáis la versión ${latest.number} así, sin cambios de diseño,` : "Si os la quedáis tal cual la probasteis, sin cambios de diseño,"} es la web ${p.keep_as_is.name} y ${p.keep_as_is.total_cents > 0 ? html`pagáis <b>${fmtMoney(p.keep_as_is.total_cents)}</b>` : html`<b>no pagáis nada</b>`}.</p>
          <p class="small muted">Si pedís cambios de diseño, sigue siendo ${p.keep_as_is.from}: ${fmtMoney(due)}${p.rounds?.included ? `, con hasta ${p.rounds.included} rondas` : ""}.</p>`
        : html`<p>${latest ? `Si la versión ${latest.number} está perfecta, es vuestra.` : "Si ya os gusta tal cual, es vuestra."}${p.payable ? html` Pagáis al quedárosla: <b>${fmtMoney(due)}</b>.` : p.gratis ? html` Va incluida: <b>no pagáis nada</b>.` : " La publicamos tal cual."}</p>`}
        <button class="btn btn--primary btn--big" type="button" data-keep>${raw(ICON.heart)} Me la quedo</button>
        <p class="fine">No hace falta pedir cambios: este botón está siempre aquí.</p>
      </section>
    </aside>
  </div>`;
}

// Antes de la primera versión, si no nos han dado fecha o lugar, su web los lleva de ejemplo
// («12 de junio», «Aranjuez»…). Que no crean que es suyo: se dice y se piden ahí mismo, como
// corrección de datos (no gasta ronda). Simulación de 30 parejas, 2/12/2026.
function sampleNote(p) {
  if (p.proposals.length) return "";
  const noDate = !p.wedding_date, noVenue = !p.couple?.venue;
  if (!noDate && !noVenue) return "";
  const what = noDate && noVenue ? "La fecha y el lugar que veis son" : noDate ? "La fecha que veis es" : "El lugar que veis es";
  return html`<p class="viewer__alt viewer__sample" role="note"><span>${what} <b>de ejemplo</b>. Contadnos ${noDate && noVenue ? "los vuestros" : "el vuestro"} y lo ponemos: no cuenta como cambio.</span>
    <span class="btn-row"><button class="btn btn--small btn--primary" type="button" data-sample="${noDate && noVenue ? "ambos" : noDate ? "fecha" : "lugar"}">Poner ${noDate && noVenue ? "fecha y lugar" : noDate ? "nuestra fecha" : "nuestro lugar"}</button></span></p>`;
}

function changesBlock(p, paid, latest, big = false) {
  const rounds = p.rounds || {};
  const anyChange = p.requests.some((r) => r.kind === "cambio" && r.proposal === latest?.number && r.status !== "descartado");
  const left = rounds.included == null ? null : rounds.included - rounds.used;
  const canChange = rounds.included !== 0 && (!latest || rounds.included == null || anyChange || left > 0);
  const hint = rounds.included === 0 ? "Vuestra tarifa se entrega tal cual: podéis corregir datos y erratas cuando queráis."
    : !latest ? "Contadnos lo que tengáis en mente. Antes de la primera versión no cuenta como ronda."
    : rounds.included == null ? ""
    : anyChange ? `Seguís en la ronda ${rounds.used} de ${rounds.included}: podéis añadir más cosas.`
    : left > 0 ? `Sería la ronda ${rounds.used + 1} de ${rounds.included}${paid ? "" : " (antes de pagar también)"}.`
    : `Ya habéis usado las ${rounds.included} rondas de vuestra tarifa. Para más, escribidnos.`;
  const picked = ui.picked ? styleById(ui.picked) : null;
  // Lo que ya nos han mandado para la próxima versión: que vean que ha llegado.
  const sent = p.requests.filter((r) => r.status === "pendiente" && r.kind !== "consulta" && (latest ? r.proposal === latest.number : r.proposal == null));
  const short = (t) => { const s = String(t || "").replace(/\s+/g, " ").trim(); return s.length > 140 ? `${s.slice(0, 140)}…` : s; };
  return html`<section class="changes${big ? " changes--big" : ""}" id="cambios" aria-labelledby="req-t">
    ${sent.length ? html`<div class="sent" role="status">
      <p class="sent__title">${raw("&#10003;")} ${ui.justSent ? "¡Enviado! Lo tenemos" : "Recibido: lo tenemos"}</p>
      <ul class="sent__list">${sent.map((r) => html`<li>«${short(r.message)}» <small>${fmtDate(r.created_at)}</small></li>`)}</ul>
      <p class="small">${latest ? `Os mandamos la versión ${latest.number + 1} con ${sent.length === 1 ? "este cambio" : "estos cambios"}` : "Lo tenemos en cuenta para la primera versión"} y os avisamos. Si se os ocurre algo más, añadidlo aquí abajo.</p>
    </div>` : ""}
    <h2 id="req-t">${sent.length ? "¿Algo más?" : "¿Qué queréis cambiar?"}</h2>
    ${hint ? html`<p class="rounds">${hint}</p>` : ""}
    ${p.keep_as_is && canChange ? html`<p class="rounds">Con cambios de diseño, vuestra web es ${p.keep_as_is.from} (${fmtMoney(p.total_cents - p.paid_cents)}). Si os la quedáis sin cambios, ${p.keep_as_is.name}: ${fmtMoney(p.keep_as_is.total_cents)}. Corregir datos y erratas no cuenta como cambio.</p>` : ""}
    <form class="form stack" data-request novalidate style="gap:12px">
      ${picked ? html`<p class="picked">Estilo elegido: <b>${picked.name}</b> <button type="button" class="btn btn--quiet btn--small" data-unpick aria-label="Quitar el estilo elegido">Quitar</button></p>` : ""}
      <div class="field"><label class="sr-only" for="req-msg">¿Qué queréis cambiar?</label>
        <textarea id="req-msg" name="mensaje" rows="${big ? 8 : 5}" maxlength="3800" placeholder="Contádnoslo con vuestras palabras. Por ejemplo: «el color, más clarito», «quitad la sección de regalo», «el autobús sale a las 17:30»…"></textarea></div>
      <fieldset class="kind-pick kind-pick--row" style="border:0;padding:0;margin:0"><legend class="sr-only">Qué tipo de cambio es</legend>
        <label><input type="radio" name="tipo" value="cambio" ${canChange ? "checked" : "disabled"}><span>Cambio de diseño</span></label>
        <label><input type="radio" name="tipo" value="correccion" ${canChange ? "" : "checked"}><span>Solo datos o erratas</span><small>Siempre incluido</small></label>
      </fieldset>
      <p class="error" data-req-err role="alert"></p>
      <div class="btn-row"><button class="btn btn--primary" type="submit">Enviar cambios</button></div>
    </form>
  </section>`;
}

// ── El recorrido: versiones y lo que nos habéis pedido ────────

function historyBlock(code, p, latest, stage) {
  const reqs = p.requests || [];
  const items = [];
  if (p.trial) items.push({ title: "La que probasteis", text: "Vuestra web en el escaparate, con vuestros datos.", view: "prueba", state: "hecho" });
  const before = reqs.filter((r) => r.proposal == null);
  if (before.length) items.push({ title: "Lo que nos contasteis", reqs: before, state: "hecho" });
  // Cambios sin hacer sobre la última versión: la siguiente es la que estamos preparando.
  const pending = reqs.some((r) => r.status === "pendiente" && r.kind !== "consulta" && (latest ? r.proposal === latest.number : true));
  for (const x of p.proposals) {
    const on = reqs.filter((r) => r.proposal === x.number);
    items.push({
      title: `Versión ${x.number}`, n: x.number, date: x.sent_at, note: x.note, view: p.web?.slug ? x.number : null,
      text: x.approved_at ? html`<span class="status" data-s="hecha">Os la quedasteis el ${fmtDate(x.approved_at)}</span>` : x === latest ? "La última que os mandamos." : "",
      state: x === latest && !x.approved_at && !pending ? "ahora" : "hecho",
    });
    if (on.length) items.push({ title: on.some((r) => r.kind === "cambio") ? `Vuestros cambios sobre la versión ${x.number}` : `Lo que nos escribisteis`, reqs: on, state: "hecho" });
  }
  if (pending || (!latest && stage !== "publicada")) {
    items.push({
      title: `Versión ${(latest?.number || 0) + 1}`, n: (latest?.number || 0) + 1, state: "ahora",
      text: pending ? "La estamos preparando con vuestros cambios. Os avisamos en cuanto esté."
        : p.promised_delivery_at ? html`Os la mandamos como tarde el ${fmtDateLong(p.promised_delivery_at)}.` : "Os avisamos en cuanto esté.",
    });
  }
  if (!latest && p.approved_at) {
    items.splice(p.trial ? 1 : 0, 0, { title: "Os la quedasteis tal cual", text: html`<span class="status" data-s="hecha">El ${fmtDate(p.approved_at)}</span>`, state: "hecho" });
  }
  if (p.web?.published) items.push({ title: "Web publicada", text: "Ya está en internet.", state: "hecho" });
  return html`<section class="panel-block" id="recorrido" aria-labelledby="hist-t">
    <h2 id="hist-t">Vuestro recorrido</h2>
    <ol class="steps">${items.map((it) => html`<li class="step" data-state="${it.state}">
      <span class="step__dot" aria-hidden="true">${it.state === "hecho" ? raw("&#10003;") : it.n || raw("&bull;")}</span>
      <span class="step__title">${it.title}${it.date ? html` <span class="small muted">· ${fmtDate(it.date)}</span>` : ""}</span>
      <span class="step__text">${it.text || ""}${it.note ? html`<span class="proposal__note">${it.note}</span>` : ""}
        ${it.reqs ? html`<span class="reqs">${it.reqs.map((r) => html`<span class="request">
          <span class="request__msg">${r.message}</span>
          <span class="status" data-s="${r.status === "hecho" ? "hecha" : r.status === "descartado" ? "cancelada" : "borrador"}">${r.kind === "consulta" ? (r.status === "hecho" ? "Contestado" : "Mensaje") : STATUS[r.status] || r.status}</span>
          <span class="request__meta">${KIND[r.kind] || ""} · ${fmtDate(r.created_at)}</span>
          ${r.reply ? html`<span class="request__reply">${r.reply}</span>` : ""}</span>`)}</span>` : ""}
        ${it.view != null && stage === "revisar" ? html`<button class="btn btn--small btn--quiet step__action" type="button" data-view="${it.view}">Verla</button>` : ""}</span>
    </li>`)}</ol>
  </section>`;
}
const KIND = { cambio: "Cambio de diseño", correccion: "Datos o erratas", consulta: "Mensaje" };

// ── Pagar ─────────────────────────────────────────────────

// ── Su tarifa: hasta que pagan, se mueven entre Esencial, Completa y Atelier cuando quieran ──
// Si dijeron «Me la quedo» (sin cambios, Esencial) y luego quieren cambios, un botón grande los
// devuelve a la Completa y a la revisión. Lo que se puede y lo que no lo decide la base de datos.

const roundsText = (n) => (n === 0 ? "Tal cual, sin cambios de diseño" : n == null ? "Cambios de diseño" : n === 1 ? "1 ronda de cambios de diseño" : `${n} rondas de cambios de diseño`);
const tierPrice = (o) => `${o.from ? "desde " : ""}${fmtMoney(o.price_cents)}`;

// «Podéis enseñar nuestra web como ejemplo»: 10 € menos antes de pagar (con precio de lanzamiento).
// Lo que significa lo acordamos con Luis: web de WeddingWebs, Instagram y anuncios; nunca invitados ni
// contactos; nombres cambiados salvo que quieran los suyos; se puede quitar cuando quieran.
function exampleBlock(p, side = false) {
  const e = p.lanzamiento?.example;
  if (!e?.available) return "";
  const off = e.unpaid && e.discount_cents > 0 ? e.discount_cents : 0;
  const eur = (c) => (c % 100 ? fmtMoney(c) : `${c / 100} €`);
  return html`<section class="${side ? "panel-block" : "example"}" id="ejemplo" aria-labelledby="example-t">
    <h2 id="example-t">${off && !e.on ? `¿Nos dejáis enseñarla? ${eur(off)} menos` : "Vuestra web como ejemplo"}</h2>
    <label class="example__check"><input type="checkbox" data-example ${e.on ? "checked" : ""}>
      <span>Podéis enseñar nuestra web como ejemplo${off ? html` <b>(${eur(off)} menos)</b>` : ""}</span></label>
    <details class="example__what"><summary>¿Qué quiere decir?</summary>
      <ul>
        <li><b>Dónde:</b> en la web de WeddingWebs, en Instagram y en anuncios.</li>
        <li><b>Qué:</b> capturas o un vídeo de vuestra web, con vuestras fotos y el diseño.</li>
        <li><b>Nunca:</b> los datos de vuestros invitados ni vuestros teléfonos, emails o direcciones. Vuestros nombres los cambiamos por otros inventados (si preferís que salgan los vuestros, decídnoslo).</li>
        <li><b>Cuando queráis</b> lo quitáis aquí o nos escribís: la quitamos de nuestra web, no la usamos en nada nuevo y borramos las publicaciones que nos pidáis.${e.unpaid ? " Si lo quitáis antes de pagar, el descuento se quita." : " No os cobramos nada por quitarlo."}</li>
      </ul>
      <p class="fine"><a href="/studio/legal.html#ejemplo" target="_blank" rel="noopener">Condiciones y privacidad</a></p>
    </details>
  </section>`;
}

// «Precio de Navidad» hasta Reyes; después, «Precio especial» (Luis, 15-16/12/2026).
function launchTag(now = new Date()) {
  return now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 7) ? "Precio de Navidad" : "Precio especial";
}

// Extras (invitación con QR, dominio propio, segundo idioma, entrega en 24 h): hasta que pagan, los
// añaden o quitan aquí. El precio lo pone el servidor (tabla products). Pagado, no sale.
function extrasBlock(p) {
  const x = p.extras;
  const options = x?.options || [];
  if (!x?.editable || !options.length) return "";
  const eur = (c) => (c % 100 ? fmtMoney(c) : `${c / 100} €`);
  const on = options.filter((o) => o.on).length;
  return html`<section class="extras" id="extras" aria-labelledby="extras-t">
    <h2 id="extras-t">${on ? "Vuestros extras" : "¿Algún extra?"}</h2>
    <p class="small muted">Opcionales. Se suman a lo que pagáis al final, y podéis quitarlos hasta entonces.</p>
    <div class="extras__list">${options.map((o) => html`<label class="extra">
      <input type="checkbox" data-extra="${o.code}" ${o.on ? "checked" : ""}>
      <span class="extra__body"><b>${o.name}</b>${o.description ? html`<small>${o.description}</small>` : ""}</span>
      <span class="extra__price">+${eur(o.price_cents)}</span></label>`)}</div>
  </section>`;
}

function tierBlock(p, stage) {
  const t = p.tarifas;
  const options = t?.options || [];
  if (!t || t.locked || options.length < 2) return "";
  const cur = options.find((o) => o.current);
  // Sin cambios (Esencial) y ya en el pago: el botón grande para volver a pedir cambios.
  const back = stage === "pagar" && cur?.rounds === 0 ? options.find((o) => !o.current && o.rounds !== 0 && !o.blocked) : null;
  const why = (o) => (o.blocked === "cambios" ? `Ya nos habéis pedido cambios de diseño, y la ${o.name} es sin cambios.`
    : o.blocked === "rondas" ? `Ya habéis usado ${t.used} rondas de cambios y la ${o.name} incluye ${o.rounds}.` : "");
  return html`<section class="tiers" id="tarifa" aria-labelledby="tier-t">
    <div class="tiers__head"><h2 id="tier-t">${stage === "pagar" ? "¿Mejor otra tarifa?" : "Vuestra tarifa"}</h2>
      <p class="small muted">Hasta que paguéis, podéis cambiar de tarifa cuando queráis.</p></div>
    ${back ? html`<button class="btn btn--big tiers__back" type="button" data-tier="${back.code}">
      <span>No, queremos cambios: pasar a la ${back.name}</span><small>${tierPrice(back)} · ${roundsText(back.rounds).toLowerCase()}</small></button>` : ""}
    <div class="tiers__grid">${options.map((o) => html`<article class="tier${o.current ? " tier--current" : ""}">
      <h3>${o.name}${o.current ? html` <span class="tier__mine">La vuestra</span>` : ""}</h3>
      <p class="tier__price">${tierPrice(o)}${o.launch ? html` <span class="launch-tag">${launchTag()}</span>` : ""}</p>
      <p class="tier__rounds">${roundsText(o.rounds)}</p>
      ${(o.includes || []).length ? html`<ul class="tier__list">${o.includes.slice(0, 3).map((x) => html`<li>${x}</li>`)}</ul>` : ""}
      ${o.current ? "" : o.blocked ? html`<p class="small muted">${why(o)}</p>`
        : html`<button class="btn btn--small tier__btn" type="button" data-tier="${o.code}">Pasar a la ${o.name}</button>`}
    </article>`)}</div>
  </section>`;
}

// La casilla de las condiciones, encima de las formas de pago: sin marcarla no se puede pagar con Stripe
// ni avisar de un Bizum o una transferencia (TRLGDCU art. 98 y 103 a): aceptan y piden empezar ya).
// Los datos de Bizum y transferencia llegan del servidor al marcarla (accion: "aceptar"); si ya consta en
// su pedido, llegan con la página y la casilla sale marcada.
const isAccepted = (p) => Boolean(ui.accepted ?? p.condiciones_aceptadas) && !p.manual_bloqueado;
const manualKinds = (p) => p.manual_payment || p.manual_bloqueado || {};
const manualOpen = (p) => (isAccepted(p) && p.manual_payment) || null;

// error: lo que dice si intentan seguir sin marcarla.
function acceptBox(p, error = "Marcad antes esta casilla para pagar.") {
  const [before, after] = PAY_CONSENT_TEXT.split("condiciones de contratación");
  return html`<label class="pay__accept"><input type="checkbox" data-accept ${isAccepted(p) ? "checked" : ""} ${manualMessage(p) ? raw('aria-describedby="pay-manual-msg"') : ""}>
    <span>${before}<a href="/studio/legal.html#condiciones" target="_blank" rel="noopener">condiciones de contratación</a>${after}</span></label>
    <p class="pay__accept-error" data-accept-error role="alert" hidden>${error}</p>`;
}

// A 0 € (web incluida con el código de un profesional): la misma casilla y un botón, sin formas de pago.
function freeBlock(p, approved) {
  return html`<section class="pay" id="pago" aria-labelledby="pay-t">
    <div class="pay__head">
      <h2 id="pay-t">¡Es vuestra! No tenéis que pagar nada</h2>
      <p class="pay-box__amount">${fmtMoney(0)}</p>
      <p class="small muted">Vuestra web va incluida. En cuanto la confirméis, ${approved ? "la publicamos" : "nos ponemos con ella"} y os mandamos un email con las condiciones.</p>
    </div>
    ${acceptBox(p, "Marcad antes esta casilla para confirmar.")}
    <div><button class="btn btn--primary btn--big" type="button" data-confirm-free>Confirmar nuestra web</button></div>
    ${!approved ? html`<p class="small" style="margin-top:14px"><button class="btn btn--quiet btn--small" type="button" data-back-review>Al final queremos cambiar algo</button></p>` : ""}
  </section>`;
}

function manualMessage(p) {
  const k = manualKinds(p);
  if (!k.bizum && !k.iban) return "";
  if (manualOpen(p)) return "Aquí abajo tenéis los datos para pagar.";
  return k.bizum && k.iban ? "El teléfono para el Bizum y la cuenta para la transferencia salen al aceptar las condiciones."
    : k.bizum ? "El teléfono para el Bizum sale al aceptar las condiciones." : "La cuenta para la transferencia sale al aceptar las condiciones.";
}

const copyBtn = (value, label) => html`<button class="btn btn--small btn--quiet" type="button" data-copy="${value}" aria-label="Copiar ${label}">Copiar</button>`;

function manualWays(p) {
  const m = manualOpen(p) || {};
  return html`${m.bizum ? html`<div class="pay__way"><h3>Bizum</h3>
        <p class="pay__data"><b>${m.bizum}</b> ${copyBtn(m.bizum.replace(/\s/g, ""), "el teléfono")}</p>
        <p class="small muted">Concepto: <b>${p.number}</b></p></div>` : ""}
      ${m.iban ? html`<div class="pay__way"><h3>Transferencia</h3>
        <p class="pay__data"><b class="track__code">${m.iban}</b> ${copyBtn(m.iban.replace(/\s/g, ""), "el IBAN")}</p>
        ${m.titular ? html`<p class="small muted">Titular: <b>${m.titular}</b></p>` : ""}
        <p class="small muted">Concepto: <b>${p.number}</b> ${copyBtn(p.number, "el concepto")}</p></div>` : ""}`;
}

function manualFoot(p) {
  const told = (p.requests || []).find((r) => r.kind === "consulta" && /^Ya hemos pagado/.test(r.message) && r.status === "pendiente");
  return told ? html`<p class="notice" role="status">Nos avisasteis el ${fmtDate(told.created_at)}. En cuanto lo veamos, se actualiza aquí y os llega la factura.</p>`
    : manualOpen(p) ? html`<button class="btn" type="button" data-paid-manual>Ya hemos pagado por Bizum o transferencia</button>` : "";
}

function payBlock(code, p, payments, due, approved) {
  const k = manualKinds(p), manual = Boolean(k.bizum || k.iban);
  return html`<section class="pay" id="pago" aria-labelledby="pay-t">
    <div class="pay__head">
      <h2 id="pay-t">¡Es vuestra! Solo falta el pago</h2>
      <p class="pay-box__amount">${fmtMoney(due)}${p.lanzamiento?.launch ? html` <span class="launch-tag">${launchTag()}</span>` : ""}</p>
      <p class="small muted">Cuando nos llegue, ${approved ? "la publicamos" : "nos ponemos con ella"} y os mandamos la factura.</p>
    </div>
    ${payments || manual ? acceptBox(p) : ""}
    ${manual ? html`<p class="pay__manual-msg" id="pay-manual-msg" role="status">${manualMessage(p)}</p>` : ""}
    <div class="pay__ways">
      ${payments ? html`<div class="pay__way"><h3>Con tarjeta</h3>
        <a class="btn btn--primary" href="/api/pedido?c=${code}&amp;pagar=1" data-pay>Pagar ${fmtMoney(due)}</a>
        <p class="fine">Pago seguro con Stripe. Al terminar volveréis aquí.</p></div>` : ""}
      ${manual ? html`<div class="pay__manual" data-manual>${manualWays(p)}</div>` : ""}
      ${!payments && !manual ? html`<div class="pay__way"><p>Escribidnos y os decimos cómo pagar.</p>
        <button class="btn btn--primary" type="button" data-write>Escribidnos</button></div>` : ""}
    </div>
    ${manual ? html`<div class="pay__foot" data-manual-foot>${manualFoot(p)}</div>` : ""}
    ${!approved ? html`<p class="small" style="margin-top:14px"><button class="btn btn--quiet btn--small" type="button" data-back-review>Al final queremos cambiar algo</button></p>` : ""}
  </section>`;
}

// La línea de descuento de un profesional (la pone la base de datos: app.partner_refresh).
const PARTNER_LINE = /^(Descuento: os recomienda|Descuento: código|Incluida por) /;

function orderBlock(code, p, paid) {
  const sections = (p.sections || []).map(sectionName).filter(Boolean);
  return html`<section class="panel-block" id="pedido"><h2>Vuestro pedido</h2>
    <div class="rows">${p.lines.map((l) => html`<div class="row"><span class="row__title" style="font-weight:500">${l.description}${l.quantity > 1 ? ` × ${l.quantity}` : ""}</span><span class="row__side">${fmtMoney(l.total_cents)}</span></div>`)}
      <div class="row"><span class="row__title">Total (IVA incluido)</span><span class="row__side"><b>${fmtMoney(p.total_cents)}</b></span></div></div>
    ${p.payable && !p.paid_cents && !p.lines.some((l) => PARTNER_LINE.test(l.description)) ? html`<form class="ref-form" data-ref-form>
      <label for="ref-code" class="small muted">¿Os ha recomendado un profesional (finca, planner, fotógrafo)? Poned su código:</label>
      <div class="ref-form__row"><input id="ref-code" name="codigo" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="24" required>
      <button class="btn btn--small" type="submit">Aplicar</button></div>
    </form>` : ""}
    <p class="small muted" style="margin-top:6px">${p.gratis ? "Va incluida: no pagáis nada." : paid ? `${p.total_cents > 0 ? "Pagado" : "Confirmado"}${p.paid_at ? ` el ${fmtDate(p.paid_at)}` : ""}.` : p.paid_cents ? `Pagado: ${fmtMoney(p.paid_cents)}.` : p.keep_as_is ? `Se paga al quedárosla. Sin cambios de diseño: ${fmtMoney(p.keep_as_is.total_cents)} (${p.keep_as_is.name}).` : "Se paga al quedárosla."}</p>
    ${sections.length ? html`<p class="small muted" style="margin:14px 0 6px">Secciones</p><div class="chips">${sections.map((s) => html`<span class="tag">${s}</span>`)}</div>` : ""}
    ${p.invoices.length ? html`<p class="small muted" style="margin:14px 0 6px">Facturas</p><div class="rows">${p.invoices.map((f) => html`<div class="row">
      <a class="row__title" href="/api/factura?c=${code}&amp;n=${encodeURIComponent(f.number)}" target="_blank" rel="noopener">${f.number}</a>
      <span class="row__side small">${fmtDate(f.issued_at)} · ${fmtMoney(f.total_cents)}</span></div>`)}</div>` : ""}
  </section>`;
}

// ── Compartir y escribirnos ───────────────────────────────

const waUrl = (contact) => (contact.telefono ? `https://wa.me/${contact.telefono.replace(/\D/g, "").replace(/^(?!34)(\d{9})$/, "34$1")}` : null);

// El mismo enlace que «Mandádsela a vuestra pareja» del escaparate: su web con sus datos y su estilo,
// fotos de ejemplo y sin el código del pedido (con el código se puede pagar y pedir cambios).
function shareUrl(p) {
  const w = coupleData(p);
  const s = (String(ui.view).startsWith("estilo:") ? ui.view.slice(7) : ui.picked) || currentStyle(p)?.id;
  const full = p.couple?.date && p.couple?.time && p.couple?.venue;
  const data = { c: w.couple, d: p.couple?.date || undefined, t: p.couple?.time || undefined, v: w.venue || undefined, ci: w.city || undefined, s, ...(full ? {} : { p: 1 }) };
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${location.origin}/studio/#boda=${b64}`;
}

async function share(p) {
  const url = shareUrl(p);
  const text = "¡Mira cómo va a quedar nuestra web de boda!";
  if (navigator.share) {
    try { await navigator.share({ title: "Nuestra web de boda", text, url }); return; } catch (e) { if (e?.name === "AbortError") return; }
  }
  const { showDialog } = await import("/panel/js/ui.js");
  const dlg = showDialog(html`<div class="dlg"><h2>Compartir vuestra web</h2>
    <p class="muted">Se abre con vuestros datos y fotos de ejemplo. No lleva vuestro código: nadie puede pagar ni pedir cambios con él.</p>
    <div class="link-box"><input readonly value="${url}" aria-label="Enlace para compartir"><button class="btn btn--small" type="button" data-copy="${url}">Copiar</button></div>
    <div class="dlg__actions"><a class="btn btn--primary" href="https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}" target="_blank" rel="noopener">Mandar por WhatsApp</a>
      <button class="btn" type="button" data-close>Cerrar</button></div></div>`);
  bindCopy(dlg);
}

async function writeUs(code, p) {
  const { showDialog } = await import("/panel/js/ui.js");
  const contact = p.contact || {};
  const dlg = showDialog(html`<form class="dlg" method="dialog" data-write-form>
    <h2>Escribidnos</h2>
    <p class="muted">Una duda, el pago, una idea… Lo que sea. Os contestamos enseguida${waUrl(contact) ? " (o por WhatsApp, si lo preferís)" : ""}.</p>
    <div class="field"><label for="w-msg">Vuestro mensaje</label><textarea id="w-msg" name="mensaje" rows="5" maxlength="3800" required></textarea></div>
    <p class="error" data-write-err role="alert"></p>
    <div class="dlg__actions"><button class="btn btn--primary" type="submit">Enviar</button>
      ${waUrl(contact) ? html`<a class="btn" href="${waUrl(contact)}?text=${encodeURIComponent(`Hola, os escribo por el pedido ${p.number}.`)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
      <button class="btn" type="button" data-close>Cerrar</button></div>
  </form>`);
  dlg.querySelector("textarea").focus();
  dlg.querySelector("[data-write-form]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target, err = form.querySelector("[data-write-err]");
    const mensaje = form.mensaje.value.trim();
    if (mensaje.length < 3) { err.textContent = "Escribid vuestro mensaje."; return; }
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Enviando…";
    try {
      await api({ accion: "cambio", c: code, tipo: "consulta", mensaje, propuesta: null });
      dlg.close();
      toast("¡Recibido! Os contestamos enseguida.");
      start();
    } catch (ex) {
      btn.disabled = false; btn.textContent = "Enviar";
      err.textContent = ex.code === "demasiadas" ? "Habéis mandado muchos mensajes hoy. Si es urgente, por WhatsApp." : "No se ha podido enviar. Probad otra vez.";
    }
  });
}

function bindCopy(root = document) {
  $$("[data-copy]", root).forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "Copiado"; setTimeout(() => { b.textContent = "Copiar"; }, 1800); }
    catch { toast("No se ha podido copiar: mantened pulsado y copiad a mano."); }
  }));
}

// ── Botones ───────────────────────────────────────────────

function bind(code, p, latest, payments) {
  $$("[data-share]").forEach((b) => b.addEventListener("click", () => share(p)));
  $$("[data-write]").forEach((b) => b.addEventListener("click", () => writeUs(code, p)));
  bindCopy();
  // «Os falta»: lleva a cada tarjeta sin tocar la dirección (un #ancla recargaría la página).
  $$("[data-goto]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    seg("seg_ir_a", { a: a.dataset.goto });
    $(`#${a.dataset.goto}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  bindData(code, p, { onPreview: () => refreshPreviews(code, p) });

  // La barra de «Me la quedo» sale cuando la tarjeta «¿Os encanta así?» no está a la vista.
  const bar = $(".keep-bar"), card = $(".review__side .keep");
  if (bar && card && "IntersectionObserver" in window) {
    keepWatch = new IntersectionObserver(([e]) => bar.toggleAttribute("data-off", e.isIntersecting), { threshold: 0.5 });
    keepWatch.observe(card);
  }

  $$("[data-view]").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.view;
    ui.view = /^\d+$/.test(v) ? Number(v) : v;
    seg("seg_ver", { vista: /^\d+$/.test(v) ? "versión" : String(v).startsWith("estilo:") ? "otro estilo" : v === "prueba" ? "la que probaron" : v });
    show(code, p, payments, 0);
    $(".viewer")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  $$("[data-device]").forEach((b) => b.tagName === "BUTTON" && b.addEventListener("click", () => {
    ui.device = b.dataset.device;
    $(".viewer__stage").dataset.device = ui.device;
    $$("[data-device]").forEach((x) => x.tagName === "BUTTON" && x.setAttribute("aria-pressed", String(x.dataset.device === ui.device)));
  }));
  $("[data-pick]")?.addEventListener("click", (e) => {
    ui.picked = e.currentTarget.dataset.pick;
    const draft = $("#req-msg")?.value || "";
    show(code, p, payments, 0);
    $("#req-msg").value = draft;
    $("#cambios").scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => $("#req-msg").focus({ preventScroll: true }), 300);
  });
  $("[data-sample]")?.addEventListener("click", (e) => {
    const k = e.currentTarget.dataset.sample;
    seg("seg_datos_ejemplo", { falta: k });
    const msg = $("#req-msg"), fix = $('#cambios input[name="tipo"][value="correccion"]');
    if (fix) fix.checked = true;
    if (msg && !msg.value.trim()) msg.value = k === "ambos" ? "Nuestra fecha es el … y nos casamos en … (lugar y pueblo o ciudad)." : k === "fecha" ? "Nuestra fecha es el … a las …" : "Nos casamos en … (lugar y pueblo o ciudad).";
    $("#cambios")?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => { msg?.focus({ preventScroll: true }); const at = msg?.value.indexOf("…"); if (at >= 0) msg.setSelectionRange(at, at + 1); }, 300);
  });
  $("[data-unpick]")?.addEventListener("click", () => {
    const draft = $("#req-msg")?.value || "";
    ui.picked = null;
    show(code, p, payments, 0);
    $("#req-msg").value = draft;
  });
  $("[data-mini-open]")?.addEventListener("click", async () => {
    if ($(".viewer")) { ui.device = "movil"; return $(".viewer").scrollIntoView({ behavior: "smooth", block: "start" }); }
    const { showDialog } = await import("/panel/js/ui.js");
    const dlg = showDialog(html`<div class="dlg" style="justify-items:center"><h2 style="justify-self:start">Vuestra web</h2>
      <div class="device" style="height:min(720px,76vh)"><iframe title="Vuestra web" data-dlg-frame></iframe></div>
      <div class="dlg__actions" style="justify-self:stretch"><button class="btn" type="button" data-close>Cerrar</button></div></div>`);
    fill(dlg.querySelector("[data-dlg-frame]"), await sourceFor(code, p, defaultView(p)), defaultView(p));
  });

  // «Me la quedo»: con versión, la aprueban; sin pagar, pasan a pagar; pagada, la publicamos.
  // Completa sin cambios de diseño: se la quedan como Esencial (más barata), también antes de la primera
  // versión (tal cual la probaron en el escaparate).
  $$("[data-keep]").forEach((b) => b.addEventListener("click", async () => {
    const { confirmDialog } = await import("/panel/js/ui.js");
    const k = p.keep_as_is;
    const asIs = !latest && k && p.payable;
    if ((latest && !latest.approved_at) || asIs) {
      const title = latest ? `¿Os quedáis la versión ${latest.number}?` : "¿Os la quedáis tal cual la probasteis?";
      const text = k ? `Sin cambios de diseño, es la web ${k.name}: ${k.total_cents > 0 ? `pagáis ${fmtMoney(k.total_cents)}` : "no pagáis nada"} (en vez de ${fmtMoney(p.total_cents - p.paid_cents)}). ${latest ? "Después la publicamos." : "La hacemos con vuestros datos y fotos y la publicamos."} Corregir datos y erratas sigue incluido.`
        : p.payable ? "Perfecto: la dejamos tal cual y pasáis a pagar. Después la publicamos."
        : p.gratis ? "Perfecto: la dejamos tal cual. Va incluida, así que solo tenéis que confirmarla. Después la publicamos." : "Perfecto: la publicamos tal cual y os avisamos.";
      const ok = await confirmDialog(title, text, "Sí, ¡nos la quedamos!");
      if (!ok) return;
      let r;
      try {
        r = await api({ accion: "aprobar", c: code, propuesta: latest ? latest.number : null });
      } catch (ex) {
        return toast(ex.code === "propuesta" ? "Ha cambiado algo: recargad la página." : "No se ha podido enviar. Probad otra vez.", { error: true });
      }
      ui.mode = "pagar";
      seg("seg_me_la_quedo", { version: latest?.number || 0, como_esencial: Boolean(k) });
      toast((p.payable || p.gratis) && r.total_cents <= 0 ? "¡Genial! Solo falta que la confirméis." : p.payable ? "¡Genial! Solo falta el pago." : "¡Genial! Os avisamos en cuanto esté publicada.");
      await start();
      return scrollTo({ top: 0, behavior: "smooth" });
    }
    if (p.payable || p.gratis) { ui.mode = "pagar"; show(code, p, payments, 0); return scrollTo({ top: 0, behavior: "smooth" }); }
    toast("¡Es vuestra! Os mandamos la primera versión en cuanto esté.");
  }));
  // Casilla «web de ejemplo»: se guarda al marcarla o quitarla.
  $("[data-example]")?.addEventListener("change", async (ev) => {
    const box = ev.currentTarget;
    const si = box.checked;
    box.disabled = true;
    try {
      const r = await api({ accion: "ejemplo", c: code, si });
      seg("seg_ejemplo", { si });
      const off = p.lanzamiento?.example?.unpaid && r.total_cents != null && r.total_cents !== p.total_cents;
      toast(si ? (off ? `¡Gracias! Ahora son ${fmtMoney(r.total_cents)}.` : "¡Gracias! Lo tenemos apuntado.")
        : "Hecho: no la enseñaremos como ejemplo.");
      await start();
    } catch {
      box.checked = !si;
      box.disabled = false;
      toast("No se ha podido guardar. Probad otra vez.", { error: true });
    }
  });
  // Extras: se guarda al marcar o quitar cada uno (el pedido queda con los que estén marcados).
  $$("[data-extra]").forEach((box) => box.addEventListener("change", async () => {
    const all = $$("[data-extra]");
    all.forEach((b) => { b.disabled = true; });
    const codes = all.filter((b) => b.checked).map((b) => b.dataset.extra);
    try {
      const r = await api({ accion: "extras", c: code, extras: codes });
      seg("seg_extras", { extra: box.dataset.extra, si: box.checked });
      toast(`${box.checked ? "Añadido" : "Quitado"}. Ahora son ${fmtMoney(r.total_cents)}.`);
      await start();
      $("#extras")?.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (ex) {
      box.checked = !box.checked;
      all.forEach((b) => { b.disabled = false; });
      toast(ex.code === "pagado" ? "Vuestro pedido ya está pagado: para añadir algo, escribidnos."
        : ex.code === "demasiadas" ? "Demasiados intentos. Esperad unos minutos." : "No se ha podido guardar. Probad otra vez.", { error: true });
    }
  }));
  // Código de un profesional antes de pagar: su descuento entra en el pedido.
  $("[data-ref-form]")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget, btn = form.querySelector("button");
    const codigo = form.elements.codigo.value.trim();
    if (codigo.length < 3) return;
    btn.disabled = true;
    try {
      const r = await api({ accion: "codigo", c: code, codigo });
      seg("seg_codigo", { ok: true });
      toast(`${r.nombre ? `Os recomienda ${r.nombre}. ` : ""}Ahora son ${fmtMoney(r.total_cents)}.`);
      await start();
    } catch {
      btn.disabled = false;
      toast("No encontramos ese código. Revisadlo y probad otra vez.", { error: true });
    }
  });
  $("[data-back-review]")?.addEventListener("click", () => { ui.mode = "revisar"; show(code, p, payments, 0); $("#cambios")?.scrollIntoView({ behavior: "smooth", block: "center" }); });

  // Cambiar de tarifa: Esencial, Completa o Atelier. A una con cambios, si ya dijeron «Me la quedo», vuelven a revisar.
  $$("[data-tier]").forEach((b) => b.addEventListener("click", async () => {
    const options = p.tarifas?.options || [];
    const o = options.find((x) => x.code === b.dataset.tier);
    const cur = options.find((x) => x.current);
    if (!o) return;
    const reopen = Boolean(latest?.approved_at || p.approved_at) && o.rounds !== 0;
    const text = [
      cur ? `${o.from ? "Desde " : ""}${fmtMoney(o.price_cents)} en vez de ${fmtMoney(cur.price_cents)}.` : "",
      o.rounds === 0 ? "Se entrega tal cual: podéis corregir datos y erratas, pero no pedir cambios de diseño."
        : o.rounds == null ? "Podéis pedirnos cambios de diseño." : `Podéis pedirnos hasta ${roundsText(o.rounds).toLowerCase()} antes de pagar.`,
      reopen ? "Volvéis a vuestra web para contarnos qué queréis cambiar." : "",
      o.from ? "Es un diseño hecho desde cero: el precio final lo hablamos con vosotros antes de pagar." : "",
    ].filter(Boolean).join(" ");
    const { confirmDialog } = await import("/panel/js/ui.js");
    if (!(await confirmDialog(`¿Pasáis a la ${o.name}?`, text, `Sí, la ${o.name}`))) return;
    $$("[data-tier]").forEach((x) => { x.disabled = true; });
    try {
      const r = await api({ accion: "tarifa", c: code, tarifa: o.code });
      seg("seg_tarifa", { de: cur?.name || "", a: o.name });
      ui.mode = "revisar";
      toast(o.rounds !== 0 ? `Ahora es la ${o.name}: contadnos qué queréis cambiar.` : `Ahora es la ${o.name}.`);
      await start();
      $(r.reabierta || o.rounds !== 0 ? "#cambios" : "#tarifa")?.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (ex) {
      $$("[data-tier]").forEach((x) => { x.disabled = false; });
      toast(ex.code === "cambios" ? `Ya nos habéis pedido cambios de diseño: la ${o.name} es sin cambios.`
        : ex.code === "rondas" ? `Ya habéis usado más rondas de cambios de las que incluye la ${o.name}.`
        : ex.code === "pagado" || ex.code === "publicada" ? "Vuestro pedido ya está pagado: para cambiar de tarifa, escribidnos."
        : ex.code === "demasiadas" ? "Demasiados intentos. Esperad unos minutos." : "No se ha podido cambiar. Probad otra vez.", { error: true });
    }
  }));

  // La casilla de las condiciones: sin ella no se va a pagar ni se avisa de un pago.
  // Al marcarla, el servidor lo guarda y manda los datos de Bizum y transferencia. Solo cambian esas partes
  // de la página: la casilla no se vuelve a pintar y no se pierde el foco del teclado.
  const paintManual = (message = manualMessage(p)) => {
    const box = $("[data-manual]");
    if (!box) return;
    render(box, manualWays(p));
    render($("[data-manual-foot]"), manualFoot(p));
    $("#pay-manual-msg").textContent = message;
    bindCopy(box);
  };
  $("[data-accept]")?.addEventListener("change", async (e) => {
    const box = e.target;
    ui.accepted = box.checked;
    if (box.checked) $("[data-accept-error]").hidden = true;
    if (!box.checked || !p.manual_bloqueado) return paintManual();
    $("#pay-manual-msg").textContent = "Un momento…";
    try {
      const r = await api({ accion: "aceptar", c: code });
      p.manual_payment = r.manual_payment;
      p.manual_bloqueado = null;
      p.condiciones_aceptadas = true;
      if (box.isConnected) paintManual();
    } catch (ex) {
      if (!box.isConnected) return;
      box.checked = ui.accepted = false;
      if (ex.code === "pagado") return start();
      paintManual(ex.code === "demasiadas" ? "Demasiados intentos. Esperad unos minutos y marcad la casilla otra vez."
        : "No se han podido cargar los datos para pagar. Marcad la casilla otra vez.");
    }
  });
  const needsAccept = (e) => {
    if ($("[data-accept]")?.checked) return false;
    e.preventDefault();
    $("[data-accept-error]").hidden = false;
    $("[data-accept]").focus();
    return true;
  };
  $("[data-pay]")?.addEventListener("click", (e) => {
    if (needsAccept(e)) return;
    e.currentTarget.href = `/api/pedido?c=${code}&pagar=1&acepto=1`;
  });
  $("[data-confirm-free]")?.addEventListener("click", async (e) => {
    if (needsAccept(e)) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api({ accion: "confirmar", c: code, acepto: true });
      seg("seg_confirmada_gratis");
      toast("¡Confirmada! Os hemos mandado un email con las condiciones.");
      await start();
      scrollTo({ top: 0, behavior: "smooth" });
    } catch (ex) {
      if (["total", "pago", "cerrado"].includes(ex.code)) { toast("Ha cambiado algo en vuestro pedido: miradlo otra vez.", { error: true }); return start(); }
      btn.disabled = false;
      toast(ex.code === "demasiadas" ? "Demasiados intentos. Esperad unos minutos." : "No se ha podido confirmar. Probad otra vez.", { error: true });
    }
  });
  $("[data-manual-foot]")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-paid-manual]");
    if (!btn || needsAccept(e)) return;
    btn.disabled = true;
    try {
      await api({ accion: "cambio", c: code, tipo: "consulta", mensaje: `Ya hemos pagado por Bizum o transferencia (pedido ${p.number}). ${PAY_CONSENT_TEXT}`, propuesta: null });
      seg("seg_dicen_pagado");
      toast("¡Gracias! En cuanto lo veamos, os llega la factura.");
      start();
    } catch {
      btn.disabled = false;
      toast("No se ha podido avisar. Probad otra vez o escribidnos.", { error: true });
    }
  });

  $("[data-request]")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target, err = $("[data-req-err]");
    const picked = ui.picked ? styleById(ui.picked) : null;
    const text = form.mensaje.value.trim();
    if (text.length < 3 && !picked) { err.textContent = "Escribid qué queréis cambiar."; return form.mensaje.focus(); }
    const mensaje = [picked && `Queremos el estilo ${picked.name}.`, text].filter(Boolean).join("\n\n");
    const tipo = picked ? "cambio" : form.tipo.value;
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Enviando…";
    try {
      await api({ accion: "cambio", c: code, tipo, mensaje, propuesta: latest?.number ?? null });
      // Nunca lo que escriben: solo el tipo y lo largo que es.
      seg("seg_cambio_enviado", { tipo, letras: mensaje.length, con_estilo: Boolean(picked) });
      ui.picked = null;
      ui.justSent = true;
      toast("¡Enviado! Ya lo tenemos.");
      await start();
      $("#cambios")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (ex) {
      btn.disabled = false; btn.textContent = "Enviar cambios";
      err.textContent = ex.code === "sin_rondas" ? "Ya habéis usado las rondas de cambios de vuestra tarifa. Escribidnos y lo vemos."
        : ex.code === "no_pagado" ? "Ahora mismo no podemos recibir cambios en este pedido. Escribidnos."
        : ex.code === "demasiadas" ? "Habéis mandado muchos mensajes hoy. Si es urgente, escribidnos."
        : "No se ha podido enviar. Revisad la conexión y probad otra vez.";
    }
  });

  $("[data-panel]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget, msg = $("[data-panel-msg]");
    btn.disabled = true;
    try {
      const r = await api({ accion: "panel", c: code });
      const sent = r.enviados.filter((x) => x.status === "enviado").map((x) => x.email);
      msg.textContent = sent.length ? `Listo: mirad el email (${sent.join(", ")}). Guardadlo: el enlace os sirve siempre.`
        : "Ahora mismo no podemos mandar emails. Escribidnos y os pasamos el enlace.";
    } catch (ex) {
      msg.textContent = ex.code === "demasiadas" ? "Ya os lo hemos mandado hace poco: mirad el email (y la carpeta de spam)." : "No se ha podido mandar. Probad otra vez en un rato.";
    }
    btn.disabled = false;
  });
}

const ICON = {
  heart: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2 0 3.6 1.1 4.4 2.6.8-1.5 2.4-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg>',
  share: '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v14"/></svg>',
  chat: '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
};

addEventListener("popstate", () => start());
if (DETAIL) {
  // El aviso de cookies es el del escaparate: sus enlaces a la página legal van a /studio/.
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href^="legal.html"]');
    if (a) a.setAttribute("href", `/studio/legal.html${a.hash}`);
  }, true);
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.("[data-cookies]")) return;
    e.preventDefault();
    openCookieSettings();
  });
  setupConsent();
  document.querySelectorAll('a[href^="legal.html"]').forEach((a) => a.setAttribute("href", `/studio/legal.html${a.hash}`));
  initRegistro();
  // Si aceptan el aviso ya dentro: lo que tienen a la vista y en qué punto están cuentan desde ese momento.
  onConsentChange((c) => { if (c.analitica) { scanSections("#app section[id]"); sendState(); } });
}
start();
