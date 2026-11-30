// Registro propio de visitas: origen, dispositivo, pasos del embudo e informes en Markdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceOf, deviceOf, stepOf, isBot, STEPS, monthMarkdown, dayMarkdown, describeEvent, pct } from "../../lib/registro.js";

test("de dónde llega la visita", () => {
  assert.equal(sourceOf({ utm_source: "ig", utm_medium: "paid", utm_content: "02 recien prometidos" }), "meta_ads");
  assert.equal(sourceOf({ utm_source: "facebook", utm_campaign: "WW Probar" }), "meta_ads");
  assert.equal(sourceOf({ fbclid: true }), "meta_ads");
  assert.equal(sourceOf({ fbclid: true, referrer: "https://l.instagram.com/" }), "instagram");
  assert.equal(sourceOf({ referrer: "https://www.instagram.com/" }), "instagram");
  assert.equal(sourceOf({ gclid: true, referrer: "https://www.google.com/" }), "google_ads");
  assert.equal(sourceOf({ referrer: "https://www.google.es/" }), "google");
  assert.equal(sourceOf({ utm_source: "web-boda", utm_campaign: "lucia-y-martin" }), "web_boda");
  assert.equal(sourceOf({ shared: true }), "compartida");
  assert.equal(sourceOf({ referrer: "https://www.tiktok.com/" }), "tiktok");
  assert.equal(sourceOf({ referrer: "https://bodas.net/x" }), "otra_web");
  assert.equal(sourceOf({}), "directo");
});

test("dispositivo y navegador, también el de las apps donde se abren los anuncios", () => {
  const ig = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0";
  assert.deepEqual(deviceOf(ig), { device: "movil", os: "iOS", browser: "Instagram (app)" });
  const fb = "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36 [FBAN/EMA;FBAV/400.0]";
  assert.deepEqual(deviceOf(fb), { device: "movil", os: "Android", browser: "Facebook (app)" });
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
  assert.deepEqual(deviceOf(mac), { device: "ordenador", os: "Mac", browser: "Safari" });
  assert.equal(deviceOf("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)").device, "tableta");
  assert.ok(isBot("facebookexternalhit/1.1"));
  assert.ok(isBot("Mozilla/5.0 HeadlessChrome/120"));
  assert.ok(!isBot(ig));
});

test("los pasos del embudo son los mismos en el navegador y en la base de datos", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261130000100_registro_visitas.sql", import.meta.url), "utf8");
  const fn = sql.slice(sql.indexOf("create or replace function app.registro_step"), sql.indexOf("else 1 end"));
  const fromSql = {};
  for (const m of fn.matchAll(/when p_name (?:in \(([^)]*)\)|= '([^']+)') then (\d)/g)) {
    const names = (m[1] || `'${m[2]}'`).match(/'([^']+)'/g).map((x) => x.slice(1, -1));
    for (const n of names) fromSql[n] = Number(m[3]);
  }
  assert.ok(Object.keys(fromSql).length >= 15);
  for (const [name, step] of Object.entries(fromSql)) assert.equal(stepOf(name), step, name);
  assert.equal(stepOf("faq_abierta"), 0);
  assert.equal(STEPS.length, 8);
});

