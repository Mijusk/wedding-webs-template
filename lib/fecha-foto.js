// Cuándo se hizo una foto JPG, según lo que apuntó la cámara (EXIF: DateTimeOriginal). null si no lo dice.
// Sirve para ordenar el álbum por la hora de la boda y no por la de subida.
import { jpegSegments } from "./fotos.js";

export function photoDate(b) {
  try {
    for (const s of jpegSegments(b)) {
      if (s.rest) break;
      if (s.marker !== 0xe1 || String.fromCharCode(...b.subarray(s.start + 4, s.start + 8)) !== "Exif") continue;
      const v = new DataView(b.buffer, b.byteOffset + s.start + 10, Math.min(s.end, b.length) - s.start - 10);
      const le = v.getUint16(0) === 0x4949;
      const find = (ifd, tag) => {
        for (let n = v.getUint16(ifd, le), e = ifd + 2; n > 0; n--, e += 12) if (v.getUint16(e, le) === tag) return e;
        return 0;
      };
      const text = (e) => {
        const n = v.getUint32(e + 4, le), at = n > 4 ? v.getUint32(e + 8, le) : e + 8;
        return Array.from({ length: Math.min(n, 40) }, (_, i) => String.fromCharCode(v.getUint8(at + i))).join("").replace(/\0.*$/s, "").trim();
      };
      const main = v.getUint32(4, le);
      const link = find(main, 0x8769);
      const exif = link && v.getUint32(link + 8, le);
      const at = exif && (find(exif, 0x9003) || find(exif, 0x9004));
      const m = at && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(text(at));
      if (!m || m[1] === "0000") return null;
      const zone = find(exif, 0x9011);
      const offset = zone ? /^[+-]\d\d:\d\d$/.exec(text(zone))?.[0] : null;
      const d = offset ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${offset}`)
        : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]); // sin zona: la del móvil que la sube
      return Number.isNaN(d.getTime()) ? null : d;
    }
  } catch { /* EXIF cortado o raro: sin fecha */ }
  return null;
}
