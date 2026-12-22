// Bizum y transferencia: los datos no salen del servidor hasta que aceptan las condiciones, y si ya
// consta en su pedido, no se vuelve a pedir. /api/pedido contra un Supabase de mentira, sin internet.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import handler from "../../api/pedido.js";
import { CONDITIONS_VERSION, consentRecord, isAccepted } from "../../lib/condiciones.js";

const CODE = "K7M3Q9TX", ID = "11111111-1111-4111-8111-111111111111";
const MANUAL = { bizum: "600 11 22 33", iban: "ES11 2222 3333 4444 5555 6666", titular: "Titular Prueba" };
const SECRETS = /600 ?11|2222 ?3333|Titular Prueba/;
const listen = (fn) => new Promise((ok) => { const s = http.createServer(fn).listen(0, "127.0.0.1", () => ok(s)); });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;
const saved = {};
let db, api, order, consents, failOrders;

before(async () => {
  db = await listen(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    const send = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    const url = decodeURIComponent(req.url);
    if (url.includes("/rpc/api_hit_rate_limit")) return send(true);
    if (url.includes("/rpc/api_tracking_")) return send(null);
    if (url.includes("/rpc/api_tracking")) return send({ code: CODE, payable: order.payable, manual_payment: order.payable ? order.manual : null });
    if (url.includes("/rpc/api_order_for_payment")) return send({ order_id: ID, number: "P-1", email: "a@example.com", payable: order.payable });
    if (url.includes("/orders?") && failOrders) return send({ message: "caído" }, 500);
    if (url.includes("/orders?") && req.method === "PATCH") { Object.assign(order, JSON.parse(body)); return send([{ client_id: null, lead_id: null }]); }
    if (url.includes("/orders?")) return send(url.includes(`tracking_code=eq.${CODE}`) ? [{ start_now_text: order.start_now_text }] : []);
    if (url.includes("/consents")) { consents.push(...JSON.parse(body)); return send([], 201); }
    return send({ message: `no esperado: ${url}` }, 404);
  });
  api = await listen((req, res) => handler(req, res));
  for (const [k, v] of Object.entries({ SUPABASE_URL: urlOf(db), SUPABASE_SERVICE_ROLE_KEY: "falsa", STRIPE_SECRET_KEY: "" })) { saved[k] = process.env[k]; process.env[k] = v; }
});
after(() => {
  db.close(); api.close();
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});
beforeEach(() => { order = { payable: true, manual: MANUAL, start_now_text: null }; consents = []; failOrders = false; });

const page = async () => (await fetch(`${urlOf(api)}/api/pedido?c=${CODE}`)).text();
const accept = (c = CODE) => fetch(`${urlOf(api)}/api/pedido`, { method: "POST", body: JSON.stringify({ accion: "aceptar", c }) });

test("solo vale la aceptación de las condiciones de ahora", () => {
  assert.equal(isAccepted(consentRecord()), true);
  assert.equal(isAccepted(consentRecord().replace(CONDITIONS_VERSION, "2020-01-01")), false);
  assert.equal(isAccepted("Queremos que empecéis ya."), false);
  assert.equal(isAccepted(null), false);
});

test("sin aceptar, la página no recibe ni el teléfono ni el IBAN: solo qué formas hay", async () => {
  const text = await page(), { pedido } = JSON.parse(text);
  assert.doesNotMatch(text, SECRETS);
  assert.equal(pedido.manual_payment, null);
  assert.equal(pedido.condiciones_aceptadas, false);
  assert.deepEqual(pedido.manual_bloqueado, { bizum: true, iban: true });
});

test("al aceptar se guarda la prueba, llegan los datos y al recargar siguen", async () => {
  const r = await (await accept()).json();
  assert.deepEqual(r.manual_payment, MANUAL);
  assert.equal(isAccepted(order.start_now_text), true);
  assert.ok(order.start_now_at);
  assert.equal(consents.length, 1);
  assert.equal(consents[0].purpose, "inicio_inmediato");
  const { pedido } = JSON.parse(await page());
  assert.deepEqual(pedido.manual_payment, MANUAL);
  assert.equal(pedido.condiciones_aceptadas, true);
  assert.equal(pedido.manual_bloqueado, undefined);
  await accept();
  assert.equal(consents.length, 1, "ya constaba: no se apunta dos veces");
});

test("aceptaron otra versión de las condiciones: se vuelve a pedir", async () => {
  order.start_now_text = consentRecord().replace(CONDITIONS_VERSION, "2020-01-01");
  assert.doesNotMatch(await page(), SECRETS);
});

test("si no se puede leer la aceptación, los datos no salen con la página", async () => {
  failOrders = true;
  assert.doesNotMatch(await page(), SECRETS);
});

test("pedido ya pagado o código que no vale: no se guarda nada ni salen datos", async () => {
  order.payable = false;
  const paid = await accept();
  assert.equal(paid.status, 400);
  assert.equal((await paid.json()).error, "pagado");
  assert.equal((await accept("no-vale")).status, 404);
  assert.equal(consents.length, 0);
});
