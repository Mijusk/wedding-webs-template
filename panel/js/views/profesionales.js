// Profesionales: fincas, wedding planners, fotógrafos… que nos recomiendan. Cada uno con su código
// (enlace ?ref= y QR), su acuerdo (comisión, pack de webs o cuota de finca), sus parejas y lo que se
// le debe. Lo calcula la base de datos (migración 20261216000200_profesionales.sql).
import { db, siteUrl } from "../supa.js";
import { html, raw, render, $, $$, fmtDate, fmtMoney, formDialog, confirmDialog, statusChip, toast, fail, downloadCsv, waLink } from "../ui.js";
import { qrSvg } from "../../../lib/qr.js";

const KINDS = { finca: "Finca", planner: "Wedding planner", fotografo: "Fotografía", video: "Vídeo", floristeria: "Floristería",
  musica: "Música", maquillaje: "Maquillaje y peluquería", invitaciones: "Invitaciones", otro: "Otro" };
const DEALS = { comision: "Código con comisión", pack: "Pack de webs (planner)", finca: "Cuota anual (finca)" };
const TIERS = { "tal-cual": "Esencial", "con-cambios": "Completa", "a-medida": "Atelier" };

// El enlace que reparte el profesional. Va a la portada del escaparate con su código.
export const partnerLink = (code) => `${siteUrl().replace(/\/$/, "")}/studio/?ref=${encodeURIComponent(code)}&utm_source=profesional&utm_medium=referral&utm_campaign=${encodeURIComponent(code)}`;
const shortLink = (code) => `weddingwebstudio.es/studio/?ref=${code}`;
// Para el QR, el enlace corto (menos puntos: se lee mejor impreso). El código ya dice de quién viene.
const qrLink = (code) => `https://www.weddingwebstudio.es/studio/?ref=${encodeURIComponent(code)}`;
const cardUrl = (p) => `/profesionales/tarjeta.html?ref=${encodeURIComponent(p.code)}${p.show_name ? `&n=${encodeURIComponent(p.name)}` : ""}`;

function offerLine(p) {
  const o = p.offer || {};
  if (p.deal === "comision") return `${fmtMoney(o.discount_cents)} menos para la pareja · ${fmtMoney(o.commission_cents)} por web pagada`;
  const tier = TIERS[p.included_tier] || p.included_tier || "sin tarifa";
  const left = p.deal === "pack" && p.credits != null ? ` · ${p.used} de ${p.credits} webs usadas` : "";
  const until = p.valid_until ? ` · hasta el ${fmtDate(p.valid_until)}` : "";
  const off = o.kind === "nada" ? ` · ${{ caducado: "CADUCADO", sin_webs: "SIN WEBS LIBRES", sin_tarifa: "FALTA LA TARIFA" }[o.why] || "sin ventaja"}` : "";
  return `${tier} incluida${left}${until}${off}`;
}

export default async function profesionales(ctx) {
  const { params } = ctx;
  return params.id ? detail(ctx) : list(ctx);
}

