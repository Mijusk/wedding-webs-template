// «Siguiente paso» del panel (panel/js/siguiente.js): lo que sale arriba en contacto, cliente y boda.
// El recorrido: reservan → su enlace (el pedido se crea solo) → cambios antes de pagar → «Me la quedo»
// → pagan desde su página → publicar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextStep, currentOrder, roundsOf, paidOf, openedText } from "../../panel/js/siguiente.js";

const plan = (revision_rounds, name = "Plan") => [{ product: { code: "x", name, revision_rounds } }];
const order = (o = {}) => ({ id: "o1", number: "P-1", status: "pagado", total_cents: 13900, paid_cents: 13900, order_lines: plan(2), ...o });
const unpaid = (o = {}) => order({ status: "pendiente_pago", paid_cents: 0, ...o });
const wedding = (status = "borrador") => ({ id: "w1", status });
const change = (o = {}) => ({ kind: "cambio", status: "pendiente", created_at: "2026-11-02", message: "Más clarito", ...o });

test("web incluida (0 €): hasta que aceptan las condiciones, falta que la confirmen; después, como pagada", () => {
  const free = (o = {}) => unpaid({ total_cents: 0, ...o });
  const s = nextStep({ client: {}, order: free({ approved_at: "2026-11-02" }), wedding: wedding(), hasPhotos: true });
  assert.equal(s.key, "confirmar");
  assert.deepEqual(s.actions, ["enlace-pago"]);
  assert.equal(nextStep({ client: {}, order: free() }).key, "esperando", "aún no se la han quedado");
  assert.equal(nextStep({ client: {}, order: order({ total_cents: 0, paid_cents: 0, approved_at: "2026-11-02" }), wedding: wedding(), hasPhotos: true }).key, "publicar");
});

test("contacto: nuevo → escríbeles; reservó una tarifa → mándales su enlace (el pedido se crea solo)", () => {
  assert.equal(nextStep({ lead: { status: "nuevo", phone: "6" } }).key, "escribir");
  assert.deepEqual(nextStep({ lead: { status: "nuevo", phone: "6" } }).actions, ["whatsapp", "email"]);
  assert.deepEqual(nextStep({ lead: { status: "nuevo" } }).actions, ["email"]);
  const r = nextStep({ lead: { status: "nuevo", phone: "6", reserved_at: "2026-11-01", tier: "con-cambios" } });
  assert.equal(r.key, "enlace");
  assert.deepEqual(r.actions, ["whatsapp", "email"]);
  assert.match(r.text, /se crea solo/);
  // Ya con su ficha (convertidos a mano) pero sin pedido: lo mismo.
  assert.equal(nextStep({ lead: { status: "ganado", tier: "tal-cual" }, client: {} }).key, "enlace");
  // Sin tarifa no se puede crear el pedido solo: hazlos clientes y crea el pedido.
  assert.equal(nextStep({ lead: { status: "esperando_pago" } }).key, "cliente");
  assert.equal(nextStep({ client: {} }).key, "pedido");
  const s = nextStep({ lead: { status: "contactado", next_action: "Llamar" } });
  assert.equal(s.key, "seguir");
  assert.match(s.text, /Llamar/);
  assert.equal(nextStep({ lead: { status: "perdido", lost_reason: "Precio" } }).key, "perdido");
});

test("con su enlace y sin pagar: esperar lo que hagan; si piden cosas, crear su web", () => {
  const w = nextStep({ client: {}, order: unpaid() });
  assert.equal(w.key, "esperando");
  assert.deepEqual(w.actions, ["enlace-pago", "crear-web"]);
  assert.doesNotMatch(w.title + w.text, /pago/i);
  const c = nextStep({ client: {}, order: unpaid(), requests: [change(), change({ kind: "correccion" })] });
  assert.equal(c.key, "web");
  assert.match(c.text, /2 cosas/);
  // Sus preguntas («Escribidnos») no son cambios.
  assert.equal(nextStep({ client: {}, order: unpaid(), requests: [change({ kind: "consulta", message: "¿Se puede…?" })] }).key, "esperando");
});

test("el pago va al final: «Me la quedo» o Esencial; si dicen que ya han pagado, a mirarlo", () => {
  const kept = nextStep({ client: {}, order: unpaid({ approved_at: "2026-12-01" }) });
  assert.equal(kept.key, "pago");
  assert.match(kept.text, /Me la quedo/);
  assert.match(kept.text, /139,00/);
  assert.deepEqual(kept.actions, ["enlace-pago", "apuntar-pago", "crear-web"]);
  assert.equal(nextStep({ client: {}, order: unpaid({ order_lines: plan(0), total_cents: 7900 }) }).key, "pago");
  const told = nextStep({ client: {}, order: unpaid(), requests: [{ kind: "consulta", status: "pendiente", message: "Ya hemos pagado por Bizum o transferencia (pedido P-1)." }] });
  assert.equal(told.key, "pago-avisado");
  assert.deepEqual(told.actions, ["apuntar-pago"]);
  // Pagado y sin web: crear su web.
  assert.equal(nextStep({ client: {}, order: order() }).key, "web");
});

