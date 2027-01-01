// Registro: lo que hace cada visita en el escaparate, por mes y por día, con su informe en Markdown
// para pegárselo a Claude. Los datos los guarda /api/registro (studio/app/registro.js).
// Mes: #/registro?mes=2026-11 · Día: #/registro?dia=2026-11-30. Guía: docs/REGISTRO.md
import { db } from "../supa.js";
import { html, raw, render, $, todayMadrid, toast, fail, fmtDateTime, timeAgo, statusChip } from "../ui.js";
import {
  STEPS, stepLabel, sourceLabel, DEVICE_LABELS, pct, secs, monthName, dayName,
  monthMarkdown, dayMarkdown, describeEvent, segMarkdown, segZones, segZoneLabel,
} from "/lib/registro.js";

const ym = (d) => d.slice(0, 7);
const lastDay = (m) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); };
const shiftMonth = (m, by) => { const [y, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mm - 1 + by, 1)); return d.toISOString().slice(0, 7); };
const shiftDay = (d, by) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + by); return x.toISOString().slice(0, 10); };
const num = (v) => Number(v) || 0;
const hhmm = (iso) => new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

export default async function registro(ctx) {
  const { el, query, staff, setTitle, go } = ctx;
  if (!["owner", "admin"].includes(staff.role)) {
    return render(el, html`<div class="empty"><strong>El registro solo lo ven los administradores.</strong></div>`);
  }
  const today = todayMadrid();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(query.get("dia") || "") ? query.get("dia") : null;
  const month = day ? ym(day) : /^\d{4}-\d{2}$/.test(query.get("mes") || "") ? query.get("mes") : ym(today);
  const previews = query.get("previas") === "1";
  const keep = previews ? "&previas=1" : "";
  setTitle(day ? `Registro · ${dayName(day)}` : `Registro · ${monthName(month)}`);
  render(el, html`<p class="muted">Cargando el registro…</p>`);

  let summary, visits = [], seg = null;
  try {
    [summary, visits, seg] = await Promise.all([
      db.rpc("registro_resumen", { p_desde: day || `${month}-01`, p_hasta: day || lastDay(month), p_previews: previews }),
      day ? db.rpc("registro_dia", { p_dia: day, p_previews: previews }) : Promise.resolve([]),
      // Su página de seguimiento (si aún no está su migración, no sale).
      db.rpc("registro_seguimiento", { p_desde: day || `${month}-01`, p_hasta: day || lastDay(month), p_previews: previews }).catch(() => null),
    ]);
  } catch (e) {
    const missing = /registro_resumen|registro_dia|schema cache|does not exist/i.test(e.message);
    return render(el, html`<div class="problems"><strong>${missing ? "Falta preparar la base de datos para el registro." : "No se ha podido cargar el registro."}</strong>
      <p>${missing ? "Pega supabase/migrations/20261130000100_registro_visitas.sql en Supabase › SQL Editor y pulsa Run (ver docs/REGISTRO.md)." : e.message}</p></div>`);
  }
  // Las visitas a su página de seguimiento van en su propio apartado, no con las del escaparate.
  const segVisits = (visits || []).filter((v) => v.area === "seguimiento");
  visits = (visits || []).filter((v) => v.area !== "seguimiento");
  const md = () => [day ? dayMarkdown({ day, summary, visits }) : monthMarkdown({ month, summary }), segMarkdown({ seg, visits: segVisits })].filter(Boolean).join("\n\n");
  const fileName = day ? `registro-weddingwebs-${day}.md` : `registro-weddingwebs-${month}.md`;

  const t = summary.totals || {};
  const anon = num(summary.anon?.rechazada) + num(summary.anon?.sin_contestar);
  const all = num(t.visits) + anon;

  render(el, html`
    <div class="page-head">
      <div>
        <h1>Registro</h1>
        <p>${day ? html`<a href="#/registro?mes=${month}${keep}">${monthName(month)}</a> › ${dayName(day)}` : "Qué hace cada visita en la web: de dónde llega, qué pulsa y dónde se queda."}</p>
      </div>
      <div class="page-actions">
        <div class="seg" role="group" aria-label="Cambiar de ${day ? "día" : "mes"}">
          <a href="#/registro?${day ? `dia=${shiftDay(day, -1)}` : `mes=${shiftMonth(month, -1)}`}${keep}" aria-label="Anterior">‹</a>
          <a href="#/registro?${day ? `dia=${today}` : `mes=${ym(today)}`}${keep}" aria-current="${(day ? day === today : month === ym(today)) ? "true" : "false"}">${day ? "Hoy" : "Este mes"}</a>
          <a href="#/registro?${day ? `dia=${shiftDay(day, 1)}` : `mes=${shiftMonth(month, 1)}`}${keep}" aria-label="Siguiente">›</a>
        </div>
        <button class="btn" type="button" data-copy>Copiar para Claude</button>
        <button class="btn btn--primary" type="button" data-download>Descargar ${day ? "el día" : "el mes"} (.md)</button>
      </div>
    </div>

    <div class="kpis">
      ${kpi("Visitas", all, `${num(t.visits)} con detalle · ${anon} sin detalle`)}
      ${kpi("Aceptan la analítica", pct(t.visits, all), "el resto solo cuenta como número")}
      ${kpi("Abren «Probar»", funnelAt(summary, 2), pct(funnelAt(summary, 2), t.visits) + " de las visitas con detalle")}
      ${kpi("Leads (móvil)", num(t.leads), pct(t.leads, t.visits) + " de conversión")}
      ${kpi("Reservas", num(t.reservas), "")}
      ${kpi("Tiempo activo", secs(t.avg_active), `mediana ${secs(t.median_active)}`)}
      ${kpi("Se van sin hacer nada", pct(t.bounces, t.visits), `${num(t.bounces)} visitas`)}
      ${kpi("Con errores", num(t.with_errors), "visitas con algún fallo")}
    </div>

    ${day ? hourChart(summary) : dayChart(summary, month, keep)}

    <section class="panel-block reg-block">
      <h2 class="block-title">Embudo de «Probar» <span class="muted small">visitas con detalle${anon ? ` · gris: sin detalle (${anon})` : ""}</span></h2>
      ${funnel(summary)}
    </section>

    <div class="reg-grid">
      ${block("De dónde vienen", tbl(["Origen", "Visitas", "Probar", "Leads", "Reservas", "Conv.", "Tiempo"],
        (summary.by_source || []).map((r) => [sourceLabel(r.source), r.visits, r.probar, r.leads, r.reservas, pct(r.leads, r.visits), secs(r.avg_active)]), [1, 2, 3, 4, 5, 6]))}
      ${block("Por anuncio", tbl(["Campaña", "Anuncio", "Visitas", "Probar", "Leads", "Reservas"],
        (summary.by_ad || []).map((r) => [r.campaign || "—", r.content || "—", r.visits, r.probar, r.leads, r.reservas]), [2, 3, 4, 5]),
        "Sale con utm_campaign / utm_content en el enlace del anuncio.")}
      ${block("Dónde se quedan", tbl(["Último paso", "Visitas", "Lo último que hicieron"],
        (summary.exits || []).map((r) => [`${r.step}. ${stepLabel(r.step)}`, r.visits, r.last_event]), [1]),
        "Visitas que empezaron «Probar» y no reservaron.")}
      ${block("Dispositivos", tbl(["Dispositivo", "Navegador", "Visitas", "Probar", "Leads", "Errores"],
        (summary.by_device || []).map((r) => [DEVICE_LABELS[r.device] || r.device || "—", r.browser || "—", r.visits, r.probar, r.leads, r.errors]), [2, 3, 4, 5]))}
      ${block("Lo que más pulsan", tbl(["Elemento", "Dónde", "Clics", "Visitas"],
        (summary.top_clicks || []).slice(0, 15).map((r) => [r.label, r.zone, r.clicks, r.visits]), [2, 3]))}
      ${block("Clics sin efecto o con rabia", tbl(["Elemento", "Dónde", "Tipo", "Veces"],
        (summary.bad_clicks || []).map((r) => [r.label, r.zone, r.kind === "rabia" ? "Rabia" : "Sin efecto", r.clicks]), [3]),
        "Sin efecto: pulsan algo que no es botón. Rabia: 3+ clics seguidos en el mismo sitio.")}
      ${block("Errores de la web", tbl(["Error", "Veces", "Visitas", "Navegadores"],
        (summary.errors || []).map((r) => [r.name, r.times, r.visits, r.browsers]), [1, 2]))}
      ${block("Secciones que ven", tbl(["Sección", "Visitas", "%"],
        (summary.sections || []).map((r) => [r.name, r.visits, pct(r.visits, t.visits)]), [1, 2]))}
    </div>

    ${day ? dayDetail(visits) : html`<section class="panel-block reg-block">
      <h2 class="block-title">Día a día <span class="muted small">pulsa un día para ver cada visita</span></h2>
      ${tbl(["Día", "Visitas", "Sin detalle", "Anuncios", "Probar", "Nombres", "Estilo", "Ven móvil", "Leads", "Me la quedo", "Reservas", "Errores"],
        [...(summary.by_day || [])].filter((d) => num(d.visits) || num(d.anon)).reverse().map((d) => [raw(`<a href="#/registro?dia=${d.day}${keep}">${dayName(d.day)}</a>`), d.visits, d.anon, d.ads, d.probar, d.nombres, d.estilo, d.movil_visto, d.leads, d.me_la_quedo, d.reservas, d.errors]),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])}
    </section>`}

    ${seg ? segSection(seg, segVisits, day) : ""}

    <p class="small muted" style="margin-top:18px">
      <label class="check" style="display:inline-flex"><input type="checkbox" data-previews ${previews ? "checked" : ""}><span>Incluir las vistas previas de Vercel (pruebas)</span></label>
      · Las visitas desde este navegador no cuentan (has entrado al panel). Se guarda 400 días.
    </p>`);

  $("[data-download]", el).addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md()], { type: "text/markdown;charset=utf-8" }));
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $("[data-copy]", el).addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(md()); toast("Copiado. Pégalo en el chat con Claude y pregúntale qué ha pasado."); }
    catch (e) { fail(e); }
  });
  $("[data-previews]", el).addEventListener("change", (e) => {
    go(`/registro?${day ? `dia=${day}` : `mes=${month}`}${e.target.checked ? "&previas=1" : ""}`);
  });
}

