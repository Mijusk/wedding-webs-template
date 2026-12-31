// Motor de subida de las fotos de los invitados. No toca la página (la pinta main.js): recibe archivos,
// los revisa, los sube y dice cómo va cada uno. Pensado para una boda: mala cobertura, móviles que se
// bloquean y gente con prisa.
//
//   · Primero las fotos y después los vídeos (con poca cobertura, un vídeo no deja a las fotos esperando).
//   · Los archivos grandes van por trozos: si se corta, solo se repite el trozo que iba a medias.
//   · Sin cobertura espera y sigue solo; no da nada por perdido.
//   · Lee cada trozo a memoria antes de mandarlo: desde iOS 26.5, Safari a veces manda archivos vacíos si se
//     le da el archivo directamente (bugs.webkit.org/show_bug.cgi?id=319985).
//   · Solo dice «lista» cuando el servidor ha comprobado que está entera.
import { LIMITS, TYPES, sniffMedia, whyNot } from "../../lib/album.js";
import { videoInfo, blobReader } from "../../lib/video.js";
import { photoDate } from "../../lib/fecha-foto.js";

const BACKOFF = [1000, 2000, 4000, 8000, 15000, 30000];
const MAX_TRIES = 12;       // fallos seguidos CON conexión antes de pedir que se pulse «Reintentar»
const MAX_RESTARTS = 3;
const MAX_WAITS = 60;       // unos 20 minutos esperando sitio
const TICKET_MS = 100 * 60 * 1000; // los enlaces valen 2 horas: se piden otros antes

export class Final extends Error { constructor(why, info) { super(why); this.why = why; this.info = info; } }
class Wait extends Error { constructor(ms) { super("esperar"); this.waitMs = ms; } } // hay demasiado subiendo a la vez: no es un fallo
class Again extends Error { constructor(what) { super(what); this.what = what; } } // volver a pedir enlaces o empezar de cero

export class Uploader {
  // api(accion, datos) -> { status, data, retryAfter }  ·  send({ url, headers, body, onProgress, signal }) -> { status }
  // Las dos fallan (throw) solo si no hay red. makeMini(file, kind) -> Blob JPEG o null.
  constructor({ api, send, makeMini = async () => null, onChange = () => {}, workers = 3, isOnline = () => true, backoff = BACKOFF, now = Date.now }) {
    Object.assign(this, { api, send, makeMini, onChange, workers, isOnline, backoff, now });
    this.items = [];
    this.active = 0;
    this.nextRef = 0;
    this.sleepers = new Set();
    this.guest = "";
    this.looking = Promise.resolve();
    this.minis = Promise.resolve();
    this.preparing = null;
  }

  add(files) {
    const added = [...files].map((file) => ({ ref: this.nextRef++, file, name: file.name || "", bytes: file.size, state: "mirando", sent: 0, tries: 0, restarts: 0, waits: 0 }));
    this.items.push(...added);
    for (const it of added) this.looking = this.looking.then(() => this.look(it)).catch((e) => console.error(e));
    return added;
  }

  set(it, patch) { if (it.state === "quitada") return; Object.assign(it, patch); this.onChange(it); }

  // Qué es, cuánto dura y su huella, sin cargar el archivo entero.
  async look(it) {
    if (it.state !== "mirando") return;
    try {
      const { file } = it;
      if (!file.size) throw new Final("vacio");
      const headBytes = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
      if (!headBytes.length) throw new Final("ilegible");
      const ext = sniffMedia(headBytes);
      const kind = TYPES[ext]?.kind;
      let seconds = null, taken = null;
      if (kind === "video") {
        const info = await videoInfo(blobReader(file), file.size);
        seconds = info.seconds; taken = info.takenAt;
      } else if (ext === "jpg") taken = photoDate(headBytes);
      taken ||= file.lastModified ? new Date(file.lastModified) : null;
      Object.assign(it, { ext, kind, seconds, takenAt: taken && !Number.isNaN(taken.getTime()) ? taken.toISOString() : null });
      const why = whyNot({ ext, bytes: file.size, seconds });
      if (why) throw new Final(why, { seconds });
      it.fp = await fingerprint(file, headBytes);
      const twin = this.items.find((x) => x !== it && x.fp === it.fp && !["no", "quitada", "mirando"].includes(x.state));
      if (twin) return this.set(it, { state: "repetida" });
      this.set(it, { state: "espera" });
      this.pump();
    } catch (e) {
      this.set(it, { state: "no", why: e instanceof Final ? e.why : "ilegible", info: e.info });
    }
  }

