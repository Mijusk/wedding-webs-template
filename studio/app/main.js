import { $, esc, session, friendlyError, faqItems, sleep, fill } from "./util.js";
import { fitScaled } from "./preview.js";
import { loadStudio, makeCatalog, applyLivePrices, renderStyleCards, limitToTwoRows } from "./catalog.js";
import { setupBuilder, openBuilder, closeBuilder } from "./builder.js";
import { setupStage, prepareStage, openStage, closeStage, toggleSectionsPanel, stageState, weddingFromHash, updateWedding, showStyle, openShare } from "./stage.js";
import { setupPicker, openPicker, closePicker, pickerOpen } from "./picker.js";
import { setupEdit, openEdit, closeEdit, editOpen, armPrompt, hidePrompt, editField, promptAgain } from "./edit.js";
import { setupTapEdit } from "./tap-edit.js";
import { setupQuick } from "./quick.js";
import { setupQuiz, openQuiz, closeQuiz, quizOpen } from "./quiz.js";
import { setupGate, lockStage, gateOpen, toast } from "./gate.js";
import { setupKeep, openKeep, closeKeep, keepOpen } from "./keep.js";
import { setupAfter, openAfter, afterOpen, dudasOpen } from "./after.js";
import { setupPricing, withoutPhotos } from "./pricing.js";
import { extrasTotal } from "./extras.js";
import { saveLead } from "./leads.js";
import { startEntrance, revealOnScroll, scrollToHash } from "./entrance.js";
import { watchViewport } from "./viewport.js";
import { captureAttribution } from "./attribution.js";
import { initRegistro } from "./registro.js";
import { setupConsent } from "./consent.js";
import { initAnalytics, track } from "./analytics.js";
import { addStructuredData } from "./seo.js";
import { initAds, conversion } from "./ads.js";
import { setupWhatsApp } from "./whatsapp.js";

// La portada (textos y fotos) ya está en el HTML y la cortina la levanta un script de la propia
// página, sin esperar a nada. Aquí solo hace falta studio.json para el resto; los precios de la
// base de datos y el config de cada plantilla llegan después, sin bloquear.
startEntrance();
watchViewport();
// Llegan de un anuncio: una sola pantalla y sin el juego (el script de <head> pone html.from-ad).
const fromAd = document.documentElement.classList.contains("from-ad");
// La primera vez en la pestaña, directos a su web con la pareja de ejemplo (ver adDirect, más abajo).
const adDirect = document.documentElement.classList.contains("ad-direct");
// La pareja de ejemplo de quien llega de un anuncio. Decidido por Luis el 3/12/2026: «la gente es
// tan vaga que no pone ni sus nombres»; entran ya en su web y los cambian ellos si quieren.
const SAMPLE_COUPLE = ["Lucía", "Marcos"];

