// Página de los invitados (/fotos/<código>): se abre con el QR de la mesa y suben sus fotos y vídeos, sin
// app ni registro. Aquí se pinta; subir de verdad lo hace subida.js. Sin service worker a propósito: en
// iOS 26.5 y siguientes hace que Safari mande archivos vacíos.
import { Uploader } from "./subida.js";
import { makeMini } from "./mini.js";
import { LANGS, pickLang, dayText, why, sizeText } from "./textos.js";
import { normCode } from "../../lib/album.js";

const app = document.getElementById("app");
const code = normCode(decodeURIComponent(location.pathname.split("/")[2] || ""));
const lang = pickLang(navigator.languages || [navigator.language]);
const t = LANGS[lang];
document.documentElement.lang = lang;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (s) => app.querySelector(s);
const store = {
  get(k) { try { return localStorage.getItem(`ww-fotos-${k}`); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(`ww-fotos-${k}`) : localStorage.setItem(`ww-fotos-${k}`, v); } catch { /* ventana privada: no se recuerda */ } },
};
// La clave de este móvil: con ella puede seguir una subida a medias y quitar lo suyo. No dice quién es nadie.
const secret = store.get("movil") || (() => {
  const s = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  store.set("movil", s);
  return s;
})();

const ua = navigator.userAgent;
const isIos = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const inApp = /Instagram|FBAN|FBAV|FB_IAB|musical_ly|BytedanceWebview|Snapchat|Line\//i.test(ua);

// ── Red ──

async function api(accion, data = {}) {
  const res = await fetch("/api/album", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion, c: code, u: secret, ...data }),
    signal: AbortSignal.timeout?.(accion === "confirmar" ? 70000 : 30000),
  });
  return { status: res.status, data: await res.json().catch(() => null), retryAfter: Number(res.headers.get("Retry-After")) || 0 };
}

const STALL_MS = 45000; // sin avanzar nada: se corta y se reintenta (Safari deja subidas colgadas al volver a la página)
function send({ url, headers, body, onProgress, signal }) {
  return new Promise((yes, no) => {
    const x = new XMLHttpRequest();
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => x.abort(), STALL_MS); };
    const end = (fn, v) => { clearTimeout(timer); signal?.removeEventListener("abort", stop); fn(v); };
    const stop = () => x.abort();
    if (signal?.aborted) return no(new Error("quitada"));
    signal?.addEventListener("abort", stop);
    x.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { alive(); onProgress(e.loaded); };
    x.onload = () => end(yes, { status: x.status });
    x.onerror = () => end(no, new Error("red"));
    x.onabort = () => end(no, new Error("cortada"));
    alive();
    x.send(body);
  });
}

// ── Páginas sin subida ──

function message(title, text, { button, onClick, names } = {}) {
  app.removeAttribute("aria-busy");
  app.innerHTML = `${names ? head(names) : ""}<section class="note"><h${names ? 2 : 1} class="note__title">${esc(title)}</h${names ? 2 : 1}><p>${esc(text)}</p>
    ${button ? `<button class="btn" type="button">${esc(button)}</button>` : ""}</section>`;
  if (button) $(".btn").addEventListener("click", onClick);
}

const joined = (a) => a.couple.filter(Boolean).join(` ${t.and} `);
function head(a) {
  const [x = "", y = ""] = a.couple;
  return `<header class="head"><h1 class="names"><span>${esc(x)}</span>${y ? ` <span class="amp">${esc(t.and)}</span> <span>${esc(y)}</span>` : ""}</h1>
    ${a.wedding_date ? `<p class="day">${esc(dayText(a.wedding_date, lang))}</p>` : ""}</header>`;
}

async function dress(a) {
  try {
    const all = await (await fetch("/album/estilos.json")).json();
    const s = all[`${a.template}/${a.theme}`] || all[a.template] || Object.entries(all).find(([k]) => k.startsWith(`${a.template}/`))?.[1] || all.editorial;
    const root = document.documentElement.style;
    for (const k of ["paper", "ink", "muted", "line", "accent", "on", "display", "body"]) root.setProperty(`--${k}`, s[k]);
    document.head.append(Object.assign(document.createElement("meta"), { name: "theme-color", content: s.paper }));
    await new Promise((r) => { // que los nombres salgan ya con su letra, pero sin esperar de más
      const l = Object.assign(document.createElement("link"), { rel: "stylesheet", href: s.fonts, onload: r, onerror: r });
      document.head.append(l);
      setTimeout(r, 1500);
    });
  } catch { /* sin estilo propio también se puede subir */ }
}

