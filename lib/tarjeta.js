// Tarjeta de WhatsApp (1200×630) e icono con las iniciales, dibujados con las fuentes y colores de
// la plantilla. La usan herramientas/compartir.js (web publicada) y el panel (enlace de la prueba).
export const W = 1200, H = 630, ICON = 192;

// Colores y fuentes de la plantilla, leídos de sus propios tokens CSS.
export function lookOf(doc) {
  const css = getComputedStyle(doc.body);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const display = v("--font-display", "Georgia, serif");
  return {
    paper: v("--paper", "#faf8f4"),
    ink: v("--ink", "#222"),
    muted: v("--muted", "#777"),
    accent: v("--accent", "#8b5a3c"),
    line: v("--line", "#ddd"),
    display,
    names: v("--font-script", display), // Postal escribe los nombres a pluma
    body: v("--font-body", "system-ui, sans-serif"),
  };
}

export function loadImage(doc, src) {
  return new Promise((resolve, reject) => {
    const img = doc.createElement("img");
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("no se pudo leer la foto"));
    img.src = src;
  });
}

export const dateLine = ({ event, locale = "es-ES" }) => {
  const s = new Date(`${event.date.slice(0, 10)}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return s;
};

// Imagen 1200×630: la foto a la izquierda, sin tapar caras, y a la derecha los nombres con las
// fuentes y colores de la plantilla. Si WhatsApp la recorta a un cuadrado central, se ven las dos mitades.
export function drawShot(doc, config, look, photo) {
  const c = doc.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const split = photo ? W / 2 : 0;
  g.fillStyle = look.paper;
  g.fillRect(0, 0, W, H);
  if (photo) cover(g, photo, 0, 0, split, H, config.event.photoFocus);

  const px = split + 30, pw = W - split - 60;
  g.strokeStyle = look.accent; g.globalAlpha = .45; g.lineWidth = 1.5;
  g.strokeRect(px, 30, pw, H - 60);
  g.globalAlpha = 1;

  const [a, b] = config.event.couple;
  const mid = split + (W - split) / 2;
  const maxW = pw - 90;
  g.textAlign = "center"; g.textBaseline = "alphabetic";

  // Nombres en dos líneas ("Lucía" / "& Martín"), del mismo tamaño, lo más grandes que quepan.
  const size = Math.min(fit(g, a, look.names, 116, maxW), fit(g, `& ${b}`, look.names, 116, maxW));
  const lead = size * 1.02;
  const block = 22 + 40 + lead * 2 + 34 + 40 + 38; // altura aproximada de todo el texto
  let y = (H - block) / 2 + 18;

  g.fillStyle = look.accent;
  g.font = `600 19px ${look.body}`;
  g.letterSpacing = "6px";
  g.fillText("NOS CASAMOS", mid + 3, y);
  g.letterSpacing = "0px";

  y += 26 + lead * 0.82;
  g.fillStyle = look.ink;
  g.font = `400 ${size}px ${look.names}`;
  g.fillText(a, mid, y);
  y += lead;
  g.fillText(`& ${b}`, mid, y);

  y += 44;
  g.fillStyle = look.accent;
  const place0 = config.venue?.city || config.venue?.name || "";
  if (config.event.date || place0) g.fillRect(mid - 30, y, 60, 1.5); // sin fecha ni lugar, sin raya suelta
  y += 56;
  g.fillStyle = look.ink;
  g.font = `500 32px ${look.body}`;
  // Sin fecha (una prueba solo con los nombres): el lugar sube a su sitio.
  if (config.event.date) g.fillText(dateLine(config), mid, y);
  else y -= 40;
  const place = config.venue?.city || config.venue?.name || "";
  if (place) {
    g.fillStyle = look.muted;
    g.font = `400 26px ${look.body}`;
    g.fillText(place, mid, y + 40);
  }
  return c;
}

// Icono 192×192: las iniciales en la fuente de la plantilla sobre su color de acento.
export function drawIcon(doc, config, look) {
  const c = doc.createElement("canvas");
  c.width = c.height = ICON;
  const g = c.getContext("2d");
  g.fillStyle = look.accent;
  g.beginPath(); g.roundRect(0, 0, ICON, ICON, 40); g.fill();
  const [a, b] = config.event.couple;
  const text = `${a[0]}&${b[0]}`;
  g.fillStyle = look.paper;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `400 ${fit(g, text, look.display, 96, ICON - 44)}px ${look.display}`;
  g.fillText(text, ICON / 2, ICON / 2 + 6);
  return c;
}

export function fit(g, text, family, start, maxW) {
  let size = start;
  for (; size > 20; size -= 2) {
    g.font = `400 ${size}px ${family}`;
    if (g.measureText(text).width <= maxW) break;
  }
  return size;
}

// Como object-fit: cover, respetando photoFocus ("50% 30%") si la boda lo tiene.
export function cover(g, img, x, y, w, h, focus = "50% 50%") {
  const [fx, fy] = String(focus).split(/\s+/).map((p) => (parseFloat(p) || 50) / 100).concat(0.5).slice(0, 2);
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / s, sh = h / s;
  g.drawImage(img, (img.naturalWidth - sw) * fx, (img.naturalHeight - sh) * fy, sw, sh, x, y, w, h);
}

// JPEG en buena calidad; WhatsApp no muestra imágenes de más de unos 600 KB, así que solo baja
// la calidad si hace falta para quedarse por debajo de 300 KB.
export async function toBlob(canvas, type) {
  if (type !== "image/jpeg") return new Promise((r) => canvas.toBlob(r, type));
  for (const q of [0.92, 0.88, 0.84, 0.8]) {
    const blob = await new Promise((r) => canvas.toBlob(r, type, q));
    if (blob.size <= 300 * 1024 || q === 0.8) return blob;
  }
}
