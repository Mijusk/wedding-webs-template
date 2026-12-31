// «Han abierto su muestra»: qué visitas cuentan y cómo se resumen (lib/muestra.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { countsAsOpen, networkOf, openSummary, devicesText, kindsText, teamCookie } from "../../lib/muestra.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
const req = (headers = {}, method = "GET") => ({ method, headers: { "user-agent": IPHONE, ...headers } });

test("cuenta a la pareja; no al equipo, los bots, WhatsApp ni lo que se carga por adelantado", () => {
  assert.equal(countsAsOpen(req()), true);
  assert.equal(countsAsOpen(req({ cookie: "otra=1; ww-equipo=1" })), false);
  assert.equal(countsAsOpen(req({ cookie: "no-ww-equipo=1" })), true);
  assert.equal(countsAsOpen(req({ "user-agent": "WhatsApp/2.26.10 A" })), false);
  assert.equal(countsAsOpen(req({ "user-agent": "facebookexternalhit/1.1" })), false);
  assert.equal(countsAsOpen(req({ "user-agent": "" })), false);
  assert.equal(countsAsOpen(req({ "sec-purpose": "prefetch;prerender" })), false);
  assert.equal(countsAsOpen(req({}, "HEAD")), false);
});

test("la marca del equipo vale en los subdominios de las bodas, y en local no pone dominio", () => {
  assert.match(teamCookie("www.weddingwebstudio.es"), /domain=\.weddingwebstudio\.es; secure/);
  assert.doesNotMatch(teamCookie("localhost"), /domain|secure/);
  assert.doesNotMatch(teamCookie("malweddingwebstudio.es"), /domain/);
});

test("IPv6: el mismo aparato no cambia de red cada día", () => {
  assert.equal(networkOf("2a02:9130:80aa:0012:1:2:3:4"), networkOf("2a02:9130:80aa:12:9:9:9:9"));
  assert.equal(networkOf("2a02:9130::1"), "2a02:9130:0:0");
  assert.notEqual(networkOf("2a02:9130:80aa:12::1"), networkOf("2a02:9130:80aa:13::1"));
  assert.equal(networkOf("::ffff:77.1.2.3"), "77.1.2.3");
  assert.equal(networkOf("77.1.2.3"), "77.1.2.3");
});

test("resumen: veces, última y dispositivos aproximados", () => {
  assert.equal(openSummary([]), null);
  const o = (at, device, os, visitor) => ({ at, device, os, browser: "x", visitor });
  const one = openSummary([o("2026-12-31T18:00:00Z", "movil", "iOS", "a")]);
  assert.equal(devicesText(one), "1 dispositivo");
  const s = openSummary([
    o("2026-12-31T18:00:00Z", "movil", "iOS", "a"), o("2027-01-01T10:00:00Z", "movil", "iOS", "b"),
    o("2026-12-31T19:00:00Z", "ordenador", "Windows", "c"),
  ]);
  assert.equal(s.times, 3);
  assert.equal(s.last, "2027-01-01T10:00:00Z");
  assert.equal(s.first, "2026-12-31T18:00:00Z");
  assert.equal(devicesText(s), "entre 2 y 3 dispositivos");
  assert.equal(kindsText(s), "iPhone (2 veces), ordenador Windows (1 vez)");
});
