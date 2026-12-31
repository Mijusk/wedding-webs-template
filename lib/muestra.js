// «Han abierto su muestra»: quién cuenta como visita al enlace de vista previa (/api/boda) y cómo se
// resume en el panel. Lo guarda api_preview_open en preview_opens. Guía: docs/REGISTRO.md
import { isBot } from "./registro.js";
import { DOMINIO } from "./direccion.js";

// La marca del equipo. Va en una cookie y no en localStorage porque cada muestra está en su propio
// subdominio (lucia-y-marcos.weddingwebstudio.es) y ahí no se ve el localStorage del panel.
export const TEAM_COOKIE = "ww-equipo";
export const teamCookie = (hostname) => {
  const shared = hostname === DOMINIO || hostname.endsWith(`.${DOMINIO}`);
  return `${TEAM_COOKIE}=1; path=/; max-age=34560000; samesite=lax${shared ? `; domain=.${DOMINIO}; secure` : ""}`;
};

// ¿Se apunta esta visita? No: el equipo, los bots, la tarjeta de WhatsApp ni lo que el navegador carga por adelantado.
export function countsAsOpen({ method = "GET", headers = {} } = {}) {
  const ua = String(headers["user-agent"] || "");
  if (method !== "GET" || !ua || isBot(ua)) return false;
  if (/prefetch|prerender/i.test(`${headers["sec-purpose"] || ""} ${headers.purpose || ""}`)) return false;
  return !new RegExp(`(^|;\\s*)${TEAM_COOKIE}=1(;|$)`).test(String(headers.cookie || ""));
}

// La red de la visita. En IPv6 el final cambia cada día en el mismo aparato: solo vale la primera mitad.
export function networkOf(ip) {
  const s = String(ip || "").toLowerCase();
  if (!s.includes(":") || s.includes(".")) return s.replace(/^::ffff:/, "");
  const [head, tail] = s.split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const full = s.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

const kindOf = (o) => {
  if (o.os === "iOS") return o.device === "tableta" ? "iPad" : "iPhone";
  const what = { movil: "móvil", tableta: "tableta", ordenador: "ordenador" }[o.device] || "otro aparato";
  return o.os && o.os !== "Otro" ? `${what} ${o.os}` : what;
};

// Sin cookies no se puede contar aparatos exactos: el mismo móvil con wifi y con datos parece dos.
//   min = tipos distintos (seguro que son aparatos distintos); max = redes y navegadores distintos.
export function openSummary(opens = []) {
  if (!opens.length) return null;
  const list = [...opens].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  const kinds = new Map();
  list.forEach((o) => kinds.set(kindOf(o), (kinds.get(kindOf(o)) || 0) + 1));
  return {
    times: list.length, first: list.at(-1).at, last: list[0].at,
    min: kinds.size, max: Math.max(kinds.size, new Set(list.map((o) => o.visitor)).size),
    kinds: [...kinds].map(([label, times]) => ({ label, times })),
  };
}

export const timesText = (n) => (n === 1 ? "1 vez" : `${n} veces`);
export const devicesText = ({ min, max }) => (min !== max ? `entre ${min} y ${max} dispositivos` : max === 1 ? "1 dispositivo" : `${max} dispositivos`);
export const kindsText = ({ kinds }) => kinds.map((k) => `${k.label} (${timesText(k.times)})`).join(", ");
