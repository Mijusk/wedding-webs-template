// «Pedir a Claude»: un texto listo para pegar en el chat del proyecto con todo lo que hace falta para
// hacer los cambios de una boda (o diseñar una a medida) sin preguntar nada: quiénes son, su plan,
// todo lo que nos han contado (al reservar, en el pedido, en las notas, en las preguntas de Atelier),
// lo que han pedido y el config actual. Claude devuelve el JSON entero para pegarlo en
// Interno › «Avanzado: todos los textos (JSON)» › Aplicar, o, si hace falta tocar el diseño, prepara
// el cambio en el repositorio. Ningún dato que el panel o el seguimiento piden se queda fuera
// (ver docs/MAPA-PANEL.md).
const STATUS = { pendiente: "pendiente", hecho: "hecho", descartado: "descartado" };
export const ATELIER_PREFIX = "Encargo a medida";
export const QUESTIONNAIRE_PREFIX = "Cuestionario de la pareja"; // cuestionario/cuestionario.js
export const isAtelierBrief = (r) => String(r?.message || "").startsWith(ATELIER_PREFIX);
export const isQuestionnaire = (r) => String(r?.message || "").startsWith(QUESTIONNAIRE_PREFIX);
// Lo que nos cuentan de una vez (cuestionario o preguntas de Atelier): no es un cambio que hacer, es el encargo.
export const isBrief = (r) => isAtelierBrief(r) || isQuestionnaire(r);
export const briefLabel = (r) => (isQuestionnaire(r) ? "Su cuestionario" : "Sus respuestas de Atelier");
export const briefText = (r) => String(r?.message || "").replace(isQuestionnaire(r) ? QUESTIONNAIRE_PREFIX : ATELIER_PREFIX, "").trim();

const roundsText = (rounds) => (rounds === 0 ? "sin rondas de cambios de diseño (se publica tal cual)"
  : rounds == null ? "rondas de cambios: las que acordemos" : `${rounds} rondas de cambios de diseño`);

// Lo que la pareja nos ha contado o hemos apuntado nosotros, en el orden en que pasó.
// Lo usan este texto y el editor de la boda (4. Propuestas y cambios › «Lo que nos han contado»).
export function toldItems({ lead = null, order = null, client = null, w = null, leadNotes = [] } = {}) {
  const items = [];
  if (lead?.message) items.push(["Lo que escribieron al reservar o al contactar", lead.message]);
  if (order?.notes) items.push([`Notas del pedido${order.number ? ` ${order.number}` : ""}`, order.notes]);
  if (client?.notes) items.push(["Notas del cliente", client.notes]);
  if (w?.notes) items.push(["Notas internas de la boda", w.notes]);
  const talked = leadNotes.filter((a) => a.body && ["nota", "llamada", "whatsapp", "email"].includes(a.kind));
  if (talked.length) {
    items.push(["Lo hablado con ellos (historial del contacto)", talked
      .map((a) => `- ${String(a.created_at || "").slice(0, 10)} · ${a.title || a.kind}: ${a.body}`).join("\n")]);
  }
  return items;
}

export function claudeBrief({ w, config, plan, rounds, requests = [], proposals = [], lead = null, leadNotes = [], client = null, order = null, publicUrl, previewUrl }) {
  const [a, b] = config.event?.couple || [];
  const briefs = requests.filter(isBrief);
  const atelier = requests.filter(isAtelierBrief);
  const rest = requests.filter((r) => !isBrief(r));
  const pending = rest.filter((r) => r.status === "pendiente");
  const done = rest.filter((r) => r.status !== "pendiente");
  const custom = /medida|atelier/i.test(plan || "") || atelier.length > 0;
  const ask = custom && !proposals.length
    ? "Es un plan Atelier (a medida). Propón un diseño propio a partir de lo que nos han contado abajo. Si cabe en una plantilla existente con cambios de config, devuélveme el JSON entero; si hace falta una plantilla nueva, prepárala en el repositorio y dime cómo se llama."
    : pending.length
      ? "Haz los cambios pendientes de abajo. Devuélveme el JSON entero, listo para pegar en el editor (Interno › Avanzado › JSON › Aplicar). Si alguno no se puede hacer solo con el JSON, dímelo y prepara el cambio en el repositorio."
      : "Revisa esta web antes de publicarla (textos, fechas, erratas) y devuélveme el JSON entero corregido, listo para pegar en el editor.";
  const line = (r) => `- [${r.kind === "cambio" ? "Cambio de diseño" : "Corrección"}${r.proposal_number ? `, propuesta ${r.proposal_number}` : ""}, ${String(r.created_at || "").slice(0, 10)}] ${r.message}${r.reply ? `\n  (Respondimos: ${r.reply})` : ""}`;
  const told = toldItems({ lead, order, client, w, leadNotes });
  return [
    `Claude, una boda de WeddingWebs para ti.`,
    ``,
    `Pareja: ${[a, b].filter(Boolean).join(" y ") || w.slug}`,
    `Plan: ${plan || "sin pedido"}${rounds !== undefined && plan ? ` (${roundsText(rounds)})` : ""}`,
    `Fecha de la boda: ${w.wedding_date || String(config.event?.date || "").slice(0, 10) || "?"}`,
    `Plantilla: ${w.template} · estilo (theme): ${config.theme || "?"}`,
    `Dirección: ${publicUrl}${previewUrl ? ` · vista previa: ${previewUrl}` : ""}`,
    `Estado: ${w.status}`,
    ``,
    `Qué necesito: ${ask}`,
    ``,
    told.length ? `Lo que nos han contado:\n${told.map(([label, text]) => `${label}:\n${text}`).join("\n\n")}` : "",
    briefs.length ? `\n${briefs.map((r) => `${briefLabel(r)} (${String(r.created_at || "").slice(0, 10)}):\n${briefText(r)}`).join("\n\n")}` : "",
    ``,
    pending.length ? `Pendiente:\n${pending.map(line).join("\n")}` : "Pendiente: nada.",
    done.length ? `\nYa resuelto (para que tengas el contexto):\n${done.map((r) => `${line(r)} → ${STATUS[r.status] || r.status}`).join("\n")}` : "",
    proposals.length ? `\nPropuestas que ya les mandamos:\n${[...proposals].reverse().map((x) => `- Propuesta ${x.number}, ${String(x.sent_at || "").slice(0, 10)}${x.approved_at ? " (aprobada)" : ""}${x.note ? `: ${x.note}` : ""}`).join("\n")}` : "",
    ``,
    `Config actual (las fotos son enlaces; no las cambies si no lo piden):`,
    "```json",
    JSON.stringify(config, null, 2),
    "```",
  ].filter((x) => x !== "").join("\n").replace(/\n{3,}/g, "\n\n");
}
