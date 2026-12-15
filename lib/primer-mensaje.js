// El primer WhatsApp de Luis a una pareja que acaba de dejar su móvil, y lo que lo rodea.
// Lo usan el aviso a Luis (api/_lib/avisos.js, botón «Escribir por WhatsApp») y el panel
// (panel/js/mensajes.js). Decidido por el panel de expertos del 13/12/2026: contestar en menos
// de 5 minutos, con su web y una sola pregunta.
//
// when: lo que contestaron a «¿Para cuándo es la boda?» nada más ver su web (studio/app/after.js):
// "2027-09", "mas_adelante" o "no_sabemos". Vacío si no contestaron.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
  "octubre", "noviembre", "diciembre"];

export const WHEN_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const validWhen = (w) => WHEN_RE.test(w || "") || w === "mas_adelante" || w === "no_sabemos";

// "2027-09" -> "septiembre de 2027"; "mas_adelante" -> "más adelante"; "no_sabemos" -> "aún sin fecha".
export function whenLabel(when) {
  const m = WHEN_RE.exec(when || "");
  if (m) return `${MESES[Number(m[2]) - 1]} de ${m[1]}`;
  if (when === "mas_adelante") return "más adelante";
  if (when === "no_sabemos") return "aún sin fecha";
  return "";
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Saludo a los dos («Amanda y Marcos»): no sabemos quién de la pareja lo lee.
export function coupleNames(lead) {
  const a = String(lead.partner_a || "").trim(), b = String(lead.partner_b || "").trim();
  if (a && b) return `${a} y ${b}`;
  return String(lead.names || a || b || "").trim();
}

// El mensaje, con una sola pregunta según lo que ya sabemos.
//   · sin fecha            -> «¿Para cuándo es la boda?»
//   · con mes o fecha       -> «¿Dónde lo celebráis?» (o, si ya sabemos el sitio, «¿Qué es lo que más os ha gustado?»)
//   · «aún no lo sabemos»   -> «Sin prisa con la fecha. ¿Qué es lo que más os ha gustado?»
export function firstMessage(lead, web = "") {
  const hola = `¡Hola, ${coupleNames(lead) || "pareja"}! Soy Luis, de WeddingWebs.`;
  const suWeb = web ? ` Aquí tenéis la web que acabáis de probar: ${web}` : " He visto que acabáis de probar vuestra web de boda.";
  const oferta = "Si os gusta, os la dejo lista con vuestros datos en 3 días.";
  const date = /^\d{4}-\d{2}-\d{2}/.test(lead.wedding_date || "") ? lead.wedding_date.slice(0, 7) : "";
  const when = date || lead.wedding_when || "";
  let cierre;
  if (WHEN_RE.test(when)) {
    const where = String(lead.venue || lead.city || "").trim();
    cierre = `¡${cap(whenLabel(when))}, qué bien! ${oferta} ${where ? "¿Qué es lo que más os ha gustado?" : "¿Dónde lo celebráis?"}`;
  } else if (when === "no_sabemos") {
    cierre = `${oferta} Sin prisa con la fecha. ¿Qué es lo que más os ha gustado?`;
  } else {
    cierre = `${oferta} ¿Para cuándo es la boda?`;
  }
  return `${hola}${suWeb}\n\n${cierre}`;
}

// Seguimientos si no contestan: día 1 (de 10 a 21 h) y día 4. Una pregunta cada uno, y después nada más.
export const FOLLOW_UPS = {
  dia1: "¡Hola de nuevo! Si os ha gustado, os la puedo preparar con vuestra fecha y vuestro sitio, y no pagáis nada hasta verla terminada. ¿Os la preparo?",
  dia4: "Último mensaje, que no quiero ser pesado. Pagáis al final, cuando esté como queréis, y tenéis 7 días de garantía. ¿Os la reservo o lo dejamos aquí?",
  despedida: "¡Sin problema! Mucha suerte con todo.",
};

// Lo que va en el enlace /v/<datos> de su web (lo mismo que trialData del panel, sin la tarjeta).
export function trialWebData(lead) {
  const a = String(lead.partner_a || "").trim(), b = String(lead.partner_b || "").trim();
  const style = lead.style;
  if (!a || !b || !style || style === "a-medida") return null;
  const data = { c: [a, b], s: style };
  const d = /^\d{4}-\d{2}-\d{2}/.test(lead.wedding_date || "") ? lead.wedding_date.slice(0, 10) : "";
  const t = /^\d{2}:\d{2}/.test(lead.wedding_time || "") ? lead.wedding_time.slice(0, 5) : "";
  const v = String(lead.venue || "").trim(), ci = String(lead.city || "").trim();
  if (d) data.d = d;
  if (t) data.t = t;
  if (v) data.v = v;
  if (ci) data.ci = ci;
  if (!d || !t || !v) data.p = 1;
  return data;
}

// Hora de Madrid (0-23). De 23 a 9 h Luis no contesta en minutos: se dice así a la pareja y no se le avisa al móvil.
export function madridHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "numeric", hourCycle: "h23" }).format(now));
}
export const isNight = (now = new Date()) => { const h = madridHour(now); return h >= 23 || h < 9; };

