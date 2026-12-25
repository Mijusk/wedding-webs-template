// «Siguiente paso»: lo que toca hacer ahora con una pareja, según cómo esté de verdad (contacto,
// pedido, pagos, su web, fotos, propuestas y cambios). Lo usan la ficha del contacto, la del
// cliente y el editor de la boda, así las tres dicen siempre lo mismo. Sin acceso a la base:
// recibe los datos y devuelve { key, title, text, tone, actions: [clave, …] }; cada pantalla
// convierte las claves en botones (ver docs/MAPA-PANEL.md › Siguiente paso).
//
// El recorrido (1/12/2026): reservan en el escaparate y entran ya en su página (su ficha y su pedido
// se crean solos al reservar; «Reserva recibida» con su enlace queda para mandárselo al móvil) → en
// su página ven su web, suben fotos, programa y fecha límite y piden cambios → creas su web y les
// mandas versiones → «Me la quedo» → pagan desde su página → publicas.
// Pagan al final: nunca «primero pagáis».

const ACTIVE = (o) => o && !["cancelado", "reembolsado", "borrador"].includes(o.status);
const PUBLISHED = ["publicada", "archivada"];

// El pedido que manda: el más reciente que siga vivo.
export const currentOrder = (orders = []) => orders.find(ACTIVE) || null;

// Rondas de cambios de la tarifa del pedido: 0 = Esencial (se publica tal cual), 2 = Completa, 3 = Atelier,
// null = las que se acuerden. undefined = no se sabe (sin pedido).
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

// «Ya hemos pagado por Bizum o transferencia» desde su página: hay que mirarlo en el banco.
const saysPaid = (r) => r.kind === "consulta" && /^Ya hemos pagado/.test(r.message || "");

