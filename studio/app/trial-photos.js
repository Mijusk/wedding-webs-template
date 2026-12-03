// Las fotos que pusieron al probar, a su pedido al reservar (simulación de 30 parejas, 2/12/2026:
// antes solo se mandaba cuántas eran y en su página salía «aún lleva las de ejemplo»).
// Se suben igual que desde su página de seguimiento (seguimiento/datos.js): /api/pedido da una URL
// firmada, la foto va directa a Storage y «lista» la apunta en su pedido. Ya vienen reducidas del
// probador (≤ 2000 px, JPG). Con un tope de tiempo: si la conexión va lenta, las que falten las suben
// ellos desde su página. Nunca rompe la reserva.
const MAX = 20;

export async function sendTrialPhotos(trackingPath, photos, { onStep, budgetMs = 25000 } = {}) {
  const code = String(trackingPath || "").split("/").pop()?.replace(/[^A-Z0-9]/gi, "");
  const list = (photos || []).filter((s) => /^data:image\/(jpeg|webp);base64,/.test(String(s))).slice(0, MAX);
  if (!code || !list.length) return 0;
  const until = Date.now() + budgetMs;
  let ok = 0;
  for (const [i, src] of list.entries()) {
    if (Date.now() > until) break;
    try {
      onStep?.(i + 1, list.length);
      const blob = dataUrlToBlob(src);
      const size = await dims(blob);
      const slot = await api({ accion: "foto", c: code, paso: "pedir", tipo: blob.type });
      const up = await fetch(slot.url, { method: "PUT", body: blob,
        headers: { ...(slot.cabeceras || {}), "Content-Type": slot.tipo, "x-upsert": "false", "cache-control": "max-age=31536000" } });
      if (!up.ok) continue;
      await api({ accion: "foto", c: code, paso: "lista", path: slot.path, ancho: size.width, alto: size.height, nombre: `prueba-${i + 1}.jpg` });
      ok++;
    } catch (e) {
      if (e.code === "limite") break;
    }
  }
  return ok;
}

function dataUrlToBlob(src) {
  const [head, b64] = src.split(",");
  const type = head.slice(5, head.indexOf(";"));
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type }); // JPG (el probador las deja así) o WebP: lo que guarda /api/pedido
}

async function dims(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const r = { width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  } catch {
    return { width: null, height: null };
  }
}

async function api(body) {
  const res = await fetch("/api/pedido", { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw Object.assign(new Error(data.error || "error"), { code: data.error });
  return data;
}
