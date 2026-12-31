// Lo que haría que Vercel no publicase la web, visto antes de subirla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));

test("no hay más de 12 funciones, que es lo que deja el plan Hobby (middleware.js cuenta)", () => {
  const api = readdirSync(join(ROOT, "api"), { recursive: true }).map((f) => String(f).replace(/\\/g, "/")).filter((f) => f.endsWith(".js") && !f.split("/").some((p) => /^[_.]/.test(p)));
  const n = api.length + (existsSync(join(ROOT, "middleware.js")) ? 1 : 0);
  assert.ok(n <= 12, `hay ${n}: ${api.join(", ")} y middleware.js. Mete la nueva dentro de otra.`);
});

test("las funciones y las reescrituras de vercel.json existen", () => {
  for (const f of Object.keys(config.functions)) assert.ok(existsSync(join(ROOT, f)), f);
  for (const { destination } of config.rewrites) {
    const path = destination.split("?")[0];
    assert.ok(existsSync(join(ROOT, path)) || existsSync(join(ROOT, `${path}.js`)), destination);
  }
});
