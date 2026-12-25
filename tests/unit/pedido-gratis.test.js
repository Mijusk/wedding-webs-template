// Pedidos a 0 € (web incluida con el código de un profesional): misma casilla y misma prueba que en un
// pago, sin Stripe. El total sale siempre de la base de datos. /api/pedido contra un Supabase y un
// Stripe de mentira, sin internet.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import handler from "../../api/pedido.js";
import { freeEmail } from "../../api/_lib/emails.js";
import { businessDaysAfter, isFree } from "../../api/_lib/cobros.js";
import { isAccepted, consentRecord } from "../../lib/condiciones.js";

const CODE = "K7M3Q9TX", ID = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222", CLIENT = "33333333-3333-4333-8333-333333333333";
const listen = (fn) => new Promise((ok) => { const s = http.createServer(fn).listen(0, "127.0.0.1", () => ok(s)); });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;
const saved = {};
let db, stripe, api, order, consents, emails, tasks, lead, starts, charges, onPatch;

const tracking = () => ({ code: CODE, number: order.number, status: order.status, total_cents: order.total_cents, paid_cents: order.paid_cents,
  payable: order.status === "pendiente_pago" && order.total_cents > order.paid_cents, plan: order.plan, manual_payment: null, promised_delivery_at: order.promised_delivery_at });
const forPayment = () => ({ order_id: ID, number: order.number, status: order.status, tracking_code: CODE, total_cents: order.total_cents, paid_cents: order.paid_cents,
  due_cents: Math.max(order.total_cents - order.paid_cents, 0), payable: tracking().payable, email: "ana@example.com", names: "Ana y Leo", description: "Web" });

before(async () => {
  db = await listen(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null, url = decodeURIComponent(req.url), q = new URL(req.url, "http://x").searchParams;
    const send = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    const name = /\/rpc\/(\w+)/.exec(url)?.[1];
    if (name === "api_hit_rate_limit") return send(true);
    if (name === "api_tracking") return send(tracking());
    if (name === "api_order_for_payment") return send(forPayment());
    if (name === "api_checkout_start") { starts++; order.start_now_text = body.p.startNowText; return send({ ok: true, order_id: ID, number: order.number, tracking_code: CODE }); }
    if (name === "api_partner_attach") { if (body.p_code === "FINCA") order.total_cents = 0; return send({ ok: true }); }
    if (name === "api_tracking_approve") { order.approved_at = "x"; return send({ ok: true, proposal: null, number: order.number, names: "Ana y Leo", client_id: CLIENT, paid: !tracking().payable, total_cents: order.total_cents }); }
    if (name === "api_auto_task") { tasks.push(body); return send(null); }
    if (name) return send(null);
    if (url.includes("/settings?")) return send(q.get("key") === "eq.plazos" ? [{ value: { entrega_dias: 3 } }] : []);
    if (url.includes("/leads?") && req.method === "PATCH") { Object.assign(lead, body); return send([{ id: LEAD }]); }
    if (url.includes("/consents")) { consents.push(...body); return send([], 201); }
    if (url.includes("/email_log")) { emails.push(...[].concat(body)); return send([], 201); }
    if (url.includes("/orders?") && req.method === "PATCH") {
      await onPatch?.();
      // Las condiciones de la consulta se cumplen (o no) sobre lo que hay en la base de datos.
      const fits = [...q].every(([k, v]) => (k === "select" ? true : k === "id" ? v === `eq.${ID}` : v.startsWith("eq.") ? String(order[k]) === v.slice(3) : v.startsWith("lte.") ? order[k] <= Number(v.slice(4)) : false));
      if (!fits) return send([]);
      Object.assign(order, body);
      return send([{ client_id: CLIENT, lead_id: LEAD, wedding_id: null }]);
    }
    if (url.includes("/orders?")) return send([{ start_now_text: order.start_now_text }]);
    return send({ message: `no esperado: ${url}` }, 404);
  });
  stripe = await listen(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    charges.push({ url: req.url, amount: Number(new URLSearchParams(raw).get("line_items[0][price_data][unit_amount]")) });
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "cs_1", url: "https://stripe.example/pagar", expires_at: 1900000000 }));
  });
  api = await listen((req, res) => handler(req, res));
  const env = { SUPABASE_URL: urlOf(db), SUPABASE_SERVICE_ROLE_KEY: "falsa", STRIPE_SECRET_KEY: "sk_test_local", STRIPE_API_BASE: urlOf(stripe), RESEND_API_KEY: "", EMAIL_FROM: "", TELEGRAM_BOT_TOKEN: "" };
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
});
after(() => {
  for (const s of [db, stripe, api]) s.close();
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});
beforeEach(() => {
  order = { number: "P-1", status: "pendiente_pago", total_cents: 0, paid_cents: 0, plan: { code: "tal-cual", name: "Esencial" }, promised_delivery_at: null, start_now_text: null };
  consents = []; emails = []; tasks = []; charges = []; lead = { status: "esperando_pago" }; starts = 0; onPatch = null;
});

