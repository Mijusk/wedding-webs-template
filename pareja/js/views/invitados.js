// Lista de invitados tipo Excel: una fila por invitación (persona, pareja o familia) con sus pax,
// las columnas que quiera cada pareja y el recuento siempre arriba y bien hecho.
// Lo que no depende de la pantalla: ../tabla.js. Personas y enlaces personales: ../personas.js.
import { db } from "/panel/js/supa.js";
import { html, raw, render, $, $$, formDialog, confirmDialog, toast, fail, debounce, downloadCsv, icons } from "/panel/js/ui.js";
import { readXlsx } from "/lib/xlsx.js";
import { decodeCsv, parseCsv } from "/panel/js/csv.js";
import { parseGuestRows } from "../lista.js";
import { loadGuests, inviteUrl, inviteMessage, whatsapp, copy } from "../comun.js";
import { editGroup } from "../personas.js";
import {
  TYPES, SUGGESTED, ROLES, suggestedColumn, rowOf, recordOf, recount, statusOfRow, truthy, norm, newId,
  guessRole, guessType, isPeopleFormat, rowsFromSheet, fullKey,
} from "../tabla.js";

export default async function invitados(ctx) {
  const { el, data, weddingId } = ctx;
  const links = Boolean(data.features?.rsvp_ampliado); // enlaces personales: solo con el módulo
  const couple = data.wedding.couple || [];
  const [{ groups, loose }, settings] = await Promise.all([
    loadGuests(weddingId),
    db.one("guest_list_settings", { select: "columns", wedding_id: `eq.${weddingId}` }).catch(() => null),
  ]);
  let columns = Array.isArray(settings?.columns) ? settings.columns : [];
  const rows = groups.map(rowOf);
  let sort = { key: null, dir: 1 };
  let q = "";
  const pending = new Map(); // fila -> temporizador de guardado

  render(el, html`
    <div class="page-head">
      <div><h1>Invitados</h1><p>Vuestra lista, como un Excel: tocad una celda para cambiarla. Se guarda sola.</p></div>
      <div class="page-actions">
        <label class="btn">Importar Excel<input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden data-import></label>
        <button class="btn" type="button" data-columns>Columnas</button>
        <button class="btn btn--primary" type="button" data-add>Añadir fila</button>
      </div>
    </div>
    <section class="tally" data-tally aria-live="polite"></section>
    ${loose.length ? html`<p class="notice" style="margin-top:12px">${loose.length} ${loose.length === 1 ? "respuesta de la web no está unida" : "respuestas de la web no están unidas"} a nadie de la lista. <a href="#/respuestas">Unirlas en Respuestas</a>.</p>` : ""}
    <div class="sheet-bar">
      <input type="search" data-q placeholder="Buscar en la lista" aria-label="Buscar en la lista">
      <span class="sheet-bar__saved" data-saved role="status"></span>
      <button class="btn btn--small btn--quiet" type="button" data-export>Descargar (Excel)</button>
      ${links ? html`<a class="btn btn--small btn--quiet" href="#/imprimir">Imprimir códigos QR</a>` : ""}
    </div>
    <div class="sheet-wrap" data-wrap><table class="sheet" data-sheet></table></div>
    <div data-empty></div>
    <p class="small muted sheet-tip">Consejo: una fila por invitación. Una familia de 4 es <b>una fila con 4 pax</b> (y cuántos son niños). Con el nombre y los apellidos unimos sola la respuesta que manden desde la web; lo demás, como queráis.</p>`);

  const sheet = $("[data-sheet]", el);
  const tally = $("[data-tally]", el);
  const saved = $("[data-saved]", el);

  // ── Columnas de la tabla ──
  const fixedCols = [
    { id: "nombre", name: "Nombre", type: "text", fixed: true, cls: "c-name" },
    { id: "apellidos", name: "Apellidos", type: "text", fixed: true },
    { id: "pax", name: "Pax", type: "number", fixed: true, cls: "c-num", tip: "Cuántas personas son en esta invitación" },
    { id: "ninos", name: "Niños", type: "number", fixed: true, cls: "c-num", tip: "De esos pax, cuántos son niños" },
  ];
  const allCols = () => [...fixedCols, ...columns, { id: "movil", name: "Móvil", type: "text", fixed: true }];
  const valueOf = (r, c) => (c.fixed ? r[c.id] : r.extra?.[c.id]);

  function cell(r, c) {
    const v = valueOf(r, c);
    const name = `${c.name} de ${r.nombre || "la fila nueva"}`;
    if (c.type === "check") return html`<td class="c-check"><input type="checkbox" data-c="${c.id}" ${truthy(v) ? "checked" : ""} aria-label="${name}"></td>`;
    if (c.type === "choice") {
      const opts = [...new Set([...(c.options || []), ...(v && !(c.options || []).includes(v) ? [v] : [])])];
      return html`<td><select data-c="${c.id}" aria-label="${name}"><option value=""></option>${opts.map((o) => html`<option ${o === v ? "selected" : ""}>${o}</option>`)}</select></td>`;
    }
    const num = c.type === "number";
    return html`<td class="${c.cls || (num ? "c-num" : "")}"><input data-c="${c.id}" ${num ? raw(`inputmode="numeric"`) : ""} value="${v ?? ""}" aria-label="${name}"
      ${c.id === "nombre" ? raw('placeholder="Nombre" required') : ""} ${c.id === "movil" ? raw('type="tel" inputmode="tel"') : ""}></td>`;
  }

  function rowHtml(r) {
    const st = statusOfRow(r);
    const g = r.group;
    return html`<tr data-row="${r.id || r.tmp}" ${r.id ? "" : raw('data-new=""')}>
      ${allCols().map((c) => cell(r, c))}
      <td class="c-status">${r.id ? html`<span class="pill" data-s="${st.s}">${st.label}</span>` : ""}</td>
      <td class="c-actions">${r.id ? html`
        ${links && g ? html`<a class="icon-btn" href="${whatsapp(r.movil, inviteMessage(data, g))}" target="_blank" rel="noopener" title="Mandar su invitación por WhatsApp" aria-label="Mandar su invitación por WhatsApp">${raw(icons.whatsapp)}</a>
          <button class="icon-btn" type="button" data-link title="Copiar su enlace personal" aria-label="Copiar su enlace personal">🔗</button>
          <button class="icon-btn" type="button" data-people title="Nombres de cada persona" aria-label="Nombres de cada persona">👥</button>` : ""}
        <button class="icon-btn" type="button" data-del title="Borrar la fila" aria-label="Borrar la fila">${raw(icons.trash)}</button>` : ""}</td>
    </tr>`;
  }

  // Una fila nueva ya guardada: solo cambian su id, la respuesta y los botones. Las celdas no se
  // tocan, así no se pierde lo que se está escribiendo.
  function repaintRow(r, key = r.id) {
    const tr = sheet.querySelector(`[data-row="${key}"]`);
    if (!tr) return;
    const t = document.createElement("tbody");
    render(t, rowHtml(r));
    const fresh = t.firstElementChild;
    tr.dataset.row = r.id;
    tr.removeAttribute("data-new");
    tr.lastElementChild.replaceWith(fresh.lastElementChild);
    tr.lastElementChild.previousElementSibling.replaceWith(fresh.lastElementChild);
  }

  function visible() {
    let list = rows;
    if (q) list = list.filter((r) => norm([r.nombre, r.apellidos, r.movil, ...Object.values(r.extra || {}).filter((v) => typeof v !== "object")].join(" ")).includes(norm(q)));
    if (sort.key) {
      const c = allCols().find((x) => x.id === sort.key);
      const val = (r) => (c?.type === "number" ? Number(valueOf(r, c)) || 0 : c?.type === "check" ? (truthy(valueOf(r, c)) ? 1 : 0) : norm(valueOf(r, c)));
      list = [...list].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.dir);
    }
    return list;
  }

  function paint() {
    const list = visible();
    render(sheet, html`<thead><tr>${allCols().map((c) => html`<th class="${c.cls || ""}" scope="col">
        <button type="button" data-sort="${c.id}" title="${c.tip || "Ordenar"}">${c.name}${sort.key === c.id ? (sort.dir > 0 ? " ↑" : " ↓") : ""}</button></th>`)}
        <th scope="col">Respuesta</th><th scope="col"><span class="sr-only">Acciones</span></th></tr></thead>
      <tbody>${list.map(rowHtml)}</tbody>`);
    render($("[data-empty]", el), rows.length ? (list.length ? "" : html`<p class="empty">Nadie coincide con «${q}».</p>`)
      : html`<section class="panel-block stack" style="margin-top:12px"><p><strong>Para empezar:</strong></p>
        <ol class="stack" style="margin:0;padding-left:20px;gap:6px">
          <li><b>Importad vuestro Excel tal cual.</b> Os preguntamos qué columna es el nombre y cuál los pax; las demás se quedan como columnas vuestras.</li>
          <li>O <b>añadid filas a mano</b>: una por invitación (persona, pareja o familia).</li>
          <li>Con <b>Columnas</b> añadís las vuestras: De quién, Mesa, Alergias, Autobús…</li>
        </ol></section>`);
    paintTally();
  }

  function paintTally() {
    const t = recount(rows.filter((r) => r.id), columns);
    const pct = (n) => (t.pax ? `${(100 * n) / t.pax}%` : "0");
    render(tally, html`
      <div class="tally__main">
        <div><span class="tally__big">${t.pax}</span><span class="tally__label">pax en ${t.filas} ${t.filas === 1 ? "invitación" : "invitaciones"}</span></div>
        <div class="tally__figs">
          <span><b>${t.adultos}</b> adultos</span><span><b>${t.ninos}</b> niños</span>
          <span class="is-yes"><b>${t.vienen}</b> vienen</span><span class="is-no"><b>${t.noVienen}</b> no vienen</span><span><b>${t.pendientes}</b> sin contestar</span>
        </div>
      </div>
      <div class="tally__bar" aria-hidden="true"><span style="width:${pct(t.vienen)};background:var(--ok)"></span><span style="width:${pct(t.noVienen)};background:var(--line-strong)"></span></div>
      ${t.by.length || t.filled.length ? html`<div class="tally__by">${t.by.map(({ column, values }) => html`<div class="tally__col"><span class="tally__colname">${column.name}</span>
          ${values.map((v) => html`<span class="tally__chip"><b>${v.pax}</b> ${v.value === "" ? "sin poner" : column.type === "number" ? `${column.name.toLowerCase()} ${v.value}` : v.value}${v.vienen ? html` <small>(${v.vienen} vienen)</small>` : ""}</span>`)}</div>`)}
        ${t.filled.map(({ column, filas }) => html`<div class="tally__col"><span class="tally__colname">${column.name}</span><span class="tally__chip"><b>${filas}</b> con algo apuntado</span></div>`)}
      </div>` : ""}`);
  }

  // ── Guardar una fila ──
  const rowById = (key) => rows.find((r) => String(r.id) === String(key) || r.tmp === key);
  function readInput(r, input) {
    const c = allCols().find((x) => x.id === input.dataset.c);
    let v = input.type === "checkbox" ? input.checked : input.value;
    if (c.type === "number" && v !== "") v = Number(String(v).replace(",", "."));
    if (c.type === "number" && Number.isNaN(v)) v = "";
    if (c.fixed) r[c.id] = v;
    else r.extra = { ...r.extra, [c.id]: v };
  }
  async function saveRow(r) {
    clearTimeout(pending.get(r));
    pending.delete(r);
    if (!String(r.nombre || "").trim()) { if (r.id) saved.textContent = "El nombre no puede quedar vacío."; return; }
    if (Number(r.ninos) > Number(r.pax)) r.pax = r.ninos;
    const rec = recordOf(r);
    saved.textContent = "Guardando…";
    try {
      if (r.id) {
        const [g] = await db.update("guest_groups", { id: `eq.${r.id}` }, rec);
        Object.assign(r.group, g);
      } else {
        if (r.saving) { r.dirty = true; return; } // se guarda lo último en cuanto exista
        r.saving = true;
        const [g] = await db.insert("guest_groups", { ...rec, wedding_id: weddingId, sort: Date.now() % 2147483647 });
        g.guests = []; g.answer = null;
        r.id = g.id; r.group = g; r.saving = false;
        repaintRow(r, r.tmp);
        if (r.dirty) { r.dirty = false; later(r); }
      }
      saved.textContent = "Guardado";
      setTimeout(() => { if (saved.textContent === "Guardado") saved.textContent = ""; }, 1800);
    } catch (e) { r.saving = false; saved.textContent = ""; fail(e); }
    paintTally();
  }
  const later = (r) => { clearTimeout(pending.get(r)); pending.set(r, setTimeout(() => saveRow(r), 700)); };

  sheet.addEventListener("input", (e) => {
    const tr = e.target.closest("[data-row]");
    if (!tr || !e.target.dataset.c) return;
    const r = rowById(tr.dataset.row);
    if (!r) return;
    readInput(r, e.target);
    if (r.id) later(r); // las nuevas se crean al salir de la fila (abajo)
    paintTally();
  });
  sheet.addEventListener("change", (e) => {
    const tr = e.target.closest("[data-row]");
    if (!tr || !e.target.dataset.c) return;
    const r = rowById(tr.dataset.row);
    if (!r) return;
    readInput(r, e.target);
    saveRow(r);
  });
  sheet.addEventListener("focusout", (e) => {
    const tr = e.target.closest("[data-new]");
    if (tr && !tr.contains(e.relatedTarget)) { const r = rowById(tr.dataset.row); if (r && !r.id && String(r.nombre || "").trim()) saveRow(r); }
  });
  // Al entrar en una celda se selecciona lo que hay: escribir lo sustituye, como en Excel.
  sheet.addEventListener("focusin", (e) => { if (e.target.matches("input:not([type=checkbox])")) e.target.select(); });
  // Intro baja a la misma columna de la fila siguiente, como en Excel.
  sheet.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.target.tagName !== "INPUT") return;
    e.preventDefault();
    const td = e.target.closest("td");
    const next = td.parentElement.nextElementSibling?.children[td.cellIndex]?.querySelector("input,select");
    if (next) next.focus(); else e.target.blur();
  });
  sheet.addEventListener("click", async (e) => {
    const sortBtn = e.target.closest("[data-sort]");
    if (sortBtn) { sort = { key: sortBtn.dataset.sort, dir: sort.key === sortBtn.dataset.sort ? -sort.dir : 1 }; return paint(); }
    const tr = e.target.closest("[data-row]");
    if (!tr) return;
    const r = rowById(tr.dataset.row);
    if (e.target.closest("[data-del]")) {
      if (!(await confirmDialog(`¿Borrar a ${[r.nombre, r.apellidos].filter(Boolean).join(" ")}?`, r.group?.answer ? "Su respuesta se queda en Respuestas, pero sin unir a nadie." : "Se borra la fila de la lista.", "Borrar", true))) return;
      try { await db.remove("guest_groups", { id: `eq.${r.id}` }); rows.splice(rows.indexOf(r), 1); paint(); toast("Fila borrada."); } catch (ex) { fail(ex); }
    }
    if (e.target.closest("[data-link]")) toast((await copy(inviteUrl(data.wedding.slug, r.group.token))) ? `Enlace de ${r.nombre} copiado.` : inviteUrl(data.wedding.slug, r.group.token));
    if (e.target.closest("[data-people]")) editGroup(ctx, r.group);
  });

  $("[data-add]", el).addEventListener("click", () => {
    const r = { tmp: `n${Date.now()}`, nombre: "", apellidos: "", pax: 1, ninos: 0, movil: "", extra: {} };
    rows.unshift(r);
    q = ""; $("[data-q]", el).value = "";
    sort = { key: null, dir: 1 };
    paint();
    sheet.querySelector(`[data-row="${r.tmp}"] [data-c="nombre"]`).focus();
  });
  $("[data-q]", el).addEventListener("input", debounce((e) => { q = e.target.value.trim(); paint(); }, 200));
  $("[data-export]", el).addEventListener("click", () => {
    const cols = allCols();
    downloadCsv(`invitados-${data.wedding.slug}.csv`, rows.filter((r) => r.id), [
      ...cols.map((c) => [(r) => { const v = valueOf(r, c); return c.type === "check" ? (truthy(v) ? "sí" : "") : v ?? ""; }, c.name]),
      [(r) => statusOfRow(r).label, "Respuesta"],
      ...(links ? [[(r) => inviteUrl(data.wedding.slug, r.group.token), "Enlace personal"]] : []),
    ]);
  });
  $("[data-columns]", el).addEventListener("click", () => editColumns());
  $("[data-import]", el).addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importFile(f); });

  // ── Columnas propias ──
  async function saveColumns(next) {
    const done = await db.update("guest_list_settings", { wedding_id: `eq.${weddingId}` }, { columns: next });
    if (!done?.length) await db.insert("guest_list_settings", { wedding_id: weddingId, columns: next });
    columns = next;
  }

  async function editColumns() {
    let draft = columns.map((c) => ({ ...c, options: c.options ? [...c.options] : undefined }));
    const used = () => new Set(draft.flatMap((c) => [c.key, norm(c.name)]).filter(Boolean));
    const ok = await formDialog({
      title: "Vuestras columnas",
      submit: "Guardar",
      body: html`<div class="stack cols-edit dlg--wide">
        <p class="small muted">Nombre, apellidos, pax y niños van siempre. Añadid las vuestras: lo que os sirva para organizaros. El recuento suma los pax de cada opción.</p>
        <div data-list class="stack" style="gap:8px"></div>
        <div><p class="label" style="margin:6px 0">Ideas (un toque y está):</p><div class="chips" data-suggest></div></div>
        <button class="btn btn--small" type="button" data-blank>Columna en blanco</button>
      </div>`,
      onOpen: (f) => {
        const list = f.querySelector("[data-list]");
        const sug = f.querySelector("[data-suggest]");
        const draw = () => {
          render(list, draft.length ? html`${draft.map((c, i) => html`<div class="col-row" data-i="${i}">
              <input data-f="name" value="${c.name}" aria-label="Nombre de la columna" maxlength="40">
              <select data-f="type" aria-label="Tipo">${Object.entries(TYPES).map(([k, label]) => html`<option value="${k}" ${k === c.type ? "selected" : ""}>${label}</option>`)}</select>
              <span class="col-row__btns"><button class="icon-btn" type="button" data-up ${i ? "" : "disabled"} aria-label="Subir">↑</button>
                <button class="icon-btn" type="button" data-rm aria-label="Quitar">${raw(icons.trash)}</button></span>
              ${c.type === "choice" ? html`<input class="col-row__opts" data-f="options" value="${(c.options || []).join(", ")}" placeholder="Opciones separadas por comas: Familia, Amigos, Trabajo" aria-label="Opciones">` : ""}
            </div>`)}` : html`<p class="small muted">Aún no tenéis columnas propias.</p>`);
          render(sug, html`${SUGGESTED.filter((s) => !used().has(s.key) && !used().has(norm(s.name))).map((s) => html`<button type="button" class="chip-btn" data-add-sug="${s.key}" title="${s.tip}">+ ${s.name}</button>`)}`);
        };
        draw();
        f.addEventListener("input", (e) => {
          const row = e.target.closest("[data-i]");
          if (!row) return;
          const c = draft[Number(row.dataset.i)];
          const k = e.target.dataset.f;
          if (k === "name") c.name = e.target.value;
          if (k === "options") c.options = e.target.value.split(",").map((x) => x.trim()).filter(Boolean);
          if (k === "type") { c.type = e.target.value; if (c.type === "choice" && !c.options) c.options = []; draw(); }
        });
        f.addEventListener("change", (e) => { if (e.target.dataset.f === "type") { const c = draft[Number(e.target.closest("[data-i]").dataset.i)]; c.type = e.target.value; if (c.type === "choice" && !c.options) c.options = []; draw(); } });
        f.addEventListener("click", async (e) => {
          const row = e.target.closest("[data-i]");
          if (e.target.closest("[data-add-sug]")) { draft.push(suggestedColumn(SUGGESTED.find((s) => s.key === e.target.closest("[data-add-sug]").dataset.addSug), couple)); draw(); }
          if (e.target.closest("[data-blank]")) { draft.push({ id: newId(), name: "Nueva columna", type: "text" }); draw(); list.lastElementChild?.querySelector("input")?.select(); }
          if (row && e.target.closest("[data-up]")) { const i = Number(row.dataset.i); [draft[i - 1], draft[i]] = [draft[i], draft[i - 1]]; draw(); }
          if (row && e.target.closest("[data-rm]")) {
            const c = draft[Number(row.dataset.i)];
            const filled = rows.filter((r) => String(r.extra?.[c.id] ?? "").trim() && r.extra?.[c.id] !== false).length;
            if (filled && !(await confirmDialog(`¿Quitar «${c.name}»?`, `Hay ${filled} ${filled === 1 ? "fila" : "filas"} con algo apuntado en esta columna. Se dejará de ver (si la volvéis a crear igual, no vuelve).`, "Quitar", true))) return;
            draft.splice(Number(row.dataset.i), 1); draw();
          }
        });
      },
    });
    if (!ok) return;
    draft = draft.map((c) => ({ ...c, name: String(c.name || "").trim() || "Sin nombre", ...(c.type === "choice" ? { options: c.options || [] } : { options: undefined }) }))
      .map((c) => JSON.parse(JSON.stringify(c)));
    try { await saveColumns(draft); toast("Columnas guardadas."); paint(); } catch (e) { fail(e); }
  }

  // ── Importar cualquier Excel ──
  async function importFile(file) {
    let sheetRows;
    try {
      sheetRows = /\.csv$/i.test(file.name) ? parseCsv(decodeCsv(await file.arrayBuffer())) : await readXlsx(await file.arrayBuffer());
    } catch (e) {
      return fail(new Error(`No se ha podido leer «${file.name}». Guardadlo como Excel (.xlsx) o CSV. (${e.message})`));
    }
    sheetRows = sheetRows.filter((r) => r.some((c) => String(c ?? "").trim()));
    if (sheetRows.length < 2) return fail(new Error("El archivo está vacío o solo tiene la cabecera. La primera fila tiene que ser la de los títulos (Nombre, Pax…)."));
    const header = sheetRows[0].map((h, i) => String(h ?? "").trim() || `Columna ${i + 1}`);
    let roles = header.map(guessRole);
    if (isPeopleFormat(header, roles)) return importPeople(file, sheetRows);
    const types = header.map((_, i) => guessType(sheetRows.slice(1).map((r) => r[i])));
    const sample = (i) => sheetRows.slice(1, 4).map((r) => String(r[i] ?? "").trim()).filter(Boolean).join(" · ");
    const known = new Set(rows.map(fullKey));
    const ok = await formDialog({
      title: `Importar «${file.name}»`,
      submit: "Importar",
      body: html`<div class="stack small dlg--wide">
        <p>Hemos encontrado <b>${sheetRows.length - 1} filas</b>. Decidnos qué es cada columna. Lo que no sea nombre, pax, niños o móvil se queda como columna vuestra.</p>
        <div class="map">${header.map((h, i) => html`<div class="map__row">
          <span class="map__h"><b>${h}</b><small>${sample(i)}</small></span>
          <select data-role="${i}" aria-label="Qué es ${h}">${Object.entries(ROLES).map(([k, label]) => html`<option value="${k}" ${k === roles[i] ? "selected" : ""}>${k === "nueva" ? `Columna nueva: ${TYPES[types[i]].toLowerCase()}` : label}</option>`)}</select></div>`)}</div>
        <p class="error" data-map-err></p>
        <p class="muted">Las filas con el mismo nombre y apellidos que alguien de vuestra lista no se repiten.</p>
      </div>`,
      onOpen: (f) => {
        const check = () => {
          roles = header.map((_, i) => f.querySelector(`[data-role="${i}"]`).value);
          f.querySelector("[data-map-err]").textContent = roles.some((r) => ["nombre", "completo"].includes(r)) ? "" : "Elegid qué columna es el nombre.";
        };
        f.addEventListener("change", check);
        check();
        f.closest("dialog").addEventListener("submit", check, true);
      },
    });
    if (!ok) return;
    if (!roles.some((r) => ["nombre", "completo"].includes(r))) return fail(new Error("Sin columna de nombre no podemos importar. Volved a intentarlo eligiendo cuál es."));
    const fresh = [];
    roles.forEach((r, i) => {
      if (r !== "nueva") return;
      const existing = columns.find((c) => norm(c.name) === norm(header[i]));
      const type = existing?.type || types[i];
      const values = [...new Set(sheetRows.slice(1).map((x) => String(x[i] ?? "").trim()).filter(Boolean))];
      fresh.push({ index: i, column: existing || { id: newId(), name: header[i].slice(0, 40), type, ...(type === "choice" ? { options: values.slice(0, 12) } : {}) } });
    });
    const { rows: parsed, errors } = rowsFromSheet(sheetRows, roles, fresh);
    const toAdd = parsed.filter((r) => !known.has(fullKey(r)));
    try {
      const added = fresh.map((x) => x.column).filter((c) => !columns.some((y) => y.id === c.id));
      if (added.length) await saveColumns([...columns, ...added]);
      const base = Date.now() % 2000000000;
      const recs = toAdd.map((r, i) => ({ ...recordOf(r), wedding_id: weddingId, sort: base + i }));
      for (let i = 0; i < recs.length; i += 200) await db.insert("guest_groups", recs.slice(i, i + 200));
      const skipped = parsed.length - toAdd.length;
      toast(`Importadas ${toAdd.length} filas (${toAdd.reduce((n, r) => n + r.pax, 0)} pax)${skipped ? `. ${skipped} ya estaban en la lista` : ""}${errors.length ? `. ${errors.length} avisos: ${errors[0]}` : ""}.`, { timeout: 7000 });
      ctx.reload();
    } catch (e) { fail(e); }
  }

  // El formato de siempre: una persona por fila con su «Grupo»/«Familia».
  async function importPeople(file, sheetRows) {
    const { groups: parsed, errors } = parseGuestRows(sheetRows);
    if (!parsed.length) return fail(new Error(errors[0] || "No hay invitados en el archivo."));
    const have = new Set(rows.map((r) => norm(r.group?.name || "")));
    const fresh = parsed.filter((g) => !have.has(norm(g.name)));
    const ok = await formDialog({
      title: `Importar ${fresh.length} invitaciones`,
      submit: fresh.length ? "Importar" : "Cerrar",
      body: html`<div class="stack small"><p>«${file.name}» tiene una persona por fila agrupadas por familia: cada familia será una fila con sus pax y sus nombres.</p>
        ${parsed.length - fresh.length ? html`<p class="notice">${parsed.length - fresh.length} ya están en vuestra lista y no se tocan.</p>` : ""}</div>`,
    });
    if (!ok || !fresh.length) return;
    try {
      const base = Date.now() % 2000000000;
      const groupRows = fresh.map((g, i) => ({ id: crypto.randomUUID(), wedding_id: weddingId, name: g.name, seats: Math.max(1, g.guests.length),
        children_seats: g.guests.filter((p) => p.is_child).length, email: g.email || null, phone: g.phone || null, sort: base + i, extra: { _nombre: g.name, _apellidos: "" } }));
      for (let i = 0; i < groupRows.length; i += 200) await db.insert("guest_groups", groupRows.slice(i, i + 200));
      const guestRows = fresh.flatMap((g, i) => g.guests.map((p) => ({ wedding_id: weddingId, group_id: groupRows[i].id, first_name: p.first_name, last_name: p.last_name, is_child: p.is_child, email: p.email, phone: p.phone })));
      for (let i = 0; i < guestRows.length; i += 500) await db.insert("guests", guestRows.slice(i, i + 500));
      toast(`Importadas ${fresh.length} invitaciones con ${guestRows.length} personas.`);
      ctx.reload();
    } catch (e) { fail(e); }
  }

  paint();
}