async function start() {
  if (!adDirect) $("#ad-intro")?.remove(); // solo la primera vez que llegan del anuncio
  initRegistro();
  // El aviso de cookies, un poco más tarde (3/12/2026, Luis): en la portada a los 6 s; al llegar del
  // anuncio a su web, a los 12 s, cuando ya la han visto (la tarjeta del móvil sale a los ~22 s).
  setupConsent({ delay: adDirect ? 12000 : 6000 });
  captureAttribution();
  const studio = await loadStudio();
  const catalog = makeCatalog(studio);
  initAnalytics(studio);
  initAds(studio);
  const { styles, available, demoPhotos, urlOf, configFor, previewFor, withTheme } = catalog;

  document.title = studio.brand.name;
  const faq = faqItems(studio);
  addStructuredData(studio, { faq });
  // El HTML ya trae la marca y el titular; solo se tocan si studio.json dice otra cosa.
  if ($("#brand-name").textContent !== studio.brand.name) $("#brand-name").textContent = studio.brand.name;
  if ($("#foot-brand").textContent !== studio.brand.name) $("#foot-brand").textContent = studio.brand.name;
  if (!fromAd && $("#brand-tagline").getAttribute("aria-label") !== studio.brand.tagline) $("#brand-tagline").textContent = studio.brand.tagline;

  // Estilos
  const soon = styles.filter((s) => s.status !== "available").map((s) => s.name);
  $("#styles-note").textContent =
    `Ahora mismo hay ${available.length} estilos para elegir.`
    + (soon.length ? ` ${soon.join(", ")} está en camino.` : "");
  renderStyleCards($("#styles-grid"), catalog);
  limitToTwoRows($("#styles-grid"), $("#styles-more"));
  $("#styles-grid").addEventListener("click", async (e) => {
    const t = e.target.closest("[data-try], [data-demo]");
    if (!t) return;
    if (t.dataset.try) { track("probar_abierto", { estilo: t.dataset.try, desde: "estilos" }); return openBuilder(t.dataset.try, { names: lastNames }); }
    track("ejemplo_visto", { estilo: t.dataset.demo });
    await showExample(styles.find((s) => s.id === t.dataset.demo));
  });

  revealOnScroll(".hero__foot .lead, .section-head, .style-card, .steps__list li, .tier, .contact, .foot");

  // Generador
  setupPricing({ studio, templateUrl: (style) => new URL(urlOf(style), location.href) });
  setupStage({
    studio, configFor,
    onEdit: () => { track("datos_abiertos", { desde: "barra" }); openEdit(); },
    onAll: (state) => { track("ver_todas", { estilo: state.style.id }); pickWedding = state.wedding; openPicker(state.wedding, { now: state.style.id }); },
    onTry: (styleId) => openBuilder(styleId, { names: lastNames }),
    onKeep: () => { stopGlow(); openKeep(); },
    onClose: () => { stopGlow(); hideNudge(); hidePrompt(); closeEdit(); rememberWeb(); },
    onGuest: () => track("probar_como_invitado", { estilo: stageState()?.style.id }),
    onShareOpen: (desde) => { hideNudge(); track("compartir_abierto", { estilo: stageState()?.style.id, desde }); },
    onShareMood: (tono) => track("compartir_tono", { tono }),
    onShare: (via) => track("prueba_compartida", { estilo: stageState()?.style.id, via }),
    // Con el móvil ya dejado, si pasan de estilo con las flechas, su fila se queda con el último que
    // miran (cuando se paran unos segundos en él), para que el enlace del panel abra ese y no el primero.
    onStyle: () => {
      clearTimeout(styleTimer);
      styleTimer = setTimeout(() => {
        const now = stageState();
        if (saved && now && now.style.id !== savedStyle && !$("#stage").hidden) saveTrial(saved, now).catch(() => {});
      }, 6000);
    },
  });
  let styleTimer = 0;

  // El móvil se pide siempre justo antes de ver su web (gate.js). Cada móvil es un contacto; si
  // después editan los datos o cambian de estilo, se actualiza su fila sin volver a preguntar.
  let saved = null; // { phone } de la última vez que lo dejaron
  let savedStyle = ""; // el estilo de su fila: el panel les manda su web con ese
  const saveTrial = async (contact, { wedding, style }) => {
    const { payload } = await saveLead(leadFromTrial({ ...wedding, ...contact }, style), studio.contact);
    const key = `studio-lead:${(contact.phone || contact.email).replace(/\s+/g, "").toLowerCase()}`;
    if (!session.get(key)) { session.set(key, "1"); conversion("lead", { estilo: style.id }, { eventId: payload.eventId }); }
    saved = contact;
    savedStyle = style.id;
    $("#stage-kind").textContent = "Vuestra web · guardada ✓";
    setupPricing.prefill({ ...wedding, ...contact });
  };
  setupGate({
    getState: () => stageState(),
    onSave: async (contact, state) => { await saveTrial(contact, state); track("movil_dejado", { estilo: state.style.id }); },
    // «Volver»: a todos los estilos con sus nombres (antes, a la pregunta 1 del juego: lo repetían).
    onBack: () => {
      const state = stageState();
      track("movil_volver", { estilo: state?.style.id });
      closeStage();
      if (state) { pickWedding = state.wedding; openPicker(state.wedding, { now: state.style.id }); }
      else openQuiz(lastNames || ["", ""]);
    },
    // Justo después: «qué pasa ahora» y «¿Para cuándo es la boda?» (after.js). Una capa a la vez: los
    // avisos de siempre (Me la quedo, compartir, vuestros datos) esperan a que la cierren.
    onView: () => {
      stopGlow(); // el brillo de «Me la quedo» de la vista libre: vuelve al cerrar la hoja
      const state = stageState();
      openAfter({
        phone: saved?.phone || "", couple: state?.wedding?.couple,
        done: () => {
          afterUnlock({ glowAfter: 25000, shareAfter: 60000 });
          if (stageState()?.wedding?.partial) armPrompt(30000);
        },
      });
    },
    onShare: () => { track("movil_compartir", { estilo: stageState()?.style.id }); openShare("tarjeta_movil"); },
  });
  const waNumber = String(studio.whatsapp?.number || "").replace(/\D/g, "");
  setupAfter({
    studio,
    track: (name, data) => {
      track(name, data);
      if (data?.accion === "escribir") conversion("contacto", { canal: "whatsapp", desde: name });
    },
    // Su respuesta a «¿Para cuándo es la boda?»: se guarda en su fila (y llega al panel y al mensaje de Luis).
    onWhen: async (when) => {
      const state = stageState();
      if (!saved || !state) return;
      await saveTrial({ ...saved, when }, state);
    },
    writeUrl: (text) => (waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}` : ""),
  });
  setupKeep({
    studio,
    getState: () => stageState(),
    contact: () => saved,
    onOpen: () => track("me_la_quedo", { estilo: stageState()?.style.id }),
    onShare: () => openShare("reservada"),
    onPay: (state, tierId) => {
      track("pagar_ya", { tarifa: tierId });
      closeStage();
      setupPricing.choose(state);
      document.querySelector(`#tiers [data-pick="${CSS.escape(tierId)}"]`)?.click();
    },
    onReserve: async (contact, tier, { wedding, style, config }, extras = []) => {
      const [a, b] = wedding.couple;
      const { payload, seguimiento } = await saveLead({
        ...leadFromTrial({ ...wedding, ...contact }, style, saved ? "b-consent" : "k-consent"),
        type: "reserva", tier: tier.id, wedding: withoutPhotos(config), ...(extras.length ? { extras } : {}),
        message: `Reservada desde «Me la quedo» (${tier.name}, estilo ${style.name}).`,
        name: `${a} y ${b}`,
      }, studio.contact);
      conversion("reserva", { tarifa: tier.id, estilo: style.id, valor: tier.price[0] + extrasTotal(studio, extras) }, { eventId: payload.eventId });
      track("reserva_desde_web", { tarifa: tier.id, estilo: style.id, extras: extras.join(",") || "ninguno" });
      saved ||= contact;
      return seguimiento; // su página (si está la base de datos): keep.js les lleva allí
    },
  });

  // Viendo ya su web: a los 5 s, «Me la quedo» brilla y dice «Es vuestra en un toque»; a los 20 s,
  // una vez, «¿Se la enseñáis a vuestra pareja?».
  let glowTimer = 0, tipTimer = 0, nudgeTimer = 0, nudged = false;
  const stopGlow = () => { clearTimeout(glowTimer); clearTimeout(tipTimer); $("#stage-keep").classList.remove("is-glowing"); $("#keep-tip").hidden = true; };
  const hideNudge = () => { clearTimeout(nudgeTimer); $("#save-nudge").hidden = true; };
  const afterUnlock = ({ shareAfter = 20000, glowAfter = 5000 } = {}) => {
    stopGlow();
    glowTimer = setTimeout(() => {
      if ($("#stage").hidden || $("#stage-keep").classList.contains("is-done") || keepOpen() || afterOpen() || dudasOpen()) return;
      $("#stage-keep").classList.add("is-glowing");
      $("#keep-tip").hidden = false;
      tipTimer = setTimeout(() => { $("#keep-tip").hidden = true; }, 5200);
    }, glowAfter);
    clearTimeout(nudgeTimer);
    if (!nudged && shareAfter) nudgeTimer = setTimeout(() => {
      const busyNow = keepOpen() || gateOpen() || afterOpen() || dudasOpen() || !$("#share-pop").hidden || !$("#edit-panel").hidden || !$("#data-prompt").hidden;
      if ($("#stage").hidden || busyNow || !stageState()?.wedding) return;
      nudged = true;
      $("#save-nudge").hidden = false;
      track("aviso_compartir", { accion: "visto" });
    }, shareAfter);
  };
  $("#save-nudge-yes").addEventListener("click", () => { track("aviso_compartir", { accion: "si" }); openShare("aviso"); });
  $("#save-nudge-no").addEventListener("click", () => { track("aviso_compartir", { accion: "no" }); hideNudge(); });

  // «Probar» en tres toques: los nombres (builder.js) -> el estilo (picker.js) -> su web, con
  // datos de ejemplo. Fecha, lugar y fotos, si quieren, encima de la propia web (edit.js).
  let lastNames = null;   // los últimos nombres que han puesto (para no volver a pedirlos)
  let pickWedding = null; // la boda con la que se pintan las tarjetas
  const withNames = (names) => ({ couple: names, date: "", time: "", venue: "", city: "", photos: [], partial: true });
  // Su web, ya preparada. Si aún no nos han dejado el móvil, la ven nítida un momento (FREE_VIEW s,
  // solo con la pestaña a la vista y sin «Me la quedo» abierto): sus nombres ya en la portada. Después
  // sale la tarjeta que lo pide, con la web desenfocada detrás. Historia: el 2/12/2026 pasamos a 20 s
  // de vista libre; del 3 al 16/12 casi nadie llegaba a la tarjeta (1 móvil de 9 que abrieron
  // «Probar», frente a 6 de 10 con el móvil antes), así que el 17/12/2026 volvemos a pedirlo antes.
  // Desde el anuncio entran con una pareja de ejemplo: la cuenta empieza cuando ya han puesto sus
  // nombres; si no los ponen, la tarjeta sale igual a los SAMPLE_VIEW s.
  const FREE_VIEW = 3, SAMPLE_VIEW = 20;
  let freeTimer = 0, peeked = false;
  const stopFree = () => { clearInterval(freeTimer); freeTimer = 0; };
  const askPhone = async (wedding, style, { after = false } = {}) => {
    stopFree();
    track("movil_pedido", { estilo: style.id, despues: after ? "si" : "no" });
    // Su hoja de datos (la del anuncio se abre sola) taparía el botón de la tarjeta del móvil.
    if (editOpen()) { document.activeElement?.blur?.(); closeEdit(); }
    // Si la dejan ver, after.js arma el aviso de «vuestros datos» al cerrar su hoja.
    await lockStage({ couple: wedding.sample ? null : wedding.couple, styleName: style.name, after });
  };
  const reveal = async (wedding, style) => {
    openStage();
    stopFree();
    if (saved) {
      saveTrial(saved, { wedding, style }).catch(() => {});
      afterUnlock();
      if (wedding.partial) armPrompt();
      return;
    }
    if (peeked) return askPhone(wedding, style, { after: true });
    peeked = true;
    track("web_vista_libre", { estilo: style.id });
    afterUnlock({ shareAfter: 0 }); // «Me la quedo» brilla a los 5 s, como siempre
    let seen = 0, own = 0;
    freeTimer = setInterval(() => {
      if ($("#stage").hidden) return stopFree(); // la han cerrado: ya no
      if (saved) return stopFree();              // reservaron con «Me la quedo»: ya lo tenemos
      if (document.visibilityState !== "visible" || keepOpen()) return;
      if ($("#edit-form").contains(document.activeElement)) return; // escribiendo sus datos: no se corta
      const now = stageState();
      const mine = !(now?.wedding || wedding).sample; // ya con sus nombres
      seen++;
      if (mine) own++;
      if (mine ? own < FREE_VIEW : seen < SAMPLE_VIEW) return;
      askPhone(now?.wedding || wedding, now?.style || style);
    }, 1000);
  };
  const showTrial = async (wedding, style, ready) => {
    setupPricing.prefill(saved ? { ...wedding, ...saved } : wedding);
    await prepareStage(wedding, style);
    ready?.();
    await reveal(wedding, style);
  };
  const choose = (names, from) => {
    lastNames = names;
    pickWedding = withNames(names);
    track("juego_abierto", { desde: from });
    openQuiz(names);
  };
  setupQuiz({
    studio,
    onAnswer: (q, o) => track("juego_respuesta", { pregunta: q.id, opcion: o.id }),
    onReveal: (style) => { setupPricing.prefill(saved ? { ...pickWedding, ...saved } : pickWedding); return prepareStage(pickWedding, style); },
    onDone: async (style, { answers }) => {
      track("juego_resultado", { estilo: style.id, respuestas: answers.join("-") });
      track("prueba_generada", { estilo: style.id, desde: "juego" });
      closeQuiz({ restoreFocus: false });
      await reveal(pickWedding, style);
    },
    onSkip: () => { track("estilos_abiertos", { desde: "juego" }); openPicker(pickWedding); },
  });

  setupBuilder({
    studio, previewFor,
    onNames: async (names, styleId, { sample }) => {
      if (!styleId) return choose(names, sample ? "pareja_ejemplo" : "nombres");
      // Venían de la tarjeta de un estilo: directos a su web.
      lastNames = names;
      track("prueba_generada", { estilo: styleId, desde: "tarjeta" });
      try { await showTrial(withNames(names), available.find((s) => s.id === styleId) || available[0]); }
      catch (e) { console.error("[WeddingWebs] vista previa:", e); openBuilder(styleId, { names }); $("#b-error").textContent = "No hemos podido preparar la vista previa. Revisad la conexión y volved a intentarlo."; }
    },
  });
  setupPicker({
    studio, configFor,
    onPick: async (style, { position }) => {
      track("estilo_elegido", { estilo: style.id, posicion: position, desde: $("#stage").hidden ? "nombres" : "vista_previa" });
      try {
        if (!$("#stage").hidden) { closePicker({ restoreFocus: false }); await showStyle(style.id); return; }
        track("prueba_generada", { estilo: style.id, desde: "cuadricula" });
        await showTrial(pickWedding, style, () => closePicker({ restoreFocus: false }));
      } catch (e) { console.error("[WeddingWebs] vista previa:", e); }
    },
    onNames: () => openBuilder("", { names: lastNames }),
  });
  setupEdit({
    getState: () => stageState(),
    update: (wedding) => updateWedding(wedding),
    maxPhotos: studio.generator.maxPhotos,
    onPrompt: (accion) => track("aviso_datos", { accion }),
    onDone: (wedding) => {
      lastNames = wedding.couple;
      track("datos_puestos", { estilo: stageState()?.style.id, completos: wedding.partial ? "no" : "si", fotos: wedding.photos.length });
      setupPricing.prefill(saved ? { ...wedding, ...saved } : wedding);
      if (saved) saveTrial(saved, stageState()).catch(() => {});
    },
  });
  // Tocar un dato de su web (nombres, fecha, lugar…) abre sus datos en ese campo; tocar varias veces
  // fuera, el aviso de los datos otra vez (tap-edit.js). Solo en su web, sin otra capa encima.
  setupTapEdit({
    frame: $("#stage-frame"),
    getConfig: () => stageState()?.config,
    enabled: () => !$("#stage").hidden && Boolean(stageState()?.wedding) && !gateOpen() && !keepOpen() && !pickerOpen()
      && $("#share-pop").hidden && $("#sections-panel").hidden && $("#guest-panel").hidden && $("#switching").hidden,
    onField: (campo) => { if (!editOpen()) track("datos_abiertos", { desde: "toque", campo }); editField(campo); },
    onTaps: () => promptAgain(), // cuenta en Umami como aviso_datos › toques
  });
  const quick = setupQuick({
    style: available[0], url: urlOf(available[0]), withTheme,
    // Los nombres se escriben en la portada (también en el móvil); con los dos, directos al juego.
    onStart: async (names) => {
      if (quick.isMade()) return backToWeb("portada");
      track("probar_abierto", { desde: fromAd ? "anuncio" : "portada_nombres" });
      track("paso_generador", { paso: "nombres", numero: 1 });
      if (!fromAd) return choose(names, "portada");
      // Desde un anuncio, sin el juego: directos a su web en el estilo del móvil de la portada
      // (el que ya han visto cambiar con sus nombres). Cambian de estilo abajo, en la propia web.
      lastNames = names;
      pickWedding = withNames(names);
      track("prueba_generada", { estilo: available[0].id, desde: "anuncio" });
      const go = $("#quick .quick__go"), label = go.innerHTML;
      go.disabled = true; go.textContent = "Creando vuestra web…";
      try { await showTrial(pickWedding, available[0]); }
      catch (e) { console.error("[WeddingWebs] vista previa:", e); choose(names, "portada"); }
      finally { go.disabled = false; go.innerHTML = label; }
    },
  });
  // Al cerrar su web, los botones de la portada pasan a volver a ella, tal como la dejaron. Con la
  // pareja de ejemplo del anuncio no: aún no es la suya.
  let mine = null; // { wedding, style } de su última web
  function rememberWeb() {
    const now = stageState();
    if (!now?.wedding || now.wedding.sample) return;
    mine = now;
    quick.remember(now.wedding.couple);
    document.querySelectorAll("[data-open-builder]").forEach((b) => { b.textContent = "Volver a vuestra web"; });
  }
  async function backToWeb(desde) {
    if (stageState()?.wedding) mine = stageState(); // si no, lo último que han abierto es un ejemplo
    const { wedding, style } = mine;
    track("web_vuelta", { estilo: style.id, desde });
    try {
      if (!stageState()?.wedding) await prepareStage(wedding, style);
      // Sin el móvil dejado, sigue saliendo su tarjeta (reveal); por el enlace de su pareja, nunca.
      if (!saved && !wedding.shared) return await reveal(wedding, style);
      openStage();
      afterUnlock(wedding.shared ? { shareAfter: 0 } : {});
    } catch (e) { console.error("[WeddingWebs] volver a su web:", e); choose(wedding.couple, desde); }
  }
  // Botones «Probar con vuestra boda» de arriba y el fijo: a los nombres de la portada (si ya
  // están escritos, al juego).
  const startFromTop = (desde) => {
    if (mine) return backToWeb(desde);
    track("probar_abierto", { desde });
    if (quick.ready()) return choose(quick.names(), desde);
    quick.focus();
  };
  document.querySelectorAll("[data-open-builder]").forEach((b) => b.addEventListener("click", () => startFromTop("boton")));

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (gateOpen()) return;
    if (keepOpen()) closeKeep();
    else if (quizOpen()) closeQuiz();
    else if (pickerOpen()) closePicker();
    else if (!$("#builder").hidden) closeBuilder();
    else if (editOpen()) closeEdit();
    else if (!$("#share-pop").hidden) $("#share-pop").hidden = true;
    else if (!$("#sections-panel").hidden) toggleSectionsPanel(false);
    else if (!$("#stage").hidden) closeStage();
  });

  trackCookieBanner();
  renderAbout(studio.about);
  renderRealWedding(studio.realWedding);
  renderComparison(studio, () => startFromTop("frente_a_gratis"));
  renderTestimonials(studio.testimonials);
  renderFaq(faq);
  setupNudge(startFromTop);
  setupWhatsApp(studio);
  // Si se llegó con un enlace a una sección (#tarifas), ahora que ya está pintada.
  scrollToHash();

  // Móvil de la portada: la web de ejemplo, en cuanto la página ha cargado lo suyo.
  fitScaled($(".phone .scaled"));
  // Con los nombres que ya hayan escrito, si se adelantaron.
  const paintHero = () => quick.paint(true).catch((e) => console.error("[WeddingWebs] móvil de la portada:", e));
  // Desde un anuncio entran directos a su web (adDirect): el móvil de la portada no se ve y cargarlo
  // a la vez la retrasaba (la misma plantilla dos veces). Se pinta cuando cierran su web.
  if (adDirect) {
    const stage = $("#stage");
    const mo = new MutationObserver(() => { if (stage.hidden && !document.documentElement.classList.contains("ad-direct")) { mo.disconnect(); paintHero(); } });
    mo.observe(stage, { attributes: true, attributeFilter: ["hidden"] });
  } else afterLoad(paintHero);

  // Precios de la base de datos, cuando lleguen.
  applyLivePrices(studio).then((changed) => { if (changed) { setupPricing.refresh(); setupKeep.refresh?.(); addStructuredData(studio, { faq }); } });

  // Desde plantillas.html: ?probar=<estilo> abre el generador y ?ver=<estilo> el ejemplo.
  const params = new URLSearchParams(location.search);
  const pick = (id) => available.find((s) => s.id === id);
  const shared = weddingFromHash();
  if (shared) {
    // Enlace que les ha pasado su pareja (#boda=…): directos a su web, con fotos de ejemplo.
    history.replaceState(null, "", location.pathname + location.search);
    track("prueba_abierta_compartida", { estilo: shared.style });
    setupPricing.prefill(shared.wedding);
    lastNames = shared.wedding.couple;
    try {
      await prepareStage(shared.wedding, pick(shared.style) || available[0]);
      openStage();
      toast("<strong>💌 Os la han mandado.</strong> Deslizad abajo para ver otros estilos", 5200);
      afterUnlock({ shareAfter: 0 });
      if (shared.wedding.partial) armPrompt(15000);
    }
    catch (e) { console.error("[WeddingWebs] enlace compartido:", e); }
  } else if (adDirect) await enterFromAd();
  else if (params.has("probar")) openBuilder(pick(params.get("probar"))?.id || "");
  else if (pick(params.get("ver"))) await showExample(pick(params.get("ver")));
  else if (params.has("prueba")) await openSavedTrial(params.get("prueba"), (id) => pick(id) || available[0]);
  if (params.has("probar") || params.has("ver") || params.has("prueba")) history.replaceState(null, "", location.pathname + location.hash);

  // Desde un anuncio, la primera vez: la entrada con «Lucía & Marcos» (index.html > #ad-intro)
  // mientras detrás se prepara su web en Editorial con esos nombres. Al subir la cortina están
  // dentro, con «Vuestros datos» abierto y los nombres vacíos para escribir los suyos encima.
  // En cuanto ponen sus nombres (o a los 20 s si no los ponen), la tarjeta que pide el móvil (reveal).
  async function enterFromAd() {
    const intro = $("#ad-intro");
    const style = available[0];
    const wedding = { ...withNames(SAMPLE_COUPLE), sample: true };
    pickWedding = wedding;
    track("probar_abierto", { desde: "anuncio_directo" });
    track("prueba_generada", { estilo: style.id, desde: "anuncio_directo" });
    const shown = sleep(Math.max(0, 2400 - performance.now())); // la entrada se ve entera
    let ok = true;
    try {
      setupPricing.prefill(wedding);
      await Promise.race([prepareStage(wedding, style), sleep(9000).then(() => { throw new Error("la web del anuncio tarda más de 9 s"); })]);
    } catch (e) { ok = false; console.error("[WeddingWebs] entrada del anuncio:", e); }
    await shown;
    try { sessionStorage.setItem("ww-ad-intro", "1"); } catch { /* sin almacenamiento */ }
    if (ok) await reveal(wedding, style);
    // Sube la cortina; su web, debajo, repite su propia entrada (nombres que suben, foto).
    const calm = document.documentElement.classList.contains("no-motion");
    intro?.classList.add("is-leaving");
    document.documentElement.classList.remove("ad-direct");
    setTimeout(() => intro?.remove(), calm ? 350 : 1000);
    if (!ok) return paintHero(); // sin su web: se quedan en la portada, con su móvil
    const st = stageState();
    if (st) updateWedding(st.wedding).catch(() => {});
    await sleep(calm ? 300 : 1500);
    if (!$("#stage").hidden && !gateOpen() && !keepOpen()) { track("datos_abiertos", { desde: "anuncio_directo" }); openEdit("sample"); }
  }
}

