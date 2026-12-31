#!/usr/bin/env node
// album/estilos.json: los colores y las letras de cada plantilla, para que la página donde los invitados
// suben sus fotos (y los carteles del QR) vaya a juego con la web de la pareja. Sale del CSS de cada
// plantilla, así que si cambia una, se vuelve a ejecutar.
//   node scripts/estilos-album.mjs              -> escribe el archivo
//   node scripts/estilos-album.mjs --comprobar  -> falla si no está al día o si algo no se lee bien (npm test)
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "album/estilos.json");
const KEYS = ["paper", "ink", "muted", "line", "accent"];

const css = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".css")).sort().map((f) => readFileSync(join(dir, f), "utf8")).join("\n") : "");
// Las variables del primer :root { … } (el aspecto de entrada; las variantes por hora o sección, no).
function vars(text) {
  const out = {};
  for (const m of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:^|[}\s])(?::root|html)\s*\{([^}]*)\}/g)) {
    for (const d of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) out[d[1]] ??= d[2].trim();
  }
  return out;
}
const resolve = (v, all, depth = 0) => (depth > 8 || !v ? v : v.replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, k, alt) => resolve(all[k] ?? alt ?? "", all, depth + 1)));

function rgb(v) {
  const s = String(v || "").trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (m) { const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1); }
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[/,]\s*([\d.]+)(%?))?\s*\)$/i.exec(s);
  return m ? [+m[1], +m[2], +m[3], m[4] ? +m[4] / (m[5] ? 100 : 1) : 1] : null;
}
const over = (c, bg) => c.slice(0, 3).map((x, i) => Math.round(x * c[3] + bg[i] * (1 - c[3]))).concat(1);
const hex = (c) => `#${c.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
const lum = (c) => c.slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const WHITE = [255, 255, 255, 1], BLACK = [20, 18, 16, 1];
const mix = (a, b, k) => a.slice(0, 3).map((x, i) => x + (b[i] - x) * k).concat(1);
// Si un color no se lee bien sobre el fondo, se acerca a la tinta hasta que se lea (AA: 4,5).
function readable(c, paper, ink, min = 4.5) {
  for (let k = 0; k <= 1; k += 0.05) { const t = mix(c, ink, k); if (contrast(t, paper) >= min) return t; }
  return ink;
}

function styleOf(dir, theme) {
  const all = { ...vars(css(join(dir, "css"))), ...(theme ? vars(existsSync(join(dir, `css/themes/${theme}.css`)) ? readFileSync(join(dir, `css/themes/${theme}.css`), "utf8") : "") : {}) };
  const raw = Object.fromEntries(KEYS.map((k) => [k, rgb(resolve(all[`--${k}`], all))]));
  if (!raw.paper || !raw.ink || !raw.accent) return null;
  const paper = raw.paper;
  const ink = over(raw.ink, paper);
  const accent = readable(over(raw.accent, paper), paper, ink);
  const on = [paper, [255, 255, 255, 1], [20, 18, 16, 1]].sort((a, b) => contrast(b, accent) - contrast(a, accent))[0];
  const font = (k) => resolve(all[k] || "", all).replace(/\s+/g, " ").replace(/"/g, "'");
  return {
    paper: hex(paper), ink: hex(ink), muted: hex(readable(over(raw.muted || raw.ink, paper), paper, ink)),
    line: hex(over(raw.line || [...ink.slice(0, 3), 0.2], paper)), accent: hex(accent), on: hex(contrast(paper, accent) >= 4.5 ? paper : on),
    // Para los carteles, que se imprimen sobre papel blanco aunque la web sea oscura.
    print_ink: hex(readable(contrast(ink, WHITE) >= 7 ? ink : paper, WHITE, BLACK, 7)), print_accent: hex(readable(accent, WHITE, BLACK)),
    display: font("--font-display"), body: font("--font-body"),
  };
}

export function build() {
  const studio = JSON.parse(readFileSync(join(ROOT, "studio/studio.json"), "utf8"));
  const out = {}, bad = [];
  for (const s of studio.styles) {
    const url = studio.templates[s.template]?.url || "";
    const dir = existsSync(join(ROOT, "plantillas", s.template)) ? join(ROOT, "plantillas", s.template) : ROOT;
    const st = styleOf(dir, s.theme);
    if (!st) { bad.push(`${s.id} (${url})`); continue; }
    const own = dir === ROOT ? (existsSync(join(ROOT, `fonts/${s.theme}.css`)) ? s.theme : "clasica") : "fonts";
    const fonts = `${dir === ROOT ? "" : `/plantillas/${s.template}`}/fonts/${own}.css`;
    if (!existsSync(join(ROOT, fonts))) bad.push(`${s.id}: no está ${fonts}`);
    const key = s.theme && s.theme !== s.template && dir !== ROOT ? `${s.template}/${s.theme}` : dir === ROOT ? `${s.template}/${s.theme}` : s.template;
    out[key] = { ...st, fonts };
  }
  return { out, bad };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1].replace(/\//g, process.platform === "win32" ? "\\" : "/")) {
  const { out, bad } = build();
  if (bad.length) { console.error(`album/estilos.json: no se pueden leer los colores o letras de:\n  ${bad.join("\n  ")}`); process.exit(1); }
  const text = `{\n${Object.entries(out).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`;
  if (process.argv.includes("--comprobar")) {
    if (!existsSync(OUT) || readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") !== text) { console.error("album/estilos.json no está al día: ejecuta node scripts/estilos-album.mjs"); process.exit(1); }
    console.log("album/estilos.json está al día.");
  } else { writeFileSync(OUT, text); console.log(`album/estilos.json: ${Object.keys(out).length} estilos.`); }
}
