// Lo que hace solo el álbum de los invitados: avisar a Luis si una boda se queda sin sitio, avisar a la
// pareja (recordar el QR, y antes de borrar) y vaciar del almacén lo que ya no tiene que estar.
// Lo llama api/cron.js cada mañana. Cómo funciona todo: docs/ALBUM.md.
import { rpc } from "./supabase.js";
import { sendEmail, telegram, notifyTo } from "./avisos.js";
import { r2Configured, deleteObjects, abortMultipart } from "./r2.js";
import { esc, emailHtml } from "../../lib/email.js";
import { longDate } from "../../lib/album.js";

export async function alertSpace({ level, names, weddingId, site }) {
  try {
    const title = level >= 100 ? `Álbum lleno: ${names}` : `Álbum casi lleno: ${names}`;
    const text = level >= 100
      ? "Sus invitados ya no pueden subir más fotos. Dales más espacio desde la ficha de la boda."
      : "Las fotos de sus invitados ya ocupan más del 80 % de su espacio. Puedes darles más desde la ficha de la boda.";
    const url = `${site}/panel/#/bodas/${weddingId}`;
    const to = await notifyTo();
    await Promise.all([
      telegram(`${title}\n${text}`, { buttons: [{ text: "Abrir la boda", url }] }),
      to.length ? sendEmail({ to, template: "aviso_luis", weddingId, subject: title, text: `${text}\n\n${url}` }) : null,
    ]);
  } catch (e) { console.error("álbum: aviso de espacio", e.message); } // nunca para una subida
}

export function noticeEmail(n, site) {
  const link = `${site}/pareja/#/fotos`;
  const count = `${n.files} ${n.files === 1 ? "archivo" : "archivos"}`;
  const last = n.kind === "borrado_ultimo";
  const { subject, lines, label } = n.kind === "recordar" ? {
    subject: n.open ? "Vuestro QR de las fotos ya está en marcha" : "Vuestro QR de las fotos está listo",
    label: "Imprimir los carteles",
    lines: [`¡Hola, ${n.names}!`, `Queda muy poco. El QR para que vuestros invitados suban sus fotos y vídeos ${n.open ? "ya funciona" : `se abre solo el ${longDate(n.opens_on)}`}.`,
      "Si aún no lo habéis hecho, imprimid los carteles y poned uno en cada mesa, para que nadie se quede sin verlo.",
      `Se puede subir hasta el ${longDate(n.closes_on)}. Al día siguiente de la boda, pasad también el enlace por el grupo de WhatsApp: lo tenéis en vuestro panel.`],
  } : {
    subject: last ? `Última semana para descargar las fotos de vuestros invitados` : `Descargad las fotos de vuestros invitados antes del ${longDate(n.deletes_on)}`,
    label: "Descargar todo",
    lines: [`¡Hola, ${n.names}!`,
      `El ${longDate(n.deletes_on, { year: true })} se cumple el plazo y se borran las fotos y los vídeos que subieron vuestros invitados (${count}).`,
      "Si aún no los tenéis, descargadlos ahora. Mejor desde un ordenador, porque ocupan bastante.",
      "Si ya los habéis guardado, no tenéis que hacer nada."],
  };
  return {
    subject, text: `${lines.join("\n\n")}\n\n${link}\n\nWeddingWebs`,
    html: emailHtml(lines.map(esc), { url: link, label }),
  };
}

async function notices(site) {
  const out = { enviados: 0, fallidos: 0 };
  for (const n of await rpc("api_album_notices")) {
    let sent = false;
    for (const to of n.emails) {
      const r = await sendEmail({ to, template: `album_${n.kind}`, weddingId: n.wedding_id, ...noticeEmail(n, site) });
      sent ||= r.status === "enviado";
    }
    // Solo cuenta si ha salido de verdad: sin aviso no se borra ningún álbum (api_album_sweep).
    if (sent) { await rpc("api_album_notice_sent", { p_wedding_id: n.wedding_id, p_kind: n.kind }); out.enviados++; } else out.fallidos++;
  }
  return out;
}

// Vacía la lista de archivos por borrar. Lo que falle se queda en la lista y se reintenta otro día.
export async function purge(maxMs = 12000) {
  const start = Date.now();
  let borrados = 0, fallidos = 0;
  while (Date.now() - start < maxMs) {
    const batch = await rpc("api_storage_purge", { p_limit: 500 });
    if (!batch.length) break;
    const failed = new Map();
    // Las subidas a medias ocupan sitio aunque no se vean: hay que cancelarlas (R2 lo haría solo a los 7 días).
    const open = batch.filter((b) => b.upload_id);
    for (let i = 0; i < open.length; i += 10) {
      await Promise.all(open.slice(i, i + 10).map((b) => abortMultipart(b.key, b.upload_id).catch((e) => failed.set(b.id, e.message))));
    }
    try {
      const errors = await deleteObjects(batch.map((b) => b.key));
      for (const e of errors) for (const b of batch) if (b.key === e.key) failed.set(b.id, e.code || "error");
    } catch (e) { for (const b of batch) failed.set(b.id, e.message); }
    await rpc("api_storage_purged", {
      p_done: batch.filter((b) => !failed.has(b.id)).map((b) => b.id), p_failed: [...failed].map(([id, error]) => ({ id, error })),
    });
    borrados += batch.length - failed.size;
    fallidos += failed.size;
    if (failed.size === batch.length) break; // el almacén no va: mañana más
  }
  return { borrados, fallidos };
}

// Cada parte va por su lado: que falle un email no impide limpiar, ni al revés.
export async function albumDaily(site) {
  const out = {};
  for (const [name, fn] of [["avisos", () => notices(site)], ["limpieza", () => rpc("api_album_sweep")], ["almacen", () => (r2Configured() ? purge() : { sin_configurar: true })]]) {
    try { out[name] = await fn(); }
    catch (e) { console.error("álbum:", name, e.message); out[name] = { error: e.message }; }
  }
  return out;
}
