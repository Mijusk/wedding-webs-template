// «Siguiente paso» del panel (panel/js/siguiente.js): lo que sale arriba en contacto, cliente y boda.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextStep, currentOrder, roundsOf, paidOf } from "../../panel/js/siguiente.js";

const plan = (revision_rounds, name = "Plan") => [{ product: { code: "x", name, revision_rounds } }];
const order = (o = {}) => ({ id: "o1", number: "P-1", status: "pagado", total_cents: 13900, paid_cents: 13900, order_lines: plan(null), ...o });
const wedding = (status = "borrador") => ({ id: "w1", status });

test("contacto: nuevo → escríbeles; reservó → hazlos clientes; si no, seguimiento", () => {
  assert.equal(nextStep({ lead: { status: "nuevo", phone: "6" } }).key, "escribir");
  assert.deepEqual(nextStep({ lead: { status: "nuevo", phone: "6" } }).actions, ["whatsapp", "email"]);
  assert.deepEqual(nextStep({ lead: { status: "nuevo" } }).actions, ["email"]);
  assert.equal(nextStep({ lead: { status: "nuevo", reserved_at: "2026-11-01" } }).key, "cliente");
  assert.equal(nextStep({ lead: { status: "esperando_pago" } }).key, "cliente");
  const s = nextStep({ lead: { status: "contactado", next_action: "Llamar" } });
  assert.equal(s.key, "seguir");
  assert.match(s.text, /Llamar/);
  assert.equal(nextStep({ lead: { status: "perdido", lost_reason: "Precio" } }).key, "perdido");
});

test("cliente: sin pedido → crea su pedido; sin pagar → falta el pago; pagado sin web → crea su web", () => {
  assert.equal(nextStep({ client: {} }).key, "pedido");
  const p = nextStep({ client: {}, order: order({ paid_cents: 0, status: "pendiente_pago" }) });
  assert.equal(p.key, "pago");
  assert.match(p.text, /139,00/);
  assert.equal(nextStep({ client: {}, order: order() }).key, "web");
});

test("boda: fotos, cambios, propuesta, esperando y publicar según la tarifa", () => {
  const base = { client: {}, order: order(), wedding: wedding() };
  assert.equal(nextStep(base).key, "fotos");
  const ph = { ...base, hasPhotos: true };
  // Esencial (0 rondas): se publica tal cual.
  assert.equal(nextStep({ ...ph, order: order({ order_lines: plan(0) }) }).key, "publicar");
  // Completa: primero la propuesta.
  assert.equal(nextStep(ph).key, "propuesta");
  // Lo que cuentan antes de la primera propuesta (Atelier) es el encargo, no un cambio.
  const brief = nextStep({ ...ph, requests: [{ status: "pendiente", created_at: "2026-11-02" }] });
  assert.equal(brief.key, "propuesta");
  assert.deepEqual(brief.actions, ["ver-cambios", "mandar-propuesta"]);
  const sent = { ...ph, proposals: [{ number: 1, sent_at: "2026-11-05" }] };
  assert.equal(nextStep(sent).key, "esperando");
  assert.equal(nextStep({ ...sent, requests: [{ status: "pendiente", created_at: "2026-11-06" }] }).key, "cambios");
  assert.equal(nextStep({ ...sent, requests: [{ status: "hecho", created_at: "2026-11-06" }] }).key, "propuesta");
  assert.equal(nextStep({ ...ph, proposals: [{ number: 2, sent_at: "2026-11-05", approved_at: "2026-11-07" }] }).key, "publicar");
});

test("publicada: todo hecho, salvo cambios nuevos", () => {
  const pub = { client: {}, order: order(), wedding: wedding("publicada"), hasPhotos: true };
  assert.equal(nextStep(pub).key, "hecho");
  assert.equal(nextStep({ ...pub, requests: [{ status: "pendiente" }] }).key, "cambios");
});

test("web sin pedido: fotos y después publicar", () => {
  assert.equal(nextStep({ wedding: wedding() }).key, "fotos");
  assert.equal(nextStep({ wedding: wedding(), hasPhotos: true }).key, "publicar");
});

test("ayudas: pedido vivo, rondas y pagado", () => {
  assert.equal(currentOrder([{ status: "cancelado" }, { status: "pagado", id: 2 }]).id, 2);
  assert.equal(currentOrder([{ status: "reembolsado" }]), null);
  assert.equal(roundsOf(order({ order_lines: plan(3) })), 3);
  assert.equal(roundsOf(order()), null);
  assert.equal(roundsOf({ order_lines: [] }), undefined);
  assert.equal(paidOf({ payments: [{ status: "pagado", amount_cents: 5000, refunded_cents: 1000 }, { status: "fallido", amount_cents: 99 }] }), 4000);
});
