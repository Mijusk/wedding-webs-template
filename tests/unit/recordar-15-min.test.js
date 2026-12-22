// Segundo aviso a los 15 minutos (/api/cron?tarea=recordar) y «Llega de» en el primer aviso.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { adLabel, remindLead, notifyLead } from "../../api/_lib/avisos.js";
import handler from "../../api/cron.js";

const TOKEN = "a".repeat(48);
const ENV = { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x", NOTIFY_EMAIL: "luis@x.es",
  RESEND_API_KEY: "k", EMAIL_FROM: "WW <hola@x.es>", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "1", SITE_URL: "https://w.es" };
const setEnv = () => Object.assign(process.env, ENV);
const clearEnv = () => { for (const k of Object.keys(ENV)) delete process.env[k]; };

// Supabase, Resend y Telegram de mentira. waiting: lo que devuelve api_leads_waiting; marks: claves ya usadas.
function fakeNet({ waiting = [], marks = new Set() } = {}) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, body });
    let out = { id: "x", ok: true };
    if (url.includes("key=eq.recordar_aviso")) out = [{ value: { token: TOKEN } }];
    else if (url.includes("key=eq.avisos")) out = [];
    else if (url.endsWith("/rpc/api_leads_waiting")) out = waiting;
    else if (url.endsWith("/rpc/api_hit_rate_limit")) { out = !marks.has(body.p_key); marks.add(body.p_key); }
    else if (url.includes("/rest/v1/email_log")) out = [{}];
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return calls;
}

function call(headers = {}) {
  const req = { url: "/api/cron?tarea=recordar", method: "GET", headers: { host: "w.es", ...headers } };
  return new Promise((resolve) => {
    const res = { statusCode: 200, setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    handler(req, res);
  });
}

const minutesAgo = (now, m) => new Date(now - m * 60000).toISOString();

test("adLabel: el nombre del anuncio, o de dónde llega, o nada", () => {
  assert.equal(adLabel({ utm_content: "VID11_invitaciones_voz", utm_campaign: "ww-frio-ene" }), "anuncio VID11_invitaciones_voz (ww-frio-ene)");
  assert.equal(adLabel({ utm_source: "instagram", utm_medium: "link_in_bio" }), "instagram / link_in_bio");
  assert.equal(adLabel({ fbclid: "abc" }), "un anuncio de Meta");
  assert.equal(adLabel(null), "");
  assert.equal(adLabel({}), "");
});

test("el primer aviso dice de qué anuncio llega la pareja", async () => {
  setEnv();
  const calls = fakeNet();
  await notifyLead({ lead: { lead_id: "11111111-1111-4111-8111-111111111111", names: "Ana y Leo" },
    payload: { phone: "600112233", attribution: { utm_content: "IMG01_ticket" } }, panelUrl: "https://w.es/panel", site: "https://w.es" });
  const mail = calls.find((c) => c.url.includes("resend.com"));
  assert.match(mail.body.text, /Llega de: anuncio IMG01_ticket/);
  clearEnv();
});

test("remindLead: asunto con los minutos, botón de WhatsApp y Telegram con sonido", async () => {
  setEnv();
  const calls = fakeNet();
  const now = new Date("2027-01-12T11:00:00Z");
  await remindLead({ lead: { id: "22222222-2222-4222-8222-222222222222", names: "Ana y Leo", phone: "600112233",
    created_at: minutesAgo(now, 17) }, site: "https://w.es", now });
  const mail = calls.find((c) => c.url.includes("resend.com"));
  assert.equal(mail.body.subject, "⏰ Ana y Leo lleva 17 min sin tu mensaje");
  assert.match(mail.body.text, /api\/lead\?escribir=22222222/);
  const tg = calls.find((c) => c.url.includes("api.telegram.org"));
  assert.equal(tg.body.disable_notification, false);
  clearEnv();
});

test("sin la clave de Supabase ni CRON_SECRET, no hace nada", async () => {
  setEnv();
  const calls = fakeNet();
  assert.equal((await call()).status, 401);
  assert.equal((await call({ "x-recordar": "b".repeat(48) })).status, 401);
  assert.ok(!calls.some((c) => c.url.includes("resend.com")));
  clearEnv();
});

test("avisa una sola vez de cada pareja con 15 min o más, y no de las recientes", async () => {
  setEnv();
  mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-12T11:00:00Z") }); // 12:00 en Madrid
  const now = new Date();
  const marks = new Set();
  const waiting = [
    { id: "33333333-3333-4333-8333-333333333333", names: "Vieja", phone: "600000001", created_at: minutesAgo(now, 40) },
    { id: "44444444-4444-4444-8444-444444444444", names: "Reciente", phone: "600000002", created_at: minutesAgo(now, 5) },
  ];
  let calls = fakeNet({ waiting, marks });
  let r = await call({ "x-recordar": TOKEN });
  assert.equal(r.status, 200);
  assert.deepEqual({ esperando: r.body.esperando, avisadas: r.body.avisadas }, { esperando: 1, avisadas: 1 });
  const subjects = calls.filter((c) => c.url.includes("resend.com")).map((c) => c.body.subject);
  assert.deepEqual(subjects, ["⏰ Vieja lleva 40 min sin tu mensaje"]);

  // 5 minutos después: la misma pareja ya avisada no se repite.
  marks.delete("cron:recordar");
  calls = fakeNet({ waiting, marks });
  r = await call({ "x-recordar": TOKEN });
  assert.equal(r.body.avisadas, 0);
  assert.ok(!calls.some((c) => c.url.includes("resend.com")));
  mock.timers.reset();
  clearEnv();
});

test("de noche (23 a 9 h en Madrid) no avisa: ya está el resumen de las 8:00", async () => {
  setEnv();
  mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-12T23:30:00Z") }); // 0:30 en Madrid
  const calls = fakeNet({ waiting: [{ id: "55555555-5555-4555-8555-555555555555", names: "Noche", phone: "6",
    created_at: minutesAgo(new Date(), 30) }] });
  const r = await call({ "x-recordar": TOKEN });
  assert.equal(r.body.noche, true);
  assert.ok(!calls.some((c) => c.url.includes("resend.com") || c.url.includes("telegram")));
  mock.timers.reset();
  clearEnv();
});
