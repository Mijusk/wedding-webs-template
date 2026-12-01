// Mensajes de WhatsApp y email para los leads. {nombre} es el primer nombre de la pareja.
// Se pueden retocar antes de enviar; si cambias el texto de base, cámbialo aquí.

export const MENSAJES = [
  {
    id: "prueba",
    label: "Primer contacto tras la prueba",
    subject: "Vuestra web de boda",
    text: "¡Hola, {nombre}! Soy Luis, de WeddingWebs. He visto que habéis probado vuestra web de boda{estilo}. ¿Qué os ha parecido? Si os gusta, os la dejo lista con vuestros datos y fotos en 3 días, con las confirmaciones de los invitados incluidas.",
  },
  {
    id: "reserva",
    label: "Reserva recibida",
    subject: "Vuestra reserva en WeddingWebs",
    text: "¡Hola, {nombre}! ¿Qué tal? Soy Luis, de WeddingWebs. ¡Gracias por reservar vuestra web de boda{tarifa}{estilo}! {enlace}Para empezar necesito tres cosas: vuestras fotos (las originales, mejor en JPG), el programa del día y hasta qué fecha pueden confirmar los invitados. Cualquier duda, me escribís por aquí.",
  },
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
    text: "¡Hola, {nombre}! Ya estoy con vuestra web. Me faltan las fotos (las originales, sin pasar por WhatsApp, que las comprime) y el programa del día. Podéis mandármelas por email o con un enlace de Google Drive o WeTransfer.",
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
// link = su página de seguimiento (si ya tienen pedido): ahí pagan, ven cómo va y piden cambios.
export function fillMessage(m, lead, nm = { style: (x) => x, tier: (x) => x }, { link = "" } = {}) {
  const enlace = link
    ? `Aquí tenéis vuestra página, sin contraseña: podéis pagar, ver cómo va y pedirnos los cambios que queráis. ${link}\n\n`
    : "En un rato os mando vuestro enlace: ahí pagáis, veis cómo va y nos pedís los cambios que queráis. ";
  return m.text
    .replace("{nombre}", greetingNames(lead))
    .replace("{enlace}", enlace)
    .replace("{estilo}", lead.style ? ` con el estilo ${nm.style(lead.style)}` : "")
    .replace("{tarifa}", lead.tier ? ` (${nm.tier(lead.tier)})` : "");
}