async function start() {
  app.setAttribute("aria-busy", "true");
  let r;
  try { r = await api("abrir"); } catch { r = { status: 0 }; }
  if (r.status === 404) return message(t.none, t.noneText);
  if (r.status !== 200 || !r.data?.ok) return message(t.error, t.errorText, { button: t.again, onClick: start });
  const a = { ...r.data, couple: Array.isArray(r.data.couple) ? r.data.couple : [] };
  await dress(a);
  document.title = t.title(joined(a));
  const day = (d) => (d ? dayText(d, lang) : "");
  if (a.state === "pronto") return message(t.soon, t.soonText(day(a.opens_on)), { names: a });
  if (a.state === "cerrado") return message(t.closed, t.closedText(day(a.closes_on)), { names: a });
  if (a.state === "pausado") return message(t.paused, t.pausedText, { names: a });
  if (a.state !== "abierto") return message(t.none, t.noneText);
  open(a);
}

// ── Subir ──

function open(a) {
  const pending = Number(store.get(`faltan-${code}`)) || 0;
  app.removeAttribute("aria-busy");
  app.innerHTML = `${head(a)}
    <p class="lead">${esc(t.lead)} <span>${esc(t.private)}</span></p>
    ${inApp ? `<div class="warn"><p>${esc(t.inapp)}</p><button class="btn btn--line" type="button" data-copy>${esc(t.copy)}</button></div>` : ""}
    ${a.full ? `<p class="warn">${esc(t.full)}</p>` : ""}
    ${pending ? `<p class="warn" data-pending>${esc(t.pending(pending))}</p>` : ""}
    <section class="progress" data-progress hidden aria-live="polite">
      <h2 class="progress__title" data-title></h2>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" data-bar><i></i></div>
      <p class="progress__line"><span data-amount></span></p>
      <p class="progress__note" data-note></p>
      <button class="btn btn--line" type="button" data-retry hidden>${esc(t.retry)}</button>
    </section>
    <div class="who"><label for="who">${esc(t.name)}</label><input id="who" name="name" maxlength="60" autocomplete="name" autocapitalize="words" enterkeyhint="done" value="${esc(store.get("nombre"))}">
      <p class="hint">${esc(t.nameHint)}</p></div>
    <div class="pick"><input class="pick__input" type="file" id="files" accept="image/*,video/*" multiple><label class="btn btn--big" for="files" data-pick>${esc(t.pick)}</label>
      <p class="hint" data-hint>${esc(t.limit)}</p></div>
    <section class="bad" data-bad hidden><h2 class="bad__title"></h2><ul></ul></section>
    <ul class="grid" data-grid></ul>
    <footer class="foot">${a.closes_on ? `<p>${esc(t.later(dayText(a.closes_on, lang)))}</p>` : ""}
      <p>${esc(t.legal(a.deletes_on ? new Date(`${a.deletes_on}T12:00:00Z`).toLocaleDateString(lang === "en" ? "en-GB" : `${lang}-ES`, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : ""))} <a href="/studio/legal.html#fotos-invitados" target="_blank" rel="noopener">${esc(t.legalLink)}</a></p></footer>`;

  const up = new Uploader({ api, send, makeMini, onChange: later, isOnline: () => navigator.onLine !== false, workers: 3 });
  const tiles = new Map();
  let frame = 0;
  function later() { frame ||= requestAnimationFrame(() => { frame = 0; paint(); }); }

  const who = $("#who");
  up.guest = who.value.trim();
  who.addEventListener("input", () => { up.guest = who.value.trim(); store.set("nombre", up.guest || null); });
  who.addEventListener("keydown", (e) => { if (e.key === "Enter") who.blur(); });

  const input = $("#files");
  input.addEventListener("click", () => { if (isIos) $("[data-hint]").textContent = t.iphone; });
  input.addEventListener("change", () => {
    const files = [...input.files];
    input.value = ""; // para poder elegir otra vez las mismas
    if (!files.length) return;
    $("[data-pending]")?.remove();
    $("[data-hint]").textContent = t.limit;
    up.add(files);
    later();
    $("[data-progress]").hidden = false;
    $("[data-progress]").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  $("[data-retry]").addEventListener("click", () => up.items.filter((x) => x.state === "fallo").forEach((x) => up.retry(x)));
  $("[data-copy]")?.addEventListener("click", async (e) => {
    try { await navigator.clipboard.writeText(location.href); e.target.textContent = t.copied; }
    catch { getSelection().selectAllChildren(Object.assign(e.target.parentNode.appendChild(document.createElement("p")), { textContent: location.href })); }
  });

  function tile(it) {
    const li = document.createElement("li");
    li.className = "tile";
    li.innerHTML = `<button type="button" class="tile__x" aria-label="${esc(t.remove)}">×</button><div class="tile__ask" hidden><p>${esc(t.removeAsk)}</p><button type="button" data-yes>${esc(t.removeYes)}</button><button type="button" data-no>${esc(t.removeNo)}</button></div>`;
    const ask = li.querySelector(".tile__ask"), x = li.querySelector(".tile__x");
    const buttons = ask.querySelectorAll("button"), text = ask.querySelector("p");
    const drop = async () => {
      buttons.forEach((b) => { b.disabled = true; });
      const ok = await up.remove(it);
      buttons.forEach((b) => { b.disabled = false; });
      if (!ok) { text.textContent = t.removeFail; text.setAttribute("role", "alert"); return; } // sigue ahí: que no crea que ya no
      tiles.delete(it); if (li.dataset.url) URL.revokeObjectURL(li.dataset.url); li.remove(); later(); $("[data-pick]").focus?.();
    };
    x.addEventListener("click", () => { if (it.state !== "lista") return drop(); text.textContent = t.removeAsk; ask.hidden = false; ask.querySelector("[data-no]").focus(); });
    ask.querySelector("[data-yes]").addEventListener("click", drop);
    ask.querySelector("[data-no]").addEventListener("click", () => { ask.hidden = true; x.focus(); });
    $("[data-grid]").append(li);
    tiles.set(it, li);
    return li;
  }

  function paint() {
    const s = up.stats();
    for (const it of up.items) {
      if (["no", "quitada", "repetida"].includes(it.state)) { tiles.get(it)?.remove(); tiles.delete(it); continue; }
      const li = tiles.get(it) || tile(it);
      if (li.dataset.state !== it.state) {
        li.dataset.state = it.state;
        li.setAttribute("aria-label", `${it.kind === "video" ? t.video : t.photo}: ${t.state[it.state]}`);
      }
      li.dataset.kind = it.kind || "";
      if (it.mini && !li.dataset.url) {
        li.dataset.url = URL.createObjectURL(it.mini);
        li.insertAdjacentHTML("afterbegin", `<img class="tile__off" src="${li.dataset.url}" alt=""><img class="tile__on" src="${li.dataset.url}" alt="">`);
      }
      li.style.setProperty("--p", it.state === "lista" ? 1 : it.bytes ? Math.min(0.98, it.sent / it.bytes) : 0);
    }

    const box = $("[data-progress]");
    const busy = s.going > 0, offline = navigator.onLine === false;
    box.hidden = !up.items.length || (!busy && !s.done && !s.failed);
    box.dataset.done = String(!busy && !s.failed && s.done > 0);
    const looking = up.items.some((x) => x.state === "mirando") && !up.items.some((x) => ["subiendo", "comprobando"].includes(x.state));
    const share = s.bytes ? s.sent / s.bytes : 0;
    if (busy) {
      set("[data-title]", looking ? t.looking : t.uploading(Math.min(s.done + 1, s.total), s.total));
      set("[data-amount]", looking ? "" : t.amount(sizeText(s.sent), sizeText(s.bytes)));
      set("[data-note]", offline ? t.offline : s.busy ? t.busy : s.waiting ? t.slow : t.keep);
    } else {
      const ok = up.items.filter((x) => x.state === "lista");
      const p = ok.filter((x) => x.kind === "foto").length, v = ok.length - p;
      const twins = up.items.filter((x) => x.state === "repetida").length;
      set("[data-title]", s.done ? t.done : t.failed(s.failed));
      set("[data-amount]", s.done ? t.thanks(up.guest, [p && t.photos(p), v && t.videos(v)].filter(Boolean).join(` ${lang === "en" ? "and" : t.and} `), ok.length) : "");
      set("[data-note]", s.failed && s.done ? t.failed(s.failed) : twins ? t.twins(twins) : "");
    }
    const bar = $("[data-bar]");
    bar.hidden = !busy;
    bar.setAttribute("aria-valuenow", Math.round(share * 100));
    bar.firstElementChild.style.transform = `scaleX(${share})`;
    $("[data-retry]").hidden = busy || !s.failed;
    set("[data-pick]", up.items.length ? t.more : t.pick);

    const bad = up.items.filter((x) => x.state === "no");
    const key = bad.map((x) => x.ref).join();
    const badBox = $("[data-bad]");
    if (badBox.dataset.key !== key) {
      badBox.dataset.key = key;
      badBox.hidden = !bad.length;
      badBox.querySelector("h2").textContent = t.refused(bad.length);
      badBox.querySelector("ul").innerHTML = bad.map((x) => `<li><b>${esc(x.name || (x.kind === "video" ? t.video : t.photo))}</b> ${esc(why(t, x.why, x.info))}</li>`).join("");
    }
    store.set(`faltan-${code}`, busy || s.failed ? String(s.going + s.failed) : null);
    awake(busy);
  }
  const set = (sel, text) => { const el = $(sel); if (el.textContent !== text) el.textContent = text; };

  // Pantalla encendida mientras sube. El móvil la suelta al cambiar de app: se vuelve a pedir al volver.
  let lock = null, wanted = false;
  async function awake(on) {
    if (on === wanted && (!on || lock)) return;
    wanted = on;
    if (!on) { lock?.release().catch(() => {}); lock = null; return; }
    if (lock || document.visibilityState !== "visible" || !navigator.wakeLock) return;
    try { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); if (!wanted) lock?.release(); } catch { /* batería baja o no se puede */ }
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { up.kick(); later(); } });
  addEventListener("pageshow", () => up.kick());
  addEventListener("online", () => { up.kick(); later(); });
  addEventListener("offline", later);
  addEventListener("beforeunload", (e) => { if (up.stats().going) { e.preventDefault(); e.returnValue = ""; } });
}

start();
