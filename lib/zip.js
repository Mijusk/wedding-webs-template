// ZIP sin comprimir (las fotos y los vídeos ya van comprimidos), sin dependencias.
// Se monta con los archivos como Blob, así el navegador no los tiene que copiar en memoria.
// Cada ZIP debe quedar por debajo de 4 GB (no usa ZIP64): el álbum se reparte en varios.

let table = null;
function crcTable() {
  if (table) return table;
  // 8 tablas («slicing by 8»): unas cinco veces más rápido que byte a byte.
  table = Array.from({ length: 8 }, () => new Uint32Array(256));
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[0][n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) table[k][n] = (table[0][table[k - 1][n] & 255] ^ (table[k - 1][n] >>> 8)) >>> 0;
  return table;
}

// crc: el resultado anterior si se calcula por trozos.
export function crc32(bytes, crc = 0) {
  const t = crcTable();
  let c = ~crc;
  let i = 0;
  for (const end = bytes.length - 7; i < end; i += 8) {
    c ^= bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
    c = t[7][c & 255] ^ t[6][(c >>> 8) & 255] ^ t[5][(c >>> 16) & 255] ^ t[4][c >>> 24]
      ^ t[3][bytes[i + 4]] ^ t[2][bytes[i + 5]] ^ t[1][bytes[i + 6]] ^ t[0][bytes[i + 7]];
  }
  for (; i < bytes.length; i++) c = t[0][(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

// Por trozos de 4 MB, para no cargar un vídeo entero en memoria.
export async function blobCrc32(blob, chunk = 4 * 1024 * 1024) {
  let crc = 0;
  for (let i = 0; i < blob.size; i += chunk) crc = crc32(new Uint8Array(await blob.slice(i, i + chunk).arrayBuffer()), crc);
  return crc;
}

function dosTime(date) {
  // La hora de Madrid: un ZIP no guarda la zona horaria.
  const [d, t] = date.toLocaleString("sv-SE", { timeZone: "Europe/Madrid" }).split(" ");
  const [y, mo, da] = d.split("-").map(Number), [h, mi, s] = t.split(":").map(Number);
  if (!(y >= 1980 && y <= 2107)) return { time: 0, date: 33 };
  return { time: (h << 11) | (mi << 5) | (s >> 1), date: ((y - 1980) << 9) | (mo << 5) | da };
}

function record(size, fields) {
  const b = new Uint8Array(size), v = new DataView(b.buffer);
  for (const [at, bytes, value] of fields) (bytes === 4 ? v.setUint32(at, value, true) : v.setUint16(at, value, true));
  return b;
}

const MAX = 0xffffffff;

// files: [{ name, blob, date }]. Devuelve un Blob application/zip.
export async function makeZip(files) {
  if (files.length > 65000) throw new Error("Demasiados archivos para un solo ZIP.");
  const parts = [], central = [];
  let offset = 0, centralSize = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const crc = f.crc ?? await blobCrc32(f.blob);
    const { time, date } = dosTime(f.date instanceof Date && !Number.isNaN(f.date.getTime()) ? f.date : new Date());
    const common = [[0, 2, 20], [2, 2, 0x0800], [4, 2, 0], [6, 2, time], [8, 2, date], [10, 4, crc], [14, 4, f.blob.size], [18, 4, f.blob.size], [22, 2, name.length]];
    if (offset + f.blob.size + name.length + 30 > MAX) throw new Error("Este ZIP pasaría de 4 GB.");
    parts.push(record(30, [[0, 4, 0x04034b50], ...common.map(([a, b, v]) => [a + 4, b, v])]), name, f.blob);
    const c = record(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common.map(([a, b, v]) => [a + 6, b, v]), [42, 4, offset]]);
    central.push(c, name);
    centralSize += c.length + name.length;
    offset += 30 + name.length + f.blob.size;
  }
  if (offset + centralSize > MAX) throw new Error("Este ZIP pasaría de 4 GB.");
  const end = record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, centralSize], [16, 4, offset]]);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

// Reparte los archivos en grupos que no pasen de <max> bytes (uno más grande que el tope va solo).
export function splitBySize(items, max, sizeOf = (x) => x.bytes) {
  const out = [];
  let group = [], total = 0;
  for (const it of items) {
    const n = Number(sizeOf(it)) || 0;
    if (group.length && total + n > max) { out.push(group); group = []; total = 0; }
    group.push(it);
    total += n;
  }
  if (group.length) out.push(group);
  return out;
}
