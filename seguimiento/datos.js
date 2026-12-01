// «Vuestras fotos y vuestros datos» en la página de seguimiento (decidido por Luis el 1/12/2026):
// la pareja sube sus fotos, pone el programa del día y hasta cuándo pueden confirmar los invitados.
// Nada por WhatsApp: va directo a su web. Antes de que exista, se ve al momento en su vista previa
// (withCoupleData); con la web creada, entra en su borrador y lo ven en la siguiente versión.
// Las fotos se preparan en el móvil (lib/fotos.js: originales hasta 2560 px, sin datos internos) y se
// suben directamente a Storage con una URL firmada que da /api/pedido.
import { html, raw, str, render, $, $$, toast, fmtDate, fmtDateLong, todayMadrid } from "/panel/js/ui.js";

const CANON = ["hero", "card", "details", "travel", "story", "liturgy", "gallery", "schedule", "dresscode", "gifts", "closing", "rsvp"];
const QUICK = [["Ceremonia", "18:00"], ["Cóctel", "19:00"], ["Banquete", "21:00"], ["Baile", "23:30"], ["Barra libre", "00:30"]];

// Lo que la pareja tiene a medias: sobrevive a repintar la página (cambiar de vista, etc.).
const st = { code: null, schedule: null, schedDirty: false, deadline: null, base: null, busy: false };

// La plantilla de su estilo: si tiene programa y, para rellenarlo, el de ejemplo.
export async function prepareData(p, style) {
  st.base = null;
  if (!p.data?.editable || !style) return;
  try {
    const { baseConfig } = await import("/panel/js/catalogo.js");
    st.base = await baseConfig(style.template);
  } catch { /* sin plantilla: se enseña el programa igualmente */ }
}

const supportsSchedule = () => !st.base || (st.base.sections || []).includes("schedule");
const weddingDate = (p) => String(p.wedding_date || p.couple?.date || "").slice(0, 10);
const plusDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Sugerencia: 3 semanas antes de la boda (si aún no ha pasado).
function suggestion(p) {
  const wd = weddingDate(p);
  if (!wd) return null;
  const s = plusDays(wd, -21);
  return s >= todayMadrid() ? s : null;
}

// Su web con lo que han puesto aquí encima (fotos, programa y fecha): para la vista previa.
export function withCoupleData(config, p) {
  const c = structuredClone(config);
  const urls = (p.photos || []).map((x) => x.url);
  if (urls.length) {
    c.event = { ...c.event, photo: urls[0], photoFocus: "50% 50%" };
    if ("gallery" in c || urls.length > 1) c.gallery = urls.slice(1);
    c.story?.chapters?.forEach((ch, i) => { if (urls[i + 1]) { ch.photo = urls[i + 1]; delete ch.photoFocus; } else delete ch.photo; });
  }
  const d = p.data || {};
  if (d.schedule_at && Array.isArray(d.schedule)) {
    c.schedule = d.schedule;
    const secs = c.sections || [];
    if (d.schedule.length && d.show_schedule && !secs.includes("schedule")) {
      const at = secs.findIndex((s) => CANON.indexOf(s) > CANON.indexOf("schedule"));
      c.sections = at < 0 ? [...secs, "schedule"] : [...secs.slice(0, at), "schedule", ...secs.slice(at)];
    }
  }
  if (d.deadline_at && d.rsvp_deadline) c.rsvp = { ...c.rsvp, deadline: d.rsvp_deadline };
  return c;
}

function initDraft(code, p) {
  if (st.code !== code) Object.assign(st, { code, schedule: null, schedDirty: false, deadline: null });
  if (!st.schedDirty) {
    const from = Array.isArray(p.data?.schedule) && p.data.schedule.length ? p.data.schedule : st.base?.schedule || [];
    st.schedule = from.map((x) => ({ time: x.time || "", label: x.label || "", place: x.place || "", ...(x.tone ? { tone: x.tone } : {}) }));
  }
  if (st.deadline == null) {
    const cur = p.data?.rsvp_deadline;
    const wd = weddingDate(p);
    st.deadline = cur && cur >= todayMadrid() && (!wd || cur <= wd) ? cur : suggestion(p) || "";
  }
}

// ── Pintar ──

