// Carteles del QR de las fotos para imprimir: uno grande (A4) o tarjetas para las mesas (4 por hoja), con
// las letras y los colores de su web. Siempre sobre blanco: gasta menos tinta y el QR se lee mejor.
import { db, siteUrl } from "/panel/js/supa.js";
import { html, raw, render, $, $$ } from "/panel/js/ui.js";
import { qrSvg } from "/lib/qr.js";
import { albumUrl } from "/lib/album.js";

const TEXTS = {
  es: { and: "y", title: "Compartid vuestras fotos", text: "Abrid la cámara del móvil, apuntad aquí y subid las fotos y los vídeos que hagáis hoy.", small: "Sin instalar nada. Solo los vemos nosotros." },
  ca: { and: "i", title: "Compartiu les vostres fotos", text: "Obriu la càmera del mòbil, apunteu aquí i pugeu les fotos i els vídeos que feu avui.", small: "Sense instal·lar res. Només els veiem nosaltres." },
  en: { and: "&", title: "Share your photos", text: "Open your phone camera, point it here and upload the photos and videos you take today.", small: "Nothing to install. Only we can see them." },
};

export default async function carteles({ el, data, weddingId, query, go }) {
  const a = await db.rpc("pareja_album", { p_wedding_id: weddingId });
  if (!a.code) return go("/fotos");
  const size = query.get("tamano") === "cartel" ? "cartel" : "mesas";
  const lang = TEXTS[query.get("idioma")] ? query.get("idioma") : "es";
  const t = TEXTS[lang];
  const styles = await fetch("/album/estilos.json").then((r) => r.json()).catch(() => ({}));
  const s = styles[`${a.template}/${a.theme}`] || styles[a.template] || styles.editorial || {};
  const url = albumUrl(siteUrl(), a.code);
  const plain = `${url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/[^/]+$/, "")}/${a.code.slice(0, 5)}-${a.code.slice(5)}`;
  const [x = "", y = ""] = data.wedding.couple || [];
  const names = `${x} ${t.and} ${y}`.length; // los nombres largos, algo más pequeños para que quepa todo
  const card = html`<article class="poster" style="--names:${names > 26 ? 8 : names > 17 ? 9.6 : 11.5}">
    <h2 class="poster__names">${x}${y ? html` <span>${t.and}</span> ${y}` : ""}</h2>
    <p class="poster__title">${t.title}</p>
    <div class="poster__qr">${raw(qrSvg(url, { margin: 3, color: s.print_ink || "#1f1a24", ecc: "Q" }))}</div>
    <p class="poster__text">${t.text}</p><p class="poster__small">${t.small}<br>${plain}</p></article>`;
  render(el, html`
    ${s.fonts ? html`<link rel="stylesheet" href="${s.fonts}">` : ""}
    <style>@media print { @page { size: A4 portrait; margin: 0; } }</style>
    <div class="page-head no-print">
      <div><h1>Carteles del QR</h1><p>Imprimidlos en papel algo grueso. El QR no cambia, así que se pueden imprimir cuando queráis.</p></div>
      <div class="page-actions">
        <div class="seg" role="group" aria-label="Tamaño"><button type="button" data-size="mesas" aria-pressed="${size === "mesas"}">Tarjetas para las mesas</button><button type="button" data-size="cartel" aria-pressed="${size === "cartel"}">Cartel grande</button></div>
        <label class="album-order">Idioma <select data-lang><option value="es">Castellano</option><option value="ca" ${lang === "ca" ? "selected" : ""}>Català</option><option value="en" ${lang === "en" ? "selected" : ""}>English</option></select></label>
        <a class="btn" href="#/fotos">Volver</a><button class="btn btn--primary" type="button" data-print>Imprimir</button>
      </div>
    </div>
    <p class="small muted no-print">${size === "mesas" ? "Salen 4 por hoja, para cortar por las líneas. En la ventana de imprimir, poned tantas copias como hojas necesitéis." : "Para la entrada, la barra o el photocall."} Antes de imprimirlos todos, escanead uno con vuestro móvil.</p>
    <div class="posters" data-size-now="${size}">${size === "mesas" ? [card, card, card, card] : card}</div>`);
  const sheet = $(".posters", el);
  for (const [k, v] of [["--p-ink", s.print_ink], ["--p-accent", s.print_accent], ["--p-display", s.display], ["--p-body", s.body]]) if (v) sheet.style.setProperty(k, v);
  const to = (patch) => { const q = new URLSearchParams({ tamano: size, idioma: lang, ...patch }); go(`/fotos/carteles?${q}`); };
  $$("[data-size]", el).forEach((b) => b.addEventListener("click", () => to({ tamano: b.dataset.size })));
  $("[data-lang]", el).addEventListener("change", (e) => to({ idioma: e.target.value }));
  $("[data-print]", el).addEventListener("click", () => print());
}