const post = async (body) => { const r = await fetch(`${urlOf(api)}/api/pedido`, { method: "POST", body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const confirm = (extra = {}) => post({ accion: "confirmar", c: CODE, acepto: true, ...extra });
const page = async () => (await (await fetch(`${urlOf(api)}/api/pedido?c=${CODE}`)).json()).pedido;
const couple = () => emails.filter((e) => e.to_email === "ana@example.com");
const reserve = (ref) => post({ accion: "reservar", email: "ana@example.com", name: "Ana y Leo", tier: "tal-cual", startNow: true, startNowText: consentRecord(), ref });

test("0 €: sin la casilla no se confirma nada", async () => {
  assert.equal((await page()).gratis, true);
  for (const acepto of [undefined, false, "true", 1]) assert.equal((await confirm({ acepto })).error, "condiciones");
  assert.equal(order.status, "pendiente_pago");
  assert.equal(consents.length + emails.length, 0);
});

test("0 €: con la casilla queda confirmado, con la prueba y el email de las condiciones, sin Stripe", async () => {
  assert.deepEqual(await confirm(), { status: 200, ok: true });
  assert.equal(order.status, "pagado");
  assert.ok(order.paid_at && order.start_now_at && /^\d{4}-\d{2}-\d{2}$/.test(order.promised_delivery_at));
  assert.equal(isAccepted(order.start_now_text), true);
  assert.equal(consents.length, 1);
  assert.equal(consents[0].purpose, "inicio_inmediato");
  assert.equal(consents[0].client_id, CLIENT);
  assert.equal(couple().length, 1);
  assert.equal(couple()[0].template, "web_confirmada");
  assert.equal(lead.status, "ganado");
  assert.equal(tasks[0].p_key, `preparar:${ID}`);
  assert.equal(charges.length, 0);
  assert.equal((await page()).gratis, false);
});

test("pulsar dos veces (a la vez o después) no repite ni la prueba ni el email", async () => {
  const both = await Promise.all([confirm(), confirm(), confirm()]);
  assert.ok(both.every((r) => r.ok));
  assert.equal(both.filter((r) => !r.repetido).length, 1);
  assert.equal((await confirm()).repetido, true);
  assert.equal(consents.length, 1);
  assert.equal(couple().length, 1);
});

test("con total mayor que 0 no se confirma sin pagar, diga lo que diga el navegador", async () => {
  order.total_cents = 5900;
  const r = await confirm({ total_cents: 0, total: 0, gratis: true, importe: 0, due_cents: 0 });
  assert.equal(r.status, 400);
  assert.equal(r.error, "pago");
  assert.equal(order.status, "pendiente_pago");
  assert.equal(consents.length + emails.length, 0);
  assert.equal((await page()).gratis, false);
});

test("si el total sube justo al confirmar (añaden un extra), no se confirma", async () => {
  onPatch = () => { order.total_cents = 1500; };
  const r = await confirm();
  assert.equal(r.status, 409);
  assert.equal(order.status, "pendiente_pago");
  assert.equal(consents.length + emails.length, 0);
});

test("un pedido sin tarifa o cancelado no se puede confirmar", async () => {
  order.plan = null;
  assert.equal((await confirm()).error, "cerrado");
  order = { ...order, plan: { name: "Esencial" }, status: "cancelado" };
  assert.equal((await confirm()).error, "cerrado");
  assert.equal(emails.length, 0);
});

test("«Me la quedo» a 0 €: el aviso y la tarea dicen que falta confirmar; con total, que falta el pago", async () => {
  await post({ accion: "aprobar", c: CODE, propuesta: null });
  assert.match(tasks[0].p_title, /cuando la confirmen/);
  assert.equal(couple().length, 0);
  assert.equal(order.status, "pendiente_pago");
  order.total_cents = 5900; tasks = [];
  await post({ accion: "aprobar", c: CODE, propuesta: null });
  assert.equal(tasks.length, 0);
});

test("escaparate: con el código que la deja a 0 € no se llama a Stripe y va a su página; dos veces, el mismo pedido", async () => {
  order.total_cents = 5900;
  for (let i = 0; i < 2; i++) {
    const r = await reserve("FINCA");
    assert.equal(r.gratis, true);
    assert.match(r.url, /\/seguimiento\/K7M3-Q9TX\?pago=gratis#pago$/);
  }
  assert.equal(charges.length, 0);
  assert.equal(couple().length, 0, "el email sale al confirmar");
  assert.equal(order.status, "pendiente_pago");
});

test("escaparate y /pagar: con total mayor que 0 todo sigue igual, a Stripe por el total de la base de datos", async () => {
  order.total_cents = 5900;
  const r = await reserve();
  assert.equal(r.url, "https://stripe.example/pagar");
  assert.equal(r.gratis, undefined);
  assert.equal(charges[0].amount, 5900);
  const go = (q = "") => fetch(`${urlOf(api)}/api/pedido?c=${CODE}&pagar=1${q}`, { redirect: "manual" }).then((x) => x.headers.get("location"));
  assert.equal(await go("&acepto=1"), "https://stripe.example/pagar");
  assert.match(await go(), /pago=condiciones#pago$/);
  order.total_cents = 0; charges = [];
  assert.match(await go("&acepto=1"), /pago=gratis#pago$/);
  assert.equal(charges.length, 0);
});

test("el email a 0 € lleva las condiciones y no habla de pago recibido ni de factura", () => {
  const { subject, text } = freeEmail({ names: "Ana y Leo", number: "P-1", plan: "Esencial", promised: "2027-01-12", trackingUrl: "https://x/s", code: "K7M3-Q9TX", conditionsUrl: "https://x/studio/legal.html#condiciones" });
  assert.match(subject, /confirmada/);
  assert.match(text, /no tenéis que pagar nada/);
  assert.match(text, /14 días naturales/);
  assert.match(text, /legal\.html#condiciones/);
  assert.doesNotMatch(text, /factura|Hemos recibido/i);
});

test("fecha de entrega en días laborables, como la base de datos", () => {
  assert.equal(businessDaysAfter("2027-01-04", 3), "2027-01-08", "salta Reyes");
  assert.equal(businessDaysAfter("2026-12-24", 1), "2026-12-28", "salta Navidad y el fin de semana");
  assert.equal(isFree({ status: "pagado", total_cents: 0, paid_cents: 0 }), false);
});
