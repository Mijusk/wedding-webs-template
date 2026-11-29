// Editar las personas de una invitación (nombres de cada una, niño/a, móvil, email, su enlace personal).
// Solo con el módulo de enlaces personales: la web saluda a cada persona y marcan quién viene.
import { db } from "/panel/js/supa.js";
import { html, raw, str, formDialog, confirmDialog, toast, fail, icons } from "/panel/js/ui.js";

export async function editGroup(ctx, g) {
  const { weddingId } = ctx;
  const people = g ? g.guests.map((p) => ({ ...p })) : [{ first_name: "", last_name: "", is_child: false }];
  let entered = [];
  const row = (p, i) => html`<div class="people-edit__row" data-i="${i}" data-id="${p.id || ""}">
    <input name="first" value="${p.first_name || ""}" placeholder="Nombre" aria-label="Nombre">
    <input name="last" value="${p.last_name || ""}" placeholder="Apellidos" aria-label="Apellidos">
    <label class="check small"><input type="checkbox" name="child" ${p.is_child ? "checked" : ""}> Niño/a</label>
    <button class="icon-btn" type="button" data-remove aria-label="Quitar">${raw(icons.trash)}</button></div>`;
  const form = await formDialog({
    title: g ? `Editar ${g.name}` : "Nuevo grupo",
    submit: "Guardar",
    body: html`<div class="form">
      <div class="field"><label for="g-name">Nombre del grupo</label><input id="g-name" name="name" value="${g?.name || ""}" placeholder="Familia Ortega, Tíos de Martín…" required>
        <span class="hint">Así les saluda la web: «Hola, Familia Ortega».</span></div>
      <div class="field"><span class="label">Quiénes son</span><div class="people-edit" data-people>${people.map(row)}</div>
        <div><button class="btn btn--small" type="button" data-more>Añadir persona</button></div>
        <span class="hint">Si no sabéis los nombres (por ejemplo, «y acompañante»), dejadlo vacío y poned cuántas plazas tienen.</span></div>
      <div class="grid-2">
        <div class="field"><label for="g-seats">Plazas</label><input id="g-seats" name="seats" type="number" min="1" max="50" value="${g?.seats || 1}"></div>
        <div class="field"><label for="g-phone">Móvil (para WhatsApp)</label><input id="g-phone" name="phone" type="tel" value="${g?.phone || ""}"></div>
      </div>
      <div class="field"><label for="g-email">Email (para recordatorios)</label><input id="g-email" name="email" type="email" value="${g?.email || ""}"></div>
      ${g ? html`<div class="btn-row"><button class="btn btn--small btn--quiet" type="button" data-rotate>Cambiar el enlace personal</button>
        <button class="btn btn--small btn--quiet btn--danger" type="button" data-delete>Borrar el grupo</button></div>` : ""}
    </div>`,
    onOpen: (f) => {
      const box = f.querySelector("[data-people]");
      // Antes de que se cierre el diálogo: quién es quién (FormData no dice qué casillas van con qué fila).
      f.closest("dialog").addEventListener("submit", () => {
        entered = [...box.querySelectorAll(".people-edit__row")].map((r) => ({
          id: r.dataset.id, first: r.querySelector("[name=first]").value.trim(), last: r.querySelector("[name=last]").value.trim(),
          child: r.querySelector("[name=child]").checked,
        })).filter((p) => p.first);
      }, true);
      const sync = () => {
        const n = [...box.querySelectorAll("[name=first]")].filter((i) => i.value.trim()).length;
        if (n && Number(f.seats.value) < n) f.seats.value = n;
      };
      box.addEventListener("input", sync);
      box.addEventListener("click", (e) => { if (e.target.closest("[data-remove]")) { e.target.closest(".people-edit__row").remove(); } });
      f.querySelector("[data-more]").addEventListener("click", () => {
        box.insertAdjacentHTML("beforeend", str(row({ first_name: "", last_name: "", is_child: false }, box.children.length)));
        box.lastElementChild.querySelector("input").focus();
      });
      f.querySelector("[data-rotate]")?.addEventListener("click", async () => {
        if (!(await confirmDialog("¿Cambiar el enlace?", "El enlace que ya les mandasteis dejará de funcionar. Tendréis que mandarles el nuevo.", "Cambiar"))) return;
        try {
          const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => x.toString(16).padStart(2, "0")).join("");
          await db.update("guest_groups", { id: `eq.${g.id}` }, { token });
          f.closest("dialog").close(); f.closest("dialog").remove();
          toast("Enlace cambiado. Mandadles el nuevo."); ctx.reload();
        } catch (e) { fail(e); }
      });
      f.querySelector("[data-delete]")?.addEventListener("click", async () => {
        if (!(await confirmDialog(`¿Borrar ${g.name}?`, g.answer ? "Su respuesta se conserva en Respuestas, pero sin grupo." : "Se borra el grupo y su enlace deja de funcionar.", "Borrar", true))) return;
        try { await db.remove("guest_groups", { id: `eq.${g.id}` }); f.closest("dialog").close(); f.closest("dialog").remove(); toast("Grupo borrado."); ctx.reload(); }
        catch (e) { fail(e); }
      });
    },
  });
  if (!form) return;
  const seats = Math.max(Number(form.get("seats")) || 1, entered.length || 1);
  const name = String(form.get("name")).trim().slice(0, 120);
  const row_ = { name, ...(name !== g?.name ? { extra: { ...(g?.extra || {}), _nombre: name, _apellidos: "" } } : {}), seats, phone: String(form.get("phone")).trim() || null, email: String(form.get("email")).trim().toLowerCase() || null };
  try {
    let id = g?.id;
    if (g) await db.update("guest_groups", { id: `eq.${g.id}` }, row_);
    else id = (await db.insert("guest_groups", { ...row_, wedding_id: weddingId, sort: Date.now() % 2147483647 }))[0].id;
    // Personas: las que ya estaban conservan su identidad (y con ella su respuesta) aunque se les corrija el nombre.
    const old = g?.guests || [];
    const keep = new Set();
    const inserts = [];
    for (const p of entered) {
      const match = old.find((o) => o.id === p.id);
      if (match) {
        keep.add(match.id);
        if (match.first_name !== p.first || (match.last_name || "") !== p.last || match.is_child !== p.child) {
          await db.update("guests", { id: `eq.${match.id}` }, { first_name: p.first, last_name: p.last || null, is_child: p.child });
        }
      } else inserts.push({ wedding_id: weddingId, group_id: id, first_name: p.first, last_name: p.last || null, is_child: p.child });
    }
    const gone = old.filter((o) => !keep.has(o.id)).map((o) => o.id);
    if (gone.length) await db.remove("guests", { id: `in.(${gone.join(",")})` });
    if (inserts.length) await db.insert("guests", inserts);
    toast(g ? "Grupo guardado." : `${row_.name} añadido. Ya podéis mandarles su enlace.`);
    ctx.reload();
  } catch (e) { fail(e); }
}
