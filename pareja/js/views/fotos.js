// Fotos y vídeos de los invitados: el QR de las mesas, el álbum y la descarga. Cómo funciona: docs/ALBUM.md.
import { db, api, siteUrl } from "/panel/js/supa.js";
import { html, raw, render, $, $$, toast, fail, icons, confirmDialog, showDialog, fmtDateTime } from "/panel/js/ui.js";
import { qrSvg } from "/lib/qr.js";
import { albumUrl, sizeText, countText, longDate, downloadName } from "/lib/album.js";
import { copy } from "../comun.js";
import { Downloader, canUseFolder, partsOf, PART_BYTES, saveBlob, DiskError } from "../descarga.js";

const FILTERS = [["todo", "Todo"], ["foto", "Fotos"], ["video", "Vídeos"], ["papelera", "Papelera"]];
const plural = (n, one, many) => `${n.toLocaleString("es-ES")} ${n === 1 ? one : many}`;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export default async function fotos(ctx) {
  const { el, weddingId, data, staff } = ctx;
  let a = await db.rpc("pareja_album", { p_wedding_id: weddingId });
  if (!a.enabled && !a.code) return render(el, html`<div class="notice">El QR para las fotos de los invitados no está incluido en vuestro plan. Si os interesa, escribid a WeddingWebs.</div>`);
  const url = () => albumUrl(siteUrl(), a.code);
  const ask = `¡Hola! Aquí podéis subir las fotos y los vídeos que hagáis en nuestra boda. No hay que instalar nada:`;
  let filter = "todo", order = "llegada", items = [], more = false, seq = 0;

  function stateBox() {
    const day = (d) => longDate(d);
    const S = {
      abierto: a.test_until
        ? ["Abierto para probar", `Escanead el QR con vuestro móvil y subid una foto. Se cierra solo a las ${new Date(a.test_until).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" })}.`]
        : ["Abierto", `Vuestros invitados pueden subir fotos hasta el ${day(a.closes_on)}.`],
      pronto: ["Se abre solo", a.opens_on ? `Vuestros invitados podrán subir fotos del ${day(a.opens_on)} al ${day(a.closes_on)}.` : "Falta la fecha de vuestra boda."],
      sin_activar: ["Listo para cuando publiquéis la web", "El QR no va a cambiar: ya podéis imprimir los carteles."],
      cerrado: ["Cerrado", `El plazo acabó el ${day(a.closes_on)}. Si alguien se quedó sin subir las suyas, podéis alargarlo abajo.`],
      pausado: ["En pausa", "Ahora mismo nadie puede subir fotos. Lo que ya ha llegado sigue aquí."],
      borrado: ["Borrado", "Se cumplió el plazo y las fotos se borraron."],
    }[a.state] || ["", ""];
    const test = ["pronto", "sin_activar", "cerrado"].includes(a.state);
    return html`<p class="album-state" data-s="${a.state}"><b>${S[0]}.</b> ${S[1]}
      ${test ? html`<button class="btn btn--small" type="button" data-test>Probarlo ahora</button>` : ""}
      ${a.state === "pausado" ? html`<button class="btn btn--small" type="button" data-pause="false">Volver a abrir</button>` : ""}</p>`;
  }

  function paint() {
    const n = a.photos + a.videos;
    render(el, html`<div class="stack">
      <section class="album-top">
        <a class="album-qr" href="#/fotos/carteles" aria-label="Ver los carteles para imprimir">${raw(qrSvg(url(), { margin: 2, color: "#1f1a24", ecc: "Q" }))}</a>
        <div class="album-top__text">
          <h1>El QR de las fotos</h1>
          <p class="muted">Poned uno en cada mesa. Vuestros invitados lo escanean y suben sus fotos y vídeos, sin instalar nada. Solo los veis vosotros.</p>
          ${stateBox()}
          <div class="btn-row">
            <a class="btn btn--primary" href="#/fotos/carteles">Imprimir carteles</a>
            <a class="btn" href="https://wa.me/?text=${encodeURIComponent(`${ask} ${url()}`)}" target="_blank" rel="noopener">${raw(icons.whatsapp)} Mandar el enlace</a>
            <button class="btn" type="button" data-copy>Copiar enlace</button>
          </div>
        </div>
      </section>

      <section class="album-count">
        <div><p class="album-count__n">${n ? countText(a.photos, a.videos) : "Aún no ha llegado ninguna foto"}</p>
          <p class="muted">${n ? html`De ${plural(a.guests, "móvil", "móviles")}. Ocupan ${sizeText(a.bytes)} de ${sizeText(a.quota_bytes)}.` : "Cuando llegue la primera, la veréis aquí."}</p></div>
        ${n ? html`<button class="btn btn--primary" type="button" data-download>Descargar todo</button>` : ""}
      </section>
      ${a.used_bytes >= a.quota_bytes * 0.95 ? html`<p class="notice">El álbum está casi lleno. Escribidnos y lo ampliamos.</p>` : ""}

      ${n || a.trash ? html`<section>
        <div class="album-bar">
          <div class="seg" role="group" aria-label="Qué se ve">${FILTERS.filter(([k]) => k !== "papelera" || a.trash || filter === "papelera").map(([k, l]) => html`<button type="button" data-filter="${k}" aria-pressed="${filter === k}">${l}${k === "papelera" && a.trash ? ` (${a.trash})` : ""}</button>`)}</div>
          <label class="album-order">Orden <select data-order><option value="llegada">Las últimas que han llegado</option><option value="hora" ${order === "hora" ? "selected" : ""}>Por hora de la boda</option></select></label>
        </div>
        <button class="btn btn--small album-new" type="button" data-new hidden></button>
        ${filter === "papelera" ? html`<p class="small muted">Se borran del todo a los 30 días. ${a.trash ? html`<button class="linklike" type="button" data-empty>Vaciar ahora</button>` : ""}</p>` : ""}
        <ul class="album-grid" data-grid></ul>
        <p class="album-more"><button class="btn" type="button" data-more hidden>Ver más</button></p>
      </section>` : ""}

      <details class="sec"><summary>Fechas y ajustes</summary><div class="sec__body">
        <form class="album-dates" data-dates>
          <div class="field"><label for="al-from">Primer día para subir</label><input id="al-from" name="opens_on" type="date" value="${a.opens_on || ""}"></div>
          <div class="field"><label for="al-to">Último día</label><input id="al-to" name="closes_on" type="date" value="${a.closes_on || ""}"></div>
          <button class="btn" type="submit">Guardar fechas</button>
        </form>
        ${a.deletes_on ? html`<p class="small muted">El ${longDate(a.deletes_on, { year: true })} se borran las fotos de nuestro almacén. Os avisaremos por email un mes antes y una semana antes, para que las descarguéis.</p>` : ""}
        <div class="btn-row">
          ${a.state !== "pausado" ? html`<button class="btn btn--small" type="button" data-pause="true">Poner en pausa</button>` : ""}
          <button class="btn btn--small" type="button" data-newcode>Cambiar el QR</button>
        </div>
        ${staff ? html`<form class="album-dates" data-quota><div class="field"><label for="al-q">Espacio (GB) · solo equipo</label><input id="al-q" name="q" type="number" min="1" max="1000" value="${Math.round(a.quota_bytes / 1e9)}"></div><button class="btn" type="submit">Cambiar</button></form>` : ""}
      </div></details>
    </div>`);
    bind();
    if (n || a.trash) load(true);
  }

  // ── Álbum ──
  const page = (desde, limite = 60, f = filter, o = order) => api("/api/album", { accion: "ver", boda: weddingId, filtro: f, orden: o, desde, limite });
  async function load(first = false) {
    const mine = ++seq, grid = $("[data-grid]", el), btn = $("[data-more]", el);
    btn.disabled = true;
    try {
      const last = first ? null : items.at(-1);
      const r = await page(last && { at: last.at, id: last.id });
      if (mine !== seq) return;
      if (first) { items = []; grid.replaceChildren(); }
      const start = items.length;
      items.push(...r.items.map((m) => ({ ...m, listed: Date.now() })));
      more = r.more;
      grid.insertAdjacentHTML("beforeend", r.items.map((m, i) => tile(m, start + i)).join(""));
      if (!items.length) grid.innerHTML = `<li class="album-empty muted">${filter === "papelera" ? "La papelera está vacía." : "Nada por aquí todavía."}</li>`;
    } catch (e) {
      if (mine !== seq) return;
      if (e.code === "no_configurado") return void (grid.innerHTML = `<li class="album-empty muted">El almacén de fotos aún no está conectado.</li>`);
      fail(new Error("No se han podido cargar las fotos. Comprobad internet y volved a intentarlo."));
      more = true;
    } finally { if (mine === seq) { btn.disabled = false; btn.hidden = !more; } }
  }
  const label = (m) => `${m.kind === "video" ? "Vídeo" : "Foto"}${m.guest_name ? ` de ${m.guest_name}` : ""}, ${fmtDateTime(m.taken_at || m.created_at)}`;
  const seen = (m) => m.mini || (m.kind === "foto" && ["jpg", "png", "webp", "gif"].includes(m.ext) ? m.url : null);
  const tile = (m, i) => String(render(document.createElement("ul"), html`<li><button type="button" class="album-tile" data-i="${i}" data-kind="${m.kind}" aria-label="${label(m)}">
    ${seen(m) ? html`<img src="${seen(m)}" ${m.mini ? "" : raw('crossorigin="anonymous"')} alt="" loading="lazy" decoding="async">` : html`<span>${m.kind === "video" ? "Vídeo" : m.ext.toUpperCase()}</span>`}
    ${m.kind === "video" && m.seconds ? html`<i>${clock(Number(m.seconds))}</i>` : ""}</button></li>`).innerHTML);

  function view(i) {
    const dlg = showDialog(html`<div class="viewer"><div class="viewer__stage" data-stage></div>
      <div class="viewer__bar"><p data-who></p><div class="btn-row" data-acts></div></div>
      <button class="viewer__nav" type="button" data-go="-1" aria-label="Anterior">‹</button><button class="viewer__nav" type="button" data-go="1" aria-label="Siguiente">›</button>
      <button class="viewer__close" type="button" data-close aria-label="Cerrar">×</button></div>`);
    dlg.classList.add("viewer-dialog");
    const stage = $("[data-stage]", dlg);
    async function show(n) {
      if (n >= items.length && more) await load();
      if (n < 0 || n >= items.length) return;
      i = n;
      const m = items[i];
      if (Date.now() - m.listed > 5 * 3600e3) { // los enlaces caducan: si la página lleva horas abierta, se piden otros
        const prev = items[i - 1], again = await page(prev && { at: prev.at, id: prev.id }).catch(() => null);
        const same = again?.items.find((x) => x.id === m.id);
        if (same) Object.assign(m, same, { listed: Date.now() });
        if (i !== n || !dlg.open) return;
      }
      const noView = () => render(stage, html`${m.mini ? html`<img src="${m.mini}" alt="">` : ""}<p>${["jpg", "png", "webp", "gif", "mp4"].includes(m.ext) && navigator.onLine === false ? "No hay internet. En cuanto vuelva, abridla otra vez." : `Este navegador no sabe abrir este formato (${m.ext.toUpperCase()}). Descargadlo para verlo entero.`}</p>`);
      // crossorigin: así la copia que guarda el navegador sirve luego también para descargar.
      const media = Object.assign(document.createElement(m.kind === "video" ? "video" : "img"), { crossOrigin: "anonymous", onerror: noView });
      if (m.kind === "video") Object.assign(media, { controls: true, playsInline: true, preload: "metadata", poster: m.mini || "" }); else media.alt = label(m);
      media.src = m.url;
      stage.replaceChildren(media);
      $("[data-who]", dlg).textContent = `${m.guest_name || "Sin nombre"} · ${fmtDateTime(m.taken_at || m.created_at)} · ${sizeText(m.bytes)}`;
      render($("[data-acts]", dlg), filter === "papelera"
        ? html`<button class="btn btn--small" type="button" data-move="restaurar">Recuperar</button>${m.same > 1 ? html`<button class="btn btn--small" type="button" data-phone="restaurar_movil">Recuperar todo lo de este móvil (${m.same.toLocaleString("es-ES")})</button>` : ""}<button class="btn btn--small btn--danger" type="button" data-move="borrar">Borrar para siempre</button>`
        : html`<button class="btn btn--small" type="button" data-one>Descargar</button><button class="btn btn--small" type="button" data-move="papelera">A la papelera</button>${m.same > 1 ? html`<button class="btn btn--small" type="button" data-phone="papelera_movil">Quitar todo lo de este móvil (${m.same.toLocaleString("es-ES")})</button>` : ""}`);
      $("[data-go='-1']", dlg).disabled = i === 0;
      $("[data-go='1']", dlg).disabled = i === items.length - 1 && !more;
    }
    dlg.addEventListener("click", async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.go) return show(i + Number(b.dataset.go));
      const m = items[i];
      if ("one" in b.dataset) {
        b.disabled = true;
        try { const r = await fetch(m.url, { cache: "no-store" }); if (!r.ok) throw new Error(); saveBlob(await r.blob(), downloadName(m)); }
        catch { fail(new Error("No se ha podido descargar. Volved a intentarlo.")); }
        b.disabled = false;
        return;
      }
      if (b.dataset.phone) {
        const trash = b.dataset.phone === "papelera_movil";
        if (trash && !(await confirmDialog("¿Todo lo de este móvil a la papelera?", `Son ${plural(m.same, "archivo", "archivos")}${m.guest_name ? ` de ${m.guest_name}` : ""}. Los podéis recuperar durante 30 días.`, "A la papelera"))) return;
        try { await db.rpc("pareja_album_mover", { p_wedding_id: weddingId, p_ids: [m.id], p_action: b.dataset.phone }); a = await db.rpc("pareja_album", { p_wedding_id: weddingId }); } catch (ex) { return fail(ex); }
        toast(trash ? "En la papelera." : "Recuperado.");
        if (!a.trash) filter = "todo";
        return dlg.close(); // al cerrarse se vuelve a pintar
      }
      if (b.dataset.move) {
        if (b.dataset.move === "borrar" && !(await confirmDialog("¿Borrarla para siempre?", "No se puede recuperar.", "Borrar", true))) return;
        try { await db.rpc("pareja_album_mover", { p_wedding_id: weddingId, p_ids: [m.id], p_action: b.dataset.move }); } catch (ex) { return fail(ex); }
        items.splice(i, 1);
        $("[data-grid]", el).innerHTML = items.map(tile).join("");
        a = await db.rpc("pareja_album", { p_wedding_id: weddingId }).catch(() => a);
        toast({ papelera: "En la papelera. Se puede recuperar durante 30 días.", restaurar: "Recuperada.", borrar: "Borrada." }[b.dataset.move]);
        if (items.length) show(Math.min(i, items.length - 1)); else { dlg.close(); paint(); }
      }
    });
    dlg.addEventListener("keydown", (e) => { if (e.target.tagName !== "VIDEO" && ["ArrowLeft", "ArrowRight"].includes(e.key)) show(i + (e.key === "ArrowLeft" ? -1 : 1)); });
    let x0 = null;
    stage.addEventListener("touchstart", (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
    stage.addEventListener("touchend", (e) => { const dx = e.changedTouches[0].clientX - (x0 ?? e.changedTouches[0].clientX); if (Math.abs(dx) > 60) show(i + (dx < 0 ? 1 : -1)); });
    const count = a.trash;
    dlg.addEventListener("close", () => { stage.replaceChildren(); if (a.trash !== count) paint(); else $(`[data-i="${i}"]`, el)?.focus(); });
    show(i);
  }

  // ── Descargar todo ──
  async function download() {
    const folder = canUseFolder();
    const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 700;
    const dlg = showDialog(html`<div class="dlg"><h2>Descargar todo</h2><div data-body><p class="muted">Preparando la lista…</p></div>
      <div class="dlg__actions"><button class="btn" type="button" data-cancel>Cerrar</button></div></div>`);
    const body = $("[data-body]", dlg), cancel = $("[data-cancel]", dlg);
    const d = new Downloader({ page: (desde) => page(desde, 200, "todo", "hora") });
    let running = false, lock = null;
    const guard = (e) => { if (running) { e.preventDefault(); e.returnValue = ""; } };
    addEventListener("beforeunload", guard);
    const setRunning = async (on) => {
      running = on;
      cancel.textContent = on ? "Parar" : "Cerrar";
      if (on) lock = await navigator.wakeLock?.request("screen").catch(() => null); else { lock?.release?.().catch(() => {}); lock = null; }
    };
    dlg.addEventListener("cancel", (e) => { if (running) e.preventDefault(); });
    dlg.addEventListener("close", () => { d.stop(); setRunning(false); removeEventListener("beforeunload", guard); });
    cancel.addEventListener("click", () => dlg.close());

    let list;
    try { list = await d.list(); } catch { return render(body, html`<p>No se ha podido preparar la lista. Comprobad internet y volved a intentarlo.</p>`); }
    if (!dlg.open) return;
    const total = list.reduce((n, m) => n + Number(m.bytes), 0);
    const what = `${countText(list.filter((m) => m.kind === "foto").length, list.filter((m) => m.kind === "video").length)} (${sizeText(total)})`;
    const bar = html`<div class="album-dl" data-dl hidden><div class="album-dl__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><p data-line></p></div>`;
    let began = 0, base = 0, size = 0;
    const startBar = (bytes) => { began = Date.now(); base = d.bytes; size = bytes; $("[data-dl]", dlg).hidden = false; };
    const progress = (text) => {
      const got = d.bytes - base, k = size ? Math.min(1, got / size) : 1, secs = (Date.now() - began) / 1000;
      const left = secs > 8 && got > 0 ? ((size - got) * secs) / got : null;
      $("[data-dl] i", dlg).style.transform = `scaleX(${k})`;
      $("[data-dl] [role]", dlg).setAttribute("aria-valuenow", Math.round(k * 100));
      $("[data-line]", dlg).textContent = `${text}${sizeText(got)} de ${sizeText(size)}${left == null ? "" : left > 90 ? ` · quedan unos ${Math.round(left / 60)} min` : " · queda poco"}`;
    };
    const lostText = (failed) => `No se ${failed.length === 1 ? "ha podido descargar 1" : `han podido descargar ${failed.length}`}. Volved a pulsar para intentarlo otra vez.`;

    if (folder) {
      render(body, html`<p>${what}. Se guardan una a una en la carpeta que elijáis, ordenadas por la hora de la boda.</p>
        <p class="muted">Cread una carpeta nueva, por ejemplo «Fotos de la boda», y elegidla. Si se corta, volved a elegir la misma y sigue por donde iba.</p>
        <div class="btn-row"><button class="btn btn--primary" type="button" data-folder>Elegir la carpeta</button></div>${bar}<p data-end role="status"></p>`);
      $("[data-folder]", dlg).addEventListener("click", async (e) => {
        const b = e.currentTarget, end = $("[data-end]", dlg);
        let dir;
        try { dir = await showDirectoryPicker({ id: "ww-fotos", mode: "readwrite", startIn: "pictures" }); }
        catch (ex) { if (ex.name !== "AbortError") end.textContent = "El navegador no deja usar esa carpeta. Cread una nueva dentro y elegidla."; return; }
        b.disabled = true; end.textContent = ""; d.bytes = 0;
        await setRunning(true);
        startBar(total);
        try {
          const out = await d.toFolder(dir, { onProgress: (o) => progress(`${(o.saved + o.skipped).toLocaleString("es-ES")} de ${list.length.toLocaleString("es-ES")} · `) });
          if (!d.stopped) end.textContent = out.failed.length ? lostText(out.failed) : `Listo: están los ${list.length.toLocaleString("es-ES")} archivos en la carpeta «${dir.name}».`;
        } catch (ex) {
          end.textContent = ex.name === "QuotaExceededError" || ex instanceof DiskError ? "No queda sitio en el disco. Haced hueco y volved a elegir la misma carpeta: sigue por donde iba." : "Se ha parado. Volved a elegir la misma carpeta y sigue por donde iba.";
        }
        b.disabled = false;
        await setRunning(false);
      });
      return;
    }

    const parts = partsOf(list, phone ? PART_BYTES.phone : PART_BYTES.computer);
    render(body, html`<p>${what}. ${parts.length > 1 ? `Va en ${parts.length} partes: descargadlas de una en una.` : ""}</p>
      ${phone ? html`<p class="notice">Mejor desde un ordenador, con Chrome o Edge: se descarga todo de una vez.</p>` : html`<p class="muted">Con Chrome o Edge se descarga todo de una vez en una carpeta.</p>`}
      ${bar}<p data-end role="status"></p>
      <ol class="album-parts">${parts.map((p, i) => html`<li><span>Parte ${i + 1} · ${plural(p.length, "archivo", "archivos")} · ${sizeText(p.reduce((n, m) => n + Number(m.bytes), 0))}</span><button class="btn btn--small" type="button" data-part="${i}">Descargar</button></li>`)}</ol>`);
    const [n1 = "", n2 = ""] = (data.wedding.couple || []);
    const base0 = `Fotos ${[n1, n2].filter(Boolean).join(" y ")}`.replace(/[\\/:*?"<>|]+/g, " ");
    body.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-part]");
      if (!b || running) return;
      const i = Number(b.dataset.part), end = $("[data-end]", dlg);
      $$("[data-part]", dlg).forEach((x) => { x.disabled = true; });
      end.textContent = "";
      await setRunning(true);
      startBar(parts[i].reduce((n, m) => n + Number(m.bytes), 0));
      try {
        const r = await d.toZip(parts[i], parts.length > 1 ? `${base0} (${i + 1} de ${parts.length}).zip` : `${base0}.zip`, { onProgress: () => progress(`Parte ${i + 1} · `) });
        if (r) { saveBlob(r.blob, r.name); b.textContent = "Descargada"; end.textContent = r.failed.length ? lostText(r.failed) : ""; }
      } catch (ex) { console.error(ex); end.textContent = "No se ha podido montar esta parte. Probad desde un ordenador con Chrome o Edge."; }
      if (!dlg.open) return;
      $$("[data-part]", dlg).forEach((x) => { x.disabled = false; });
      $("[data-dl]", dlg).hidden = true;
      await setRunning(false);
    });
  }

  // ── Botones ──
  async function change(patch, message) {
    try { a = await db.rpc("pareja_album_cambiar", { p_wedding_id: weddingId, p_patch: patch }); paint(); if (message) toast(message); }
    catch (e) { fail(e); }
  }
  function bind() {
    $("[data-copy]", el).addEventListener("click", async () => toast((await copy(url())) ? "Enlace copiado." : url()));
    $("[data-test]", el)?.addEventListener("click", () => change({ probar: true }, "Abierto durante una hora. Escanead el QR con el móvil."));
    $$("[data-pause]", el).forEach((b) => b.addEventListener("click", () => change({ paused: b.dataset.pause === "true" }, b.dataset.pause === "true" ? "En pausa." : "Abierto otra vez.")));
    $("[data-dates]", el).addEventListener("submit", (e) => { e.preventDefault(); const f = new FormData(e.target); change({ opens_on: f.get("opens_on"), closes_on: f.get("closes_on") }, "Fechas guardadas."); });
    $("[data-quota]", el)?.addEventListener("submit", (e) => { e.preventDefault(); change({ quota_gb: Number(new FormData(e.target).get("q")) }, "Espacio cambiado."); });
    $("[data-newcode]", el).addEventListener("click", async () => {
      if (await confirmDialog("¿Cambiar el QR?", "Los carteles y los enlaces que ya tengáis dejarán de funcionar y habrá que imprimirlos otra vez. Las fotos que ya han llegado se quedan.", "Cambiarlo", true)) change({ nuevo_codigo: true }, "QR cambiado. Imprimid los carteles otra vez.");
    });
    $("[data-download]", el)?.addEventListener("click", download);
    $$("[data-filter]", el).forEach((b) => b.addEventListener("click", () => { filter = b.dataset.filter; paint(); }));
    $("[data-order]", el)?.addEventListener("change", (e) => { order = e.target.value; load(true); });
    $("[data-more]", el)?.addEventListener("click", () => load());
    $("[data-grid]", el)?.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) view(Number(b.dataset.i)); });
    $("[data-empty]", el)?.addEventListener("click", async () => {
      if (!(await confirmDialog("¿Vaciar la papelera?", `Se borran para siempre ${plural(a.trash, "archivo", "archivos")}.`, "Vaciar", true))) return;
      try {
        for (;;) {
          const r = await db.rpc("pareja_album_lista", { p_wedding_id: weddingId, p_filter: "papelera", p_limit: 500 });
          if (!r.items.length || !(await db.rpc("pareja_album_mover", { p_wedding_id: weddingId, p_ids: r.items.map((m) => m.id), p_action: "borrar" }))) break;
        }
        a = await db.rpc("pareja_album", { p_wedding_id: weddingId });
        filter = "todo";
        paint();
      } catch (e) { fail(e); }
    });
  }

  paint();

  // Mientras se mira, avisa de las que van llegando sin mover lo que se está viendo.
  const timer = setInterval(async () => {
    if (!el.isConnected) return clearInterval(timer);
    if (document.hidden || document.querySelector("dialog[open]")) return;
    if (items.length && Date.now() - items[0].listed > 5 * 3600e3) return load(true); // los enlaces de las miniaturas caducan
    const b = await db.rpc("pareja_album", { p_wedding_id: weddingId }).catch(() => null);
    const fresh = b ? b.photos + b.videos - a.photos - a.videos : 0;
    if (fresh <= 0 || !el.isConnected) return;
    if (!(a.photos + a.videos)) { a = b; return paint(); }
    const btn = $("[data-new]", el);
    if (btn) { btn.hidden = false; btn.textContent = `${plural(fresh, "nueva", "nuevas")} · Ver`; btn.onclick = () => { a = b; filter = "todo"; order = "llegada"; paint(); }; }
  }, 20000);
}