// Los chips de «¿Para cuándo es la boda?»: los próximos 18 meses («mar 2027»), empezando por el que viene.
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
export function monthChoices(now = new Date(), count = 18) {
  const out = [];
  for (let i = 1; i <= count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    out.push({ value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: `${MESES_CORTOS[d.getMonth()]} ${d.getFullYear()}` });
  }
  return out;
}

// «Recordar la promoción» (Luis, 15/12/2026; dice «precio de Navidad», no «de lanzamiento»): para volver a escribir a quien probó su web y no
// contestó. Una vez, amable y sin presionar. launch = lanzamiento de /api/productos ({ active, left,
// hasta }) y prices = { "tal-cual": 59, "con-cambios": 99 } (precios de ahora, en euros). Sin precio
// tachado: se dice «precio de lanzamiento», nunca el normal. Si la promoción no está activa, el texto
// lo avisa entre corchetes para que Luis no lo mande así.
const FECHA_LARGA = (iso) => {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "long" }).format(d);
};
export function promoMessage(lead, { launch = null, prices = {}, web = "", styleName = "" } = {}) {
  const hola = `¡Hola, ${coupleNames(lead) || "pareja"}! Soy Luis, de WeddingWebs 😊`;
  const probasteis = `Hace unos días probasteis vuestra web de boda${styleName ? ` con el estilo ${styleName}` : ""}.`;
  const e = prices["tal-cual"], c = prices["con-cambios"];
  let promo;
  if (launch?.active && e && c) {
    const hasta = FECHA_LARGA(launch.hasta);
    const plazas = Number(launch.left) > 0 ? ` y quedan ${launch.left} plazas` : "";
    // «Precio de Navidad» (Luis, 15/12: «para que no parezca que somos unos novatos»). Si la promoción
    // dura más allá de Reyes (7 de enero), «precio especial».
    const end = new Date(launch.hasta || "");
    const navidad = Number.isNaN(end.getTime()) || end <= new Date(Date.UTC(end.getUTCFullYear() + (end.getUTCMonth() === 11 ? 1 : 0), 0, 7, 23));
    promo = `Os escribo porque tenemos ${navidad ? "precio de Navidad" : "un precio especial"}: la Esencial por ${e} € y la Completa por ${c} €${hasta ? `, hasta el ${hasta}` : ""}${plazas}.`;
  } else {
    promo = "[OJO: el precio de Navidad (lanzamiento en Ajustes) no está activo ahora mismo (Panel › Ajustes). Revisa este texto antes de mandarlo.]";
  }
  const pago = "Y no pagáis nada hasta verla terminada y a vuestro gusto.";
  const suWeb = web ? `Aquí la tenéis otra vez: ${web}\n\n` : "";
  return `${hola} ${probasteis}\n\n${promo} ${pago}\n\n${suWeb}¿Os la preparo?`;
}