test("con su web: propuesta y cambios antes de pagar; aprobada y pagada → fotos y publicar", () => {
  const base = { client: {}, order: unpaid(), wedding: wedding() };
  assert.equal(nextStep(base).key, "propuesta");
  // Lo que pidieron en su página antes de la primera versión es el encargo.
  const brief = nextStep({ ...base, requests: [change()] });
  assert.equal(brief.key, "propuesta");
  assert.deepEqual(brief.actions, ["ver-cambios", "mandar-propuesta"]);
  const sent = { ...base, proposals: [{ number: 1, sent_at: "2026-11-05" }] };
  assert.equal(nextStep(sent).key, "esperando");
  assert.equal(nextStep({ ...sent, requests: [change({ created_at: "2026-11-06" })] }).key, "cambios");
  assert.equal(nextStep({ ...sent, requests: [change({ status: "hecho", created_at: "2026-11-06" })] }).key, "propuesta");
  // Aprobada sin pagar: falta el pago (sin «Crear su web», ya la tiene).
  const ok = { ...base, proposals: [{ number: 2, sent_at: "2026-11-05", approved_at: "2026-11-07" }] };
  assert.equal(nextStep(ok).key, "pago");
  assert.deepEqual(nextStep(ok).actions, ["enlace-pago", "apuntar-pago"]);
  // Pagada: si faltan sus fotos, que las suban; con fotos, publicar.
  const fotos = nextStep({ ...ok, order: order() });
  assert.equal(fotos.key, "fotos");
  assert.match(fotos.text, /Las suben ellos/);
  assert.equal(nextStep({ ...ok, order: order(), hasPhotos: true }).key, "publicar");
  // Esencial pagada con fotos: publicar sin propuesta.
  assert.equal(nextStep({ ...base, order: order({ order_lines: plan(0) }), hasPhotos: true }).key, "publicar");
});

test("publicada: todo hecho, salvo cambios nuevos", () => {
  const pub = { client: {}, order: order(), wedding: wedding("publicada"), hasPhotos: true };
  assert.equal(nextStep(pub).key, "hecho");
  assert.equal(nextStep({ ...pub, requests: [change()] }).key, "cambios");
});

test("web sin pedido: fotos y después publicar", () => {
  assert.equal(nextStep({ wedding: wedding() }).key, "fotos");
  assert.equal(nextStep({ wedding: wedding(), hasPhotos: true }).key, "publicar");
});

test("ayudas: pedido vivo, rondas y pagado", () => {
  assert.equal(currentOrder([{ status: "cancelado" }, { status: "pagado", id: 2 }]).id, 2);
  assert.equal(currentOrder([{ status: "reembolsado" }]), null);
  assert.equal(roundsOf(order({ order_lines: plan(3) })), 3);
  assert.equal(roundsOf(order({ order_lines: plan(null) })), null);
  assert.equal(roundsOf({ order_lines: [] }), undefined);
  assert.equal(paidOf({ payments: [{ status: "pagado", amount_cents: 5000, refunded_cents: 1000 }, { status: "fallido", amount_cents: 99 }] }), 4000);
});

test("si han abierto su página (lo apunta su pedido)", () => {
  const made = "2026-12-01T10:00:00Z";
  const fresh = (o = {}) => unpaid({ created_at: made, page_tracked_from: made, page_opens: 0, page_last_opened_at: null, ...o });
  assert.match(nextStep({ client: {}, order: fresh() }).text, /Aún no han abierto su enlace/);
  const seen = nextStep({ client: {}, order: fresh({ page_opens: 2, page_last_opened_at: "2026-12-01T15:20:00Z" }) });
  assert.match(seen.text, /Han abierto su página 2 veces \(la última, 1 dic/);
  assert.match(seen.text, /16:20/); // hora de Madrid
  // Pedidos de antes de apuntarlo: sin aperturas no se dice nada.
  assert.equal(openedText(fresh({ page_tracked_from: "2026-12-01T16:30:00Z" })), "");
  // Sin los datos (base sin la migración): nada.
  assert.equal(openedText(unpaid()), "");
  // Con una versión mandada: si han entrado después.
  const base = { client: {}, wedding: wedding(), proposals: [{ number: 1, sent_at: "2026-12-01T12:00:00Z" }] };
  assert.match(nextStep({ ...base, order: fresh({ page_opens: 1, page_last_opened_at: "2026-12-01T13:00:00Z" }) }).text, /Ya han entrado en su página desde entonces/);
  assert.match(nextStep({ ...base, order: fresh({ page_opens: 1, page_last_opened_at: "2026-12-01T11:00:00Z" }) }).text, /Aún no han entrado en su página desde entonces/);
});