async function list(ctx) {
  const { el, go, staff } = ctx;
  const rows = await db.rpc("panel_partners");
  const owed = rows.reduce((s, p) => s + p.owed_cents, 0);
  render(el, html`
    <div class="page-head">
      <div><h1>Profesionales</h1><p>${rows.length} profesionales · ${rows.reduce((s, p) => s + p.leads, 0)} parejas con código · ${rows.reduce((s, p) => s + p.paid, 0)} webs pagadas${owed ? ` · ${fmtMoney(owed)} de comisiones por pagar` : ""}.</p></div>
      <div class="page-actions">
        <a class="btn" href="/profesionales/" target="_blank" rel="noopener">Ver la página para ellos</a>
        <button class="btn" type="button" data-export>Exportar</button>
        <button class="btn btn--primary" type="button" data-new>Nuevo profesional</button>
      </div>
    </div>
    ${rows.length ? html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Profesional</th><th>Código</th><th>Acuerdo</th><th>Parejas</th><th>Pagadas</th><th>Comisión</th></tr></thead>
      <tbody>${rows.map((p) => html`<tr${p.active ? "" : raw(' class="muted"')}>
        <td><a href="#/profesionales/${p.id}">${p.name}</a><div class="small muted">${KINDS[p.kind] || p.kind}${p.city ? ` · ${p.city}` : ""}${p.active ? "" : " · desactivado"}</div></td>
        <td><code>${p.code}</code></td>
        <td class="small">${DEALS[p.deal]}<div class="muted">${offerLine(p)}</div></td>
        <td>${p.leads}</td>
        <td>${p.paid}</td>
        <td class="nowrap">${p.owed_cents ? html`<b>${fmtMoney(p.owed_cents)}</b> por pagar` : ""}${p.waiting_cents ? html`<div class="small muted">${fmtMoney(p.waiting_cents)} en espera</div>` : ""}${!p.owed_cents && !p.waiting_cents ? html`<span class="muted">—</span>` : ""}</td>
      </tr>`)}</tbody></table></div>`
    : html`<p class="empty"><strong>Aún no hay profesionales.</strong>Da de alta a la primera finca, planner o fotógrafo con «Nuevo profesional»: te da su enlace, su QR y su tarjeta para imprimir.</p>`}`);

  $("[data-new]", el).addEventListener("click", async () => {
    const p = await editPartner(null);
    if (p) go(`/profesionales/${p.id}`);
  });
  $("[data-export]", el).addEventListener("click", () => downloadCsv("profesionales.csv", rows, [
    ["name", "Profesional"], ["code", "Código"], [(p) => KINDS[p.kind] || p.kind, "Tipo"], [(p) => DEALS[p.deal], "Acuerdo"],
    ["contact_name", "Persona"], ["phone", "Teléfono"], ["email", "Email"], ["instagram", "Instagram"], ["city", "Ciudad"],
    ["leads", "Parejas"], ["paid", "Pagadas"], [(p) => p.owed_cents / 100, "Comisión por pagar (€)"], [(p) => p.paid_cents / 100, "Comisión pagada (€)"],
    [(p) => partnerLink(p.code), "Enlace"],
  ]));
  void staff;
}

async function detail(ctx) {
  const { el, params, staff, setTitle, go } = ctx;
  const all = await db.rpc("panel_partners");
  const p = all.find((x) => x.id === params.id);
  if (!p) return render(el, html`<div class="empty"><strong>Este profesional no existe.</strong><a href="#/profesionales">Volver</a></div>`);
  setTitle(p.name);
  const orders = await db.rpc("panel_partner_orders", { p_partner: p.id });
  const leads = await db.select("leads", { select: "id,names,status,created_at,partner_code", partner_id: `eq.${p.id}`, order: "created_at.desc", limit: 500 });
  const link = partnerLink(p.code);
  const owner = ["owner", "admin"].includes(staff.role);
  const due = orders.filter((o) => o.commission_cents > 0 && !o.partner_paid_at && o.due_at && new Date(o.due_at) <= new Date());
  const firstMsg = `¡Hola${p.contact_name ? ` ${p.contact_name.split(" ")[0]}` : ""}! Te paso tu enlace de WeddingWebs: ${link}\nTu código es ${p.code}. ${p.deal === "comision" ? `Tus parejas tienen ${fmtMoney(p.offer?.discount_cents)} de descuento y tú ${fmtMoney(p.offer?.commission_cents)} por cada web pagada.` : `Tus parejas tienen la web ${TIERS[p.included_tier] || ""} incluida.`}`;

  render(el, html`
    <div class="page-head">
      <div><h1>${p.name}</h1><p>${KINDS[p.kind] || p.kind}${p.city ? ` · ${p.city}` : ""} · ${DEALS[p.deal]}${p.active ? "" : " · DESACTIVADO"}</p></div>
      <div class="page-actions">
        <a class="btn" href="#/profesionales">Todos</a>
        <button class="btn btn--primary" type="button" data-edit>Editar</button>
      </div>
    </div>
    <section class="panel-block">
      <div class="grid-2">
        <div>
          <p class="small muted">Su código</p>
          <p style="font-size:28px;font-weight:700;letter-spacing:.04em;margin:2px 0 10px"><code>${p.code}</code></p>
          <p class="small muted">Su enlace</p>
          <p style="word-break:break-all;margin:2px 0 10px"><a href="${link}" target="_blank" rel="noopener">${shortLink(p.code)}</a></p>
          <p class="small">${offerLine(p)}</p>
          <div class="chips" style="margin-top:12px">
            <button class="tag" type="button" data-copy="${link}">Copiar enlace</button>
            <a class="tag" href="${cardUrl(p)}" target="_blank" rel="noopener">Tarjeta con QR para imprimir</a>
            <button class="tag" type="button" data-qr>Descargar QR</button>
            ${p.phone ? html`<a class="tag" href="${waLink(p.phone, firstMsg)}" target="_blank" rel="noopener">Mandarle su enlace por WhatsApp</a>` : ""}
          </div>
        </div>
        <div data-qrbox style="max-width:180px;justify-self:end">${raw(qrSvg(qrLink(p.code), { margin: 2, color: "#7d2a4b" }))}</div>
      </div>
    </section>
    <section class="panel-block">
      <h2 class="group-title">Contacto</h2>
      <p>${p.contact_name || html`<span class="muted">Sin persona de contacto</span>`}</p>
      <p class="small">${[p.phone, p.email, p.instagram && `@${p.instagram}`, p.website].filter(Boolean).join(" · ") || html`<span class="muted">Sin datos</span>`}</p>
      ${p.notes ? html`<p class="small muted" style="white-space:pre-line;margin-top:8px">${p.notes}</p>` : ""}
      ${p.deal_price_cents ? html`<p class="small" style="margin-top:8px">Pagó ${fmtMoney(p.deal_price_cents)} por el acuerdo.</p>` : ""}
    </section>
    <section class="panel-block">
      <h2 class="group-title">Pedidos con su código (${orders.length})</h2>
      ${due.length && owner ? html`<p class="notice">Comisión por pagar: <b>${fmtMoney(due.reduce((s, o) => s + o.commission_cents, 0))}</b> (${due.length} ${due.length === 1 ? "web" : "webs"}). Pídele su factura y, cuando le pagues, márcalo aquí. <button class="btn btn--small btn--primary" type="button" data-pay>Marcar como pagada</button></p>` : ""}
      ${orders.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>Pareja</th><th>Pedido</th><th>Total</th><th>Descuento</th><th>Comisión</th></tr></thead>
        <tbody>${orders.map((o) => html`<tr>
          <td>${o.client_id ? html`<a href="#/clientes/${o.client_id}">${o.names}</a>` : o.names}<div class="small muted">${fmtDate(o.created_at)}</div></td>
          <td>${o.number} ${statusChip(o.status)}</td>
          <td class="nowrap">${fmtMoney(o.total_cents)}</td>
          <td class="nowrap">${o.discount_cents ? fmtMoney(o.discount_cents) : html`<span class="muted">—</span>`}</td>
          <td class="nowrap">${!o.commission_cents ? html`<span class="muted">—</span>`
            : o.partner_paid_at ? html`${fmtMoney(o.commission_cents)}<div class="small muted">pagada el ${fmtDate(o.partner_paid_at)}</div>`
            : o.due_at ? html`${fmtMoney(o.commission_cents)}<div class="small muted">${new Date(o.due_at) <= new Date() ? "por pagar" : `a pagar desde el ${fmtDate(o.due_at)}`}</div>`
            : html`${fmtMoney(o.commission_cents)}<div class="small muted">cuando paguen</div>`}</td>
        </tr>`)}</tbody></table></div>`
      : html`<p class="muted">Aún ninguna pareja ha reservado con su código.</p>`}
    </section>
    <section class="panel-block">
      <h2 class="group-title">Contactos que llegaron con su código (${leads.length})</h2>
      ${leads.length ? html`<div class="rows">${leads.map((l) => html`<div class="row"><a class="row__title" href="#/leads/${l.id}">${l.names || "Sin nombre"}</a><span class="row__side small">${statusChip(l.status)} ${fmtDate(l.created_at)}</span></div>`)}</div>`
        : html`<p class="muted">Nadie todavía.</p>`}
    </section>`);

  $$("[data-copy]", el).forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast("Enlace copiado."); } catch { fail("No se ha podido copiar."); }
  }));
  $("[data-qr]", el).addEventListener("click", () => {
    const svg = qrSvg(qrLink(p.code), { margin: 4, color: "#1f1a24" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    a.download = `qr-${p.code.toLowerCase()}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $("[data-edit]", el).addEventListener("click", async () => { if (await editPartner(p)) detail(ctx); });
  $("[data-pay]", el)?.addEventListener("click", async () => {
    const total = fmtMoney(due.reduce((s, o) => s + o.commission_cents, 0));
    if (!(await confirmDialog(`¿Has pagado ${total} a ${p.name}?`, "Se marcan como pagadas las comisiones que ya tocaba pagar. Guarda su factura con las tuyas."))) return;
    try { await db.rpc("panel_partner_paid", { p_orders: due.map((o) => o.id), p_paid: true }); toast("Comisión marcada como pagada."); detail(ctx); }
    catch (e) { fail(e); }
  });
  void go;
}

// Alta o edición. Devuelve la fila guardada (o null si se cancela).
async function editPartner(p) {
  const v = (k) => p?.[k] ?? "";
  const euros = (c) => (c == null ? "" : String(c / 100).replace(".", ","));
  const data = await formDialog({
    title: p ? `Editar ${p.name}` : "Nuevo profesional", submit: p ? "Guardar" : "Crear",
    body: html`<div class="form dlg--wide">
      <div class="grid-2">
        <div class="field"><label for="pf-name">Nombre comercial</label><input id="pf-name" name="name" value="${v("name")}" placeholder="Masia Can Roure" required></div>
        <div class="field"><label for="pf-kind">Tipo</label><select id="pf-kind" name="kind">${Object.entries(KINDS).map(([k, t]) => html`<option value="${k}" ${v("kind") === k ? "selected" : ""}>${t}</option>`)}</select></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="pf-code">Código</label><input id="pf-code" name="code" value="${v("code")}" placeholder="CANROURE" required style="text-transform:uppercase"><span class="hint">Letras y números, sin espacios. Va en su enlace y su QR: mejor no cambiarlo después.</span></div>
        <div class="field"><label for="pf-deal">Acuerdo</label><select id="pf-deal" name="deal">${Object.entries(DEALS).map(([k, t]) => html`<option value="${k}" ${(v("deal") || "comision") === k ? "selected" : ""}>${t}</option>`)}</select></div>
      </div>
      <div class="grid-2" data-for="comision">
        <div class="field"><label for="pf-disc">Descuento para la pareja (€)</label><input id="pf-disc" name="discount" inputmode="decimal" value="${euros(p?.discount_cents)}" placeholder="10 (el de siempre)"></div>
        <div class="field"><label for="pf-com">Comisión por web pagada (€)</label><input id="pf-com" name="commission" inputmode="decimal" value="${euros(p?.commission_cents)}" placeholder="15 (la de siempre)"></div>
      </div>
      <div class="grid-2" data-for="pack finca">
        <div class="field"><label for="pf-tier">Tarifa incluida</label><select id="pf-tier" name="included_tier">${Object.entries(TIERS).map(([k, t]) => html`<option value="${k}" ${(v("included_tier") || (v("deal") === "finca" ? "tal-cual" : "con-cambios")) === k ? "selected" : ""}>${t}</option>`)}</select></div>
        <div class="field" data-for="pack"><label for="pf-cred">Webs del pack</label><input id="pf-cred" name="credits" inputmode="numeric" value="${v("credits")}" placeholder="10"></div>
      </div>
      <div class="grid-2" data-for="pack finca">
        <div class="field"><label for="pf-until">Válido hasta</label><input id="pf-until" name="valid_until" type="date" value="${v("valid_until")}"></div>
        <div class="field"><label for="pf-price">Lo que ha pagado (€)</label><input id="pf-price" name="deal_price" inputmode="decimal" value="${euros(p?.deal_price_cents)}" placeholder="690"></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="pf-person">Persona de contacto</label><input id="pf-person" name="contact_name" value="${v("contact_name")}"></div>
        <div class="field"><label for="pf-city">Ciudad</label><input id="pf-city" name="city" value="${v("city")}" placeholder="Sant Cugat del Vallès"></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="pf-phone">Teléfono</label><input id="pf-phone" name="phone" value="${v("phone")}"></div>
        <div class="field"><label for="pf-email">Email</label><input id="pf-email" name="email" type="email" value="${v("email")}"></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="pf-ig">Instagram</label><input id="pf-ig" name="instagram" value="${v("instagram")}" placeholder="@masiacanroure"></div>
        <div class="field"><label for="pf-web">Web</label><input id="pf-web" name="website" value="${v("website")}"></div>
      </div>
      <div class="field"><label for="pf-notes">Notas</label><textarea id="pf-notes" name="notes" rows="2">${v("notes")}</textarea></div>
      <label class="consent"><input type="checkbox" name="show_name" ${p?.show_name === false ? "" : "checked"}> La pareja ve su nombre al usar el código («Os recomienda…»)</label>
      <label class="consent"><input type="checkbox" name="active" ${p?.active === false ? "" : "checked"}> Activo (si lo quitas, su código deja de dar descuento)</label>
    </div>`,
    onOpen: (form) => {
      const sync = () => $$("[data-for]", form).forEach((b) => { b.hidden = !b.dataset.for.split(" ").includes(form.elements.deal.value); });
      form.elements.deal.addEventListener("change", sync);
      sync();
    },
  });
  if (!data) return null;
  const d = Object.fromEntries(data);
  const cents = (s) => { const n = parseFloat(String(s || "").replace(",", ".")); return Number.isFinite(n) ? Math.round(n * 100) : null; };
  const row = {
    name: d.name.trim(), kind: d.kind, code: d.code.trim(), deal: d.deal,
    discount_cents: d.deal === "comision" ? cents(d.discount) : null,
    commission_cents: d.deal === "comision" ? cents(d.commission) : null,
    included_tier: d.deal === "comision" ? null : d.included_tier,
    credits: d.deal === "pack" ? (parseInt(d.credits, 10) || null) : null,
    valid_until: d.deal === "comision" ? null : (d.valid_until || null),
    deal_price_cents: d.deal === "comision" ? null : cents(d.deal_price),
    contact_name: d.contact_name?.trim() || null, city: d.city?.trim() || null, phone: d.phone?.trim() || null,
    email: d.email?.trim() || null, instagram: d.instagram?.trim() || null, website: d.website?.trim() || null,
    notes: d.notes?.trim() || null, show_name: d.show_name === "on", active: d.active === "on",
  };
  try {
    const [saved] = p ? await db.update("partners", { id: `eq.${p.id}` }, row) : await db.insert("partners", row);
    toast(p ? "Guardado." : `Alta hecha. Su código: ${saved.code}.`);
    return saved;
  } catch (e) {
    fail(/duplicate|unique/i.test(e.message) ? new Error("Ese código ya lo tiene otro profesional.") : /check/i.test(e.message) ? new Error("El código debe tener de 3 a 20 letras o números.") : e);
    return null;
  }
}
