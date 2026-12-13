// Después de dejar el móvil (13/12/2026): fecha en mes y año, hora de Madrid, enlace firmado del aviso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { whenLabel, validWhen, isNight, madridHour, trialWebData, monthChoices } from "../../lib/primer-mensaje.js";

test("«¿Para cuándo es la boda?»: mes y año, más adelante o no sabemos", () => {
  assert.equal(whenLabel("2027-09"), "septiembre de 2027");
  assert.equal(whenLabel("mas_adelante"), "más adelante");
  assert.equal(whenLabel("no_sabemos"), "aún sin fecha");
  assert.equal(whenLabel(""), "");
  for (const ok of ["2027-01", "2028-12", "mas_adelante", "no_sabemos"]) assert.ok(validWhen(ok), ok);
  for (const no of ["2027-13", "2027-1", "mañana", "", null, "2027-09-01"]) assert.ok(!validWhen(no), String(no));
});

test("los chips son los 18 meses siguientes, empezando por el que viene", () => {
  const m = monthChoices(new Date(2026, 11, 13));
  assert.equal(m.length, 18);
  assert.deepEqual(m[0], { value: "2027-01", label: "ene 2027" });
  assert.deepEqual(m[17], { value: "2028-06", label: "jun 2028" });
  assert.ok(m.every((x) => validWhen(x.value)));
});

test("de noche (23 a 9 h en Madrid) se dice «mañana a partir de las 9:00»", () => {
  // 13/12/2026 22:30 UTC = 23:30 en Madrid (invierno, UTC+1)
  assert.equal(madridHour(new Date("2026-12-13T22:30:00Z")), 23);
  assert.ok(isNight(new Date("2026-12-13T22:30:00Z")));
  assert.ok(isNight(new Date("2026-12-14T07:59:00Z"))); // 8:59
  assert.ok(!isNight(new Date("2026-12-14T08:00:00Z"))); // 9:00
  assert.ok(!isNight(new Date("2026-07-14T20:30:00Z"))); // 22:30 en verano (UTC+2)
});

test("su web para el mensaje: nombres y estilo; sin estilo, nada", () => {
  assert.deepEqual(trialWebData({ partner_a: "Ana", partner_b: "Leo", style: "feston" }), { c: ["Ana", "Leo"], s: "feston", p: 1 });
  assert.equal(trialWebData({ partner_a: "Ana", partner_b: "Leo" }), null);
});

test("el enlace «Escribir por WhatsApp» del aviso va firmado", async () => {
  process.env.UNSUBSCRIBE_SECRET = "prueba";
  const { writeUrl, writeLinkOk } = await import("../../api/_lib/avisos.js");
  const id = "0b6f1a52-7c1d-4a7e-9a55-1f2e3d4c5b6a";
  const url = new URL(writeUrl("https://x.es", id));
  assert.equal(url.searchParams.get("escribir"), id);
  assert.ok(writeLinkOk(id, url.searchParams.get("t")));
  assert.ok(!writeLinkOk(id.replace("0b", "1b"), url.searchParams.get("t")));
  assert.ok(!writeLinkOk(id, "x"));
});