const summary = {
  totals: { visits: 40, visitors: 38, returning: 2, bounces: 10, avg_active: 75, median_active: 40, pages_per_visit: 1.2, leads: 4, reservas: 1, with_errors: 2 },
  anon: { rechazada: 30, sin_contestar: 10 },
  funnel: [[1, 40], [2, 20], [3, 15], [4, 12], [5, 12], [6, 4], [7, 2], [8, 1]].map(([step, visits]) => ({ step, visits })),
  anon_funnel: [[1, 40], [2, 10]].map(([step, visits]) => ({ step, visits })),
  by_source: [{ source: "meta_ads", visits: 30, probar: 15, leads: 3, reservas: 1, avg_active: 80 }],
  by_ad: [{ campaign: "WW · Probar", content: "02 | v2", visits: 30, probar: 15, leads: 3, reservas: 1 }],
  by_device: [{ device: "movil", browser: "Instagram (app)", visits: 30, probar: 15, leads: 3, errors: 2 }],
  exits: [{ step: 5, visits: 8, last_event: "movil_pedido" }],
  sections: [{ name: "estilos", visits: 25 }],
  top_clicks: [{ label: "Probar con vuestra boda", zone: "pagina · quick", clicks: 22, visits: 20 }],
  bad_clicks: [{ label: "img", zone: "pagina · estilos", kind: "muerto", clicks: 6, visits: 5 }],
  events: [{ name: "probar_abierto", times: 20, visits: 20 }],
  errors: [{ name: "TypeError: x is undefined", times: 2, visits: 2, browsers: "Instagram (app)" }],
  by_hour: [{ hour: 21, visits: 12, leads: 2 }],
  by_day: [{ day: "2026-11-30", visits: 40, anon: 40, ads: 30, probar: 20, nombres: 15, estilo: 12, movil_visto: 12, leads: 4, me_la_quedo: 2, reservas: 1, errors: 2 }],
};

test("informe del mes en Markdown", () => {
  const md = monthMarkdown({ month: "2026-11", summary });
  assert.match(md, /^# Registro de WeddingWebs · noviembre de 2026/);
  assert.match(md, /\| Visitas en total \| 80 \|/);
  assert.match(md, /Aceptan la analítica \| 50%/);
  assert.match(md, /Mayor fuga: entre el paso 1 \(Entra en la web\) y el 2 \(Abre «Probar»\) se pierden 20 de 40 visitas \(50%\)/);
  assert.match(md, /\| WW · Probar \| 02 \/ v2 \|/, "las barras no rompen la tabla");
  assert.match(md, /lunes 30 de noviembre de 2026/);
  assert.match(md, /Anuncio de Meta/);
});

test("informe del día con cada visita paso a paso", () => {
  const visits = [{
    started_at: "2026-11-30T20:15:00Z", source: "meta_ads", utm_content: "06 asi la abren", device: "movil", os: "iOS", browser: "Instagram (app)",
    country: "ES", visit_number: 1, active_seconds: 95, max_step: 5, lead: false, landing_page: "/studio/?utm_source=ig",
    events: [
      { at: "2026-11-30T20:15:00Z", kind: "pagina", name: "/studio/", page: "/studio/", data: { titulo: "WeddingWebs" } },
      { at: "2026-11-30T20:15:12Z", kind: "clic", name: "Probar con vuestra boda", layer: "pagina", data: { zona: "quick", x: 50, y: 82 } },
      { at: "2026-11-30T20:15:13Z", kind: "paso", name: "probar_abierto", data: { desde: "portada_nombres" } },
      { at: "2026-11-30T20:16:40Z", kind: "salida", data: { ultimo: "movil_pedido", scroll: 30 } },
    ],
  }];
  const md = dayMarkdown({ day: "2026-11-30", summary, visits });
  assert.match(md, /## Cada visita \(1\)/);
  assert.match(md, /21:15:00 · 1 min 35 s activos · llega a: Ve la tarjeta del móvil/);
  assert.match(md, /- \+0:12 clic en «Probar con vuestra boda» \[quick\] en 50% × 82% de la pantalla/);
  assert.match(md, /- \+0:13 PASO 2 · probar_abierto \(desde: portada_nombres\)/);
  assert.match(md, /- \+1:40 se va o cambia de pestaña \(lo último: movil_pedido\), había bajado hasta el 30%/);
});

test("detalles", () => {
  assert.equal(pct(1, 3), "33,3%");
  assert.equal(pct(1, 0), "—");
  assert.equal(describeEvent({ kind: "clic", name: "img", layer: "su web", data: { muerto: 1 } }), "clic en «img» [capa su web] (no hace nada)");
  assert.equal(describeEvent({ kind: "capa", name: "juego de estilo", data: { accion: "cierra", segundos: 75 } }), "cierra «juego de estilo» (1 min 15 s dentro)");
});
