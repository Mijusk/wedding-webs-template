// «Comprobar el almacén»: hace con el almacén de verdad lo mismo que el móvil de un invitado, con archivos
// inventados que se borran al acabar. Devuelve una lista de [qué, cómo ha ido, qué hacer si ha ido mal].
import { currentSession } from "./supa.js";

const WHY = {
  InvalidAccessKeyId: "La clave no existe. Copia otra vez R2_ACCESS_KEY_ID en Vercel.",
  SignatureDoesNotMatch: "El secreto no es el de esa clave. Copia otra vez R2_SECRET_ACCESS_KEY en Vercel.",
  NoSuchBucket: "No hay ningún almacén con ese nombre en la Unión Europea. Mira R2_BUCKET, y que lo crearas con jurisdicción «European Union».",
  AccessDenied: "Esa clave no tiene permiso en este almacén. Tiene que ser «Object Read & Write».",
  Unauthorized: "Cloudflare no reconoce la clave. Mira R2_ACCOUNT_ID, R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY en Vercel.",
  red: "No contesta. Mira que R2_ACCOUNT_ID esté bien copiado en Vercel.",
};
const CORS = "Falta el permiso para subir desde la web (CORS): docs/ALBUM.md, paso 3.";

async function ask(paso, data = {}) {
  const res = await fetch("/api/album", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentSession()?.access_token || ""}` }, body: JSON.stringify({ accion: "comprobar", paso, ...data }) });
  return res.json();
}
const put = (url, body, headers = {}) => fetch(url, { method: "PUT", body, headers }).then((r) => r.status, () => 0); // 0: el navegador no ha dejado

export async function checkStore(onStep = () => {}) {
  const out = [];
  const add = (what, how, fix = "") => { out.push({ what, how, fix }); onStep(out); return how === "bien"; };
  const t = await ask("abrir").catch(() => null);
  if (!t) return add("Hablar con el servidor", "mal", "No contesta. Prueba otra vez en un minuto."), out;
  if (!t.ok) {
    add("Las claves del almacén", "mal", t.faltan ? `Faltan en Vercel: ${t.faltan.join(", ")}.` : WHY[t.codigo] || `${t.detalle || "El almacén ha dicho que no"}${t.codigo ? ` (${t.codigo})` : ""}.`);
    return out;
  }
  add("Las claves del almacén", "bien");
  let open = t.subida;
  try {
    const jpg = { "Content-Type": "image/jpeg", "If-None-Match": "*" };
    const first = await put(t.entera, new Uint8Array(t.bytes).fill(7), jpg);
    if (!add("Subir una foto desde el navegador", first === 200 ? "bien" : "mal", first ? `Ha contestado ${first}.` : CORS)) return out;
    // Lo que NO tiene que dejar. Al decir que no, el almacén puede no mandar los permisos: aquí un 0 también es un «no».
    const big = await put(t.grande, new Uint8Array(t.bytes + 1), jpg);
    add("No deja subir más de lo permitido", big === 200 ? "aviso" : "bien", "Lo ha dejado. No es grave: el servidor lo comprueba después y lo borra. Dímelo para mirarlo.");
    const again = await put(t.entera, new Uint8Array(t.bytes), jpg);
    add("No deja escribir encima de una foto", again === 200 ? "aviso" : "bien", "Lo ha dejado. Dímelo para mirarlo.");
    const parts = await Promise.all(t.trozos.map((url, i) => put(url, new Uint8Array(i ? t.bytes : t.tam))));
    const joined = parts.every((s) => s === 200) ? await ask("unir", { id: t.id, subida: t.subida }) : { detalle: `Ha contestado ${parts.join(" y ")}.` };
    if (joined.ok) open = null;
    add("Subir un vídeo por trozos", joined.ok ? "bien" : "mal", joined.detalle || "No ha llegado entero.");
    const seen = await fetch(t.ver).then((r) => (r.ok ? r.arrayBuffer() : null), () => null);
    add("Ver y descargar", seen?.byteLength === t.bytes ? "bien" : "mal", CORS);
  } finally {
    const gone = await ask("borrar", { id: t.id, subida: open }).catch(() => null);
    add("Borrar", gone?.ok ? "bien" : "mal", gone?.detalle || "Los archivos de prueba siguen ahí.");
  }
  return out;
}
