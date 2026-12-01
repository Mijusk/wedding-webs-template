// Las fotos de la pareja en Supabase Storage: cómo se piden al servidor (sin red de verdad).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://demo.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_demo";
const { removeObject, signedUploadUrl } = await import("../../api/_lib/supabase.js");

let calls;
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, ...opts });
    return new Response(JSON.stringify(opts.method === "DELETE" ? [{ name: "x" }] : { url: "/object/upload/sign/wedding-assets/p.jpg?token=t" }), { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test("quitar una foto la borra del cubo con su ruta en el cuerpo (Storage rechaza un DELETE JSON vacío)", async () => {
  await removeObject("wedding-assets", "pedidos/abc/def.jpg");
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.method, "DELETE");
  assert.equal(c.url, "https://demo.supabase.co/storage/v1/object/wedding-assets");
  assert.deepEqual(JSON.parse(c.body), { prefixes: ["pedidos/abc/def.jpg"] });
  assert.equal(c.headers.apikey, "sb_secret_demo");
});

test("la URL firmada para subir apunta al cubo y a la ruta", async () => {
  const url = await signedUploadUrl("wedding-assets", "pedidos/abc/def.jpg");
  assert.equal(calls[0].url, "https://demo.supabase.co/storage/v1/object/upload/sign/wedding-assets/pedidos/abc/def.jpg");
  assert.equal(url, "https://demo.supabase.co/storage/v1/object/upload/sign/wedding-assets/p.jpg?token=t");
});
