// Descargar el álbum entero de los invitados, que puede ocupar 50 GB, sin que se quede nada por el camino:
//
//   · Chrome y Edge: directo a una carpeta del ordenador, archivo a archivo. Si se corta, se elige la misma
//     carpeta y sigue: se salta los que ya están enteros.
//   · Safari y Firefox (no dejan escribir en una carpeta): en varios ZIP, uno detrás de otro.
//
// Los archivos vienen del almacén, sin pasar por nuestro servidor. Aquí no se pinta nada (views/fotos.js).
import { downloadName } from "../../lib/album.js";
import { makeZip, splitBySize } from "../../lib/zip.js";

export const PART_BYTES = { computer: 1.5e9, phone: 200e6 }; // un iPhone no puede con un ZIP de más de 1 GB
export const canUseFolder = () => typeof globalThis.showDirectoryPicker === "function";
export const partsOf = (items, max) => splitBySize(items, max);

const URLS_MS = 5 * 3600 * 1000; // los enlaces valen entre 6 y 12 horas
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class DiskError extends Error {}

export class Downloader {
  // page(desde) -> { items, more }: una página del álbum, por orden de hora
  constructor({ page, fetchImpl = (...a) => fetch(...a), backoff = [1000, 2000, 5000, 10000, 20000, 30000], stallMs = 60000, now = Date.now, isOnline = () => navigator.onLine !== false }) {
    Object.assign(this, { page, fetchImpl, backoff, stallMs, now, isOnline });
    this.items = [];
    this.abort = new AbortController();
    this.bytes = 0; // bajados de verdad, contando lo que va a medias
  }

  async list() {
    const seen = new Map();
    let after = null;
    for (;;) {
      const r = await this.page(after);
      for (const m of r.items) seen.set(m.id, m);
      if (!r.more || !r.items.length) break;
      const last = r.items.at(-1);
      after = { at: last.at, id: last.id };
    }
    this.items = [...seen.values()];
    this.listedAt = this.now();
    return this.items;
  }

  // Enlaces nuevos (los de antes han caducado). Si varios los necesitan a la vez, se piden una sola vez.
  refresh() {
    return (this.refreshing ||= (async () => {
      const old = this.items, fresh = new Map((await this.list()).map((m) => [m.id, m.url]));
      for (const m of old) if (fresh.has(m.id)) m.url = fresh.get(m.id); else m.gone = true;
      this.items = old;
    })().finally(() => { this.refreshing = null; }));
  }

  stop() { this.abort.abort(); }
  get stopped() { return this.abort.signal.aborted; }

  // Baja un archivo y se lo da a <sink> por trozos. Comprueba que ha llegado entero.
  async fetchInto(m, sink, onBytes) {
    if (this.now() - this.listedAt > URLS_MS) await this.refresh();
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    this.abort.signal.addEventListener("abort", stop);
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(stop, this.stallMs); };
    let got = 0;
    try {
      alive();
      const res = await this.fetchImpl(m.url, { signal: ctl.signal, cache: "no-store" });
      if (!res.ok) throw Object.assign(new Error(`almacén ${res.status}`), { status: res.status });
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        got += value.length;
        this.bytes += value.length;
        onBytes?.();
        await sink(value);
      }
      if (got !== Number(m.bytes)) throw new Error(`cortado: ${got} de ${m.bytes}`);
    } catch (e) {
      this.bytes -= got; // se vuelve a empezar: no cuenta dos veces
      throw e;
    } finally { clearTimeout(timer); this.abort.signal.removeEventListener("abort", stop); }
  }

  // Repite hasta que sale bien. <attempt> hace un intento entero. Devuelve false si no hay manera.
  async retry(m, attempt) {
    for (let n = 0; !this.stopped;) {
      try { await attempt(); return true; } catch (e) {
        if (this.stopped) return false;
        if (e instanceof DiskError || ["QuotaExceededError", "NotAllowedError"].includes(e?.name)) throw e;
        if (!this.isOnline()) { await sleep(2000); continue; } // sin internet no se gastan intentos
        if (e.status === 403 || e.status === 400) await this.refresh().catch(() => {});
        if (m.gone || e.status === 404) return false;
        if (n >= this.backoff.length) return false;
        await sleep(this.backoff[n++]);
      }
    }
    return false;
  }

  // A una carpeta. Devuelve { saved, skipped, failed: [archivos] }.
  async toFolder(dir, { onProgress = () => {}, workers = 3 } = {}) {
    const queue = [...this.items], out = { saved: 0, skipped: 0, failed: [] };
    let fatal = null;
    const lane = async () => {
      while (queue.length && !fatal && !this.stopped) {
        const m = queue.shift(), name = downloadName(m);
        try {
          const there = await dir.getFileHandle(name).then((h) => h.getFile()).catch(() => null);
          if (there && there.size === Number(m.bytes)) { out.skipped++; this.bytes += there.size; onProgress(out); continue; }
          const ok = await this.retry(m, async () => {
            const file = await dir.getFileHandle(name, { create: true });
            const w = await file.createWritable(); // no aparece entero hasta el close(): nunca queda uno a medias
            try { await this.fetchInto(m, (chunk) => w.write(chunk), () => onProgress(out)); await w.close(); }
            catch (e) { await w.abort().catch(() => {}); await dir.removeEntry?.(name).catch(() => {}); throw e; }
          });
          if (ok) out.saved++; else if (!this.stopped) out.failed.push(m);
          onProgress(out);
        } catch (e) { fatal ||= e; }
      }
    };
    await Promise.all(Array.from({ length: workers }, lane));
    if (fatal) throw fatal;
    return out;
  }

  // Un ZIP con estos archivos (o el archivo tal cual, si es uno solo). { blob, name, failed }
  async toZip(items, zipName, { onProgress = () => {}, workers = 3 } = {}) {
    const queue = [...items], got = new Map(), failed = [];
    const lane = async () => {
      while (queue.length && !this.stopped) {
        const m = queue.shift();
        const ok = await this.retry(m, async () => {
          let chunks = [];
          const blobs = [];
          let size = 0;
          await this.fetchInto(m, (c) => {
            chunks.push(c); size += c.length;
            if (size > 16e6) { blobs.push(new Blob(chunks)); chunks = []; size = 0; } // el navegador lo pasa a disco
          }, onProgress);
          got.set(m.id, new Blob([...blobs, ...chunks], { type: m.mime }));
        });
        if (!ok && !this.stopped) failed.push(m);
      }
    };
    await Promise.all(Array.from({ length: workers }, lane));
    if (this.stopped) return null;
    const files = items.filter((m) => got.has(m.id));
    if (items.length === 1 && files.length) return { blob: got.get(files[0].id), name: downloadName(files[0]), failed };
    const blob = await makeZip(files.map((m) => ({ name: downloadName(m), blob: got.get(m.id), date: new Date(m.taken_at || m.created_at) })));
    return { blob, name: zipName, failed };
  }
}

export function saveBlob(blob, name) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10 * 60 * 1000); // Safari lo lee después del clic
}