  next() {
    const waiting = this.items.filter((x) => x.state === "espera");
    return waiting.find((x) => x.kind === "foto") || waiting[0];
  }

  pump() {
    while (this.active < this.workers) {
      const it = this.next();
      if (!it) return;
      this.active++;
      it.state = "subiendo";
      this.run(it).catch((e) => { console.error(e); this.set(it, { state: "fallo" }); }).finally(() => { this.active--; this.onChange(it); this.pump(); });
    }
  }

  async run(it) {
    this.set(it, { state: "subiendo" });
    it.abort = new AbortController();
    this.mini(it); // aparte: no hace esperar a la foto
    while (it.state !== "quitada") {
      try {
        if (!it.ticket) await this.prepare(it);
        if (it.state !== "subiendo") return; // ya estaba, no cabe, está cerrado o la han quitado
        if (this.now() - it.ticketAt > TICKET_MS) throw new Again("enlaces");
        await this.push(it);
        this.set(it, { state: "comprobando", sent: it.bytes });
        await it.miniReady;
        if (await this.confirm(it)) return this.set(it, { state: "lista", file: null });
        this.set(it, { state: "subiendo" });
      } catch (e) {
        if (it.state === "quitada") return;
        if (e instanceof Final) return this.set(it, { state: "no", why: e.why, info: e.info });
        this.set(it, { state: "subiendo" });
        if (e instanceof Again && e.what === "cero") {
          if (++it.restarts > MAX_RESTARTS) return this.set(it, { state: "fallo" });
          Object.assign(it, { ticket: null, id: null });
          this.set(it, { sent: 0 });
        } else if (!this.isOnline()) {
          await this.sleep(60000); // «online» lo despierta (kick)
          continue;
        } else if (e instanceof Wait) {
          if (++it.waits > MAX_WAITS) return this.set(it, { state: "fallo" });
        } else if (++it.tries > MAX_TRIES) return this.set(it, { state: "fallo" });
        this.set(it, { waiting: true });
        await this.sleep(e.waitMs || this.backoff[Math.min(it.tries, this.backoff.length - 1)] * (0.75 + Math.random() / 2));
        this.set(it, { waiting: false });
        // Tras cualquier fallo se pregunta qué falta: quizá había llegado y solo se perdió la respuesta, o el
        // enlace ya no vale (el almacén lo dice sin permisos, y el navegador lo cuenta como un corte de red).
        if (it.ticket) await this.refresh(it).catch(() => {});
      }
    }
  }

  // Pide sitio y enlaces, de varios archivos a la vez. Si otro ya lo está pidiendo, espera a ese.
  async prepare(it) {
    while (this.preparing) { await this.preparing.catch(() => {}); if (it.ticket || it.state !== "subiendo") return; }
    const max = it.kind === "video" ? 3 : 10;
    const batch = [it, ...this.items.filter((x) => x !== it && x.kind === it.kind && x.state === "espera" && !x.ticket)].slice(0, max);
    this.preparing = this.ask(batch);
    try { await this.preparing; } finally { this.preparing = null; }
    if (!it.ticket && it.state === "subiendo") throw it.full ? new Wait(20000) : new Error("sin respuesta");
  }

