import { $, esc, sleep, syncScrollLock } from "./util.js";

// «Probar», paso 2: un minijuego de tres preguntas (dónde, cómo es la fiesta y qué colores) en vez
// de 47 tarjetas de golpe. Cada respuesta suma puntos a unos estilos (studio.json > quiz) y, al
// final, una ruleta de nombres se para en el suyo. Mientras gira, la web se va preparando detrás.
// Para quien prefiera mirar, «Prefiero ver los 47 estilos» abre la cuadrícula de siempre.
let ctx = null;
let names = ["", ""];
let answers = [];
let step = 0;
let opener = null;
let busy = false;

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function setupQuiz(context) {
  ctx = context; // { studio, onAnswer(q, option), onReveal(style) -> Promise, onDone(style, { top, answers }), onSkip(), onClose() }
  const quiz = $("#quiz");
  const questions = ctx.studio.quiz?.questions || [];
  $("#quiz-total").textContent = questions.length;
  $("#quiz-dots").innerHTML = questions.map(() => "<span></span>").join("") + "<span></span>";
  $("#quiz-body").innerHTML = questions.map((q, i) => `
    <section class="qz" data-q="${i}" aria-labelledby="qz-title-${i}" hidden>
      <p class="qz__kicker" data-names></p>
      <h2 class="qz__title" id="qz-title-${i}">${esc(q.title)}</h2>
      <div class="qz__grid qz__grid--${esc(q.kind)}">
        ${q.options.map((o, j) => `
        <button type="button" class="qz-opt" data-opt="${j}" style="--i:${j}${o.colors ? `;--c1:${esc(o.colors[0])};--c2:${esc(o.colors[1])}` : ""}">
          ${o.photo ? `<img src="${esc(o.photo)}" alt="" loading="${i ? "lazy" : "eager"}" decoding="async">` : ""}
          ${o.glyph ? `<span class="qz-opt__glyph" aria-hidden="true">${esc(o.glyph)}</span>` : ""}
          ${o.colors ? '<span class="qz-opt__swatch" aria-hidden="true"><i></i><i></i></span>' : ""}
          <span class="qz-opt__text"><strong>${esc(o.label)}</strong>${o.hint ? `<small>${esc(o.hint)}</small>` : ""}</span>
          <span class="qz-opt__tick" aria-hidden="true">♥</span>
        </button>`).join("")}
      </div>
    </section>`).join("") + `
    <section class="qz qz--reveal" data-q="reveal" aria-live="polite" hidden>
      <p class="qz__kicker" data-names></p>
      <p class="eyebrow qz-reveal__eyebrow">Vuestro estilo es…</p>
      <div class="reel" aria-hidden="true"><ul class="reel__list" id="reel-list"></ul></div>
      <p class="qz-reveal__name" id="reel-name"></p>
      <p class="qz-reveal__match"><span class="qz-reveal__pct"><span id="reel-pct">0</span> %</span> vuestro</p>
      <p class="qz-reveal__also" id="reel-also"></p>
      <p class="qz-reveal__wait" id="reel-wait">Poniendo vuestros nombres…</p>
    </section>`;

  $("#quiz-body").addEventListener("click", (e) => {
    const opt = e.target.closest("[data-opt]");
    if (opt && !busy) answer(opt);
  });
  $("#quiz-back").addEventListener("click", () => { if (!busy && step > 0) show(step - 1); });
  $("#quiz-skip").addEventListener("click", () => { closeQuiz({ restoreFocus: false }); ctx.onSkip?.(); });
  quiz.querySelector("[data-close]").addEventListener("click", () => closeQuiz());
}

export function openQuiz(couple) {
  opener = document.activeElement;
  names = couple;
  answers = [];
  busy = false;
  const [a, b] = couple;
  document.querySelectorAll("#quiz [data-names]").forEach((n) => { n.textContent = a && b ? `${a} & ${b}` : ""; });
  document.querySelectorAll("#quiz .qz-opt").forEach((o) => o.classList.remove("is-picked", "is-dim"));
  $("#quiz").hidden = false;
  $("#quiz").classList.remove("is-revealing");
  syncScrollLock();
  show(0);
}

export function closeQuiz({ restoreFocus = true } = {}) {
  if ($("#quiz").hidden) return;
  $("#quiz").hidden = true;
  syncScrollLock();
  ctx.onClose?.();
  if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
}

export const quizOpen = () => !$("#quiz").hidden;

function show(i) {
  const total = ctx.studio.quiz.questions.length;
  const dir = i >= step ? 1 : -1;
  step = i;
  document.querySelectorAll("#quiz .qz").forEach((s) => {
    const on = s.dataset.q === String(i);
    s.hidden = !on;
    if (on) { s.style.setProperty("--dir", dir); s.classList.remove("is-in"); void s.offsetWidth; s.classList.add("is-in"); }
  });
  if (i !== "reveal") document.querySelectorAll(`#quiz .qz[data-q="${i}"] .qz-opt`).forEach((o) => o.classList.remove("is-picked", "is-dim"));
  [...$("#quiz-dots").children].forEach((d, j) => {
    d.classList.toggle("is-done", i === "reveal" || j < i);
    d.classList.toggle("is-now", j === i || (i === "reveal" && j === total));
  });
  $("#quiz-num").textContent = i === "reveal" ? total : i + 1;
  $("#quiz-count").hidden = i === "reveal";
  $("#quiz-back").hidden = i === "reveal" || i === 0;
  $("#quiz-skip").hidden = i === "reveal";
  const first = document.querySelector(`#quiz .qz[data-q="${i}"] .qz-opt`);
  first?.focus({ preventScroll: true });
}