// Testimonios (studio.json > testimonials): solo los que tienen nombre y texto. Sin ninguno, no sale.
function renderTestimonials(list) {
  const items = (Array.isArray(list) ? list : []).filter((t) => t?.name && t?.text);
  if (!items.length) return;
  $("#testimonials-list").innerHTML = items.map((t) => `
    <figure class="testimonial">
      <blockquote><p>${esc(t.text)}</p></blockquote>
      <figcaption>${t.photo ? `<img src="${esc(t.photo)}" alt="" width="56" height="56" loading="lazy" decoding="async">` : ""}<span>${esc(t.name)}</span></figcaption>
    </figure>`).join("");
  $("#testimonios").hidden = false;
  revealOnScroll(".testimonial");
}

// Preguntas frecuentes, desplegables (<details>: funcionan con teclado y sin JavaScript extra).
function renderFaq(items) {
  if (!items.length) return;
  $("#faq-list").innerHTML = items.map((i) => `
    <details class="faq__item"><summary>${esc(i.q)}</summary><p>${esc(i.a)}</p></details>`).join("");
  $("#preguntas").hidden = false;
  $("#faq-list").addEventListener("toggle", (e) => { if (e.target.open) track("faq_abierta", { pregunta: e.target.querySelector("summary").textContent.slice(0, 60) }); }, true);
}

