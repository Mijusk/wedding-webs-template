// Lee los QR que hacemos como los leería un móvil (norma ISO/IEC 18004), con un lector escrito aparte: si
// un cartel ya impreso no se pudiera leer, no tendría arreglo el día de la boda.
import { test } from "node:test";
import assert from "node:assert/strict";
import { qrMatrix, qrSvg } from "../../lib/qr.js";
import { albumUrl } from "../../lib/album.js";

// Tablas de la norma para lo que usamos: [códigos de corrección por bloque, [datos de cada bloque]]
const BLOCKS = {
  "3M": [26, [44]], "3Q": [18, [17, 17]], "4M": [18, [32, 32]], "4Q": [26, [24, 24]], "5M": [24, [43, 43]], "5Q": [18, [15, 15, 16, 16]],
  "6M": [16, [27, 27, 27, 27]], "6Q": [24, [19, 19, 19, 19]],
};
const LEVEL = { 1: "L", 0: "M", 3: "Q", 2: "H" };
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
const EXP = [1]; for (let i = 1; i < 255; i++) { const v = EXP[i - 1] << 1; EXP[i] = v > 255 ? v ^ 0x11d : v; }
const LOG = []; EXP.forEach((v, i) => { LOG[v] = i; });
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function read(m) {
  const n = m.length, v = (n - 17) / 4;
  // Las tres esquinas y las líneas de medida
  const ring = (cx, cy) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) assert.equal(Boolean(m[cy + dy][cx + dx]), Math.max(Math.abs(dx), Math.abs(dy)) !== 2, "esquina"); };
  ring(3, 3); ring(n - 4, 3); ring(3, n - 4);
  for (let i = 8; i < n - 8; i++) { assert.equal(Boolean(m[6][i]), i % 2 === 0); assert.equal(Boolean(m[i][6]), i % 2 === 0); }
  // Formato: las dos copias tienen que decir lo mismo
  const a = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const b = [...Array.from({ length: 8 }, (_, i) => [n - 1 - i, 8]), ...Array.from({ length: 7 }, (_, i) => [8, n - 7 + i])];
  const bits = (list) => list.reduce((s, [x, y], i) => s | ((m[y][x] ? 1 : 0) << i), 0) ^ 0x5412;
  assert.equal(bits(a), bits(b), "las dos copias del formato");
  let rem = bits(a); for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  assert.equal(rem, 0, "el formato cuadra");
  const level = LEVEL[bits(a) >> 13], mask = MASKS[(bits(a) >> 10) & 7];
  assert.ok(m[n - 8][8], "módulo siempre oscuro");
  const align = v > 1 ? [6, n - 7] : [];
  const fixed = (x, y) => (x < 9 && y < 9) || (x > n - 9 && y < 9) || (x < 9 && y > n - 9) || x === 6 || y === 6
    || align.some((cx) => align.some((cy) => !((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) && Math.abs(x - cx) < 3 && Math.abs(y - cy) < 3));
  const stream = [];
  let up = true;
  for (let x = n - 1; x > 0; x -= 2) {
    if (x === 6) x--;
    for (let k = 0; k < n; k++) { const y = up ? n - 1 - k : k; for (const c of [x, x - 1]) if (!fixed(c, y)) stream.push(Boolean(m[y][c]) !== (mask(c, y) === 0) ? 1 : 0); }
    up = !up;
  }
  const words = Array.from({ length: Math.floor(stream.length / 8) }, (_, i) => stream.slice(i * 8, i * 8 + 8).reduce((s, x) => (s << 1) | x, 0));
  const [ecc, sizes] = BLOCKS[`${v}${level}`];
  const blocks = sizes.map(() => []);
  let at = 0;
  for (let i = 0; i < Math.max(...sizes); i++) blocks.forEach((bl, j) => { if (i < sizes[j]) bl.push(words[at++]); });
  for (let i = 0; i < ecc; i++) blocks.forEach((bl) => bl.push(words[at++]));
  assert.equal(at, words.length, "no sobra ni falta nada");
  for (const bl of blocks) for (let s = 0; s < ecc; s++) assert.equal(bl.reduce((acc, w) => mul(acc, EXP[s]) ^ w, 0), 0, "la corrección de errores cuadra");
  const data = blocks.flatMap((bl, j) => bl.slice(0, sizes[j])).flatMap((w) => Array.from({ length: 8 }, (_, i) => (w >> (7 - i)) & 1));
  const take = (k) => data.splice(0, k).reduce((s, x) => (s << 1) | x, 0);
  assert.equal(take(4), 4, "modo texto");
  const length = take(8);
  return { text: new TextDecoder().decode(new Uint8Array(Array.from({ length }, () => take(8)))), level, version: v };
}

test("el QR de las mesas se lee y lleva a su álbum", () => {
  for (const site of ["https://weddingwebstudio.es", "https://www.weddingwebstudio.es", "http://localhost:3000"]) {
    for (let i = 0; i < 60; i++) {
      const code = Array.from({ length: 10 }, (_, k) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[(i * 7 + k * k * 3 + k * i) % 31]).join("");
      const url = albumUrl(site, code), r = read(qrMatrix(url, { ecc: "Q" }));
      assert.equal(r.text, url);
      assert.equal(r.level, "Q", "aguanta que se tape o manche una cuarta parte");
    }
  }
  for (let mask = 0; mask < 8; mask++) assert.equal(read(qrMatrix("https://weddingwebstudio.es/fotos/ABCDEFGH23", { ecc: "Q", mask })).text, "https://weddingwebstudio.es/fotos/ABCDEFGH23");
});
test("el QR lleva su margen en blanco", () => {
  assert.match(qrSvg("https://weddingwebstudio.es/fotos/ABCDEFGH23", { margin: 4, ecc: "Q" }), /viewBox="0 0 41 41"/);
});
