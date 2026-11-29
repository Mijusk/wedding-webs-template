import { esc } from "../format.js";

const arrow = `<span class="arrow" aria-hidden="true">→</span>`;
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");

// Hoteles recomendados para los invitados. En el config:
// "hotels": [{ "name": "Hotel X", "url": "https://…", "email": "reservas@…", "note": "A 5 min andando" }]
// y "hotels" en "sections". Sin hoteles, la sección no sale.
export function hotels({ hotels = [], copy = {} }) {
  const list = hotels.filter((h) => h && h.name);
  if (!list.length) return "";
  const t = copy.hotels || {};
  return `
  <section class="section hotels" aria-labelledby="hotels-title">
    <div class="wrap split">
      <header class="hotels__head">
        <p class="eyebrow">${esc(t.eyebrow || "Dónde dormir")}</p>
        <h2 id="hotels-title">${esc(t.title || "Hoteles cerca")}</h2>
        ${t.text ? `<p class="hotels__text">${esc(t.text)}</p>` : ""}
      </header>
      <ul class="hotels__list">
        ${list.map((h, i) => `
        <li class="hotels__item reveal" style="--i:${i % 3}">
          <p class="hotels__name">${esc(h.name)}</p>
          ${h.note ? `<p class="hotels__note">${esc(h.note)}</p>` : ""}
          <p class="hotels__links">
            ${safeUrl(h.url) ? `<a class="link" href="${esc(h.url)}" target="_blank" rel="noopener">${esc(t.web || "Ver el hotel")} ${arrow}</a>` : ""}
            ${h.email ? `<a class="link" href="mailto:${esc(h.email)}">${esc(h.email)}</a>` : ""}
          </p>
        </li>`).join("")}
      </ul>
    </div>
  </section>`;
}