// «¿Y una web gratis?» (studio.json > comparison): tabla de dos columnas, justo antes de las tarifas.
// En el móvil cada fila es una tarjeta con las dos respuestas lado a lado (studio.css > .versus).
function renderComparison(studio, onCta) {
  const c = studio.comparison;
  const el = $("#frente-a-gratis");
  const rows = (c?.rows || []).filter((r) => r.label && r.ours && (r.needs !== "guarantee" || studio.guarantee?.enabled));
  if (!rows.length) return;
  const f = (t) => esc(fill(t, studio.legal));
  const set = (key, value) => { const n = el.querySelector(`[data-versus="${key}"]`); if (n) { n.textContent = value || ""; n.hidden = !value; } };
  ["eyebrow", "title", "intro", "cta", "note"].forEach((k) => set(k, c[k]));
  const [free, ours] = c.columns || ["Web gratis", "WeddingWebs"];
  el.querySelector(".versus__table").innerHTML = `
    <div class="versus__row versus__row--head" role="row"><span role="columnheader"><span class="hp">Qué</span></span><span role="columnheader">${esc(free)}</span><span role="columnheader" class="versus__ours">${esc(ours)}</span></div>
    ${rows.map((r) => `<div class="versus__row" role="row">
      <span class="versus__label" role="rowheader">${f(r.label)}</span>
      <span class="versus__free" role="cell" data-col="${esc(free)}">${f(r.free || "—")}</span>
      <span class="versus__ours" role="cell" data-col="${esc(ours)}">${f(r.ours)}</span>
    </div>`).join("")}`;
  el.querySelector('[data-versus="cta"]')?.addEventListener("click", onCta);
  el.hidden = false;
  revealOnScroll(".versus__row");
  // ¿Lo leen? Una vez por visita, cuando la tabla se ve entera.
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { track("frente_a_gratis", { accion: "visto" }); io.disconnect(); }
    }, { threshold: 0.6 });
    io.observe(el.querySelector(".versus__table"));
  }
}