export function nextStep({ lead = null, client = null, order = null, wedding = null, hasPhotos = false, proposals = [], requests = [] } = {}) {
  const pending = requests.filter((r) => r.status === "pendiente");
  // Lo que piden para su web (cambios y correcciones). Sus preguntas («Escribidnos») te llegan por email.
  const changes = pending.filter((r) => r.kind !== "consulta");
  const step = (key, title, text, actions = [], tone = "todo") => ({ key, title, text, actions, tone });

  if (lead?.status === "perdido" && !order && !wedding) {
    return step("perdido", "Contacto perdido", lead.lost_reason ? `Motivo: ${lead.lost_reason}.` : "", [], "off");
  }

  // Con la web ya publicada solo quedan los cambios que pidan después.
  if (wedding && PUBLISHED.includes(wedding.status)) {
    if (changes.length) return step("cambios", "Tiene cambios pendientes", countText(changes.length), ["ver-cambios"]);
    return step("hecho", "Todo hecho", "Su web está publicada. Si piden algo, saldrá aquí.", ["abrir-web"], "ok");
  }

  // Han reservado una tarifa en el escaparate: el WhatsApp «Reserva recibida» crea su ficha y su pedido
  // solos y lleva su enlace. Ahí está todo lo demás.
  const wantsIt = lead && (lead.reserved_at || ["esperando_pago", "ganado"].includes(lead.status));
  if (!order && !wedding && wantsIt && lead.tier) {
    return step("enlace", "Mándales su enlace",
      "Un WhatsApp ya escrito con su enlace: su pedido se crea solo, con la tarifa que eligieron. En su página ven su web, piden cambios, suben sus fotos, el programa y la fecha límite, y pagan al final.",
      lead.phone ? ["whatsapp", "email"] : ["email"]);
  }

  // Aún no hay ficha de cliente: estamos hablando con ellos.
  if (!client && !order && !wedding) {
    if (!lead) return step("hecho", "Sin nada pendiente", "", [], "off");
    if (lead.status === "nuevo" && !lead.reserved_at) {
      return step("escribir", "Escríbeles", "Acaban de llegar. Un WhatsApp hoy multiplica las ventas.", lead.phone ? ["whatsapp", "email"] : ["email"]);
    }
    if (wantsIt) {
      return step("cliente", "Hazlos clientes", "Ya quieren su web, pero no sabemos qué tarifa. Crea su ficha y, en ella, su pedido con la tarifa que te digan.", ["convertir"]);
    }
    return step("seguir", "Haz el seguimiento",
      lead.next_action ? `Próxima acción: ${lead.next_action}.` : "Apunta la próxima acción para que no se enfríe.", ["proxima-accion"]);
  }

  if (!order) {
    if (!wedding) return step("pedido", "Crea su pedido", "Con la tarifa que te digan. Después les mandas su enlace: ahí ven su web, piden cambios y pagan al final.", ["nuevo-pedido"]);
    // Web sin pedido (creada a mano): se puede trabajar, pero sin propuestas ni cobros.
    if (!hasPhotos) return step("fotos", "Sube sus fotos", "Mientras no las subas, su web lleva las fotos de ejemplo.", ["ir-fotos"]);
    return step("publicar", "Publícala", "Esta web no tiene pedido enlazado: no hay propuestas ni cobros.", ["publicar"]);
  }

  const due = order.total_cents - paidOf(order);
  // Web incluida (0 €): no hay nada que cobrar, pero falta que acepten las condiciones en su página.
  const toConfirm = due <= 0 && order.status === "pendiente_pago" && Boolean(planName(order)) && !paidOf(order);
  const paid = due <= 0 && !toConfirm;
  const rounds = roundsOf(order);
  const latest = proposals[0] || null;
  const approved = Boolean(order.approved_at || latest?.approved_at);

  // Dicen que ya han pagado por Bizum o transferencia: lo primero, mirarlo y apuntarlo.
  if (!paid && pending.some(saysPaid)) {
    return step("pago-avisado", "Dicen que ya han pagado", `Mira en el banco si te han llegado ${eur(due)} con el concepto ${order.number || "del pedido"} y apunta el pago: les llega la confirmación.`, ["apuntar-pago"]);
  }
  // Se la quedan (o es Esencial, que se entrega tal cual): falta que paguen desde su página.
  if (!paid && (approved || rounds === 0)) {
    const why = approved ? "Dijeron «Me la quedo»." : "Su tarifa es Esencial, se entrega tal cual.";
    if (toConfirm) {
      return step("confirmar", "Falta que la confirmen", `${why} Va incluida (0 €): solo tienen que aceptar las condiciones en su página. No la publiques antes.`,
        wedding ? ["enlace-pago"] : ["enlace-pago", "crear-web"], "wait");
    }
    return step("pago", "Falta el pago", `${why} Faltan ${eur(due)}: pagan desde su página. Si te pagan por Bizum o transferencia, apúntalo.`,
      wedding ? ["enlace-pago", "apuntar-pago"] : ["enlace-pago", "apuntar-pago", "crear-web"], "wait");
  }

  if (!wedding) {
    if (paid) return step("web", "Crea su web", "Ya han pagado. Sale con lo que probaron y con las fotos, el programa y la fecha que hayan puesto en su página.", ["crear-web"]);
    if (changes.length) {
      return step("web", "Crea su web", `Os han pedido ${changes.length === 1 ? "1 cosa" : `${changes.length} cosas`} en su página. Crea su web: te salen en «Propuestas y cambios» para preparar la primera versión.`, ["crear-web"]);
    }
    return step("esperando", "Esperando a la pareja", `${openedText(order)}En su página ven su web, suben sus fotos y sus datos, y piden cambios o dicen «Me la quedo». Lo que hagan sale aquí.`, ["enlace-pago", "crear-web"], "wait");
  }

  // Antes de la primera propuesta, lo que mandan (lo que piden en su página, las respuestas de Atelier)
  // es el encargo: se tiene en cuenta y se manda la propuesta, que lo marca como hecho.
  if (changes.length && !proposals.length && rounds !== 0) {
    return step("propuesta", "Manda la propuesta", `Os han contado ${changes.length === 1 ? "1 cosa" : `${changes.length} cosas`} para su web (en «Propuestas y cambios»). Prepárala y mándasela.`, ["ver-cambios", "mandar-propuesta"]);
  }
  if (changes.length) return step("cambios", "Tiene cambios pendientes", countText(changes.length), ["ver-cambios"]);

  if (approved || rounds === 0) {
    // Ya pagado (si no, sale arriba «Falta el pago»).
    if (!hasPhotos) return step("fotos", "Faltan sus fotos", "Las suben ellos desde su página. Si tardan, mándales otra vez su enlace; o súbelas tú si te las han mandado.", ["enlace-pago", "ir-fotos"]);
    return step("publicar", "Publícala", latest?.approved_at ? `Aprobaron la propuesta ${latest.number} y ya han pagado.` : "Ya han pagado: con sus datos y sus fotos, ya se puede publicar.", ["publicar"], "ok");
  }

  if (!latest) return step("propuesta", "Manda la propuesta", "Prepara la primera versión con sus datos y sus fotos y mándasela: la ven en su página y se la quedan o piden cambios.", ["mandar-propuesta"]);
  const doneAfter = requests.some((r) => r.status !== "pendiente" && r.kind !== "consulta" && r.created_at > latest.sent_at);
  if (doneAfter) return step("propuesta", "Manda la propuesta", `Ya has hecho los cambios que pidieron sobre la propuesta ${latest.number}: mándales la siguiente.`, ["mandar-propuesta"]);
  return step("esperando", "Esperando a la pareja", `Les mandaste la propuesta ${latest.number}. ${openedText(order, latest.sent_at)}Falta que se la queden o pidan cambios.`, ["recordar"], "wait");
}

// Si han abierto su página (lo apunta /api/pedido en el pedido: page_opens, page_last_opened_at).
// since: desde cuándo importa (al mandar una propuesta). Los pedidos de antes de apuntarlo
// (page_tracked_from posterior) no dicen nada si no consta ninguna apertura.
export function openedText(order, since = null) {
  if (!order || order.page_opens == null) return "";
  const last = order.page_last_opened_at;
  if (since) {
    if (last && Date.parse(last) > Date.parse(since)) return "Ya han entrado en su página desde entonces. ";
    return order.page_tracked_from && Date.parse(order.page_tracked_from) <= Date.parse(since) ? "Aún no han entrado en su página desde entonces. " : "";
  }
  if (order.page_opens > 0 && last) {
    return `Han abierto su página ${order.page_opens === 1 ? "1 vez" : `${order.page_opens} veces`} (la última, ${when(last)}). `;
  }
  const known = !order.created_at || !order.page_tracked_from || Date.parse(order.page_tracked_from) <= Date.parse(order.created_at) + 60000;
  return known ? "Aún no han abierto su enlace: si mañana sigue igual, mándaselo otra vez. " : "";
}
const when = (iso) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

const countText = (n) => (n === 1 ? "Han pedido 1 cambio. Hazlo y márcalo como hecho." : `Han pedido ${n} cambios. Hazlos y márcalos como hechos.`);
const eur = (cents) => (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