async function answer(btn) {
  busy = true;
  const q = ctx.studio.quiz.questions[step];
  const option = q.options[Number(btn.dataset.opt)];
  answers[step] = option;
  ctx.onAnswer?.(q, option);
  btn.closest(".qz__grid").querySelectorAll(".qz-opt").forEach((o) => o.classList.toggle(o === btn ? "is-picked" : "is-dim", true));
  navigator.vibrate?.(12);
  await sleep(reduced() ? 120 : 520);
  busy = false;
  if (step < ctx.studio.quiz.questions.length - 1) return show(step + 1);
  reveal();
}

// Puntos: cada respuesta da uno a los estilos de su lista. Empates, al azar (así dos parejas con
// las mismas respuestas no ven siempre lo mismo).
function score() {
  const available = ctx.studio.styles.filter((s) => s.status === "available");
  const pts = new Map(available.map((s) => [s.id, Math.random() * 0.5]));
  answers.forEach((o) => o?.styles.forEach((id) => { if (pts.has(id)) pts.set(id, pts.get(id) + 1); }));
  const ranked = [...pts.entries()].sort((a, b) => b[1] - a[1]).map(([id, p]) => ({ style: available.find((s) => s.id === id), points: Math.floor(p) }));
  return ranked;
}

async function reveal() {
  busy = true;
  const ranked = score();
  const [win, ...rest] = ranked;
  const top = ranked.slice(0, 3).map((r) => r.style);
  const style = win.style;
  // La web se prepara mientras gira la ruleta.
  const ready = Promise.resolve(ctx.onReveal?.(style)).catch((e) => e);

  // Ruleta: nombres de estilos al azar y, el último, el suyo.
  const pool = ranked.slice(1).map((r) => r.style).sort(() => Math.random() - 0.5).slice(0, 13);
  const reel = [...pool, style];
  $("#reel-list").innerHTML = reel.map((s) => `
    <li style="--sw-a:${esc(s.swatch[0])};--sw-b:${esc(s.swatch[1])}"><span class="swatch" aria-hidden="true"></span>${esc(s.name)}</li>`).join("");
  $("#reel-name").textContent = "";
  $("#reel-pct").textContent = "0";
  $("#reel-also").textContent = "";
  $("#reel-wait").textContent = "Poniendo vuestros nombres…";
  $("#quiz").classList.add("is-revealing");
  $("#reel-list").style.transition = "none";
  $("#reel-list").style.transform = "translateY(0)";
  show("reveal");
  await sleep(60);
  const spin = reduced() ? 0 : 2300;
  const list = $("#reel-list"), end = `translateY(calc(${reel.length - 1} * -1 * var(--reel-h)))`;
  list.style.transition = `transform ${spin}ms cubic-bezier(.12,.75,.18,1)`;
  list.style.transform = end;
  // Tocar la ruleta la para en el suyo (como una tragaperras; en el registro la tocaban mientras giraba).
  let stop;
  const tapped = new Promise((r) => { stop = r; });
  const area = document.querySelector("#quiz .qz--reveal");
  area.addEventListener("click", stop, { once: true });
  if (await Promise.race([sleep(spin).then(() => false), tapped.then(() => true)])) {
    const now = getComputedStyle(list).transform;
    list.style.transition = "none";
    list.style.transform = now;
    void list.offsetWidth;
    list.style.transition = "transform .3s cubic-bezier(.2,.8,.2,1)";
    list.style.transform = end;
    await sleep(300);
  }
  area.removeEventListener("click", stop);
  $("#reel-list").lastElementChild?.classList.add("is-win");
  $("#reel-name").textContent = `Estilo ${style.name}`;
  // «% vuestro»: más alto cuantas más respuestas coinciden (entre 86 y 98).
  const pct = Math.min(98, 86 + win.points * 4);
  countUp($("#reel-pct"), pct, reduced() ? 0 : 700);
  const also = rest.slice(0, 2).map((r) => r.style.name);
  $("#reel-also").textContent = also.length ? `También os pegan ${also.join(" y ")}` : "";
  navigator.vibrate?.([10, 40, 18]);
  await sleep(reduced() ? 300 : 1100);
  $("#reel-wait").textContent = "¡Lista!";
  const err = await ready;
  busy = false;
  if (err instanceof Error) { $("#reel-wait").textContent = "No hemos podido prepararla. Revisad la conexión y volved a intentarlo."; return; }
  ctx.onDone(style, { top, answers: answers.map((a) => a.id) });
}

function countUp(el, to, ms) {
  if (!ms) { el.textContent = String(to); return; }
  const t0 = performance.now();
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = String(Math.round(to * (1 - (1 - k) ** 3)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