// «Os falta»: arriba de su página, lo que aún no han puesto (fotos, programa, fecha límite), cada
// cosa con un botón que les lleva a su sitio. Si ya está todo, no sale (lo dice cada tarjeta).
export function todoBlock(p) {
  if (!p.data?.editable) return "";
  const d = p.data;
  const photos = (p.photos || []).length;
  const items = [
    ["fotos", "Vuestras fotos", photos > 0, photos ? `${photos} subida${photos === 1 ? "" : "s"}` : "Aún lleva las de ejemplo", "Subir fotos"],
    ...(supportsSchedule() ? [["programa", "El programa del día", Boolean(d.schedule_at), d.schedule_at ? "Guardado" : "Aún el de ejemplo", "Poner el programa"]] : []),
    ["fecha", "Hasta cuándo pueden confirmar", Boolean(d.deadline_at), d.deadline_at && d.rsvp_deadline ? `Hasta el ${fmtDate(d.rsvp_deadline)}` : "Sin poner", "Poner la fecha"],
  ];
  const left = items.filter((x) => !x[2]).length;
  if (!left) return "";
  return html`<section class="todo" id="os-falta" aria-labelledby="todo-t">
    <h2 id="todo-t">${left === 1 ? "Os falta 1 cosa para vuestra web" : `Os faltan ${left} cosas para vuestra web`}</h2>
    <p class="small muted">Se hace en un momento desde el móvil y va directo a vuestra web.</p>
    <ul class="todo__list">${items.map(([id, title, done, status, cta]) => html`<li class="todo__item" data-done="${String(done)}">
      <span class="todo__mark" aria-hidden="true">${done ? raw("&#10003;") : ""}</span>
      <span class="todo__text"><b>${title}</b><small>${status}</small></span>
      ${done ? html`<span class="small data-card__ok">Hecho</span>` : html`<a class="btn btn--small${id === "fotos" ? " btn--primary" : ""}" href="#${id}" data-goto="${id}">${cta}</a>`}
    </li>`)}</ul>
  </section>`;
}

export function dataBlock(code, p) {
  if (!p.data?.editable) return "";
  initDraft(code, p);
  const d = p.data;
  const photos = p.photos || [];
  const mine = photos.filter((x) => x.mine).length;
  const limit = p.photo_limit || 20;
  const wd = weddingDate(p);
  const sug = suggestion(p);
  const later = d.in_web && (p.proposals || []).length > 0; // con versión mandada: lo ven en la siguiente
  return html`<section class="datos" id="datos" aria-labelledby="datos-t">
    <div class="datos__head">
      <h2 id="datos-t">Vuestras fotos y vuestros datos</h2>
      <p class="muted">Ponedlos aquí y van directos a vuestra web, sin mandarnos nada. Se hace en un momento desde el móvil, y podéis cambiarlo cuando queráis.${later ? " Lo veréis en la próxima versión que os mandemos." : ""}</p>
    </div>
    <div class="datos__grid">
      <section class="data-card data-card--photos" id="fotos" aria-labelledby="fotos-t">
        ${photosHead(photos)}
        <p class="small muted">Las originales, mejor en JPG: las que pasan por WhatsApp pierden calidad. Hasta ${limit}.</p>
        <div class="ph-grid" data-ph-grid>${photoGrid(photos, mine < limit)}</div>
        <p class="small" data-ph-status role="status" aria-live="polite"></p>
      </section>

      ${supportsSchedule() ? html`<section class="data-card" id="programa" aria-labelledby="prog-t">
        ${cardHead(2, "prog-t", "Programa del día", Boolean(d.schedule_at), d.schedule_at ? `Guardado el ${fmtDate(d.schedule_at)}` : "Os dejamos uno de ejemplo: cambiadlo por el vuestro")}
        <div class="sched" data-sched>${schedRows()}</div>
        <div class="sched__add"><span class="small muted">Añadir:</span>
          ${QUICK.map(([label, time]) => html`<button class="chip" type="button" data-sched-quick="${label}" data-time="${time}">+ ${label}</button>`)}
          <button class="chip" type="button" data-sched-quick="">+ Otro momento</button></div>
        <p class="error" data-sched-err role="alert"></p>
        <div class="btn-row"><button class="btn btn--primary" type="button" data-sched-save>Guardar el programa</button>
          <span class="small muted" data-sched-state>${st.schedDirty ? "Cambios sin guardar" : ""}</span></div>
      </section>` : ""}

      <section class="data-card" id="fecha" aria-labelledby="fecha-t">
        ${cardHead(supportsSchedule() ? 3 : 2, "fecha-t", "¿Hasta cuándo pueden confirmar?", Boolean(d.deadline_at), d.deadline_at && d.rsvp_deadline ? `Hasta el ${fmtDateLong(d.rsvp_deadline)}`
          : st.deadline ? "Os proponemos esta: guardadla si os va bien" : "Aún sin poner")}
        <p class="small muted">Es la fecha límite para que los invitados os digan si vienen. Después, el formulario de vuestra web se cierra solo. Los caterings suelen pedir la lista 2 o 3 semanas antes.</p>
        <div class="field"><label for="dl-date">Pueden confirmar hasta el (incluido)</label>
          <input id="dl-date" type="date" value="${st.deadline}" min="${todayMadrid()}" ${wd ? raw(`max="${wd}"`) : ""} data-dl></div>
        ${sug && sug !== st.deadline ? html`<button class="chip" type="button" data-dl-suggest="${sug}">3 semanas antes: ${fmtDateLong(sug)}</button>` : ""}
        <p class="error" data-dl-err role="alert"></p>
        <div class="btn-row"><button class="btn btn--primary" type="button" data-dl-save>Guardar la fecha</button></div>
      </section>
    </div>
  </section>`;
}

