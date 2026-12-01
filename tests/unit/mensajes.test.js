// Los mensajes del panel (WhatsApp/email) dicen el nombre público del estilo y la tarifa, no su id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MENSAJES, fillMessage } from "../../panel/js/mensajes.js";

const studio = JSON.parse(await readFile(new URL("../../studio/studio.json", import.meta.url), "utf8"));
const styleNames = Object.fromEntries(studio.styles.map((s) => [s.id, s.name]));
const tierNames = Object.fromEntries(studio.pricing.tiers.map((t) => [t.id, t.name]));
const nm = { style: (id) => styleNames[id] || id, tier: (id) => tierNames[id] || id };
const msg = (id) => MENSAJES.find((m) => m.id === id);

test("la reserva dice «Completa», no «con-cambios»", () => {
  const text = fillMessage(msg("reserva"), { partner_a: "Amanda", tier: "con-cambios" }, nm);
  assert.match(text, /\(Completa\)/);
  assert.doesNotMatch(text, /con-cambios/);
});

test("la prueba dice «Galería de arte», no «galeria»", () => {
  const text = fillMessage(msg("prueba"), { names: "Danny y Yaritza", style: "galeria" }, nm);
  assert.match(text, /con el estilo Galería de arte/);
  assert.match(text, /^¡Hola, Danny y Yaritza!/);
});

test("las tres tarifas tienen nombre público en studio.json", () => {
  assert.deepEqual(["tal-cual", "con-cambios", "a-medida"].map(nm.tier), ["Esencial", "Completa", "Atelier"]);
});

test("la reserva saluda a los dos y lleva su enlace de seguimiento si ya hay pedido", () => {
  const lead = { partner_a: "Amanda", partner_b: "Marcos", tier: "con-cambios", style: "terciopelo" };
  const conEnlace = fillMessage(msg("reserva"), lead, nm, { link: "https://www.weddingwebstudio.es/seguimiento/ABCD-1234" });
  assert.match(conEnlace, /^¡Hola, Amanda y Marcos! ¿Qué tal\?/);
  assert.match(conEnlace, /\(Completa\) con el estilo Terciopelo!/);
  assert.match(conEnlace, /pedirnos los cambios que queráis\. https:\/\/www\.weddingwebstudio\.es\/seguimiento\/ABCD-1234/);
  const sinEnlace = fillMessage(msg("reserva"), lead, nm);
  assert.match(sinEnlace, /os mando vuestro enlace/);
  assert.doesNotMatch(sinEnlace, /\{enlace\}|undefined/);
});
