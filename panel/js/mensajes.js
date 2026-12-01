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
    text: "¡Hola, {nombre}! ¿Qué tal? Soy Luis, de WeddingWebs. ¡Gracias por reservar vuestra web de boda{tarifa}{estilo}!\n\n{enlace}Ahí podéis ver cómo va vuestra web y pedirnos los cambios que queráis. También podéis subir vuestras fotos (las originales, mejor en JPG), el programa del día y hasta qué fecha pueden confirmar los invitados: todo va directo a vuestra web y se hace en un momento desde el móvil. Cuando esté como queréis, también podéis pagar desde ahí.\n\nCualquier cosa, me comentáis por aquí.",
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
export function fillMessage(m, lead, nm = { style: (x) => x, tier: (x) => x }, { link = "" } = {}) {
  const enlace = link ? `Aquí tenéis vuestro enlace, sin contraseña:\n${link}\n\n` : "Os mando vuestro enlace en un momento.\n\n";
  return m.text
    .replace("{nombre}", greetingNames(lead))
    .replace("{enlace}", enlace)
    .replace("{estilo}", lead.style ? ` con el estilo ${nm.style(lead.style)}` : "")
    .replace("{tarifa}", lead.tier ? ` (${nm.tier(lead.tier)})` : "");
}