const photosHead = (photos) => cardHead(1, "fotos-t", "Vuestras fotos", photos.length > 0,
  photos.length ? `${photos.length} ${photos.length === 1 ? "foto: es la portada" : "fotos · la primera es la portada"}` : "Aún no hay ninguna");

function cardHead(n, id, title, done, status) {
  return html`<div class="data-card__head">
    <span class="data-card__n" data-done="${String(done)}" aria-hidden="true">${done ? raw("&#10003;") : n}</span>
    <div><h3 id="${id}">${title}</h3><p class="small ${done ? "data-card__ok" : "muted"}">${status}</p></div>
  </div>`;
}

function photoGrid(photos, canAdd) {
  return html`${photos.map((x, i) => html`<figure class="ph">
      <img src="${x.url}" alt="${i === 0 ? "Portada" : `Foto ${i + 1}`}" loading="lazy" decoding="async">
      ${i === 0 ? html`<span class="ph__badge">Portada</span>` : ""}
      <span class="ph__tools">
        ${i > 0 ? html`<button type="button" data-ph-cover="${x.id}" title="Poner esta de portada">${raw(STAR_ICON)} Portada</button>` : ""}
        ${x.mine ? html`<button type="button" data-ph-del="${x.id}" aria-label="Quitar esta foto">${raw(X_ICON)}</button>` : ""}
      </span></figure>`)}
    ${canAdd ? html`<label class="ph ph--add"><input type="file" accept="image/jpeg,image/png,image/webp" multiple data-ph-input>
      <span class="ph--add__plus" aria-hidden="true">+</span><span>${photos.length ? "Añadir más" : "Subir fotos"}</span></label>` : ""}`;
}

function schedRows() {
  if (!st.schedule.length) return html`<p class="small muted">Sin momentos. Añadid la ceremonia, el cóctel, el banquete…</p>`;
  const last = st.schedule.length - 1;
  return html`${st.schedule.map((s, i) => html`<div class="sched__row" data-i="${i}">
    <input type="time" value="${s.time}" data-k="time" aria-label="Hora" required>
    <input value="${s.label}" data-k="label" placeholder="Qué (Ceremonia, Cóctel…)" aria-label="Qué" maxlength="80">
    <input value="${s.place}" data-k="place" placeholder="Dónde (opcional)" aria-label="Dónde" maxlength="120">
    <span class="sched__tools">
      <button type="button" data-move="-1" aria-label="Subir" ${i === 0 ? "disabled" : ""}>${raw(UP_ICON)}</button>
      <button type="button" data-move="1" aria-label="Bajar" ${i === last ? "disabled" : ""}>${raw(DOWN_ICON)}</button>
      <button type="button" data-del aria-label="Quitar">${raw(X_ICON)}</button>
    </span></div>`)}`;
}

// ── Botones ──