  async ask(batch) {
    const r = await this.api("preparar", { nombre: this.guest, archivos: batch.map((x) => ({ ref: x.ref, fp: x.fp, ext: x.ext, bytes: x.bytes, seconds: x.seconds, taken_at: x.takenAt })) });
    this.check(r);
    for (const a of r.data.archivos) {
      const x = batch.find((b) => b.ref === a.ref);
      if (!x || x.state === "quitada") { if (x && a.id) this.drop(a.id); continue; }
      x.full = a.estado === "espera";
      if (x.full) continue;
      if (a.estado === "nueva" || a.estado === "sigue") this.use(x, a);
      else if (a.estado === "ya") this.set(x, { state: "lista", id: a.id, sent: x.bytes, file: null });
      else this.set(x, { state: "no", why: a.estado, info: { seconds: x.seconds } });
    }
  }

  use(x, a) {
    x.id = a.id;
    x.ticket = a;
    x.ticketAt = this.now();
    if (a.trozos) this.set(x, { sent: x.bytes - a.trozos.faltan.reduce((n, p) => n + this.partSize(x, p.n), 0) });
  }
  partSize(x, n) { const t = x.ticket.trozos.tam; return Math.min(t, x.bytes - (n - 1) * t); }

  check(r) {
    if (r.status === 200 && r.data?.ok) return;
    if (r.status === 429) throw Object.assign(new Error("demasiadas"), { waitMs: Math.min((r.retryAfter || 30), 60) * 1000 });
    if (r.status === 404) throw new Final("cerrado");
    throw new Error(`servidor ${r.status}`);
  }

  async refresh(it) {
    if (!it.id) { it.ticket = null; return; }
    const r = await this.api("partes", { id: it.id });
    if (r.status === 404) { it.ticket = null; it.id = null; return; }
    this.check(r);
    if (r.data.estado === "ya") it.ticket = { entera: null, trozos: null }; // ya está: a confirmar
    else this.use(it, r.data);
  }

  async push(it) {
    const t = it.ticket;
    if (t.entera) {
      const status = await this.put(it, t.entera.url, { "Content-Type": t.entera.tipo, "If-None-Match": "*" }, 0, it.bytes, (n) => this.set(it, { sent: n }));
      if (status !== 412) this.good(status); // 412: ya estaba (la respuesta del intento anterior se perdió)
      t.entera = null;
      return;
    }
    if (!t.trozos) return;
    const queue = [...t.trozos.faltan], flying = new Map();
    const base = it.bytes - queue.reduce((n, p) => n + this.partSize(it, p.n), 0);
    let done = base, failed = null;
    const paint = () => this.set(it, { sent: Math.min(it.bytes, done + [...flying.values()].reduce((a, b) => a + b, 0)) });
    const lane = async () => {
      while (queue.length && !failed) {
        const p = queue.shift(), size = this.partSize(it, p.n);
        try {
          this.good(await this.put(it, p.url, {}, (p.n - 1) * t.trozos.tam, size, (n) => { flying.set(p.n, n); paint(); }));
          t.trozos.faltan = t.trozos.faltan.filter((x) => x.n !== p.n);
          done += size;
          it.tries = 0; // avanza: los fallos de antes ya no cuentan
        } catch (e) { failed ||= e; } finally { flying.delete(p.n); paint(); }
      }
    };
    await Promise.all([lane(), lane()]);
    if (failed) throw failed;
  }

  async put(it, url, headers, from, size, onProgress) {
    let body;
    try { body = await it.file.slice(from, from + size).arrayBuffer(); } catch { body = null; }
    if (!body || body.byteLength !== size) {
      // El móvil no deja leerlo (foto en la nube, archivo borrado…). Un par de intentos y se explica.
      if ((it.unread = (it.unread || 0) + 1) > 2) throw new Final("ilegible");
      throw new Error("lectura");
    }
    return (await this.send({ url, headers, body, onProgress, signal: it.abort.signal })).status;
  }
  good(status) {
    if (status >= 200 && status < 300) return;
    if (status === 403 || status === 404 || status === 400) throw new Again("enlaces");
    throw new Error(`almacén ${status}`);
  }

