// Condiciones al pagar: la frase que se acepta, su versión y el email de confirmación (soporte duradero).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAY_CONSENT_TEXT, CONDITIONS_VERSION, consentRecord } from "../../lib/condiciones.js";
import { paymentEmail } from "../../api/_lib/emails.js";

test("la aceptación guardada lleva la frase y la versión de las condiciones", () => {
  assert.match(CONDITIONS_VERSION, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(PAY_CONSENT_TEXT, /acepto las condiciones de contratación/);
  assert.match(PAY_CONSENT_TEXT, /ya no podremos desistir/);
  assert.equal(consentRecord(), `${PAY_CONSENT_TEXT} [condiciones ${CONDITIONS_VERSION}]`);
});

test("la casilla del escaparate dice lo mismo que la de la página de seguimiento", () => {
  const html = readFileSync(new URL("../../studio/index.html", import.meta.url), "utf8");
  const span = html.match(/<span id="c-start-text">([\s\S]*?)<\/span>/)[1].replace(/<[^>]+>/g, "");
  assert.equal(span, PAY_CONSENT_TEXT);
});

test("el email del pago lleva lo esencial de las condiciones, no solo el enlace", () => {
  const { text } = paymentEmail({ names: "Ana y Leo", number: "P-0001", plan: "Completa", amountCents: 13900, trackingUrl: "https://x/s",
    code: "AAAA-BBBB", conditionsUrl: "https://x/studio/legal.html#condiciones", invoiceNumber: "WS-2027-0001" });
  assert.match(text, /14 días naturales/);
  assert.match(text, /ya no se puede desistir/);
  assert.match(text, /IVA incluido/);
  assert.match(text, /legal\.html#condiciones/);
});
