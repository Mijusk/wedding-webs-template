// «Pedir a Claude» (panel/js/claude.js): ningún dato que piden el panel o el seguimiento se queda fuera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeBrief, toldItems, isAtelierBrief } from "../../panel/js/claude.js";

const w = { slug: "ana-y-pau", template: "editorial", status: "borrador", wedding_date: "2027-06-12", notes: "NOTA-BODA" };
const config = { theme: "editorial", event: { couple: ["Ana", "Pau"], date: "2027-06-12T18:00:00+02:00" } };

test("lleva todo lo que nos han contado", () => {
  const text = claudeBrief({
    w, config, plan: "Web de boda · Completa", rounds: null, publicUrl: "https://x", previewUrl: "https://x?vista=1",
    lead: { message: "MENSAJE-RESERVA" },
    order: { number: "P-2026-0001", notes: "NOTA-PEDIDO" },
    client: { notes: "NOTA-CLIENTE" },
    leadNotes: [{ kind: "llamada", title: "Llamada", body: "LLAMADA-1", created_at: "2026-11-01T10:00:00Z" }, { kind: "estado", title: "Cambio", body: "no" }],
    proposals: [{ number: 1, sent_at: "2026-11-05", note: "NOTA-PROPUESTA" }],
    requests: [
      { kind: "cambio", status: "pendiente", message: "CAMBIO-1", created_at: "2026-11-06", proposal_number: 1 },
      { kind: "correccion", status: "hecho", message: "ERRATA-1", reply: "RESPUESTA-1", created_at: "2026-11-04" },
    ],
  });
  for (const s of ["MENSAJE-RESERVA", "NOTA-PEDIDO", "P-2026-0001", "NOTA-CLIENTE", "NOTA-BODA", "LLAMADA-1", "NOTA-PROPUESTA",
    "CAMBIO-1", "ERRATA-1", "RESPUESTA-1", "las que acordemos", "\"couple\""]) assert.ok(text.includes(s), `falta ${s}`);
  assert.ok(!text.includes("Cambio: no"), "los cambios de estado no son notas");
  assert.match(text, /Haz los cambios pendientes/);
});

test("Atelier: sus respuestas salen aparte y se pide un diseño propio", () => {
  const brief = { kind: "cambio", status: "pendiente", created_at: "2026-11-02", message: "Encargo a medida\n\n¿Cómo os imagináis vuestra web?\nCOMO-LA-INVITACION" };
  assert.ok(isAtelierBrief(brief));
  const text = claudeBrief({ w, config, plan: "Web de boda · Atelier", rounds: 3, requests: [brief], publicUrl: "https://x" });
  assert.match(text, /Sus respuestas de Atelier/);
  assert.match(text, /COMO-LA-INVITACION/);
  assert.match(text, /Propón un diseño propio/);
  assert.match(text, /3 rondas/);
  assert.match(text, /Pendiente: nada/);
});

test("sin nada contado no sale el apartado", () => {
  assert.deepEqual(toldItems({}), []);
  const text = claudeBrief({ w: { ...w, notes: null }, config, plan: null, publicUrl: "https://x" });
  assert.ok(!text.includes("Lo que nos han contado"));
  assert.match(text, /Plan: sin pedido/);
});

test("cuestionario: sale como «Su cuestionario» y no como cambio pendiente", async () => {
  const { isBrief, briefLabel } = await import("../../panel/js/claude.js");
  const q = { kind: "correccion", status: "pendiente", created_at: "2026-11-29", message: "Cuestionario de la pareja\n\nEstilo\nPalacio (el que eligieron)\n\nSu toque\nColores: VERDE-SALVIA" };
  assert.ok(isBrief(q));
  assert.equal(briefLabel(q), "Su cuestionario");
  const text = claudeBrief({ w, config, plan: "Web de boda · Completa", rounds: 2, requests: [q], publicUrl: "https://x" });
  assert.match(text, /Su cuestionario \(2026-11-29\)/);
  assert.match(text, /VERDE-SALVIA/);
  assert.match(text, /Pendiente: nada/);
  assert.ok(!/Propón un diseño propio/.test(text));
});