// Una boda real como ejemplo (studio.json > realWedding). Solo con enabled: true, que Luis pone
// cuando la pareja ha dado su permiso por escrito. Sin imagen ni texto, no sale.
function renderRealWedding(r) {
  const el = $("#boda-real");
  if (!r?.enabled || !r.title || !(r.image || r.text?.length)) return;
  const set = (key, value) => { const n = el.querySelector(`[data-real="${key}"]`); if (n) n.textContent = value || ""; };
  ["eyebrow", "title"].forEach((k) => set(k, r[k]));
  el.querySelector('[data-real="text"]').innerHTML = (r.text || []).map((p) => `<p>${esc(p)}</p>`).join("");
  if (r.quote) { set("quote", r.quote); el.querySelector(".real__quote").hidden = false; }
  if (r.image) {
    const fig = el.querySelector(".real__phone");
    const img = fig.querySelector("img");
    img.src = r.image; img.alt = r.imageAlt || "";
    fig.hidden = false;
  }
  const a = el.querySelector('[data-real="link"]');
  if (r.link) { a.href = r.link; a.textContent = r.linkText || "Ver su web"; a.hidden = false; a.addEventListener("click", () => track("boda_real", { accion: "abrir" })); }
  el.hidden = false;
  revealOnScroll(".real");
}

