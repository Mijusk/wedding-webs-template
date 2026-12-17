import { postToSheet } from "../../js/storage.js";
import { attribution } from "./attribution.js";
import { consentForLead } from "./consent.js";
import { getRef, setRef } from "./referral.js";

// Guardado de contactos (pruebas del generador y reservas). Las conversiones (Umami, Meta y
// Google) las lanza quien llama, con conversion() de ads.js, cuando el envío ha ido bien. Si studio.json tiene
// contact.endpoint (/api/lead: nuestra base de datos), se envía ahí y se espera a que confirme.
// Si eso falla y hay contact.fallbackEndpoint (el Apps Script de la hoja de Google de siempre),
// se manda ahí: así no se pierde ningún contacto durante el cambio. Sin ninguno, se simula.
const KEY = "studio-leads-demo";

const safeTrackingPath = (p) => (/^\/seguimiento\/[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(p || "") ? p : null);

// Ir a su página al reservar, dejando un momento para que salgan las conversiones (píxel, registro).
export function goToTracking(path) {
  setTimeout(() => location.assign(`${path}?reservada=1`), 900);
}

export async function saveLead(lead, contactConfig = {}) {
  // eventId: el mismo número viaja al píxel (conversion) y a la API de conversiones del servidor,
  // para que Meta cuente el lead una sola vez.
  const eventId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  // Código de un profesional: el que escriben al reservar o el del enlace ?ref= con el que llegaron.
  if (lead.ref) setRef(lead.ref);
  const payload = { ...lead, ref: getRef() || undefined, eventId, attribution: attribution(), cookieConsent: consentForLead(), page: location.pathname, sentAt: new Date().toISOString() };

  if (contactConfig.endpoint) {
    try {
      const server = await postToSheet(contactConfig.endpoint, payload);
      // Reserva: la dirección de su página de seguimiento (su pedido ya está creado).
      return { payload, simulated: false, seguimiento: safeTrackingPath(server?.seguimiento) };
    } catch (e) {
      if (!contactConfig.fallbackEndpoint) throw e;
    }
  }
  if (contactConfig.fallbackEndpoint) {
    await postToSheet(contactConfig.fallbackEndpoint, payload);
    return { payload, simulated: false };
  }

  console.info("[Contacto simulado] guardado:", payload);
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "[]");
    all.push(payload);
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* almacenamiento bloqueado: la simulación sigue funcionando */ }
  await new Promise((r) => setTimeout(r, 500));
  return { payload, simulated: true };
}
