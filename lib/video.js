// Cuánto dura un vídeo, leyendo solo unos bytes de su cabecera (cajas ISO BMFF de MP4 y MOV): no hace
// falta que el navegador sepa abrir el vídeo (un HEVC de iPhone en un Android) ni cargarlo entero.
//
// Lo usan el móvil del invitado (antes de subir) y el servidor (después, con trozos del almacén): el
// límite de 1 minuto no depende de lo que diga el navegador.
//
//   videoInfo(read, size)   read(desde, cuántos) -> Promise<Uint8Array>
//   -> { seconds, takenAt }   seconds = null si no se puede saber

const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u64 = (b, i) => u32(b, i) * 4294967296 + u32(b, i + 4);
const fourcc = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

const MAX_BOXES = 64;          // un archivo normal tiene menos de 10 cajas en el primer nivel
const MAC_EPOCH = 2082844800;  // segundos entre 1904 (QuickTime) y 1970

// Cabecera de la caja que empieza en <at>: { type, header, size } o null si no tiene sentido.
function box(b, i, at, end) {
  if (b.length < i + 8) return null;
  let size = u32(b, i), header = 8;
  const type = fourcc(b, i + 4);
  if (size === 1) {
    if (b.length < i + 16) return null;
    size = u64(b, i + 8);
    header = 16;
  } else if (size === 0) size = end - at; // hasta el final
  if (size < header || at + size > end || !/^[\x20-\x7e\u00a9]{4}$/.test(type)) return null;
  return { type, header, size };
}

async function find(read, from, end, type) {
  let at = from;
  for (let n = 0; n < MAX_BOXES && at + 8 <= end; n++) {
    const b = box(await read(at, Math.min(16, end - at)), 0, at, end);
    if (!b) return null;
    if (b.type === type) return { start: at + b.header, end: at + b.size };
    at += b.size;
  }
  return null;
}

function durationOf(b) {
  // versión (1) + marcas (3) + creación + modificación + escala + duración
  const v1 = b[0] === 1;
  if (b.length < (v1 ? 32 : 20)) return null;
  const created = v1 ? u64(b, 4) : u32(b, 4);
  const scale = u32(b, v1 ? 20 : 12);
  const duration = v1 ? u64(b, 24) : u32(b, 16);
  const unknown = v1 ? duration >= 2 ** 53 : duration === 0xffffffff;
  return {
    scale,
    seconds: scale && duration && !unknown ? duration / scale : null,
    takenAt: created > MAC_EPOCH ? new Date((created - MAC_EPOCH) * 1000) : null,
  };
}

export async function videoInfo(read, size) {
  const none = { seconds: null, takenAt: null };
  try {
    const moov = await find(read, 0, size, "moov");
    if (!moov) return none;
    const mvhd = await find(read, moov.start, moov.end, "mvhd");
    if (!mvhd) return none;
    const info = durationOf(await read(mvhd.start, Math.min(32, mvhd.end - mvhd.start)));
    if (!info) return none;
    if (info.seconds) return { seconds: info.seconds, takenAt: info.takenAt };
    // Vídeo por fragmentos: la duración va en moov > mvex > mehd.
    const mvex = await find(read, moov.start, moov.end, "mvex");
    const mehd = mvex && await find(read, mvex.start, mvex.end, "mehd");
    if (!mehd || !info.scale) return { ...none, takenAt: info.takenAt };
    const h = await read(mehd.start, Math.min(12, mehd.end - mehd.start));
    const d = h[0] === 1 ? u64(h, 4) : u32(h, 4);
    return { seconds: d ? d / info.scale : null, takenAt: info.takenAt };
  } catch {
    return none;
  }
}

// Lector para un File o Blob del navegador (y de Node).
export const blobReader = (blob) => async (from, length) => new Uint8Array(await blob.slice(from, from + length).arrayBuffer());
