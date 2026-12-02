// /v/<datos>: el enlace de «su web» del primer contacto (api/_lib/ver.js) lee lo mismo que el #boda= del escaparate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readData, SHORT } from "../../api/_lib/ver.js";

const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

test("lee nombres, fecha, lugar, estilo y la tarjeta", () => {
  const d = readData(enc({ c: ["Livia", "Daniel"], d: "2027-07-10", t: "18:00", v: "Finca Balito", ci: "Arguineguín", s: "feston", i: "63833bcb-1234-abcd" }));
  assert.deepEqual(d, { couple: ["Livia", "Daniel"], date: "2027-07-10", city: "Arguineguín", style: "feston", card: "tarjetas/63833bcb-1234-abcd.jpg" });
});

test("sin los dos nombres, o con basura, no vale", () => {
  assert.equal(readData(enc({ c: ["Livia"], s: "feston" })), null);
  assert.equal(readData("no-es-base64-json"), null);
  assert.equal(readData(""), null);
});

test("una tarjeta con una ruta rara no se usa", () => {
  assert.equal(readData(enc({ c: ["A", "B"], s: "x", i: "../../otra/cosa" })).card, null);
});

test("el código corto: 10 letras y números", () => {
  assert.ok(SHORT.test("Ab3dE6gH9k"));
  assert.ok(!SHORT.test("Ab3dE6gH9"));
  assert.ok(!SHORT.test("Ab3dE6gH9k-"));
  assert.ok(!SHORT.test("../tarjeta"));
});
