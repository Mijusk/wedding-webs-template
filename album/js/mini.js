// Miniatura (JPEG de unos 480 px) de una foto o de un fotograma de un vídeo, para que el álbum de la pareja
// cargue rápido. Si el navegador no sabe abrir el archivo (un HEIC en Android), no hay miniatura y ya está.
const SIDE = 480;

const limit = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error("tarda")), ms))]);

function draw(source, w, h) {
  if (!w || !h) return null;
  const k = Math.min(1, SIDE / Math.min(w, h)); // el lado corto a 480: en cuadrado se ve nítida
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob((b) => { c.width = c.height = 0; r(b); }, "image/jpeg", 0.72));
}

async function photo(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await limit(img.decode(), 15000);
    return await draw(img, img.naturalWidth, img.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}

async function video(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  const event = (name) => new Promise((yes, no) => { v.addEventListener(name, yes, { once: true }); v.addEventListener("error", () => no(new Error("vídeo")), { once: true }); });
  try {
    Object.assign(v, { muted: true, playsInline: true, preload: "auto" });
    const ready = event("loadeddata");
    v.src = url;
    v.load();
    await limit(ready, 8000);
    const seeked = event("seeked");
    v.currentTime = Math.min(0.6, (v.duration || 1) / 3);
    await limit(seeked, 5000);
    return await draw(v, v.videoWidth, v.videoHeight);
  } finally { v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); }
}

export const makeMini = (file, kind) => (kind === "video" ? video(file) : photo(file));
