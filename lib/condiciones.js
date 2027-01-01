// Lo que la pareja acepta al pagar: la misma frase en la casilla de su página de seguimiento, en la
// del escaparate y en lo que guarda el servidor como prueba (consents · inicio_inmediato).
// Cambia VERSION cuando cambien las condiciones de contratación (studio/legal.html#condiciones):
// así cada aceptación guardada dice qué versión aceptaron.
export const CONDITIONS_VERSION = "2027-01-04";

export const PAY_CONSENT_TEXT =
  "He leído y acepto las condiciones de contratación. Queremos que empecéis ya: sabemos que, cuando nos entreguéis la web, ya no podremos desistir del contrato.";

// ¿Lo guardado en un pedido (orders.start_now_text) es la aceptación de las condiciones de ahora? Si las
// condiciones cambian de versión antes de que paguen, se les vuelve a pedir.
export const isAccepted = (record) => String(record || "").trim().endsWith(`[condiciones ${CONDITIONS_VERSION}]`);

// Lo que se guarda: la frase y la versión de las condiciones.
export const consentRecord = (text = PAY_CONSENT_TEXT) => `${text} [condiciones ${CONDITIONS_VERSION}]`;
