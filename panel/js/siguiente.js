// «Siguiente paso»: lo que toca hacer ahora con una pareja, según cómo esté de verdad (contacto,
// pedido, pagos, su web, fotos, propuestas y cambios). Lo usan la ficha del contacto, la del
// cliente y el editor de la boda, así las tres dicen siempre lo mismo. Sin acceso a la base:
// recibe los datos y devuelve { key, title, text, tone, actions: [clave, …] }; cada pantalla
// convierte las claves en botones (ver docs/MAPA-PANEL.md › Siguiente paso).

const ACTIVE = (o) => o && !["cancelado", "reembolsado", "borrador"].includes(o.status);
const PUBLISHED = ["publicada", "archivada"];

// El pedido que manda: el más reciente que siga vivo.
export const currentOrder = (orders = []) => orders.find(ACTIVE) || null;

// Rondas de cambios de la tarifa del pedido: 0 = Esencial (se publica tal cual), null = las que se
// acuerden (Completa), un número = las incluidas (Atelier). undefined = no se sabe (sin pedido).
export function roundsOf(order) {
  const line = order?.order_lines?.find((l) => l.product) || null;
  if (!line) return undefined;
  return line.product.revision_rounds ?? null;
}

export const planName = (order) => order?.order_lines?.find((l) => l.product)?.product?.name || null;

export function paidOf(order) {
  if (!order) return 0;
  if (Array.isArray(order.payments)) {
    return order.payments.filter((p) => ["pagado", "reembolso_parcial"].includes(p.status))
      .reduce((a, p) => a + p.amount_cents - (p.refunded_cents || 0), 0);
  }
  return order.paid_cents || 0;
}

export function nextStep({ lead = null, client = null, order = null, wedding = null, hasPhotos = false, proposals = [], requests = [] } = {}) {
  const pending = requests.filter((r) => r.status === "pendiente");
  const step = (key, title, text, actions = [], tone = "todo") => ({ key, title, text, actions, tone });

  if (lead?.status === "perdido" && !order && !wedding) {
    return step("perdido", "Contacto perdido", lead.lost_reason ? `Motivo: ${lead.lost_reason}.` : "", [], "off");
  }

  // Con la web ya publicada solo quedan los cambios que pidan después.
  if (wedding && PUBLISHED.includes(wedding.status)) {
    if (pending.length) return step("cambios", "Tiene cambios pendientes", countText(pending.length), ["ver-cambios"]);
    return step("hecho", "Todo hecho", "Su web está publicada. Si piden algo, saldrá aquí.", ["abrir-web"], "ok");
  }

  // Aún no hay ficha de cliente: estamos hablando con ellos.
  if (!client && !order && !wedding) {
    if (!lead) return step("hecho", "Sin nada pendiente", "", [], "off");
    if (lead.status === "nuevo" && !lead.reserved_at) {
      return step("escribir", "Escríbeles", "Acaban de llegar. Un WhatsApp hoy multiplica las ventas.", lead.phone ? ["whatsapp", "email"] : ["email"]);
    }
    if (lead.reserved_at || ["esperando_pago", "ganado"].includes(lead.status)) {
      return step("cliente", "Hazlos clientes", "Ya quieren su web. Crea su ficha de cliente y, después, su pedido.", ["convertir"]);
    }
    return step("seguir", "Haz el seguimiento",
      lead.next_action ? `Próxima acción: ${lead.next_action}.` : "Apunta la próxima acción para que no se enfríe.", ["proxima-accion"]);
  }

  if (!order) {
    if (!wedding) return step("pedido", "Crea su pedido", "Con la tarifa que han elegido. Desde el pedido les mandas dónde pagar.", ["nuevo-pedido"]);
    // Web sin pedido (creada a mano): se puede trabajar, pero sin propuestas ni cobros.
    if (!hasPhotos) return step("fotos", "Sube sus fotos", "Mientras no las subas, su web lleva las fotos de ejemplo.", ["ir-fotos"]);
    return step("publicar", "Publícala", "Esta web no tiene pedido enlazado: no hay propuestas ni cobros.", ["publicar"]);
  }

  if (paidOf(order) < order.total_cents) {
    return step("pago", "Falta el pago", `Pedido ${order.number || ""}: faltan ${eur(order.total_cents - paidOf(order))}. Mándales el enlace o apunta el pago si ya te lo han hecho.`.replace("  ", " "),
      ["enlace-pago", "apuntar-pago"]);
  }
  if (!wedding) return step("web", "Crea su web", "Ya han pagado. Sale con lo que probaron en el escaparate.", ["crear-web"]);
  if (!hasPhotos) return step("fotos", "Sube sus fotos", "Te las mandan por WhatsApp o email. Mientras tanto, su web lleva las de ejemplo.", ["ir-fotos"]);
  const rounds = roundsOf(order);
  // Antes de la primera propuesta, lo que mandan (las respuestas de Atelier, «¿algo que debamos
  // saber?») es el encargo: se tiene en cuenta y se manda la propuesta, que lo marca como hecho.
  if (pending.length && !proposals.length && rounds !== 0) {
    return step("propuesta", "Manda la propuesta", `Os han contado ${pending.length === 1 ? "1 cosa" : `${pending.length} cosas`} para la propuesta (en «Propuestas y cambios»). Prepárala y mándasela.`, ["ver-cambios", "mandar-propuesta"]);
  }
  if (pending.length) return step("cambios", "Tiene cambios pendientes", countText(pending.length), ["ver-cambios"]);

  if (rounds === 0) return step("publicar", "Publícala", "Su tarifa es «tal cual»: con sus datos y sus fotos, ya se puede publicar.", ["publicar"]);

  const latest = proposals[0] || null;
  if (!latest) return step("propuesta", "Manda la propuesta", "Cuando la tengas lista, mándasela: la ven en su seguimiento y la aprueban o piden cambios.", ["mandar-propuesta"]);
  if (latest.approved_at) return step("publicar", "Publícala", `Aprobaron la propuesta ${latest.number}. Ya se puede publicar.`, ["publicar"], "ok");
  const doneAfter = requests.some((r) => r.status !== "pendiente" && r.created_at > latest.sent_at);
  if (doneAfter) return step("propuesta", "Manda la propuesta", `Ya has hecho los cambios que pidieron sobre la propuesta ${latest.number}: mándales la siguiente.`, ["mandar-propuesta"]);
  return step("esperando", "Esperando a la pareja", `Les mandaste la propuesta ${latest.number}. Falta que la aprueben o pidan cambios.`, ["recordar"], "wait");
}

const countText = (n) => (n === 1 ? "Han pedido 1 cambio. Hazlo y márcalo como hecho." : `Han pedido ${n} cambios. Hazlos y márcalos como hechos.`);
const eur = (cents) => (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
