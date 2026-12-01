// Ficha de cliente: datos de facturación, pedidos y pagos, su web y su historial.
import { db, api, download, siteUrl } from "../supa.js";
import { html, raw, render, $, $$, ORDER_STATUSES, statusChip, fmtDate, fmtDateTime, fmtMoney, formDialog, confirmDialog, showDialog, toast, fail, icons, waLink, stepBox, partHead } from "../ui.js";
import { nextStep, currentOrder } from "../siguiente.js";
import { validNif } from "/lib/nif.js";

export { validNif };
const pretty = (c) => (c ? `${c.slice(0, 4)}-${c.slice(4)}` : "");
const PAY_LABEL = { stripe: "Tarjeta o Bizum (Stripe)", bizum: "Bizum", transferencia: "Transferencia", efectivo: "Efectivo", otro: "Otro" };

export default async function cliente(ctx) {
  const { el, params, staff, setTitle, go } = ctx;
  const id = params.id;
  const [c, orders, invoices, products, activities] = await Promise.all([
    db.one("clients", { select: "*,weddings(id,slug,status,wedding_date,template),leads(id,names,status,tier,reserved_at,phone,email)", id: `eq.${id}` }),
    db.select("orders", { select: "*,order_lines(*,product:product_id(code,name,revision_rounds)),payments(*)", client_id: `eq.${id}`, order: "created_at.desc" }),
    db.select("invoices", { select: "id,full_number,kind,status,total_cents,issued_at,order_id,provider,corrects_invoice_id", client_id: `eq.${id}`, order: "created_at.asc" }).catch(() => []),
    db.select("products", { select: "*", active: "is.true", order: "sort" }),
    db.select("activities", { select: "*", client_id: `eq.${id}`, order: "created_at.desc", limit: 100 }),
  ]);
  if (!c) return render(el, html`<p class="empty"><strong>Este cliente no existe.</strong><a href="#/clientes">Volver</a></p>`);
  setTitle(c.display_name);
  // Siguiente paso (panel/js/siguiente.js) con su pedido y su web.
  const live = currentOrder(orders);
  const wed = (live?.wedding_id && c.weddings?.find((x) => x.id === live.wedding_id)) || c.weddings?.[0] || null;
  // Lo que piden en su página va con su pedido (también antes de que exista su web).
  const [photoCount, proposals, requests] = await Promise.all([
    wed ? db.select("wedding_assets", { select: "id", wedding_id: `eq.${wed.id}`, kind: "eq.foto", limit: 1 }).then((r) => r.length).catch(() => 0) : 0,
    wed ? db.select("wedding_proposals", { select: "number,sent_at,approved_at", wedding_id: `eq.${wed.id}`, order: "number.desc" }).catch(() => []) : [],
    live ? db.select("change_requests", { select: "kind,message,status,created_at", order_id: `eq.${live.id}` }).catch(() => []) : [],
  ]);
  // Su contacto: el que reservó una tarifa, si hay varios.
  const lead = c.leads?.find((l) => l.tier) || c.leads?.[0] || null;
  const step = nextStep({ lead, client: c, order: live, wedding: wed, hasPhotos: photoCount > 0, proposals, requests });
  let typed = false; // datos de facturación a medias
  const reload = async () => {
    const kept = typed ? [...new FormData($("[data-billing]", el))] : [];
    await cliente(ctx);
    if (!kept.length) return;
    const form = $("[data-billing]", el);
    kept.forEach(([k, v]) => { form.elements[k].value = v; });
    form.dispatchEvent(new Event("input"));
  };
  ctx.setLeaveGuard((silent) => !typed || (!silent && confirm("Tienes datos de facturación sin guardar. ¿Salir sin guardar?")));
  const isAdmin = ["owner", "admin"].includes(staff.role);
  // El pedido al que se enlaza la web nueva («Crear su web»): el más reciente sin web.
  const openOrder = orders.find((o) => !o.wedding_id && !["cancelado", "reembolsado"].includes(o.status));
  const paidOf = (o) => o.payments.filter((p) => ["pagado", "reembolso_parcial"].includes(p.status)).reduce((a, p) => a + p.amount_cents - p.refunded_cents, 0);

  // Permiso para enseñar su web como ejemplo (casilla de su página): vigente si no lo quitaron después.
  const exampleOn = (o) => Boolean(o.example_at && (!o.example_off_at || o.example_off_at < o.example_at));
  const orderCard = (o) => {
    const invs = invoices.filter((i) => i.order_id === o.id);
    const main = invs.find((i) => i.kind !== "rectificativa" && i.status === "emitida");
    const paid = paidOf(o);
    return html`<div class="panel-block order" style="margin-top:10px;background:var(--surface-2)" data-order-card="${o.id}">
      <div class="block-title"><span>Pedido ${o.number} ${statusChip(o.status)}${o.launch ? html` <span class="tag tag--accent">Precio de lanzamiento</span>` : ""}</span><b>${fmtMoney(o.total_cents)}</b></div>
      ${exampleOn(o) ? html`<p class="notice notice--ok small" style="margin:6px 0">Te dejan enseñar su web como ejemplo (web, Instagram y anuncios) desde el ${fmtDate(o.example_at)}. Sin invitados ni contactos, y con nombres inventados salvo que pidan los suyos.</p>`
        : o.example_at ? html`<p class="notice small" style="margin:6px 0">Quitaron el permiso para enseñarla como ejemplo el ${fmtDate(o.example_off_at)}: no la uses en nada nuevo.</p>` : ""}
      <div class="rows">${o.order_lines.map((li) => html`<div class="row"><span class="row__title" style="font-weight:500">${li.description}${li.quantity > 1 ? ` × ${li.quantity}` : ""}</span><span class="row__side">${fmtMoney(li.total_cents)}</span></div>`)}</div>
      <p class="small muted" style="margin:8px 0">
        Pagado ${fmtMoney(paid)} de ${fmtMoney(o.total_cents)}
        ${o.promised_delivery_at ? ` · entrega prometida el ${fmtDate(o.promised_delivery_at)}` : ""}
        ${o.delivered_at ? ` · entregado el ${fmtDate(o.delivered_at)}` : ""}
        ${o.payments.some((x) => x.provider === "stripe" && x.status === "pagado") ? " · pagado desde la web" : ""}
      </p>
      ${o.page_opens != null && !["cancelado", "reembolsado"].includes(o.status) ? html`<p class="small" style="margin:0 0 8px">${o.page_opens
        ? html`Han abierto su página <b>${o.page_opens === 1 ? "1 vez" : `${o.page_opens} veces`}</b>: la primera, ${fmtDateTime(o.page_first_opened_at)}; la última, ${fmtDateTime(o.page_last_opened_at)}.`
        : Date.parse(o.page_tracked_from) <= Date.parse(o.created_at) + 60000 ? html`<span class="muted">Aún no han abierto su página.</span>` : ""}</p>` : ""}
      ${o.payments.length ? html`<div class="rows small">${o.payments.map((p) => html`<div class="row"><span>${PAY_LABEL[p.provider] || p.provider} · ${fmtDateTime(p.paid_at || p.created_at)}${p.refunded_cents ? html` · <b>devuelto ${fmtMoney(p.refunded_cents)}</b>` : ""}</span>
        <span class="row__side">${statusChip(p.status)} ${fmtMoney(p.amount_cents)}
          ${isAdmin && p.provider !== "stripe" && p.amount_cents > p.refunded_cents ? html`<button class="btn btn--small btn--quiet" type="button" data-refund="${p.id}">Devolver</button>` : ""}</span></div>`)}</div>` : ""}
      ${isAdmin && invs.length ? html`<div class="rows small" style="margin-top:8px">${invs.map((i) => html`<div class="row">
        <span>Factura <b>${i.full_number || "borrador"}</b> · ${i.kind}${i.status === "anulada" ? " · anulada" : ""}${i.issued_at ? ` · ${fmtDate(i.issued_at)}` : ""}</span>
        <span class="row__side">${fmtMoney(i.total_cents)}
          ${i.status !== "borrador" ? html`<button class="btn btn--small" type="button" data-pdf="${i.id}" data-name="${i.full_number}">PDF</button>` : ""}
          ${i.status === "emitida" && i.kind !== "rectificativa" ? html`<button class="btn btn--small btn--quiet" type="button" data-rectify="${i.id}" data-number="${i.full_number}" data-total="${i.total_cents}">Rectificar</button>` : ""}</span></div>`)}</div>` : ""}
      <form class="order-notes form" data-order-notes="${o.id}" style="margin-top:10px;gap:6px">
        <label class="small" for="on-${o.id}" style="font-weight:600">Notas del pedido</label>
        <textarea id="on-${o.id}" name="notes" rows="2" placeholder="Lo acordado: extras, precio especial, plazos… Sale en el editor de su web y en «Pedir a Claude».">${o.notes || ""}</textarea>
        <div><button class="btn btn--small" type="submit">Guardar notas</button></div>
      </form>
      <div class="btn-row" style="margin-top:12px">
        <select data-order-status="${o.id}" aria-label="Estado del pedido" style="width:auto">${ORDER_STATUSES.map(([v, l]) => html`<option value="${v}" ${o.status === v ? "selected" : ""}>${l}</option>`)}</select>
        <button class="btn btn--small" type="button" data-track="${o.id}">Enlace para la pareja</button>
        ${paid < o.total_cents ? html`<button class="btn btn--small" type="button" data-pay="${o.id}">Apuntar un pago</button>` : ""}
        ${isAdmin && paid > 0 && !main ? html`<button class="btn btn--small" type="button" data-invoice="${o.id}">Hacer la factura</button>` : ""}
        ${o.wedding_id ? html`<a class="btn btn--small btn--quiet" href="#/bodas/${o.wedding_id}">Su web</a>`
          : c.weddings?.length ? html`<button class="btn btn--small" type="button" data-link-wedding="${o.id}">Enlazar con su web</button>` : ""}
        ${!["entregado", "cancelado", "reembolsado"].includes(o.status) ? html`<button class="btn btn--small btn--quiet" type="button" data-deliver="${o.id}">Marcar entregado</button>` : ""}
      </div>
    </div>`;
  };

  // Mandarles su enlace: con pedido, el de su pedido; sin él (reservaron una tarifa), se crea solo al pulsar.
  const sendLink = live ? html`<button class="btn btn--primary" type="button" data-track="${live.id}">${raw(icons.whatsapp)} Mandarles su enlace</button>`
    : lead?.tier ? html`<button class="btn btn--primary" type="button" data-send-link>${raw(icons.whatsapp)} Mandarles su enlace</button>` : "";
  const stepButtons = {
    whatsapp: sendLink,
    "nuevo-pedido": html`<button class="btn btn--primary" type="button" data-new-order>Nuevo pedido</button>`,
    "enlace-pago": sendLink,
    "apuntar-pago": live ? html`<button class="btn ${step.key === "pago-avisado" ? "btn--primary" : ""}" type="button" data-pay="${live.id}">Apuntar el pago</button>` : "",
    "crear-web": html`<a class="btn ${step.key === "esperando" ? "" : "btn--primary"}" href="#/bodas/nueva?cliente=${c.id}${openOrder ? `&pedido=${openOrder.id}` : ""}">Crear su web</a>`,
    "ir-fotos": wed ? html`<a class="btn btn--primary" href="#/bodas/${wed.id}">Abrir su web en el editor</a>` : "",
    "abrir-web": wed ? html`<a class="btn" href="#/bodas/${wed.id}">Ver su web</a>` : "",
  };
  for (const k of ["ver-cambios", "mandar-propuesta", "publicar", "recordar"]) stepButtons[k] = stepButtons["ir-fotos"];

  render(el, html`
    <a class="back" href="#/clientes">← Clientes</a>
    <div class="page-head who">
      <div>
        <h1>${c.display_name}</h1>
        <div class="who__contact">
          ${c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : ""}${c.phone ? html`<a href="tel:${c.phone}">${c.phone}</a>` : ""}
          ${c.leads?.map((l) => html`<a href="#/leads/${l.id}">Ver su contacto</a>`)}
        </div>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-new-order>Nuevo pedido</button>
      </div>
    </div>

    ${stepBox(step, stepButtons)}

    <div class="cols">
      <div class="stack">
        <section class="panel-block">
          ${partHead(1, "Pedido y pago", "La tarifa que han contratado, lo que han pagado, sus facturas y el enlace a su seguimiento.")}
          ${orders.length ? orders.map((o) => orderCard(o)) : lead?.tier ? html`<p class="empty"><strong>Sin pedidos todavía.</strong>Se crea solo, con la tarifa que eligieron, al mandarles su enlace.</p>` : html`<p class="empty"><strong>Sin pedidos.</strong>Crea uno con «Nuevo pedido» cuando sepas qué tarifa quieren.</p>`}
        </section>

        <section class="panel-block">
          ${partHead(2, "Su web", "La web de boda de esta pareja y en qué estado está.")}
          ${c.weddings?.length ? html`<div class="rows">${c.weddings.map((w) => html`<a class="row" href="#/bodas/${w.id}"><span class="row__title">/b/${w.slug}</span><span class="row__side">${statusChip(w.status)}</span><span class="row__sub">${fmtDate(w.wedding_date)}</span></a>`)}</div>`
            : html`<p class="muted small">Aún no tiene web.</p>
              <p style="margin-top:10px"><a class="btn btn--small" href="#/bodas/nueva?cliente=${c.id}${openOrder ? `&pedido=${openOrder.id}` : ""}">Crear su web</a></p>`}
        </section>

        <section class="panel-block">
          ${partHead(3, "Historial", "Lo que ha pasado con este cliente: pagos, su web, emails…")}
          <div class="timeline">${activities.length ? activities.map((a) => html`<div class="tl" data-kind="${a.kind}"><span class="tl__icon">${raw(icons.spark)}</span>
            <div><div class="tl__title">${a.title}</div>${a.body ? html`<div class="tl__body">${a.body}</div>` : ""}<div class="tl__when">${fmtDateTime(a.created_at)}</div></div></div>`)
            : html`<p class="muted small">Sin movimientos.</p>`}</div>
        </section>
      </div>

      <div class="stack">
        <section class="panel-block">
          ${partHead(4, "Datos de factura y notas", "Para emitir sus facturas. Las notas van también al editor de su web y a «Pedir a Claude».")}
          <form class="form" data-billing>
            <div class="field"><label for="b-notes">Notas del cliente</label><textarea id="b-notes" name="notes" placeholder="Lo que conviene recordar de ellos">${c.notes || ""}</textarea></div>
            <div class="field"><label for="b-dn">Cómo los llamamos</label><input id="b-dn" name="display_name" value="${c.display_name}" required></div>
            <div class="grid-2"><div class="field"><label for="b-email">Email</label><input id="b-email" name="email" type="email" value="${c.email || ""}"></div>
              <div class="field"><label for="b-phone">Teléfono</label><input id="b-phone" name="phone" value="${c.phone || ""}"></div></div>
            <div class="field"><label for="b-name">Nombre o razón social (factura)</label><input id="b-name" name="billing_name" value="${c.billing_name || ""}"></div>
            <div class="field"><label for="b-nif">NIF / NIE</label><input id="b-nif" name="tax_id" value="${c.tax_id || ""}" autocapitalize="characters"></div>
            <div class="field"><label for="b-addr">Dirección</label><input id="b-addr" name="billing_address" value="${c.billing_address || ""}"></div>
            <div class="grid-3"><div class="field"><label for="b-cp">CP</label><input id="b-cp" name="postal_code" value="${c.postal_code || ""}"></div>
              <div class="field"><label for="b-city">Ciudad</label><input id="b-city" name="city" value="${c.city || ""}"></div>
              <div class="field"><label for="b-prov">Provincia</label><input id="b-prov" name="province" value="${c.province || ""}"></div></div>
            <div class="field"><label for="b-country">País (código de 2 letras)</label><input id="b-country" name="country" value="${c.country}" maxlength="2" style="max-width:90px" autocapitalize="characters"></div>
            <p class="error" data-err></p>
            <div class="btn-row"><button class="btn btn--primary" type="submit">Guardar datos</button>
              ${isAdmin ? html`<button class="btn btn--quiet btn--danger" type="button" data-delete>Borrar cliente</button>` : ""}</div>
          </form>
        </section>
      </div>
    </div>`);

  $$("[data-order-notes]", el).forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await db.update("orders", { id: `eq.${f.dataset.orderNotes}` }, { notes: f.notes.value.trim() || null }); toast("Notas del pedido guardadas."); }
    catch (ex) { fail(ex); }
  }));

  $("[data-billing]", el).addEventListener("input", () => { typed = true; });
  $("[data-billing]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, String(v).trim() || null]));
    d.country = (d.country || "ES").toUpperCase();
    if (d.tax_id) d.tax_id = d.tax_id.toUpperCase().replace(/[\s-]/g, "");
    if (d.tax_id && !validNif(d.tax_id) && d.country === "ES") { $("[data-err]", el).textContent = "El NIF/NIE no parece correcto (revisa la letra)."; return; }
    try { await db.update("clients", { id: `eq.${id}` }, d); typed = false; toast("Datos guardados."); reload(); }
    catch (ex) { fail(ex); }
  });
  $("[data-delete]", el)?.addEventListener("click", async () => {
    if (!(await confirmDialog("¿Borrar este cliente?", "Solo se puede si no tiene pedidos ni facturas.", "Borrar", true))) return;
    try { await db.remove("clients", { id: `eq.${id}` }); typed = false; go("/clientes"); } catch (e) { fail(e); }
  });

  // Mandarles su enlace sin pedido: reservaron una tarifa, así que el pedido se crea solo con ella.
  $$("[data-send-link]", el).forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      const r = await db.rpc("panel_reservation_order", { p_lead_id: lead.id });
      if (!r?.ok) {
        b.disabled = false;
        return toast(r?.error === "tarifa" ? "La tarifa que eligieron ya no está activa: crea su pedido con «Nuevo pedido»." : "No se ha podido crear su pedido.", { error: true });
      }
      if (r.created) toast(`Pedido ${r.number} creado con la tarifa que eligieron.`, { timeout: 6000 });
      await reload();
      $(`[data-track="${r.order_id}"]`, el)?.click();
    } catch (e) { b.disabled = false; fail(e); }
  }));

  // Nuevo pedido: la tarifa que eligieron ya puesta. El precio es el de la tarifa (IVA incluido); solo
  // en las de precio «desde» (Atelier) se apunta el acordado. Con una sola web, se enlaza sola.
  $$("[data-new-order]", el).forEach((nb) => nb.addEventListener("click", async () => {
    const plans = products.filter((p) => p.kind === "plan");
    const chosen = plans.find((p) => p.code === lead?.tier) || plans[0];
    const weds = c.weddings || [];
    const data = await formDialog({
      title: "Nuevo pedido", submit: "Crear pedido",
      body: html`<div class="form">
        <div class="field"><label for="o-prod">Tarifa</label><select id="o-prod" name="product">${plans.map((p) => html`<option value="${p.id}" ${p.id === chosen?.id ? "selected" : ""}>${p.name} · ${p.price_is_from ? "desde " : ""}${fmtMoney(p.price_cents)}</option>`)}</select>
          ${lead?.tier && chosen?.code === lead.tier ? html`<span class="hint">La que eligieron ellos.</span>` : ""}</div>
        <div class="field" data-price-field><label for="o-price">Precio acordado (€)</label><input id="o-price" name="price" inputmode="decimal" placeholder="Vacío = el precio de partida"></div>
        ${weds.length > 1 ? html`<div class="field"><label for="o-wed">Su web</label><select id="o-wed" name="wedding">${weds.map((w) => html`<option value="${w.id}">/b/${w.slug}</option>`)}</select></div>` : ""}
        ${weds.length === 1 ? html`<p class="hint">Se enlaza con su web /b/${weds[0].slug}.</p>` : ""}
      </div>`,
      onOpen: (form) => {
        const sync = () => { form.querySelector("[data-price-field]").hidden = !products.find((x) => x.id === form.product.value)?.price_is_from; };
        form.product.addEventListener("change", sync);
        sync();
      },
    });
    if (!data) return;
    const p = products.find((x) => x.id === data.get("product"));
    const typedPrice = p.price_is_from ? String(data.get("price") || "").trim() : "";
    const price = typedPrice ? Math.round(Number(typedPrice.replace(",", ".")) * 100) : p.price_cents;
    if (!Number.isFinite(price) || price < 0) return toast("El precio no es un número válido.", { error: true });
    try {
      const [o] = await db.insert("orders", { client_id: id, wedding_id: data.get("wedding") || weds[0]?.id || null, lead_id: lead?.id || null, status: "pendiente_pago" });
      await db.insert("order_lines", { order_id: o.id, product_id: p.id, description: `Web de boda · ${p.name}`, unit_price_cents: price, vat_rate_bp: p.vat_rate_bp });
      toast(`Pedido ${o.number} creado. Mándales su enlace: ahí ven su web, piden cambios y pagan al final.`, { timeout: 8000,
        action: "Mandarles su enlace", onAction: () => $(`[data-track="${o.id}"]`, el)?.click() });
      reload();
    } catch (e) { fail(e); }
  }));

  $$("[data-order-status]", el).forEach((s) => s.addEventListener("change", async () => {
    try { await db.update("orders", { id: `eq.${s.dataset.orderStatus}` }, { status: s.value }); toast("Pedido actualizado."); reload(); }
    catch (e) { fail(e); }
  }));
  $$("[data-deliver]", el).forEach((b) => b.addEventListener("click", async () => {
    try { await db.update("orders", { id: `eq.${b.dataset.deliver}` }, { status: "entregado", delivered_at: new Date().toISOString() }); reload(); }
    catch (e) { fail(e); }
  }));
  $$("[data-track]", el).forEach((b) => b.addEventListener("click", () => {
    const o = orders.find((x) => x.id === b.dataset.track);
    const url = `${siteUrl()}/seguimiento/${pretty(o.tracking_code)}`;
    const due = o.total_cents - paidOf(o);
    const msg = due > 0 && o.status === "pendiente_pago"
      ? `¡Hola! Aquí tenéis vuestra página, sin contraseña: ${url}\n\nAhí veis cómo va vuestra web, nos pedís cambios y subís vuestras fotos, el programa del día y hasta qué fecha pueden confirmar los invitados. Cuando esté como queréis, pagáis desde ahí (${fmtMoney(due)}).`
      : `¡Hola! Aquí veis cómo va vuestra web de boda y las versiones que os mandamos, sin contraseña: ${url}\n\nAhí podéis pedirnos cambios y subir vuestras fotos, el programa del día y hasta qué fecha pueden confirmar los invitados.`;
    const dlg = showDialog(html`<div class="dlg"><h2>Enlace para la pareja</h2>
      <p class="muted">Su página, sin contraseña: ven su web y las versiones que les mandes, piden cambios, suben sus fotos y sus datos${due > 0 ? ", y pagan al final" : ""}. Código <b>${pretty(o.tracking_code)}</b>.</p>
      <div class="link-box"><input readonly value="${url}"><button class="btn btn--small" type="button" data-copy>Copiar</button></div>
      <div class="btn-row"><a class="btn btn--small btn--primary" href="${waLink(c.phone, msg) || `https://wa.me/?text=${encodeURIComponent(msg)}`}" target="_blank" rel="noopener">${raw(icons.whatsapp)} Mandar por WhatsApp</a>
        <a class="btn btn--small" href="${url}" target="_blank" rel="noopener">Abrir</a></div>
      ${due > 0 && o.status !== "pendiente_pago" ? html`<p class="small muted">Para que puedan pagar desde ahí, el pedido tiene que estar «Pendiente de pago».</p>` : ""}
      <div class="dlg__actions"><button class="btn" type="button" data-close>Cerrar</button></div></div>`);
    dlg.addEventListener("click", async (e) => {
      if (e.target.closest("[data-copy]")) { await navigator.clipboard?.writeText(url).catch(() => {}); toast("Enlace copiado."); }
    });
  }));

  $$("[data-pay]", el).forEach((b) => b.addEventListener("click", async () => {
    const o = orders.find((x) => x.id === b.dataset.pay);
    const data = await formDialog({
      title: "Apuntar un pago", submit: "Apuntar pago",
      text: "Si con este pago queda pagado, la pareja recibe la confirmación con la factura y su enlace de seguimiento.",
      body: html`<div class="form">
        <div class="grid-2"><div class="field"><label for="p-amt">Importe (€)</label><input id="p-amt" name="amount" inputmode="decimal" value="${((o.total_cents - paidOf(o)) / 100).toFixed(2).replace(".", ",")}" required></div>
          <div class="field"><label for="p-how">Cómo</label><select id="p-how" name="provider"><option value="bizum">Bizum</option><option value="transferencia">Transferencia</option><option value="efectivo">Efectivo</option><option value="otro">Otro</option></select></div></div>
        <div class="field"><label for="p-date">Fecha</label><input id="p-date" name="paid_at" type="datetime-local" value="${new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16)}"></div>
      </div>`,
    });
    if (!data) return;
    const cents = Math.round(Number(String(data.get("amount")).replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) return toast("El importe no es válido.", { error: true });
    try {
      const r = await api("/api/pedido", { accion: "pago", order_id: o.id, importe: cents, forma: data.get("provider"), fecha: data.get("paid_at") ? new Date(data.get("paid_at")).toISOString() : null });
      toast(r.became_paid
        ? `Pago apuntado: pedido pagado, entrega el ${fmtDate(r.promised)}.${r.invoice?.ok ? ` Factura ${r.invoice.number}.` : r.invoice ? " La factura no se ha podido hacer: mira tus tareas." : ""}`
        : "Pago apuntado.", { timeout: 7000 });
      reload();
    } catch (e) { fail(new Error(e.data?.message || e.message)); }
  }));

  $$("[data-invoice]", el).forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try { const inv = await db.rpc("invoice_order", { p_order_id: b.dataset.invoice }); toast(`Factura ${inv.full_number} emitida.`); reload(); }
    catch (e) { b.disabled = false; fail(e); }
  }));

  $$("[data-pdf]", el).forEach((b) => b.addEventListener("click", async () => {
    try { await download(`/api/factura?id=${b.dataset.pdf}&descargar=1`, `Factura ${b.dataset.name}.pdf`); } catch (e) { fail(e); }
  }));

  $$("[data-rectify]", el).forEach((b) => b.addEventListener("click", async () => {
    const data = await formDialog({
      title: `Rectificar ${b.dataset.number}`, submit: "Hacer la rectificativa", danger: true,
      text: "Se emite una factura rectificativa (serie R) en negativo. La original no cambia. Si la devolución es con Stripe, no hace falta: se hace sola al devolver el dinero en Stripe.",
      body: html`<div class="form">
        <div class="field"><label for="r-amt">Importe a rectificar (€)</label><input id="r-amt" name="amount" inputmode="decimal" value="${(Number(b.dataset.total) / 100).toFixed(2).replace(".", ",")}" required></div>
        <div class="field"><label for="r-why">Motivo</label><input id="r-why" name="reason" placeholder="Desistimiento, descuento acordado, error en el precio…" required></div></div>`,
    });
    if (!data) return;
    const cents = Math.round(Number(String(data.get("amount")).replace(",", ".")) * 100);
    const reason = String(data.get("reason")).trim();
    if (!Number.isFinite(cents) || cents <= 0) return toast("El importe no es válido.", { error: true });
    if (!reason) return toast("Escribe el motivo.", { error: true });
    try {
      const draft = await db.rpc("create_corrective_invoice", { p_invoice_id: b.dataset.rectify, p_reason: reason, p_amount_cents: cents });
      const inv = await db.rpc("issue_invoice", { p_invoice_id: draft.id });
      toast(`Rectificativa ${inv.full_number} emitida.`);
      reload();
    } catch (e) { fail(e); }
  }));

  $$("[data-refund]", el).forEach((b) => b.addEventListener("click", async () => {
    const p = orders.flatMap((o) => o.payments).find((x) => x.id === b.dataset.refund);
    const data = await formDialog({
      title: "Apuntar una devolución", submit: "Apuntar devolución", danger: true,
      text: "Para pagos por Bizum, transferencia o efectivo: primero devuelve el dinero y luego apúntalo aquí. Se hace sola la factura rectificativa.",
      body: html`<div class="form">
        <div class="field"><label for="d-amt">Importe devuelto (€)</label><input id="d-amt" name="amount" inputmode="decimal" value="${((p.amount_cents - p.refunded_cents) / 100).toFixed(2).replace(".", ",")}" required></div>
        <div class="field"><label for="d-why">Motivo</label><input id="d-why" name="reason" placeholder="Desistimiento" required></div></div>`,
    });
    if (!data) return;
    const cents = Math.round(Number(String(data.get("amount")).replace(",", ".")) * 100);
    try {
      const r = await db.rpc("refund_payment", { p_payment_id: p.id, p_amount_cents: cents, p_reason: String(data.get("reason")).trim() || "Devolución" });
      toast(r.corrective?.ok ? `Devolución apuntada. Rectificativa ${r.corrective.number}.` : "Devolución apuntada.");
      reload();
    } catch (e) { fail(e); }
  }));

  $$("[data-link-wedding]", el).forEach((b) => b.addEventListener("click", async () => {
    const data = await formDialog({
      title: "Enlazar el pedido con su web", submit: "Enlazar",
      body: html`<div class="field"><label for="lw">Web</label><select id="lw" name="wedding">${c.weddings.map((w) => html`<option value="${w.id}">/b/${w.slug}</option>`)}</select></div>`,
    });
    if (!data) return;
    try { await db.update("orders", { id: `eq.${b.dataset.linkWedding}` }, { wedding_id: data.get("wedding") }); toast("Enlazado. Ya puedes mandarles propuestas desde su web."); reload(); }
    catch (e) { fail(e); }
  }));
}
