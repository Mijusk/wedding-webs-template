import { test } from "node:test";
import assert from "node:assert/strict";
import { withLanguage } from "../../api/_lib/render.js";

const config = {
  locale: "es-ES",
  event: { couple: ["Maria", "Philipp"], tagline: "Nos casamos" },
  copy: { details: { when: "Cuándo", where: "Dónde" } },
  schedule: [{ time: "17:00", label: "Ceremonia" }, { time: "19:00", label: "Cena" }],
  idiomas: { de: { locale: "de-DE", event: { tagline: "Wir heiraten" }, copy: { details: { when: "Wann" } }, schedule: [{ time: "17:00", label: "Trauung" }] } },
};

test("sin idioma: el config de siempre, sin el bloque idiomas", () => {
  const c = withLanguage(structuredClone(config), null);
  assert.equal(c.locale, "es-ES");
  assert.equal(c.idiomas, undefined);
  assert.equal(c.schedule.length, 2);
});

test("con idioma: mezcla objetos y cambia listas enteras", () => {
  const c = withLanguage(structuredClone(config), "de");
  assert.equal(c.locale, "de-DE");
  assert.equal(c.event.tagline, "Wir heiraten");
  assert.deepEqual(c.event.couple, ["Maria", "Philipp"]);
  assert.deepEqual(c.copy.details, { when: "Wann", where: "Dónde" });
  assert.deepEqual(c.schedule, [{ time: "17:00", label: "Trauung" }]);
  assert.equal(c.idiomas, undefined);
});

test("idioma que la boda no tiene: castellano", () => {
  assert.equal(withLanguage(structuredClone(config), "fr").locale, "es-ES");
});