// ── Gráficos: visitas por día (mes) y por hora (día) ──────
// Barras apiladas: con detalle (color) + sin detalle (gris). Pasar el ratón o tocar enseña el número.
function bars(items, { legend = true, linked = false } = {}) {
  const max = Math.max(1, ...items.map((i) => i.a + i.b));
  const nice = niceMax(max);
  const anyB = items.some((i) => i.b);
  return html`
    ${legend ? html`<div class="reg-legend"><span><i class="reg-sw"></i>Con detalle</span>${anyB ? html`<span><i class="reg-sw is-anon"></i>Sin detalle (no aceptan cookies)</span>` : ""}<span><i class="reg-sw is-lead"></i>Leads</span></div>` : ""}
    <div class="reg-chart" style="--n:${items.length}">
      <div class="reg-chart__axis" aria-hidden="true"><span>${nice}</span><span>${Math.round(nice / 2)}</span><span>0</span></div>
      <div class="reg-chart__plot" role="list">
        ${items.map((i) => {
          const tip = `${i.title}: ${i.a + i.b} visitas (${i.a} con detalle, ${i.b} sin detalle) · ${i.leads} leads`;
          const inner = html`<span class="reg-bar__stack" style="height:${((i.a + i.b) / nice) * 100}%">
              ${i.b ? html`<span class="reg-bar__b" style="flex:${i.b}"></span>` : ""}${i.a ? html`<span class="reg-bar__a" style="flex:${i.a}"></span>` : ""}
              <span class="reg-tip" role="tooltip">${tip}</span>
            </span>${i.leads ? html`<span class="reg-bar__lead" style="bottom:${((i.a + i.b) / nice) * 100}%">${i.leads}</span>` : ""}
            <span class="reg-bar__tick${i.minor ? " is-minor" : ""}">${i.tick}</span>`;
          return linked && i.href
            ? html`<a class="reg-bar" role="listitem" href="${i.href}" aria-label="${tip}">${inner}</a>`
            : html`<span class="reg-bar" role="listitem" tabindex="0" aria-label="${tip}">${inner}</span>`;
        })}
      </div>
    </div>`;
}
const niceMax = (m) => { const p = 10 ** Math.floor(Math.log10(m)); return [2, 4, 6, 8, 10].map((k) => k * p).find((v) => v >= m) || m; };

