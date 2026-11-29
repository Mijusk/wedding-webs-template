// «Probar»: qué dato de la web han tocado (studio/app/tap-edit.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldForText, norm } from "../../studio/app/tap-edit.js";

const config = { event: { couple: ["Lucía", "Martín"], date: "2027-09-04T18:30:00+02:00" }, venue: { name: "Finca El Olivar", city: "Aranjuez" } };

test("los nombres, con o sin tildes y mayúsculas", () => {
  assert.equal(fieldForText("Lucía & Martín", config), "nameA");
  assert.equal(fieldForText("MARTIN", config), "nameB");
  assert.equal(fieldForText("y Martín", config), "nameB");
  assert.equal(fieldForText("Luciano", config), null, "una palabra que solo empieza igual no cuenta");
});

test("la fecha, escrita de muchas maneras", () => {
  for (const t of ["4 de septiembre de 2027", "04.09.2027", "4 · 09", "Sábado 4 sept", "04/09", "2027", "4 | IX", "Septiembre"]) {
    assert.equal(fieldForText(t, config), "date", t);
  }
  assert.equal(fieldForText("18:30", config), "time");
  assert.equal(fieldForText("18.30 h", config), "time");
  assert.equal(fieldForText("20:00", config), null);
});

test("el lugar y la ciudad", () => {
  assert.equal(fieldForText("Finca el Olivar", config), "venue");
  assert.equal(fieldForText("Aranjuez, Madrid", config), "city");
});

test("textos largos o que no son datos: nada", () => {
  assert.equal(fieldForText("Nos conocimos en la facultad y desde entonces no hemos dejado de reírnos juntos. ".repeat(3), config), null);
  assert.equal(fieldForText("Confirmad vuestra asistencia", config), null);
  assert.equal(fieldForText("", config), null);
  assert.equal(norm("  Lucía\n Ñ "), "lucia n");
});
