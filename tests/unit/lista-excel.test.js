import { test } from "node:test";
import assert from "node:assert/strict";
import { rowOf, recordOf, recount, guessRole, guessType, isPeopleFormat, rowsFromSheet, suggestedColumn, SUGGESTED, fullKey } from "../../pareja/js/tabla.js";

const answer = (attending, adults, children) => ({ attending, adults, children });
const row = (nombre, pax, ninos, extra = {}, a = null) => ({ nombre, apellidos: "", pax, ninos, extra, group: { answer: a } });

test("lista: recuento de pax, niños y respuestas", () => {
  const rows = [
    row("Familia Ortega", 4, 2, {}, answer(true, 2, 1)), // vienen 3 de 4
    row("Ana", 1, 0, {}, answer(false)),
    row("Tíos", 2, 0),
    row("Raro", "", 5), // pax vacío cuenta 1 y los niños no pasan de los pax
  ];
  const t = recount(rows);
  assert.equal(t.filas, 4);
  assert.equal(t.pax, 8);
  assert.equal(t.ninos, 3);
  assert.equal(t.adultos, 5);
  assert.equal(t.vienen, 3);
  assert.equal(t.noVienen, 1);
  assert.equal(t.pendientes, 3);
  assert.equal(t.contestadas, 2);
});

test("lista: recuento por columna suma los pax de cada opción", () => {
  const lado = { id: "c1", name: "De quién", type: "choice", options: ["De Lucía", "De Martín", "De los dos"] };
  const mesa = { id: "c2", name: "Mesa", type: "number" };
  const bus = { id: "c3", name: "Autobús", type: "check" };
  const alerg = { id: "c4", name: "Alergias", type: "text" };
  const rows = [
    row("A", 4, 0, { c1: "De Martín", c2: 2, c3: true, c4: "gluten" }),
    row("B", 2, 0, { c1: "De Lucía", c2: 10, c3: "sí" }),
    row("C", 3, 1, { c1: "De Lucía", c2: 2 }),
    row("D", 1, 0, {}),
  ];
  const { by, filled } = recount(rows, [lado, mesa, bus, alerg]);
  assert.deepEqual(by[0].values.map((v) => [v.value, v.pax]), [["De Lucía", 5], ["De Martín", 4], ["", 1]]);
  assert.deepEqual(by[1].values.map((v) => [v.value, v.pax]), [["2", 7], ["10", 2], ["", 1]]);
  assert.deepEqual(by[2].values.map((v) => [v.value, v.pax]), [["Sí", 6], ["No", 4]]);
  assert.deepEqual(filled.map((f) => f.filas), [1]);
});

test("lista: nombre y apellidos van juntos en name y separados en extra", () => {
  const rec = recordOf({ nombre: " Ana ", apellidos: "López Ruiz", pax: 0, ninos: 9, movil: "", extra: { c1: "x" } });
  assert.equal(rec.name, "Ana López Ruiz");
  assert.equal(rec.seats, 1);
  assert.equal(rec.children_seats, 1);
  assert.equal(rec.phone, null);
  assert.deepEqual(rec.extra, { c1: "x", _nombre: "Ana", _apellidos: "López Ruiz" });
  const back = rowOf({ id: "g", name: rec.name, seats: 3, children_seats: 1, extra: rec.extra, guests: [] });
  assert.equal(back.nombre, "Ana");
  assert.equal(back.apellidos, "López Ruiz");
  // Filas de antes (sin separar): el nombre entero va en Nombre; los pax nunca menos que las personas.
  const old = rowOf({ id: "h", name: "Familia Ortega", seats: 2, guests: [{}, {}, {}] });
  assert.equal(old.nombre, "Familia Ortega");
  assert.equal(old.pax, 3);
});

test("lista: adivina qué es cada columna del Excel", () => {
  assert.equal(guessRole("Nombre"), "nombre");
  assert.equal(guessRole("NOMBRE INVITADO"), "nombre");
  assert.equal(guessRole("Apellidos"), "apellidos");
  assert.equal(guessRole("Nombre y apellidos"), "completo");
  assert.equal(guessRole("Nº personas"), "pax");
  assert.equal(guessRole("PAX"), "pax");
  assert.equal(guessRole("Niños"), "ninos");
  assert.equal(guessRole("Teléfono"), "movil");
  assert.equal(guessRole("Email"), "ignorar");
  assert.equal(guessRole("Mesa"), "nueva");
  assert.equal(guessType(["sí", "no", "", "x"]), "check");
  assert.equal(guessType(["1", "2", "10"]), "number");
  assert.equal(guessType(["Familia", "Amigos", "Familia", "Trabajo", "Amigos"]), "choice");
  assert.equal(guessType(["sin gluten", "vegana", "nada"]), "text");
  assert.ok(isPeopleFormat(["Grupo", "Nombre", "Apellidos"], ["completo", "nombre", "apellidos"]));
  assert.ok(!isPeopleFormat(["Familia", "Nombre", "Pax"], ["completo", "nombre", "pax"]));
});

test("lista: importar filas con columnas nuevas y avisos", () => {
  const sheet = [
    ["Nombre", "Apellidos", "Pax", "Niños", "Mesa", "Bus", "Notas"],
    ["Ana", "López", "2", "", "3", "sí", "llega tarde"],
    ["Familia Ruiz", "", "4,0", "2", "", "", ""],
    ["", "", "", "", "", "", "algo suelto"],
    ["Pepe", "", "muchos", "", "", "no", ""],
  ];
  const roles = ["nombre", "apellidos", "pax", "ninos", "nueva", "nueva", "nueva"];
  const cols = [
    { index: 4, column: { id: "m", type: "number" } },
    { index: 5, column: { id: "b", type: "check" } },
    { index: 6, column: { id: "n", type: "text" } },
  ];
  const { rows, errors } = rowsFromSheet(sheet, roles, cols);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { nombre: "Ana", apellidos: "López", pax: 2, ninos: 0, movil: "", extra: { m: 3, b: true, n: "llega tarde" } });
  assert.equal(rows[1].pax, 4);
  assert.equal(rows[1].ninos, 2);
  assert.equal(rows[2].pax, 1);
  assert.equal(rows[2].extra.b, false);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /Fila 4/);
  assert.match(errors[1], /muchos/);
  assert.equal(fullKey(rows[0]), "ana lopez");
});

test("lista: las ideas de columnas llevan los nombres de la pareja", () => {
  const c = suggestedColumn(SUGGESTED.find((s) => s.key === "lado"), ["Lucía", "Martín"]);
  assert.deepEqual(c.options, ["De Lucía", "De Martín", "De los dos"]);
  assert.match(c.id, /^c[a-z0-9]+$/);
});

test("lista: una fila con nombre y apellidos se une sola a quien contesta con ese nombre", async () => {
  const { matchAnswers } = await import("../../pareja/js/emparejar.js");
  const groups = [
    { id: "a", name: "Carmen Ortega Ruiz", guests: [], answer: null, extra: { _nombre: "Carmen", _apellidos: "Ortega Ruiz" } },
    { id: "b", name: "Javier Molina", guests: [], answer: null, extra: { _nombre: "Javier", _apellidos: "Molina" } },
  ];
  const [m] = matchAnswers([{ name: "Carmen Ortega", payload: {} }], groups);
  assert.equal(m.group.id, "a");
  assert.equal(m.kind, "seguro");
  const [n] = matchAnswers([{ name: "Carmen", payload: {} }], groups);
  assert.equal(n.kind, "sugerencia"); // solo el nombre de pila nunca es seguro
});