function dayChart(s, month, keep) {
  const items = (s.by_day || []).map((d) => ({
    a: num(d.visits), b: num(d.anon), leads: num(d.leads),
    tick: String(Number(d.day.slice(8, 10))), minor: ![1, 5, 10, 15, 20, 25, 30].includes(Number(d.day.slice(8, 10))), title: dayName(d.day),
    href: `#/registro?dia=${d.day}${keep}`,
  }));
  return html`<section class="panel-block reg-block">
    <h2 class="block-title">Visitas por día <span class="muted small">pulsa un día para ver sus horas y cada visita</span></h2>
    ${items.length ? bars(items, { linked: true }) : html`<p class="muted small">Nada todavía.</p>`}
  </section>`;
}

function hourChart(s) {
  const by = Object.fromEntries((s.by_hour || []).map((h) => [Number(h.hour), h]));
  const items = Array.from({ length: 24 }, (_, h) => ({
    a: num(by[h]?.visits), b: 0, leads: num(by[h]?.leads),
    tick: h % 3 === 0 ? `${h}h` : "", title: `De ${h}:00 a ${h}:59`,
  }));
  const anon = num(s.anon?.rechazada) + num(s.anon?.sin_contestar);
  return html`<section class="panel-block reg-block">
    <h2 class="block-title">Visitas por hora <span class="muted small">hora de Madrid · solo visitas con detalle${anon ? ` (las ${anon} sin detalle no guardan la hora)` : ""}</span></h2>
    ${bars(items)}
  </section>`;
}

