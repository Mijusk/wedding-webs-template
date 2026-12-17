#!/usr/bin/env node
// Los <link rel="modulepreload"> de studio/index.html: todo lo que importa app/main.js, para que el
// navegador lo pida a la vez y no módulo a módulo (en el móvil, cada vuelta son ~150 ms).
//   node scripts/precarga-modulos.mjs            -> reescribe el bloque en studio/index.html
//   node scripts/precarga-modulos.mjs --comprobar -> falla si el bloque no está al día (npm test)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STUDIO = join(ROOT, "studio");
const HTML = join(STUDIO, "index.html");
const START = "<!-- precarga-modulos: generado por scripts/precarga-modulos.mjs -->";
const END = "<!-- /precarga-modulos -->";

export function moduleGraph(entry) {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/^\s*import\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/gm)) {
      if (!m[1].startsWith(".")) continue;
      const target = resolve(dirname(file), m[1]);
      if (existsSync(target)) walk(target);
    }
  };
  walk(entry);
  return [...seen].map((f) => relative(STUDIO, f).split("\\").join("/"));
}

export function block() {
  const links = moduleGraph(join(STUDIO, "app/main.js")).map((p) => `<link rel="modulepreload" href="${p}">`);
  return [START, ...links, END].join("\n");
}

const html = readFileSync(HTML, "utf8");
const re = new RegExp(`${START}[\\s\\S]*?${END}`);
if (!re.test(html)) { console.error("Falta el bloque precarga-modulos en studio/index.html"); process.exit(1); }
const next = html.replace(re, block());
if (process.argv.includes("--comprobar")) {
  if (next !== html) { console.error("studio/index.html: los modulepreload no están al día. Ejecuta: node scripts/precarga-modulos.mjs"); process.exit(1); }
  console.log("studio/index.html: modulepreload al día.");
} else {
  writeFileSync(HTML, next);
  console.log("studio/index.html: modulepreload escritos.");
}
