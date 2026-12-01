// Registro de su página de seguimiento: se guarda aparte y sin nada que diga de quién es
// (lib/registro.js › fromTracking, stripTracking, segZones, segMarkdown).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fromTracking, stripTracking, segZones, segMarkdown, SEG_ZONES } from "../../lib/registro.js";

test("las visitas a su página se reconocen por la dirección", () => {
  assert.equal(fromTracking({ visit: { landing_page: "/seguimiento/ABCD-2345" } }), true);
  assert.equal(fromTracking({ events: [{ p: "/seguimiento" }] }), true);
  assert.equal(fromTracking({ anon: { page: "/seguimiento/ABCD2345" } }), true);
  assert.equal(fromTracking({ events: [{ p: "/studio/" }], visit: { landing_page: "/studio/?utm_source=ig" } }), false);
  assert.equal(fromTracking({}), false);
});

test("sin su código, su número de pedido ni el título con sus nombres", () => {
  const b = stripTracking({
    v: 1, sid: "s",
    visit: { landing_page: "/seguimiento/K7M3-Q9TX?pago=ok", referrer_host: "l.instagram.com" },
    events: [
      { k: "pagina", n: "/seguimiento/K7M3-Q9TX", p: "/seguimiento/K7M3-Q9TX", d: { titulo: "Ana y Jon · vuestra web" } },
      { k: "clic", n: "Pedido P-2026-0005 · código K7M3-Q9TX", p: "/seguimiento/K7M3Q9TX", d: { zona: "couple__head", el: "b.K7M3Q9TX" } },
      { k: "evento", n: "seg_estado", p: "/seguimiento/K7M3-Q9TX", d: { fase: "revisar", versiones: 1 } },
    ],
  });
  const all = JSON.stringify(b);
  assert.doesNotMatch(all, /K7M3|Q9TX|P-2026-0005|Ana y Jon|instagram/);
  assert.equal(b.visit.landing_page, "/seguimiento?pago=ok");
  assert.equal(b.events[0].n, "/seguimiento");
  assert.equal(b.events[1].n, "Pedido … · código …");
  assert.deepEqual(b.events[2].d, { fase: "revisar", versiones: 1 });
  // Lo normal no se toca.
  assert.equal(stripTracking({ events: [{ k: "clic", n: "Me la quedo", p: "/seguimiento" }] }).events[0].n, "Me la quedo");
});

test("las partes de su página: también las que nadie ve ni toca", () => {
  const z = segZones({ zones: [{ zone: "cambios", seen: 3, clicked: 1 }, { zone: "otra-cosa", seen: 1, clicked: 0 }] });
  assert.equal(z.length, SEG_ZONES.length + 1);
  assert.deepEqual(z.find((x) => x.id === "cambios"), { id: "cambios", label: "«¿Qué queréis cambiar?»", seen: 3, clicked: 1 });
  assert.equal(z.find((x) => x.id === "tarifa").seen, 0);
  assert.equal(z.at(-1).id, "otra-cosa");
});

test("las partes existen en su página con ese id", () => {
  const src = readFileSync(new URL("../../seguimiento/seguimiento.js", import.meta.url), "utf8") + readFileSync(new URL("../../seguimiento/datos.js", import.meta.url), "utf8");
  for (const [id] of SEG_ZONES) {
    if (id === "couple__head") assert.match(src, /class="couple__head"/);
    else assert.match(src, new RegExp(`id="${id}"`), `falta id="${id}" en su página`);
  }
});

test("informe en Markdown sin nombres", () => {
  const md = segMarkdown({
    seg: {
      opens: { times: 4, orders: 2 },
      totals: { visits: 1, visitors: 1, avg_active: 95, median_active: 95, clicks: 3 },
      couples: [{ number: "P-2026-0007", names: "Nora y Leo", tier: "Completa", status: "pendiente_pago", opens: 3, opens_total: 3, last_at: "2026-12-01T15:20:00Z", devices: "movil" }],
      never: [{ number: "P-2026-0008", names: "Eva y Teo", created_at: "2026-12-01T10:00:00Z", known: true }],
      zones: [{ zone: "me-la-quedo", seen: 1, clicked: 1 }],
      top_clicks: [{ label: "Me la quedo", zone: "me-la-quedo", clicks: 1, visits: 1 }],
      events: [{ name: "seg_me_la_quedo", times: 1, visits: 1 }],
    },
    visits: [{ started_at: "2026-12-01T15:20:00Z", active_seconds: 95, device: "movil", browser: "Safari",
      events: [{ at: "2026-12-01T15:20:05Z", kind: "clic", name: "Me la quedo", data: { zona: "me-la-quedo", x: 50, y: 90 } }] }],
  });
  assert.match(md, /Parejas que la abren: \*\*2\*\*/);
  assert.match(md, /P-2026-0007/);
  assert.match(md, /P-2026-0008/);
  assert.match(md, /«¿Os encanta así\?» con «Me la quedo» \| 1 \| 1/);
  assert.match(md, /clic en «Me la quedo»/);
  assert.doesNotMatch(md, /Nora|Eva/);
  assert.equal(segMarkdown({ seg: null }), "");
});
