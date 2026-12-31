// Fotos y vídeos de los invitados (el QR de las mesas): límites y textos que comparten la página de los
// invitados (/fotos/<código>), el panel de la pareja, el panel de Luis y el servidor (api/album.js).
// Cómo funciona todo: docs/ALBUM.md.

const MB = 1024 * 1024;

export const LIMITS = {
  photoBytes: 40 * MB,
  videoBytes: 1000 * MB,      // un minuto en 4K ocupa unos 400 MB, y el iPhone lo convierte al subirlo y puede doblar
  videoSeconds: 60,
  videoMargin: 2,             // 60,9 s en el móvil se ve como «1:00»: no se rechaza por eso
  thumbBytes: 300 * 1024,
  perRequest: 20,             // archivos que se preparan en cada petición
  partBytes: 6 * MB,          // los archivos grandes se suben en trozos de este tamaño (el mínimo del almacén es 5)
  multipartFrom: 12 * MB,     // a partir de aquí, en trozos: si se corta la cobertura no se empieza de cero
  nameChars: 60,
};

// Solo formatos de foto y vídeo de móviles. La clave es la extensión con la que se guarda.
export const TYPES = {
  jpg: { kind: "foto", mime: "image/jpeg" },
  png: { kind: "foto", mime: "image/png" },
  webp: { kind: "foto", mime: "image/webp" },
  heic: { kind: "foto", mime: "image/heic" },
  gif: { kind: "foto", mime: "image/gif" },
  mp4: { kind: "video", mime: "video/mp4" },
  mov: { kind: "video", mime: "video/quicktime" },
};

// Qué es de verdad un archivo, por sus primeros bytes (el nombre y el tipo que dice el móvil pueden mentir).
export function sniffMedia(b) {
  if (!b || b.length < 12) return null;
  const ascii = (i, n) => String.fromCharCode(...b.subarray(i, i + n));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && ascii(1, 3) === "PNG") return "png";
  if (ascii(0, 4) === "GIF8") return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "webp";
  const box = ascii(4, 4);
  if (box === "ftyp") {
    const brand = ascii(8, 4);
    if (/^(heic|heix|heim|heis|hevc|hevx|mif1|msf1|avif|avis)$/.test(brand)) return /^avi/.test(brand) ? null : "heic";
    if (brand === "qt  ") return "mov";
    if (/^(isom|iso\d|mp4\d|mp4v|avc1|M4V |M4VH|M4VP|3gp.|3g2.|3ge.|3gg.|MSNV|mmp4|dash|f4v |hvc1|XAVC)$/i.test(brand)) return "mp4";
    return null; // audio (M4A), Canon CR3…
  }
  if (/^(moov|mdat|wide|free|skip|pnot)$/.test(box)) return "mov"; // QuickTime antiguo, sin cabecera ftyp
  return null;
}

export const isTooLong = (seconds) => Number.isFinite(seconds) && seconds > LIMITS.videoSeconds + LIMITS.videoMargin;

// ¿Se puede subir? Devuelve null o el motivo (los textos, en album/js/textos.js).
export function whyNot({ ext, bytes, seconds }) {
  const type = TYPES[ext];
  if (!type) return "tipo";
  if (!(bytes > 0)) return "vacio";
  if (type.kind === "foto") return bytes > LIMITS.photoBytes ? "foto_grande" : null;
  if (isTooLong(seconds)) return "largo";
  return bytes > LIMITS.videoBytes ? "video_grande" : null;
}

// «1,2 GB», «350 MB», «80 KB». En miles, como lo cuentan los móviles y como lo cobra el almacén.
export function sizeText(bytes) {
  const n = Number(bytes) || 0;
  const f = (v, d) => v.toLocaleString("es-ES", { maximumFractionDigits: d });
  if (n >= 1e9) return `${f(n / 1e9, 1)} GB`;
  if (n >= 1e6) return `${f(n / 1e6, 0)} MB`;
  return `${f(Math.max(n / 1e3, n ? 1 : 0), 0)} KB`;
}

export const countText = (photos, videos) => [
  photos || !videos ? `${photos.toLocaleString("es-ES")} ${photos === 1 ? "foto" : "fotos"}` : "",
  videos ? `${videos.toLocaleString("es-ES")} ${videos === 1 ? "vídeo" : "vídeos"}` : "",
].filter(Boolean).join(" y ");

// El código del QR: 10 letras y números sin los que se confunden (0, O, 1, I, L). Admite minúsculas y guiones.
export const CODE = /^[A-HJKMNP-Z2-9]{10}$/;
export const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const albumUrl = (site, code) => `${String(site || "").replace(/\/+$/, "")}/fotos/${code}`;

// Nombre con el que la pareja se descarga cada archivo: por orden de cuándo se hizo y de quién es. No cambia
// aunque lleguen más fotos: así, si la descarga se corta, al repetirla se salta las que ya están.
//   «2027-05-22 18.42.07 · Marta · 3f9a1b2c0000.jpg»
export function downloadName(m) {
  const when = new Date(m.taken_at || m.created_at);
  const stamp = Number.isNaN(when.getTime()) ? "sin fecha"
    : when.toLocaleString("sv-SE", { timeZone: "Europe/Madrid" }).replace(/:/g, ".");
  const who = String(m.guest_name || "").normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f\u007f.]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return [stamp, who, String(m.id || "").replace(/-/g, "").slice(0, 12)].filter(Boolean).join(" · ") + `.${m.ext}`;
}

export const longDate = (d, { year = false } = {}) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`)
  .toLocaleDateString("es-ES", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