// «Quiénes somos» (studio.json > about). Sin datos, la sección no sale.
function renderAbout(about) {
  const el = $("#quienes-somos");
  if (!about?.title || !about.text?.length) return;
  const set = (key, value) => { const n = el.querySelector(`[data-about="${key}"]`); if (n) n.textContent = value || ""; };
  ["eyebrow", "title", "name", "role"].forEach((k) => set(k, about[k]));
  el.querySelector("[data-about=text]").innerHTML = about.text.map((p) => `<p>${esc(p)}</p>`).join("");
  const img = el.querySelector(".about__photo");
  if (about.photo) { img.src = about.photo; img.alt = about.photoAlt || about.name || ""; } else img.remove();
  el.hidden = false;
  revealOnScroll(".about");
}

async function showExample(style) {
  try {
    await prepareStage(null, style);
    openStage();
  } catch (e) {
    console.error("[WeddingWebs] ejemplo:", e);
  }
}

// Después del evento load (fotos de la portada ya bajadas), o enseguida si ya pasó.
function afterLoad(fn) {
  if (document.readyState === "complete") setTimeout(fn, 0);
  else addEventListener("load", () => setTimeout(fn, 0), { once: true });
}

// Desde el email de bienvenida (?prueba=<clave>): la web que probaron, con sus datos y fotos de
// ejemplo (las suyas nunca salieron de su móvil).
async function openSavedTrial(token, styleFor) {
  try {
    const res = await fetch(`/api/lead?prueba=${encodeURIComponent(token)}`);
    if (!res.ok) return;
    const { prueba: p } = await res.json();
    const wedding = { couple: p.couple, date: p.date || "", time: p.time || "", venue: p.venue || "", city: p.city || "", photos: [] };
    wedding.partial = !(wedding.date && wedding.time && wedding.venue);
    setupPricing.prefill({ ...wedding, email: p.email });
    await prepareStage(wedding, styleFor(p.style));
    openStage();
  } catch { /* sin la prueba guardada, el escaparate de siempre */ }
}