  async confirm(it) {
    const r = await this.api("confirmar", { id: it.id, mini: it.mini ? await base64(it.mini) : null });
    if (r.status === 200 && r.data?.ok) return true;
    const error = r.data?.error;
    if (r.status === 409 && error === "faltan") { it.ticket.trozos = { tam: LIMITS.partBytes, ...it.ticket.trozos, faltan: r.data.trozos.faltan }; it.tries++; return false; }
    if (r.status === 409) throw new Again("enlaces");
    if (r.status === 422 && ["largo", "tipo"].includes(error)) throw new Final(error, { seconds: r.data.seconds });
    if (r.status === 422 || r.status === 404) throw new Again("cero");
    this.check(r);
    return false;
  }

  // Las miniaturas, de una en una: abrir tres fotos de 48 megapíxeles a la vez tumba un móvil.
  mini(it) {
    it.miniReady ||= (this.minis = this.minis.then(async () => {
      if (it.state === "quitada" || !it.file) return;
      const blob = await this.makeMini(it.file, it.kind).catch(() => null);
      if (blob && blob.size <= LIMITS.thumbBytes) this.set(it, { mini: blob });
    }).catch(() => {}));
    return it.miniReady;
  }

  // Quitar algo. Si la pareja ya la tiene, solo se da por quitada cuando el servidor dice que sí: devuelve si se ha podido.
  async remove(it) {
    const { id } = it;
    if (it.state === "lista") {
      if (!(await this.gone(id))) return false;
      this.set(it, { state: "quitada" });
      return true;
    }
    this.set(it, { state: "quitada" });
    it.abort?.abort();
    it.file = null;
    if (id) this.drop(id);
    return true;
  }
  gone(id) { return this.api("quitar", { id }).then((r) => r.status === 200, () => false); }
  // Lo que se quita a medias quizá estaba llegando justo entonces: se insiste hasta que el servidor lo borra.
  async drop(id) { for (let n = 0; n < 40 && !(await this.gone(id)); n++) await this.sleep(this.backoff[Math.min(n, this.backoff.length - 1)]); }
  retry(it) { if (it.state === "fallo") { it.tries = 0; it.restarts = 0; it.unread = 0; it.waits = 0; this.set(it, { state: "espera" }); this.pump(); } }

  sleep(ms) {
    return new Promise((done) => {
      const s = { done: () => { clearTimeout(s.t); this.sleepers.delete(s); done(); } };
      s.t = setTimeout(s.done, ms);
      this.sleepers.add(s);
    });
  }
  // Ha vuelto la conexión o la pantalla: que nadie siga esperando.
  kick() { for (const s of [...this.sleepers]) s.done(); this.pump(); }

  stats() {
    const live = this.items.filter((x) => !["quitada", "repetida"].includes(x.state));
    const of = (...s) => live.filter((x) => s.includes(x.state));
    const going = of("mirando", "espera", "subiendo", "comprobando");
    const valid = live.filter((x) => x.state !== "no");
    return { total: valid.length, done: of("lista").length, going: going.length, refused: of("no").length, failed: of("fallo").length,
      bytes: valid.reduce((n, x) => n + x.bytes, 0), sent: valid.reduce((n, x) => n + (x.state === "lista" ? x.bytes : x.sent), 0),
      waiting: going.some((x) => x.waiting), busy: going.some((x) => x.waiting && x.full) };
  }
}

async function base64(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}

// Huella por contenido (tamaño y tres trozos), no por nombre: en el iPhone todas se llaman «image.jpg».
export async function fingerprint(file, headBytes) {
  const n = file.size, k = 64 * 1024;
  const piece = async (at) => new Uint8Array(await file.slice(Math.max(0, at), Math.max(0, at) + k).arrayBuffer());
  const parts = [new TextEncoder().encode(`${n}:`), headBytes.subarray(0, k), await piece(Math.floor(n / 2)), await piece(n - k)];
  const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
