// Al cerrar su web, la portada la recuerda mientras los nombres sean los suyos (studio/app/quick.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sameCouple } from "../../studio/app/wedding.js";

test("con sus mismos nombres, el botón vuelve a su web", () => {
  assert.ok(sameCouple(["Ana", "Pablo"], ["Ana", "Pablo"]));
  assert.ok(sameCouple(["Ana", "Pablo"], ["Ana ", " Pablo"]));
});

test("si cambian o borran un nombre, se crea otra", () => {
  assert.ok(!sameCouple(["Ana", "Pablo"], ["Ana", "Marcos"]));
  assert.ok(!sameCouple(["Ana", "Pablo"], ["Ana", ""]));
  assert.ok(!sameCouple(["Ana", "Pablo"], ["Pablo", "Ana"]));
});

test("sin haber hecho ninguna web, nunca", () => {
  assert.ok(!sameCouple(null, ["Ana", "Pablo"]));
  assert.ok(!sameCouple(null, ["", ""]));
});
