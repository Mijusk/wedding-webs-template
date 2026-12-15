// Mensajes de WhatsApp y email para los leads. {nombre} es el primer nombre de la pareja.
// Se pueden retocar antes de enviar; si cambias el texto de base, cámbialo aquí.
// El primer contacto y los seguimientos de día 1 y día 4 están en lib/primer-mensaje.js (los usa
// también el aviso a Luis, con su botón «Escribir por WhatsApp»).
import { firstMessage, promoMessage, FOLLOW_UPS } from "../../lib/primer-mensaje.js";

export const MENSAJES = [
  {
    id: "prueba",
    label: "Primer contacto tras la prueba",
    subject: "Vuestra web de boda",
    // Lo escribe firstMessage: su web y una sola pregunta («¿Para cuándo es la boda?» si no lo sabemos).
    text: "",
  },
  {
    id: "reserva",
    label: "Reserva recibida",
    subject: "Vuestra reserva en WeddingWebs",
    text: "¡Hola, {nombre}! ¿Qué tal? Soy Luis, de WeddingWebs. ¡Gracias por reservar vuestra web de boda{tarifa}{estilo}!\n\n{enlace}Ahí podéis ver cómo va vuestra web y pedirnos los cambios que queráis. También podéis subir vuestras fotos (las originales, mejor en JPG), el programa del día y hasta qué fecha pueden confirmar los invitados: todo va directo a vuestra web y se hace en un momento desde el móvil. Cuando esté como queréis, también podéis pagar desde ahí.\n\nCualquier cosa, me comentáis por aquí.",
  },
  { id: "dia1", label: "Seguimiento día 1 (si no contestan)", subject: "¿Habéis podido verla?", text: FOLLOW_UPS.dia1 },
  { id: "dia4", label: "Seguimiento día 4 (el último)", subject: "Vuestra web de boda", text: FOLLOW_UPS.dia4 },
  // Para los que probaron y no contestaron: les recuerda el precio de lanzamiento (lo escribe promoMessage).
  { id: "promo", label: "Recordar la promoción (no contestaron)", subject: "Precio de lanzamiento para vuestra web", text: "" },
  { id: "despedida", label: "Si dicen que lo dejan", subject: "Mucha suerte", text: FOLLOW_UPS.despedida },
  {
    id: "seguimiento",
    label: "Seguimiento",
    subject: "¿Seguimos con vuestra web?",
    text: "¡Hola, {nombre}! ¿Pudisteis pensar lo de la web de boda? Si tenéis cualquier duda sobre estilos, plazos o precio, os la resuelvo por aquí.",
  },
  {
    id: "fotos",
    label: "Pedir fotos y datos",
    subject: "Fotos y datos para vuestra web",
    text: "¡Hola, {nombre}! Ya estoy con vuestra web. Me faltan vuestras fotos (las originales, mejor en JPG), el programa del día y hasta qué fecha pueden confirmar los invitados. Lo podéis subir vosotros en vuestra página, también desde el móvil, y va directo a vuestra web.\n\n{enlace}Cualquier cosa, me comentáis por aquí.",
  },
  { id: "libre", label: "Mensaje libre", subject: "", text: "¡Hola, {nombre}! " },
];

// Saludo a los dos («Amanda y Marcos»): no sabemos quién de la pareja lo lee.
export function greetingNames(lead) {
  const a = String(lead.partner_a || "").trim(), b = String(lead.partner_b || "").trim();
  if (a && b) return `${a} y ${b}`;
  return String(lead.names || a || b || "").trim();
}

// nm = names() de catalogo.js, para escribir «Galería de arte» y «Completa» en vez de sus ids.
// link = su página de seguimiento: ahí ven cómo va, piden cambios, suben fotos y datos, y pagan.
// Al escribir a una reserva, el panel crea su pedido si no lo tiene, así el enlace siempre va dentro.
// web = su web para el primer contacto (panel/js/enlace-prueba.js): va dentro de firstMessage.
// launch y prices: el precio de lanzamiento de ahora (/api/productos), para «Recordar la promoción».
export function fillMessage(m, lead, nm = { style: (x) => x, tier: (x) => x }, { link = "", web = "", launch = null, prices = {} } = {}) {
  if (m.id === "prueba") return firstMessage(lead, web);
  if (m.id === "promo") return promoMessage(lead, { launch, prices, web, styleName: lead.style ? nm.style(lead.style) : "" });
  const enlace = link ? `Aquí tenéis vuestro enlace, sin contraseña:\n${link}\n\n` : "Os mando vuestro enlace en un momento.\n\n";
  return m.text
    .replace("{nombre}", greetingNames(lead))
    .replace("{enlace}", enlace)
    .replace("{estilo}", lead.style ? ` con el estilo ${nm.style(lead.style)}` : "")
    .replace("{tarifa}", lead.tier ? ` (${nm.tier(lead.tier)})` : "");
}
