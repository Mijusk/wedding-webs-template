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

test("el primer contacto lleva su web y una sola pregunta según lo que sabemos", () => {
  const lead = { partner_a: "Livia", partner_b: "Daniel", style: "feston" };
  const con = fillMessage(msg("prueba"), lead, nm, { web: "https://x.es/v/abc" });
  assert.match(con, /^¡Hola, Livia y Daniel! Soy Luis, de WeddingWebs\. Aquí tenéis la web que acabáis de probar: https:\/\/x\.es\/v\/abc\n\n/);
  assert.match(con, /en 3 días\. ¿Para cuándo es la boda\?$/);
  assert.equal((con.match(/\?/g) || []).length, 1);
  const sin = fillMessage(msg("prueba"), lead, nm);
  assert.match(sin, /He visto que acabáis de probar vuestra web de boda\./);
  const mes = fillMessage(msg("prueba"), { ...lead, wedding_when: "2027-09" }, nm, { web: "w" });
  assert.match(mes, /¡Septiembre de 2027, qué bien! .* ¿Dónde lo celebráis\?$/);
  const fecha = fillMessage(msg("prueba"), { ...lead, wedding_date: "2027-06-12", venue: "Finca X" }, nm);
  assert.match(fecha, /¡Junio de 2027, qué bien!.*¿Qué es lo que más os ha gustado\?$/s);
  const nose = fillMessage(msg("prueba"), { ...lead, wedding_when: "no_sabemos" }, nm);
  assert.match(nose, /Sin prisa con la fecha\. ¿Qué es lo que más os ha gustado\?$/);
  assert.doesNotMatch(con + sin + mes + fecha + nose, /\{|undefined|—/);
});

test("seguimientos de día 1 y día 4: una pregunta cada uno, sin precios inventados", () => {
  for (const id of ["dia1", "dia4"]) {
    const t = fillMessage(msg(id), { names: "Ana y Leo" }, nm);
    assert.equal((t.match(/\?/g) || []).length, 1, id);
    assert.doesNotMatch(t, /\d+ ?€/);
  }
});

test("recordar la promoción: precios de lanzamiento reales, fecha, plazas, su web y una pregunta", () => {
  const lead = { partner_a: "Ana", partner_b: "Leo", style: "feston" };
  const launch = { active: true, left: 7, hasta: "2026-12-31T23:59:59+01:00" };
  const t = fillMessage(msg("promo"), lead, nm, { launch, prices: { "tal-cual": 59, "con-cambios": 99 }, web: "https://x.es/v/abc" });
  assert.match(t, /^¡Hola, Ana y Leo! Soy Luis, de WeddingWebs/);
  assert.match(t, /con el estilo Festón\./);
  assert.match(t, /tenemos precio de Navidad: la Esencial por 59 € y la Completa por 99 €, hasta el 31 de diciembre y quedan 7 plazas\./);
  assert.doesNotMatch(t, /lanzamiento|primeras parejas/);
  const reyes = fillMessage(msg("promo"), lead, nm, { launch: { ...launch, hasta: "2027-01-06T23:59:59+01:00" }, prices: { "tal-cual": 59, "con-cambios": 99 } });
  assert.match(reyes, /precio de Navidad/);
  const enero = fillMessage(msg("promo"), lead, nm, { launch: { ...launch, hasta: "2027-01-31T23:59:59+01:00" }, prices: { "tal-cual": 59, "con-cambios": 99 } });
  assert.match(enero, /tenemos un precio especial: .*hasta el 31 de enero/);
  assert.match(t, /Aquí la tenéis otra vez: https:\/\/x\.es\/v\/abc/);
  assert.match(t, /¿Os la preparo\?$/);
  assert.doesNotMatch(t, /79|139|antes|undefined|\{/);
  const off = fillMessage(msg("promo"), lead, nm, { launch: { active: false }, prices: { "tal-cual": 79, "con-cambios": 139 } });
  assert.match(off, /\[OJO: el precio de Navidad .* no está activo/);
});