function leadFromTrial(w, style, consentId = "b-consent") {
  return {
    type: "prueba",
    email: w.email || undefined,
    phone: w.phone || undefined,
    // Si no cambiaron la pareja de ejemplo del anuncio, que se vea en su fila.
    name: w.sample ? `${w.couple.join(" y ")} (ejemplo: no pusieron sus nombres)` : w.couple.join(" y "),
    nameA: w.couple[0],
    nameB: w.couple[1],
    // Solo con los nombres puestos, sin fecha ni lugar: los de ejemplo no se guardan.
    weddingDate: w.date ? `${w.date} ${w.time}` : undefined,
    // «¿Para cuándo es la boda?» de after.js: "2027-09", "mas_adelante" o "no_sabemos".
    weddingWhen: w.when || undefined,
    venue: [w.venue, w.city].filter(Boolean).join(", ") || undefined,
    city: w.city || undefined,
    style: style.id,
    photos: w.photos.length,
    // El texto exacto que aceptaron (prueba del consentimiento, RGPD).
    consent: true,
    consentText: document.querySelector(`label[for=${consentId}] span`)?.textContent.replace(/\s+/g, " ").trim(),
  };
}

// Mientras el aviso de cookies esté abierto, su tamaño en --cookies-h / --cookies-w: el generador
// y la vista previa le dejan sitio para que no tape «Siguiente» ni la barra de estilos.
function trackCookieBanner() {
  const body = document.body;
  const ro = new ResizeObserver(([e]) => {
    const r = e.target.getBoundingClientRect();
    // Lo que ocupa desde abajo: su alto, su margen y un respiro (en el móvil va pegado abajo: sin hueco).
    const below = Number.parseFloat(getComputedStyle(e.target).bottom) || 0;
    body.style.setProperty("--cookies-h", `${Math.ceil(r.height + below + (below > 0 ? 8 : 0))}px`);
    body.style.setProperty("--cookies-w", `${Math.ceil(r.width + 24)}px`);
  });
  let watched = null;
  const check = () => {
    const banner = document.querySelector("body > .cookies");
    if (banner === watched) return;
    if (watched) ro.unobserve(watched);
    watched = banner;
    if (banner) ro.observe(banner);
    else { body.style.removeProperty("--cookies-h"); body.style.removeProperty("--cookies-w"); }
  };
  new MutationObserver(check).observe(body, { childList: true });
  check();
}