export function bindData(code, p, { onPreview }) {
  const root = $("#datos");
  if (!root) return;
  const errorText = (code) => ({
    programa: "Revisad el programa: cada momento necesita su hora y un nombre (como mucho 20).",
    fecha: "Esa fecha no es válida.", fecha_despues: "La fecha límite no puede ser después de la boda.",
    fecha_pasada: "Esa fecha ya ha pasado.", publicada: "Vuestra web ya está publicada: cambiadlo desde vuestro panel.",
    cerrado: "Este pedido está cerrado. Escribidnos.", demasiadas: "Demasiados cambios hoy. Probad mañana o escribidnos.",
    limite: `Ya tenéis ${p.photo_limit || 20} fotos: quitad alguna para subir otra.`,
  }[code] || "No se ha podido guardar. Revisad la conexión y probad otra vez.");

  // Fotos
  const grid = $("[data-ph-grid]", root), status = $("[data-ph-status]", root);
  const paintPhotos = () => {
    const mine = (p.photos || []).filter((x) => x.mine).length;
    render(grid, photoGrid(p.photos || [], mine < (p.photo_limit || 20)));
    $("#fotos .data-card__head", root).outerHTML = str(photosHead(p.photos || []));
  };
  grid.addEventListener("change", async (e) => {
    const input = e.target.closest("[data-ph-input]");
    if (!input || st.busy) return;
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    st.busy = true;
    grid.setAttribute("aria-busy", "true");
    const { prepare } = await import("/lib/fotos.js");
    let ok = 0;
    const notes = [], small = [];
    for (const [i, file] of files.entries()) {
      const of = files.length > 1 ? ` ${i + 1} de ${files.length}` : "";
      try {
        status.textContent = `Preparando la foto${of}…`;
        const prep = await prepare(file);
        status.textContent = `Subiendo la foto${of}…`;
        const slot = await api({ accion: "foto", c: code, paso: "pedir", tipo: prep.blob.type });
        const up = await fetch(slot.url, { method: "PUT", body: prep.blob,
          headers: { ...(slot.cabeceras || {}), "Content-Type": slot.tipo, "x-upsert": "false", "cache-control": "max-age=31536000" } });
        URL.revokeObjectURL(prep.url);
        if (!up.ok) throw Object.assign(new Error("subida"), { code: "subida" });
        const r = await api({ accion: "foto", c: code, paso: "lista", path: slot.path, ancho: prep.width, alto: prep.height, nombre: file.name });
        p.photos = r.fotos;
        ok++;
        paintPhotos();
        if (prep.level === "warn") small.push(file.name);
      } catch (ex) {
        if (ex.code === "limite") { notes.push(errorText("limite")); break; }
        notes.push(/HEIC/.test(ex.message) ? `${file.name} es del iPhone en formato HEIC y aquí no se abre: subidla desde el móvil o exportadla en JPG.`
          : /JPG, PNG/.test(ex.message) ? `${file.name} no es una foto JPG, PNG ni WebP.`
          : `${file.name}: ${ex.code ? errorText(ex.code) : "no se ha podido subir. Probad otra vez."}`);
      }
    }
    st.busy = false;
    grid.removeAttribute("aria-busy");
    status.textContent = ok ? `${ok === 1 ? "Foto subida: ya está" : `${ok} fotos subidas: ya están`} en vuestra web.` : "";
    if (small.length) notes.push(`${small.length === 1 ? `${small[0]} es pequeña` : `Hay fotos pequeñas (${small.join(", ")})`}: si las tenéis con más calidad, mejor esas.`);
    if (notes.length) toast(notes.join(" "), { error: !ok, timeout: 9000 });
    if (ok) onPreview();
  });
  grid.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ph-cover], [data-ph-del]");
    if (!b || st.busy) return;
    const del = b.hasAttribute("data-ph-del");
    if (del) {
      const { confirmDialog } = await import("/panel/js/ui.js");
      if (!(await confirmDialog("¿Quitar esta foto?", "Deja de salir en vuestra web.", "Quitarla", true))) return;
    }
    st.busy = true;
    try {
      const r = await api({ accion: "foto", c: code, paso: del ? "quitar" : "portada", id: del ? b.dataset.phDel : b.dataset.phCover });
      p.photos = r.fotos;
      paintPhotos();
      status.textContent = del ? "Foto quitada." : "Nueva portada: ya está en vuestra web.";
      onPreview();
    } catch (ex) { toast(errorText(ex.code), { error: true }); }
    st.busy = false;
  });

  // Programa
  const sched = $("[data-sched]", root);
  if (sched) {
    const state = $("[data-sched-state]", root), err = $("[data-sched-err]", root);
    const touch = () => { st.schedDirty = true; state.textContent = "Cambios sin guardar"; err.textContent = ""; };
    const paint = () => render(sched, schedRows());
    sched.addEventListener("input", (e) => {
      const row = e.target.closest("[data-i]");
      if (!row) return;
      st.schedule[row.dataset.i][e.target.dataset.k] = e.target.value;
      touch();
    });
    sched.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      const row = b?.closest("[data-i]");
      if (!row) return;
      const i = Number(row.dataset.i);
      if (b.hasAttribute("data-del")) st.schedule.splice(i, 1);
      else {
        const j = i + Number(b.dataset.move);
        if (j < 0 || j >= st.schedule.length) return;
        [st.schedule[i], st.schedule[j]] = [st.schedule[j], st.schedule[i]];
      }
      paint(); touch();
      if (b.dataset.move) $(`[data-i="${i + Number(b.dataset.move)}"] [data-move="${b.dataset.move}"]`, sched)?.focus();
    });
    $$("[data-sched-quick]", root).forEach((b) => b.addEventListener("click", () => {
      const last = st.schedule.at(-1)?.time;
      const next = last ? `${String((Number(last.slice(0, 2)) + 1) % 24).padStart(2, "0")}:${last.slice(3, 5)}` : "18:00";
      st.schedule.push({ time: b.dataset.time && (!last || b.dataset.time > last) ? b.dataset.time : next, label: b.dataset.schedQuick, place: "" });
      paint(); touch();
      $(`.sched__row:last-child [data-k="${b.dataset.schedQuick ? "place" : "label"}"]`, sched)?.focus();
    }));
    $("[data-sched-save]", root).addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const bad = st.schedule.findIndex((s) => !/^\d{2}:\d{2}$/.test(s.time || "") || !String(s.label || "").trim());
      if (bad >= 0) {
        err.textContent = "Cada momento necesita su hora y qué es.";
        return $(`[data-i="${bad}"] [data-k="${/^\d{2}:\d{2}$/.test(st.schedule[bad].time || "") ? "label" : "time"}"]`, sched)?.focus();
      }
      if (st.schedule.length > 20) { err.textContent = "Como mucho 20 momentos."; return; }
      const programa = st.schedule.map((s) => ({ time: s.time, label: s.label.trim(), ...(s.place.trim() ? { place: s.place.trim() } : {}), ...(s.tone ? { tone: s.tone } : {}) }));
      const mostrar = programa.length > 0 && !(p.sections || []).includes("schedule") && supportsSchedule();
      btn.disabled = true; btn.textContent = "Guardando…";
      try {
        await api({ accion: "datos", c: code, programa, mostrar_programa: mostrar });
        p.data = { ...p.data, schedule: programa, schedule_at: new Date().toISOString(), show_schedule: p.data.show_schedule || mostrar };
        st.schedDirty = false;
        state.textContent = "Guardado ✓";
        markDone("#programa", `Guardado el ${fmtDate(p.data.schedule_at)}`);
        onPreview();
      } catch (ex) { err.textContent = errorText(ex.code); }
      btn.disabled = false; btn.textContent = "Guardar el programa";
    });
  }

  // Fecha límite
  const dl = $("[data-dl]", root), dlErr = $("[data-dl-err]", root);
  dl.addEventListener("input", () => { st.deadline = dl.value; dlErr.textContent = ""; });
  $("[data-dl-suggest]", root)?.addEventListener("click", (e) => { dl.value = st.deadline = e.currentTarget.dataset.dlSuggest; e.currentTarget.remove(); });
  $("[data-dl-save]", root).addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!dl.value) { dlErr.textContent = "Elegid una fecha."; return dl.focus(); }
    btn.disabled = true; btn.textContent = "Guardando…";
    try {
      await api({ accion: "datos", c: code, fecha_limite: dl.value });
      p.data = { ...p.data, rsvp_deadline: dl.value, deadline_at: new Date().toISOString() };
      markDone("#fecha", `Hasta el ${fmtDateLong(dl.value)}`);
      toast("Fecha guardada: ya está en vuestra web.");
      onPreview();
    } catch (ex) { dlErr.textContent = errorText(ex.code); }
    btn.disabled = false; btn.textContent = "Guardar la fecha";
  });
}

function markDone(sel, text) {
  const n = $(`${sel} .data-card__n`);
  if (n) { n.dataset.done = "true"; n.innerHTML = "&#10003;"; }
  const s = $(`${sel} .data-card__head p`);
  if (s) { s.textContent = text; s.className = "small data-card__ok"; }
}

async function api(body) {
  const res = await fetch("/api/pedido", { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw Object.assign(new Error(data.error || "error"), { code: data.error, data });
  return data;
}

const X_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const UP_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>';
const DOWN_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
const STAR_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>';