function funnelAt(s, step) { return num((s.funnel || []).find((f) => Number(f.step) === step)?.visits); }

const kpi = (label, value, sub) => html`<div class="panel-block kpi"><span class="kpi__label">${label}</span><strong class="kpi__value">${value}</strong>${sub ? html`<span class="kpi__sub">${sub}</span>` : ""}</div>`;
const block = (title, body, note = "") => html`<section class="panel-block reg-block"><h2 class="block-title">${title}</h2>${note ? html`<p class="small muted" style="margin:-4px 0 10px">${note}</p>` : ""}${body}</section>`;

function tbl(head, rows, numeric = []) {
  if (!rows.length) return html`<p class="muted small">Nada todavía.</p>`;
  return html`<div class="table-wrap"><table class="table">
    <thead><tr>${head.map((h, i) => html`<th class="${numeric.includes(i) ? "num" : ""}">${h}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr>${r.map((c, i) => html`<td class="${numeric.includes(i) ? "num" : ""}">${c ?? "—"}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

function funnel(s) {
  const by = Object.fromEntries((s.funnel || []).map((f) => [Number(f.step), num(f.visits)]));
  const anon = Object.fromEntries((s.anon_funnel || []).map((f) => [Number(f.step), num(f.visits)]));
  const top = Math.max(by[1] || 0, 1), topAnon = Math.max(anon[1] || 0, 1);
  return html`<ol class="reg-funnel">${STEPS.map((st, i) => {
    const v = by[st.n] || 0, prev = i ? by[STEPS[i - 1].n] || 0 : v;
    const lost = i ? prev - v : 0;
    return html`<li>
      <span class="reg-funnel__label">${st.n}. ${st.label}</span>
      <span class="reg-funnel__bar"><i style="width:${(v / top) * 100}%"></i>${anon[1] ? html`<i class="is-anon" style="width:${((anon[st.n] || 0) / topAnon) * 100}%"></i>` : ""}</span>
      <span class="reg-funnel__n"><b>${v}</b> ${i ? html`<span class="muted small">${pct(v, prev)} del anterior${lost > 0 ? ` · se pierden ${lost}` : ""}</span>` : ""}</span>
    </li>`;
  })}</ol>`;
}

// ── Su página de seguimiento ──────────────────────────────
// Quién la abre y cuándo (todas las parejas) y, de las visitas con la analítica aceptada (sin saber
// de quién son), qué partes ven, qué pulsan y qué no tocan.
function segSection(g, visits, day) {
  const t = g.totals || {};
  const never = (g.never || []).filter((x) => x.known);
  const zones = segZones(g);
  const seenMax = Math.max(1, num(t.visits));
  return html`<h2 class="reg-part" id="su-pagina">Su página de seguimiento <span class="muted small">las parejas con pedido, en /seguimiento/CÓDIGO</span></h2>
    <div class="kpis">
      ${kpi("Parejas que la abren", num(g.opens?.orders), `${num(g.opens?.times)} veces en total`)}
      ${kpi("Sin abrir todavía", never.length, "pedidos de los últimos 60 días")}
      ${kpi("Visitas con detalle", num(t.visits), "aceptan la analítica en su página")}
      ${kpi("Tiempo dentro", secs(t.avg_active), `mediana ${secs(t.median_active)}`)}
    </div>
    <div class="reg-grid">
      ${block("Quién la abre", tbl(["Pareja", "Tarifa", "Estado", "Veces", "Última vez", "Dispositivo"],
        (g.couples || []).map((c) => [raw(`<a href="#/clientes/${encodeURIComponent(c.client_id || "")}">${esc(c.names || c.number)}</a>`), c.tier || "—", statusChip(c.status),
          `${num(c.opens)}${num(c.opens_total) > num(c.opens) ? ` (${c.opens_total} en total)` : ""}`, c.last_at ? `${fmtDateTime(c.last_at)}` : "—", (c.devices || "").replace("movil", "móvil") || "—"]), [3]),
        "Una vez cada 30 min como mucho. Tus visitas desde el panel no cuentan.")}
      ${block("Aún no la han abierto", tbl(["Pareja", "Pedido", "Creado"],
        never.map((x) => [raw(`<a href="#/clientes/${encodeURIComponent(x.client_id || "")}">${esc(x.names || x.number)}</a>`), x.number, timeAgo(x.created_at)])),
        "Si pasa un día, mándales su enlace otra vez desde su ficha.")}
    </div>
    <section class="panel-block reg-block">
      <h2 class="block-title">Qué partes ven y cuáles tocan <span class="muted small">visitas con detalle${num(t.visits) ? ` (${num(t.visits)})` : ""} · en gris, lo que nadie toca</span></h2>
      ${num(t.visits) ? html`<ol class="reg-funnel reg-zones">${zones.map((z) => html`<li class="${z.clicked ? "" : "is-quiet"}">
        <span class="reg-funnel__label">${z.label}</span>
        <span class="reg-funnel__bar"><i style="width:${(z.seen / seenMax) * 100}%"></i><i class="is-click" style="width:${(z.clicked / seenMax) * 100}%"></i></span>
        <span class="reg-funnel__n"><b>${z.seen}</b> <span class="muted small">la ven · ${z.clicked} pulsan algo</span></span></li>`)}</ol>`
        : html`<p class="muted small">Nada todavía: sale cuando una pareja acepta la analítica en su página.</p>`}
    </section>
    <div class="reg-grid">
      ${block("Lo que más pulsan", tbl(["Elemento", "Parte", "Clics", "Visitas"],
        (g.top_clicks || []).slice(0, 15).map((r) => [r.label, segZoneLabel(r.zone) || "—", r.clicks, r.visits]), [2, 3]))}
      ${block("Clics sin efecto o con rabia", tbl(["Elemento", "Parte", "Tipo", "Veces"],
        (g.bad_clicks || []).map((r) => [r.label, segZoneLabel(r.zone) || "—", r.kind === "rabia" ? "Rabia" : "Sin efecto", r.clicks]), [3]),
        "Pulsan algo que no hace nada, o varias veces seguidas en el mismo sitio.")}
      ${block("Lo que hacen", tbl(["Qué", "Veces", "Visitas"], (g.events || []).map((r) => [SEG_EVENTS[r.name] || r.name, r.times, r.visits]), [1, 2]))}
      ${block("Errores en su página", tbl(["Error", "Veces", "Visitas", "Navegadores"], (g.errors || []).map((r) => [r.name, r.times, r.visits, r.browsers]), [1, 2]))}
    </div>
    ${day && visits.length ? dayDetail(visits, "Cada visita a su página") : ""}`;
}
const SEG_EVENTS = {
  seg_estado: "Entran (y en qué punto están)", seg_ver: "Cambian lo que ven (versión, la que probaron, otro estilo)",
  seg_cambio_enviado: "Mandan un cambio", seg_ir_a: "Pulsan en «Os falta» (fotos, programa o fecha)", seg_ejemplo: "Marcan o quitan «enseñarla como ejemplo»", seg_me_la_quedo: "Dicen «Me la quedo»", seg_tarifa: "Cambian de tarifa",
  seg_dicen_pagado: "Avisan de que han pagado",
  seg_confirmada_gratis: "Confirman su web incluida (0 €)",
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function dayDetail(visits, title = "Cada visita") {
  const clicks = visits.flatMap((v) => (v.events || []).filter((e) => e.kind === "clic" && e.data?.x != null).map((e) => ({ ...e.data, device: v.device })));
  const map = (dev, label) => {
    const list = clicks.filter((c) => (dev === "movil" ? c.device !== "ordenador" : c.device === "ordenador"));
    return html`<figure class="reg-map reg-map--${dev}"><div class="reg-map__screen">
      ${list.map((c) => html`<i class="${c.muerto ? "is-dead" : c.rabia ? "is-rage" : ""}" style="left:${c.x}%;top:${c.y}%"></i>`)}</div>
      <figcaption>${label} · ${list.length} clics</figcaption></figure>`;
  };
  return html`
    <section class="panel-block reg-block">
      <h2 class="block-title">Dónde pulsan <span class="muted small">posición en la pantalla · rojo: sin efecto · naranja: rabia</span></h2>
      <div class="reg-maps">${map("movil", "Móvil")}${map("ordenador", "Ordenador")}</div>
    </section>
    <section class="panel-block reg-block">
      <h2 class="block-title">${title} (${visits.length})</h2>
      ${visits.length ? html`<div class="reg-visits">${visits.map((v) => {
        const t0 = Date.parse(v.started_at);
        const off = (at) => { const s = Math.max(0, Math.round((Date.parse(at) - t0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
        return html`<details class="reg-visit">
          <summary>
            <span class="reg-visit__time">${hhmm(v.started_at)}</span>
            <span class="reg-visit__who">${sourceLabel(v.source)}${v.utm_content ? html` · <i>${v.utm_content}</i>` : ""}</span>
            <span class="reg-visit__dev">${DEVICE_LABELS[v.device] || v.device || ""} · ${v.browser || ""}${v.country ? ` · ${v.country}` : ""}</span>
            <span class="reg-visit__step">${v.reserva ? html`<span class="tag tag--accent">Reserva</span>` : v.lead ? html`<span class="tag tag--accent">Lead</span>` : html`<span class="tag">${stepLabel(v.max_step)}</span>`}${v.errors ? html` <span class="tag reg-err">${v.errors} error${v.errors > 1 ? "es" : ""}</span>` : ""}</span>
            <span class="reg-visit__dur muted small">${secs(v.active_seconds)} · ${v.clicks} clics${v.visit_number > 1 ? ` · vuelve (${v.visit_number}.ª)` : ""}</span>
          </summary>
          <p class="small muted">Entra por ${v.landing_page || "/"}${v.referrer_host ? ` desde ${v.referrer_host}` : ""}${v.utm_campaign ? ` · campaña ${v.utm_campaign}` : ""} · pantalla ${v.viewport || v.screen || "—"}</p>
          <ol class="reg-steps">${(v.events || []).map((e) => html`<li class="reg-ev reg-ev--${e.kind}"><span class="reg-ev__t">+${off(e.at)}</span><span>${describeEvent(e)}</span></li>`)}
            ${v.events_truncated ? html`<li class="muted small">… ${v.events_truncated} acciones más</li>` : ""}</ol>
        </details>`;
      })}</div>` : html`<p class="empty"><strong>Ninguna visita con detalle este día.</strong>Solo salen las visitas que aceptan la analítica en el aviso de cookies.</p>`}
    </section>`;
}
