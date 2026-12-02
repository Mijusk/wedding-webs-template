// «Su web» para el primer contacto: el mismo enlace que la pareja mandaría a su familia desde el
// escaparate (su web con sus nombres, fecha, lugar y estilo), pero con una tarjeta de WhatsApp con
// sus nombres. Así el primer mensaje no es solo «¿qué os ha parecido?»: les llega su web para mirarla.
//
//   https://<web>/v/<código>  ->  api/_lib/ver.js (dentro de api/boda.js) busca tarjetas/<código>.<datos>.jpg,
//   escribe la tarjeta (título e imagen) y lleva a /studio/#boda=<datos>
//
// La imagen se dibuja aquí, con las fuentes y colores de su plantilla (lib/tarjeta.js, lo mismo que la
// tarjeta de una web publicada), y se sube al cubo público. El código (10 letras y números al azar) es
// lo único que va en el enlace, así queda corto; los datos viajan en el nombre del archivo. Si no se
// puede dibujar, el enlace largo de antes (/v/<datos>), que funciona igual pero sin su tarjeta.
import { storage, siteUrl } from "./supa.js";
import { styles, baseConfig, livePreview, withSamplePhotos, toConfig } from "./catalogo.js";
import { withDefaults } from "/studio/app/wedding.js";
import { lookOf, loadImage, drawShot, toBlob } from "/lib/tarjeta.js";

const BUCKET = "wedding-assets";
const b64 = (obj) => {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
// 10 letras y números al azar (62^10: imposible de adivinar a mano).
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const shortCode = () => [...crypto.getRandomValues(new Uint8Array(10))].map((n) => ABC[n % 62]).join("");
const hhmm = (t) => (/^\d{2}:\d{2}/.test(t || "") ? t.slice(0, 5) : "");

// Lo que va en el enlace (como shareUrl() del escaparate). null si no hay nombres o estilo.
export function trialData(l) {
  const a = String(l.partner_a || "").trim(), b = String(l.partner_b || "").trim();
  const style = l.style || l.trial_config?.styleId;
  if (!a || !b || !style || style === "a-medida") return null;
  const d = /^\d{4}-\d{2}-\d{2}/.test(l.wedding_date || "") ? l.wedding_date.slice(0, 10) : "";
  const t = hhmm(l.wedding_time);
  const v = String(l.venue || "").trim(), ci = String(l.city || "").trim();
  const data = { c: [a, b], s: style };
  if (d) data.d = d;
  if (t) data.t = t;
  if (v) data.v = v;
  if (ci) data.ci = ci;
  if (!d || !t || !v) data.p = 1; // le falta algo: el escaparate lo completa con el ejemplo del estilo
  return data;
}

// El enlace, con la tarjeta si se puede dibujar (si falla, el enlace sirve igual, con la tarjeta general).
const cache = new Map();
export async function trialLink(l) {
  const data = trialData(l);
  if (!data) return null;
  const key = `${l.id}:${b64(data)}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      try {
        const code = await drawAndUpload(l, data);
        return `${siteUrl()}/v/${code}`;
      } catch (e) {
        console.warn("No se ha podido dibujar su tarjeta", e);
        return `${siteUrl()}/v/${b64(data)}`;
      }
    })());
  }
  return cache.get(key);
}

async function drawAndUpload(l, data) {
  const style = (await styles()).find((s) => s.id === data.s);
  if (!style) throw new Error(`No encuentro el estilo ${data.s}`);
  const base = await baseConfig(style.template);
  const wedding = withDefaults(base, { couple: data.c, date: data.d, time: data.t, venue: data.v, city: data.ci, photos: [] });
  const config = await withSamplePhotos(toConfig(base, wedding, style), style.template);
  // En la tarjeta, solo lo que es suyo: sin la fecha ni el lugar del ejemplo.
  if (!data.d) config.event.date = "";
  if (!data.v && !data.ci) config.venue = {};

  const frame = Object.assign(document.createElement("iframe"), { title: "tarjeta", tabIndex: -1 });
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-3000px;top:0;width:1200px;height:800px;border:0;visibility:hidden";
  document.body.append(frame);
  const prev = livePreview(frame, style.template);
  try {
    prev.update({ ...config, event: { ...config.event, date: config.event.date || base.event.date } });
    const doc = await ready(frame, data.c[0]);
    const look = lookOf(doc);
    await Promise.all([look.display, look.names, look.body].map((f) => doc.fonts.load(`64px ${f}`).catch(() => {})));
    const photo = config.event.photo ? await loadImage(doc, new URL(config.event.photo, frame.contentWindow.location.href).href).catch(() => null) : null;
    const blob = await toBlob(drawShot(doc, config, look, photo), "image/jpeg");
    const code = shortCode();
    await storage.upload(BUCKET, `tarjetas/${code}.${b64(data)}.jpg`, blob);
    return code;
  } finally {
    prev.destroy();
    frame.remove();
  }
}

function ready(frame, name) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const check = async () => {
      const doc = frame.contentDocument;
      // Lista cuando ya pinta su config (sus nombres), no el ejemplo de la plantilla.
      if (doc?.readyState === "complete" && doc.querySelector("#app")?.children.length && doc.body.textContent.includes(name)) {
        await doc.fonts.ready;
        await new Promise((r) => setTimeout(r, 500)); // tema de color y fuentes rezagadas
        return resolve(doc);
      }
      if (Date.now() - t0 > 12000) return reject(new Error("la plantilla no termina de cargar"));
      setTimeout(check, 120);
    };
    check();
  });
}
