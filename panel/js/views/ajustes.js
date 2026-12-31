// Ajustes (solo dueño y administradores): datos fiscales, tarifas, plazos y equipo.
import { db, api } from "../supa.js";
import { html, render, $, $$, fmtMoney, toast, fail, statusChip } from "../ui.js";
import { validNif } from "./cliente.js";

export default async function ajustes(ctx) {
  const { el, staff } = ctx;
  if (!["owner", "admin"].includes(staff.role)) return render(el, html`<p class="empty"><strong>Solo el dueño o un administrador pueden cambiar los ajustes.</strong></p>`);
  const [settings, products, team] = await Promise.all([
    db.select("settings", { select: "key,value" }),
    db.select("products", { select: "*", order: "sort" }),
    db.select("staff", { select: "*", order: "created_at" }),
  ]);
  const get = (k) => settings.find((s) => s.key === k)?.value || {};
  const av = get("avisos");
  const v = get("vendedor"), p = get("plazos"), rv = get("resenas"), cm = get("cobro_manual");
  const sellerDone = v.nombre && v.nif && v.direccion;

  render(el, html`
    <div class="page-head"><div><h1>Ajustes</h1><p>Datos del negocio que usan la página legal, las facturas y las automatizaciones.</p></div></div>
    <div class="cols">
      <div class="stack">
        <section class="panel-block">
          <h2>Datos fiscales de WeddingWebs</h2>
          ${sellerDone ? "" : html`<p class="notice" style="margin-bottom:12px">Faltan datos: mientras estén vacíos, no se puede emitir ninguna factura real.</p>`}
          <form class="form" data-seller>
            <div class="field"><label for="s-n">Nombre y apellidos o razón social</label><input id="s-n" name="nombre" value="${v.nombre || ""}"></div>
            <div class="grid-2">
              <div class="field"><label for="s-nif">NIF</label><input id="s-nif" name="nif" value="${v.nif || ""}" autocapitalize="characters"></div>
              <div class="field"><label for="s-t">Eres</label><select id="s-t" name="tipo"><option value="">Sin decidir</option>
                <option value="autonomo" ${v.tipo === "autonomo" ? "selected" : ""}>Autónomo</option><option value="sociedad" ${v.tipo === "sociedad" ? "selected" : ""}>Sociedad (SL)</option></select></div>
            </div>
            <div class="field"><label for="s-d">Dirección fiscal</label><input id="s-d" name="direccion" value="${v.direccion || ""}"></div>
            <div class="grid-3">
              <div class="field"><label for="s-cp">CP</label><input id="s-cp" name="codigo_postal" value="${v.codigo_postal || ""}"></div>
              <div class="field"><label for="s-c">Ciudad</label><input id="s-c" name="ciudad" value="${v.ciudad || ""}"></div>
              <div class="field"><label for="s-p">Provincia</label><input id="s-p" name="provincia" value="${v.provincia || ""}"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="s-e">Email de contacto</label><input id="s-e" name="email" type="email" value="${v.email || ""}"></div>
              <div class="field"><label for="s-tel">Teléfono o WhatsApp</label><input id="s-tel" name="telefono" type="tel" value="${v.telefono || ""}">
                <span class="hint">Lo ven las parejas en su panel para escribirte.</span></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="s-r">Régimen de IVA</label><select id="s-r" name="regimen_iva"><option value="">Sin decidir</option>
                <option value="general" ${v.regimen_iva === "general" ? "selected" : ""}>General (21 %)</option></select>
                <span class="hint">Confírmalo con tu gestoría.</span></div>
            </div>
            <p class="error" data-err></p>
            <div><button class="btn btn--primary" type="submit">Guardar datos fiscales</button></div>
          </form>
        </section>

        <section class="panel-block">
          <h2>Tarifas</h2>
          <p class="small muted" style="margin-bottom:10px">Precio final con IVA. El escaparate las lee de aquí (si no responde, usa las de studio.json). «RSVP ampliado»: qué tarifas incluyen la lista de invitados con enlaces personales. «Pago en la web»: se puede pagar al momento desde el escaparate (no con precios «desde»). «Rondas»: cambios de diseño incluidos; vacío = los que acordéis (corregir erratas nunca cuenta).</p>
          <form class="form" data-products>
            ${products.map((pr) => html`<div class="grid-3" data-product="${pr.id}" style="align-items:end">
              <div class="field"><label for="n-${pr.id}">Nombre</label><input id="n-${pr.id}" name="name" value="${pr.name}"></div>
              <div class="grid-2"><div class="field"><label for="p-${pr.id}">Precio con IVA (€)</label><input id="p-${pr.id}" name="price" inputmode="decimal" value="${(pr.price_cents / 100).toFixed(2).replace(".", ",")}"></div>
                <div class="field"><label for="r-${pr.id}">Rondas</label><input id="r-${pr.id}" name="rounds" inputmode="numeric" placeholder="acordadas" value="${pr.revision_rounds ?? ""}"></div></div>
              <div class="btn-row" style="padding-bottom:8px">
                <label class="check"><input type="checkbox" name="online" ${pr.online_checkout ? "checked" : ""}> pago en la web</label>
                <label class="check"><input type="checkbox" name="from" ${pr.price_is_from ? "checked" : ""}> «desde»</label>
                <label class="check"><input type="checkbox" name="active" ${pr.active ? "checked" : ""}> activa</label>
                <label class="check" title="Lista de invitados con enlaces personales, acompañantes, niños, alergias y autobús"><input type="checkbox" name="ext" ${pr.features?.rsvp_ampliado ? "checked" : ""}> RSVP ampliado</label>
                <label class="check" title="QR para que los invitados suban sus fotos y vídeos"><input type="checkbox" name="album" ${pr.features?.album_invitados ? "checked" : ""}> fotos de invitados</label></div>
            </div>`)}
            <div><button class="btn btn--primary" type="submit">Guardar tarifas</button></div>
          </form>
        </section>
      </div>

      <div class="stack">
        <section class="panel-block">
          <h2>Cobrar por Bizum o transferencia</h2>
          <p class="small muted" style="margin-bottom:10px">Salen en la página de seguimiento de las parejas que tienen algo pendiente de pagar, con el número de pedido como concepto. Cuando te llegue el dinero, apúntalo en su ficha de cliente › «Apuntar un pago». Vacío = no sale.</p>
          <form class="form" data-manual-pay>
            <div class="field"><label for="m-bizum">Bizum (teléfono)</label><input id="m-bizum" name="bizum" type="tel" inputmode="tel" value="${cm.bizum || ""}" placeholder="600 11 22 33"></div>
            <div class="field"><label for="m-iban">IBAN para transferencias</label><input id="m-iban" name="iban" value="${cm.iban || ""}" autocapitalize="characters" placeholder="ES00 0000 0000 0000 0000 0000"></div>
            <div class="field"><label for="m-tit">Titular de la cuenta</label><input id="m-tit" name="titular" value="${cm.titular || ""}"></div>
            <p class="error" data-manual-err></p>
            <div><button class="btn btn--primary" type="submit">Guardar formas de pago</button></div>
          </form>
        </section>

        <section class="panel-block">
          <h2>Plazos</h2>
          <form class="form" data-plazos>
            <div class="field"><label for="p-e">Días laborables para entregar una web</label><input id="p-e" name="entrega_dias" type="number" min="1" value="${p.entrega_dias ?? 3}"></div>
            <div class="field"><label for="p-w">Meses online después de la boda</label><input id="p-w" name="web_meses_tras_boda" type="number" min="1" value="${p.web_meses_tras_boda ?? 12}"></div>
            <div class="field"><label for="p-i">Meses hasta borrar los datos de invitados</label><input id="p-i" name="invitados_meses_tras_boda" type="number" min="1" value="${p.invitados_meses_tras_boda ?? 6}"></div>
            <div class="field"><label for="p-l">Meses hasta anonimizar los contactos que no contratan</label><input id="p-l" name="leads_perdidos_anonimizar_meses" type="number" min="1" value="${p.leads_perdidos_anonimizar_meses ?? 12}">
              <span class="hint">La política de privacidad publicada dice 12. Si lo cambias, cambia también el texto de privacidad.</span></div>
            <div><button class="btn" type="submit">Guardar plazos</button></div>
          </form>
        </section>

        <section class="panel-block">
          <h2>Avisos de parejas nuevas</h2>
          <p class="small muted" style="margin-bottom:10px">Cada pareja que deja su móvil o reserva te avisa al momento por email (y por Telegram, si lo configuras). Pon aquí los correos que miras en el móvil; se suman al de Vercel (<code>NOTIFY_EMAIL</code>).</p>
          <form class="form" data-alert-emails>
            <div class="field"><label for="av-e">Mandar los avisos también a</label><input id="av-e" name="emails" type="text" inputmode="email" placeholder="tu@gmail.com, otro@gmail.com" value="${(av.emails || []).join(", ")}"></div>
            <div class="btn-row"><button class="btn" type="submit">Guardar</button><button class="btn btn--quiet" type="button" data-test-alert>Mandarme un aviso de prueba</button></div>
          </form>
          <div class="small" data-test-alert-out style="margin-top:10px"></div>
        </section>

        <section class="panel-block">
          <h2>Almacén de las fotos de los invitados</h2>
          <p class="small muted" style="margin-bottom:10px">Comprueba que Cloudflare R2 está bien conectado: sube, une, baja y borra unos archivos de prueba. Púlsalo al conectarlo y la semana antes de una boda. Guía: docs/ALBUM.md.</p>
          <div><button class="btn" type="button" data-store>Comprobar el almacén</button></div>
          <ul class="small" data-store-out role="status" style="list-style:none;margin:10px 0 0;padding:0;display:grid;gap:6px"></ul>
        </section>

        <section class="panel-block">
          <h2>Reseñas</h2>
          <p class="small muted" style="margin-bottom:10px">Para el email del día después de la boda (Automatizaciones). Si no pones ninguno, ese email no se manda.</p>
          <form class="form" data-reviews>
            <div class="field"><label for="r-g">Enlace para dejar una reseña en Google</label><input id="r-g" name="google" type="url" placeholder="https://g.page/r/…/review" value="${rv.google || ""}"></div>
            <div class="field"><label for="r-b">Enlace a tu ficha de Bodas.net</label><input id="r-b" name="bodas_net" type="url" placeholder="https://www.bodas.net/…" value="${rv.bodas_net || ""}"></div>
            <div><button class="btn" type="submit">Guardar enlaces</button></div>
          </form>
        </section>

        <section class="panel-block">
          <h2>Equipo</h2>
          <div class="rows">${team.map((m) => html`<div class="row"><span class="row__title">${m.name || m.email}</span>
            <span class="row__side">${statusChip(m.active ? m.role : "cancelada")}</span>
            <span class="row__sub">${m.email}${m.user_id ? "" : " · aún no ha entrado"}</span></div>`)}</div>
          ${staff.role === "owner" ? html`<form class="form" data-team style="margin-top:12px">
            <div class="grid-2"><input name="email" type="email" placeholder="Email" aria-label="Email"><input name="name" placeholder="Nombre" aria-label="Nombre"></div>
            <div class="btn-row"><select name="role" style="width:auto" aria-label="Rol"><option value="editor">Editor (sin ajustes ni facturas)</option><option value="admin">Administrador</option></select>
              <button class="btn" type="submit">Añadir al equipo</button></div>
            <p class="hint">Después, crea su usuario en Supabase (Authentication › Users › Add user) con el mismo email. Ver docs/SUPABASE.md.</p>
          </form>` : ""}
        </section>
      </div>
    </div>`);

  $("[data-store]", el).addEventListener("click", async (e) => {
    const b = e.currentTarget, list = $("[data-store-out]", el);
    b.disabled = true; list.textContent = "Comprobando…";
    const paint = (steps) => render(list, html`${steps.map((s) => html`<li data-how="${s.how}"><b>${{ bien: "Bien", aviso: "Ojo", mal: "Mal" }[s.how]}</b> · ${s.what}${s.how === "bien" ? "" : html`. ${s.fix}`}</li>`)}`);
    try {
      const { checkStore } = await import("../almacen.js");
      const steps = await checkStore(paint);
      paint([...steps, { how: steps.some((s) => s.how === "mal") ? "mal" : "bien", what: steps.some((s) => s.how === "mal") ? "Todavía no se puede usar" : "Todo listo: se pueden subir fotos y vídeos", fix: "Arregla lo de arriba y vuelve a comprobar." }]);
    } catch (ex) { fail(ex); }
    b.disabled = false;
  });

  const saveSetting = (key, value) => db.update("settings", { key: `eq.${key}` }, { value, updated_by: staff.id });

  $("[data-seller]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, String(x).trim() || null]));
    if (d.nif) d.nif = d.nif.toUpperCase().replace(/[\s-]/g, "");
    if (d.nif && !validNif(d.nif)) { $("[data-err]", el).textContent = "El NIF no parece correcto (revisa la letra)."; return; }
    try { await saveSetting("vendedor", { ...v, ...d, pais: "ES" }); toast("Datos fiscales guardados."); ajustes(ctx); } catch (ex) { fail(ex); }
  });
  $("[data-manual-pay]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, String(x).trim()]));
    d.iban = d.iban.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.{4})(?=.)/g, "$1 ");
    const err = $("[data-manual-err]", el);
    if (d.iban && !/^[A-Z]{2}\d{2}( ?[A-Z0-9]{1,4}){3,8}$/.test(d.iban)) { err.textContent = "El IBAN no parece correcto."; return; }
    if (d.bizum && d.bizum.replace(/\D/g, "").length < 9) { err.textContent = "El teléfono de Bizum no parece correcto."; return; }
    err.textContent = "";
    try {
      const rows = await saveSetting("cobro_manual", d);
      if (Array.isArray(rows) && !rows.length) { err.textContent = "Falta pegar en Supabase el SQL de «cambios antes de pagar» (supabase/migrations/20261201000100_cambios_antes_de_pagar.sql)."; return; }
      toast("Formas de pago guardadas.");
    } catch (ex) { fail(ex); }
  });
  $("[data-reviews]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, String(x).trim()]));
    if (Object.values(d).some((x) => x && !/^https:\/\//.test(x))) return toast("Los enlaces tienen que empezar por https://", { error: true });
    try { await saveSetting("resenas", d); toast("Enlaces guardados."); } catch (ex) { fail(ex); }
  });
  $("[data-plazos]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, Number(x)]));
    try { await saveSetting("plazos", { ...p, ...d }); toast("Plazos guardados. Se aplican a las bodas nuevas o cuando cambie su fecha."); } catch (ex) { fail(ex); }
  });
  $("[data-products]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      for (const row of $$("[data-product]", el)) {
        const price = row.querySelector("[name=price]").value.trim();
        const cents = Math.round(Number(price.replace(",", ".")) * 100);
        if (!price || !Number.isFinite(cents) || cents < 0) throw new Error("Algún precio no es un número válido.");
        const roundsText = row.querySelector("[name=rounds]").value.trim();
        const rounds = roundsText === "" ? null : Number(roundsText);
        if (rounds !== null && !(Number.isInteger(rounds) && rounds >= 0 && rounds <= 20)) throw new Error("Las rondas son un número de 0 a 20 (o vacío).");
        const from = row.querySelector("[name=from]").checked;
        const online = row.querySelector("[name=online]").checked;
        if (from && online) throw new Error(`«${row.querySelector("[name=name]").value}»: una tarifa «desde» no se puede pagar en la web (no hay precio cerrado).`);
        await db.update("products", { id: `eq.${row.dataset.product}` }, {
          name: row.querySelector("[name=name]").value.trim(), price_cents: cents,
          price_is_from: from, active: row.querySelector("[name=active]").checked, revision_rounds: rounds, online_checkout: online,
          features: { ...(products.find((x) => x.id === row.dataset.product)?.features || {}), rsvp_ampliado: row.querySelector("[name=ext]").checked, album_invitados: row.querySelector("[name=album]").checked },
        });
      }
      toast("Tarifas guardadas. El escaparate las mostrará en unos minutos.");
      ajustes(ctx);
    } catch (ex) { fail(ex); }
  });
  $("[data-alert-emails]", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = String(new FormData(e.target).get("emails") || "");
    const emails = [...new Set(raw.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
    const bad = emails.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (bad.length) return toast(`No parece un email: ${bad.join(", ")}`, { error: true });
    try {
      const rows = await saveSetting("avisos", { ...av, emails });
      if (Array.isArray(rows) && !rows.length) await db.insert("settings", { key: "avisos", value: { emails }, updated_by: staff.id });
      toast("Guardado. Los próximos avisos irán también a esos correos.");
      ajustes(ctx);
    } catch (ex) { fail(ex); }
  });
  $("[data-test-alert]", el).addEventListener("click", async (e) => {
    const out = $("[data-test-alert-out]", el);
    e.target.disabled = true;
    out.textContent = "Enviando…";
    try {
      const r = await api("/api/cron?tarea=probar-aviso", {});
      const email = { enviado: `Email enviado a ${r.destinos.join(", ")}. Míralo en el móvil (y en Spam la primera vez).`,
        simulado: "Email sin configurar en Vercel (RESEND_API_KEY / EMAIL_FROM): no ha salido.",
        sin_configurar: "Falta NOTIFY_EMAIL en Vercel: no hay a quién mandar el email.",
        fallido: "El email ha fallado. Mira el registro de Resend." }[r.email] || `Email: ${r.email}`;
      const tc = r.telegramChat || {};
      const tg = r.telegram ? "Telegram enviado: te tiene que haber sonado el móvil."
        : tc.estado === "sin_bot" ? "Telegram sin configurar (opcional): crea un bot con @BotFather y pon TELEGRAM_BOT_TOKEN en Vercel."
        : tc.estado === "bot_no_valido" ? "TELEGRAM_BOT_TOKEN no es válido: cópialo otra vez de @BotFather."
        : tc.estado === "escribe_al_bot" ? "Bot listo. Ahora abre tu bot en Telegram, pulsa Iniciar y vuelve a probar."
        : tc.estado === "chat_encontrado" ? `Pon en Vercel TELEGRAM_CHAT_ID = ${tc.chats.map((c) => `${c.id}${c.nombre ? ` (${c.nombre})` : ""}`).join(" o ")}, vuelve a desplegar y prueba otra vez.`
        : "Telegram no ha salido: revisa TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID.";
      render(out, html`<p>${email}</p><p>${tg}</p>`);
    } catch (ex) {
      out.textContent = ex.status === 429 ? "Espera un par de minutos antes de otra prueba." : `No se ha podido probar: ${ex.message}`;
    } finally { e.target.disabled = false; }
  });
  $("[data-team]", el)?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    if (!/^\S+@\S+\.\S+$/.test(d.email)) return toast("Escribe un email válido.", { error: true });
    try { await db.insert("staff", { email: d.email.trim().toLowerCase(), name: d.name.trim(), role: d.role }); toast("Añadido. Ahora crea su usuario en Supabase."); ajustes(ctx); }
    catch (ex) { fail(ex); }
  });
  void fmtMoney;
}
