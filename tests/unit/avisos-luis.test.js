// Avisos a Luis de cada pareja nueva: varias direcciones en NOTIFY_EMAIL, 🔔 en el asunto, Telegram.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notifyTo, notifyLead } from "../../api/_lib/avisos.js";

function capture() {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), body: opts.body ? JSON.parse(opts.body) : null });
    return new Response(JSON.stringify({ id: "x", ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return calls;
}

test("NOTIFY_EMAIL admite varias direcciones (comas, punto y coma o espacios) sin repetir", () => {
  process.env.NOTIFY_EMAIL = " Negocio@gmail.com, personal@gmail.com;negocio@gmail.com  no-es-email ";
  assert.deepEqual(notifyTo(), ["negocio@gmail.com", "personal@gmail.com"]);
  process.env.NOTIFY_EMAIL = "";
  assert.deepEqual(notifyTo(), []);
});

test("una reserva avisa a todas las direcciones en un solo email, con 🔔, y por Telegram con sonido", async () => {
  Object.assign(process.env, { NOTIFY_EMAIL: "a@x.es,b@x.es", RESEND_API_KEY: "k", EMAIL_FROM: "WW <hola@x.es>",
    TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "1" });
  const calls = capture();
  const r = await notifyLead({ lead: { lead_id: "11111111-1111-4111-8111-111111111111", names: "Najwa y Marc", type: "reserva" },
    payload: { phone: "600 11 22 33", tier: "tal-cual" }, panelUrl: "https://w.es/panel/#/leads/1", site: "https://w.es" });
  const mails = calls.filter((c) => c.url.includes("resend.com"));
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].body.to, ["a@x.es", "b@x.es"]);
  assert.match(mails[0].body.subject, /^🔔 Reserva: Najwa y Marc/);
  const tg = calls.find((c) => c.url.includes("api.telegram.org"));
  assert.ok(tg && tg.body.disable_notification === false, "las reservas siempre suenan");
  assert.equal(r.email, "enviado");
  assert.equal(r.telegram, true);
  for (const k of ["NOTIFY_EMAIL", "RESEND_API_KEY", "EMAIL_FROM", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]) delete process.env[k];
});
