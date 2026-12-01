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

test("la reserva saluda a los dos, lleva su enlace y dice que todo se hace ahí (pagar, al final)", () => {
  const lead = { partner_a: "Amanda", partner_b: "Marcos", tier: "con-cambios", style: "terciopelo" };
  const conEnlace = fillMessage(msg("reserva"), lead, nm, { link: "https://www.weddingwebstudio.es/seguimiento/ABCD-1234" });
  assert.match(conEnlace, /^¡Hola, Amanda y Marcos! ¿Qué tal\?/);
  assert.match(conEnlace, /\(Completa\) con el estilo Terciopelo!/);
  assert.match(conEnlace, /sin contraseña:\nhttps:\/\/www\.weddingwebstudio\.es\/seguimiento\/ABCD-1234\n/);
  // Primero ver cómo va y pedir cambios; luego fotos, programa y fecha; pagar, al final.
  const order = ["pedirnos los cambios", "vuestras fotos", "el programa del día", "hasta qué fecha", "pagar desde ahí", "me comentáis por aquí"].map((s) => conEnlace.indexOf(s));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), `orden: ${order}`);
  assert.doesNotMatch(conEnlace, /WhatsApp|necesito/);
  const sinEnlace = fillMessage(msg("reserva"), lead, nm);
  assert.match(sinEnlace, /os mando vuestro enlace/i);
  assert.doesNotMatch(sinEnlace, /\{enlace\}|undefined/);
});

test("pedir fotos y datos manda a su página, no por email ni WhatsApp", () => {
  const t = fillMessage(msg("fotos"), { names: "Ana y Leo" }, nm, { link: "https://x.es/seguimiento/ABCD-1234" });
  assert.match(t, /https:\/\/x\.es\/seguimiento\/ABCD-1234/);
  assert.doesNotMatch(t, /email|Drive|WeTransfer/);
});

test("el primer contacto lleva su web cuando la hay, y si no pregunta qué les ha parecido", () => {
  const lead = { partner_a: "Livia", partner_b: "Daniel", style: "feston" };
  const con = fillMessage(msg("prueba"), lead, nm, { web: "https://x.es/v/abc" });
  assert.match(con, /^¡Hola, Livia y Daniel!/);
  assert.match(con, /web de boda que habéis probado con el estilo Festón, para que la miréis con calma.*:\nhttps:\/\/x\.es\/v\/abc\n\nSi os gusta/s);
  const sin = fillMessage(msg("prueba"), lead, nm);
  assert.match(sin, /¿Qué os ha parecido\? Si os gusta/);
  assert.doesNotMatch(con + sin, /\{web\}|\{estilo\}|undefined/);
});
