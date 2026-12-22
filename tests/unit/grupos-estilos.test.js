// Grupos para filtrar los estilos (studio.json > groups y styles[].group, app/filters.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const studio = JSON.parse(readFileSync(join(ROOT, "studio/studio.json"), "utf8"));

test("cada grupo tiene id, nombre y al menos 3 estilos", () => {
  assert.ok(studio.groups.length >= 5 && studio.groups.length <= 7, "entre 5 y 7 grupos");
  assert.equal(new Set(studio.groups.map((g) => g.id)).size, studio.groups.length, "ids de grupo repetidos");
  for (const g of studio.groups) {
    assert.match(g.id, /^[a-z]+$/, g.id);
    assert.ok(g.name?.trim(), `${g.id} sin nombre`);
    assert.ok(studio.styles.filter((s) => s.group === g.id).length >= 3, `${g.id}: pocos estilos para un filtro`);
  }
});

test("todos los estilos tienen un grupo que existe", () => {
  const ids = new Set(studio.groups.map((g) => g.id));
  const bad = studio.styles.filter((s) => !ids.has(s.group)).map((s) => `${s.id} (${s.group ?? "sin grupo"})`);
  assert.deepEqual(bad, [], `sin grupo válido: ${bad.join(", ")} (añadid "group" en studio.json > styles)`);
});

test("la portada cuenta estilos, con el número del catálogo y nunca escrito a mano", () => {
  const read = (f) => readFileSync(join(ROOT, "studio", f), "utf8");
  assert.match(read("app/main.js"), /Ahora mismo hay \$\{available\.length\} estilos/);
  assert.match(read("app/catalog.js"), /link\.textContent = `Ver \$\{phraseOf\(cat, n\)\}`/);
  assert.match(read("app/filters.js"), /`los \$\{n\} estilos/);
  for (const f of ["index.html", "plantillas.html"]) assert.doesNotMatch(read(f), />[^<]*\b\d+ (plantillas|estilos)/, f);
});