// Botón pequeño fijo abajo, «Probar con vuestra boda», mientras miran los estilos. No sale con el
// aviso de cookies puesto, con una capa abierta ni al llegar a las tarifas (tapaba el botón de pagar).
function setupNudge(startFromTop) {
  const nudge = $("#nudge");
  const update = () => {
    const pastHero = $("#estilos").getBoundingClientRect().top < innerHeight * 0.6;
    const atPricing = $("#tarifas").getBoundingClientRect().top < innerHeight * 0.9;
    const busy = ["#builder", "#picker", "#quiz", "#stage", "#loading"].some((id) => !$(id).hidden);
    // En el móvil el botón de arriba ya está siempre a la vista: aquí sería repetirlo.
    const show = pastHero && !atPricing && !busy && !document.querySelector(".cookies") && !matchMedia("(max-width: 760px)").matches;
    nudge.hidden = !show;
    document.body.classList.toggle("has-nudge", show);
  };
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", update);
  // El aviso de cookies entra y sale del <body>; las capas cambian su atributo hidden.
  new MutationObserver(update).observe(document.body, { childList: true });
  ["#builder", "#picker", "#stage", "#loading"].forEach((id) => new MutationObserver(update).observe($(id), { attributes: true, attributeFilter: ["hidden"] }));
  nudge.addEventListener("click", () => startFromTop("boton_fijo"));
  update();
}

start().catch((e) => {
  $("#styles-grid").innerHTML = friendlyError("los estilos", e);
});
