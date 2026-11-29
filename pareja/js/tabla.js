// Lista de invitados tipo Excel: lo que no depende de la pantalla (lo usan la vista y tests/unit).
//
// Cada fila es una invitación (guest_groups): una persona, una pareja o una familia.
//   · Fijo: nombre y apellidos (con ellos se emparejan las respuestas de la web), pax y niños.
//   · Libre: las columnas que quiera cada pareja (guest_list_settings.columns), con su valor en
//     guest_groups.extra[<id de la columna>].

export const TYPES = {
  text: "Texto",
  choice: "Opciones",
  check: "Sí / no",
  number: "Número",
};

// Columnas sugeridas: un toque y están. {A} y {B} son los nombres de la pareja.
export const SUGGESTED = [
  { key: "lado", name: "De quién", type: "choice", options: ["De {A}", "De {B}", "De los dos"], tip: "Para saber cuántos invita cada uno." },
  { key: "relacion", name: "Relación", type: "choice", options: ["Familia", "Amigos", "Trabajo"], tip: "Para ver de un vistazo cuánta familia y cuántos amigos." },
  { key: "mesa", name: "Mesa", type: "number", tip: "Para hacer las mesas: el recuento suma los pax de cada mesa." },
  { key: "alergias", name: "Alergias", type: "text", tip: "Lo que comen y lo que no, para el catering." },
  { key: "autobus", name: "Autobús", type: "check", tip: "Quién necesita sitio en el autobús." },
  { key: "hotel", name: "Hotel", type: "text", tip: "Dónde duermen los que vienen de fuera." },
  { key: "enviada", name: "Invitación enviada", type: "check", tip: "Para no olvidaros de nadie." },
  { key: "regalo", name: "Regalo", type: "check", tip: "Para los agradecimientos de después." },
];

export const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const newId = () => `c${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
const YES = new Set(["si", "s", "x", "yes", "y", "true", "1", "ok", "vale"]);
const NO = new Set(["no", "n", "false", "0", ""]);
export const truthy = (v) => v === true || YES.has(norm(v));

export function suggestedColumn(s, couple = []) {
  const [a = "", b = ""] = couple;
  const options = s.options?.map((o) => o.replace("{A}", a || "ella").replace("{B}", b || "él"));
  return { id: newId(), key: s.key, name: s.name, type: s.type, ...(options ? { options } : {}) };
}

// Fila de la base -> fila de la tabla.
export function rowOf(g) {
  const extra = g.extra || {};
  const hasSplit = typeof extra._nombre === "string";
  return {
    id: g.id,
    nombre: hasSplit ? extra._nombre : g.name || "",
    apellidos: hasSplit ? extra._apellidos || "" : "",
    pax: Math.max(Number(g.seats) || 1, (g.guests || []).length),
    ninos: Number(g.children_seats) || 0,
    movil: g.phone || "",
    extra,
    group: g,
  };
}

// Fila de la tabla -> lo que se guarda en guest_groups.
export function recordOf(r) {
  const nombre = String(r.nombre || "").trim();
  const apellidos = String(r.apellidos || "").trim();
  const pax = Math.min(50, Math.max(1, Math.round(Number(r.pax) || 1)));
  return {
    name: [nombre, apellidos].filter(Boolean).join(" ").slice(0, 120),
    seats: pax,
    children_seats: Math.min(pax, Math.max(0, Math.round(Number(r.ninos) || 0))),
    phone: String(r.movil || "").trim() || null,
    extra: { ...r.extra, _nombre: nombre, _apellidos: apellidos },
  };
}

// Personas que vienen según la respuesta (la misma cuenta que comun.js › peopleOf).
export function comingOf(a) {
  if (!a || !a.attending) return 0;
  if (a.adults == null && a.children == null) return 1;
  return (a.adults || 0) + (a.children || 0);
}

export function statusOfRow(r) {
  const a = r.group?.answer;
  if (!a) return { s: "pendiente", label: "Sin contestar" };
  if (!a.attending) return { s: "no", label: "No vienen" };
  return { s: "si", label: `Vienen ${comingOf(a)}` };
}

// El recuento: totales y, por cada columna de opciones, sí/no o número, los pax de cada valor.
export function recount(rows, columns = []) {
  const t = { filas: rows.length, pax: 0, ninos: 0, adultos: 0, vienen: 0, noVienen: 0, pendientes: 0, contestadas: 0 };
  for (const r of rows) {
    const pax = Math.max(1, Number(r.pax) || 1);
    const ninos = Math.min(pax, Math.max(0, Number(r.ninos) || 0));
    t.pax += pax;
    t.ninos += ninos;
    const a = r.group?.answer;
    if (!a) t.pendientes += pax;
    else {
      t.contestadas++;
      if (a.attending) t.vienen += comingOf(a); else t.noVienen += pax;
    }
  }
  t.adultos = t.pax - t.ninos;
  const by = columns.filter((c) => c.type !== "text").map((c) => {
    const groups = new Map();
    for (const r of rows) {
      const raw = r.extra?.[c.id];
      let key;
      if (c.type === "check") key = truthy(raw) ? "Sí" : "No";
      else key = raw === undefined || raw === null || String(raw).trim() === "" ? "" : String(raw).trim();
      const g = groups.get(key) || { value: key, filas: 0, pax: 0, vienen: 0 };
      g.filas++;
      g.pax += Math.max(1, Number(r.pax) || 1);
      g.vienen += comingOf(r.group?.answer);
      groups.set(key, g);
    }
    const order = c.type === "choice" ? c.options || [] : [];
    const values = [...groups.values()].sort((x, y) => {
      if (x.value === "") return 1;
      if (y.value === "") return -1;
      const ix = order.indexOf(x.value), iy = order.indexOf(y.value);
      if (ix >= 0 || iy >= 0) return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy);
      if (c.type === "number") return Number(x.value) - Number(y.value);
      if (c.type === "check") return x.value === "Sí" ? -1 : 1;
      return x.value.localeCompare(y.value, "es");
    });
    return { column: c, values };
  });
  const filled = columns.filter((c) => c.type === "text").map((c) => ({ column: c, filas: rows.filter((r) => String(r.extra?.[c.id] ?? "").trim()).length }));
  return { ...t, by, filled };
}

// ── Importar cualquier Excel ──
// Qué es cada columna del archivo. Las que no entendemos pasan a ser columnas nuevas.
const KNOWN = {
  nombre: ["nombre", "name", "invitado", "invitada", "invitados", "first name"],
  apellidos: ["apellidos", "apellido", "surname", "last name"],
  completo: ["nombre y apellidos", "nombre completo", "nombre apellidos", "full name", "invitacion", "familia", "grupo"],
  pax: ["pax", "personas", "plazas", "n personas", "numero de personas", "num personas", "cuantos", "total", "n", "no personas", "asistentes"],
  ninos: ["ninos", "nino", "menores", "infantil", "kids", "children", "n ninos", "numero de ninos"],
  movil: ["movil", "telefono", "tel", "whatsapp", "phone", "celular"],
  ignorar: ["email", "e mail", "correo", "correo electronico", "mail"],
};
export const ROLES = { nombre: "Nombre", apellidos: "Apellidos", completo: "Nombre y apellidos (juntos)", pax: "Pax", ninos: "Niños", movil: "Móvil", nueva: "Columna nueva", ignorar: "No importar" };

export function guessRole(header) {
  const h = norm(header);
  if (!h) return "ignorar";
  for (const [role, names] of Object.entries(KNOWN)) if (names.includes(h)) return role;
  if (h.startsWith("nombre")) return "nombre";
  if (/^(n|num|numero)?\s*(de)?\s*pax/.test(h) || /personas|plazas/.test(h)) return "pax";
  if (/nin(o|a)s?|menor/.test(h)) return "ninos";
  if (/telef|movil|whats/.test(h)) return "movil";
  return "nueva";
}

export function guessType(values) {
  const v = values.map((x) => String(x ?? "").trim()).filter(Boolean);
  if (!v.length) return "text";
  if (v.every((x) => YES.has(norm(x)) || NO.has(norm(x)))) return "check";
  if (v.every((x) => /^-?\d+([.,]\d+)?$/.test(x))) return "number";
  const distinct = new Set(v.map((x) => x.toLowerCase()));
  if (distinct.size <= 8 && v.length >= 4 && distinct.size < v.length) return "choice";
  return "text";
}

// Si el archivo trae una persona por fila con una columna «Grupo»/«Familia», es el formato de
// siempre (lista.js › parseGuestRows): se agrupa por familia. Si no, cada fila es una invitación.
export const isPeopleFormat = (header, roles) => {
  const h = header.map(norm);
  return h.some((x) => ["grupo", "familia", "unidad familiar"].includes(x)) && roles.includes("nombre") && !roles.includes("pax");
};

// Convierte las filas con lo que la pareja ha elegido para cada columna.
// roles[i] = rol de la columna i; columnas nuevas: [{index, column}] con la definición ya creada.
export function rowsFromSheet(rows, roles, newColumns) {
  const out = [];
  const errors = [];
  rows.slice(1).forEach((cells, n) => {
    const get = (role) => roles.map((r, i) => (r === role ? String(cells[i] ?? "").trim() : "")).filter(Boolean).join(" ");
    let nombre = get("nombre");
    let apellidos = get("apellidos");
    const completo = get("completo");
    if (!nombre && completo) nombre = completo;
    else if (completo && !apellidos) apellidos = "";
    if (!nombre && !apellidos) {
      if (cells.some((c) => String(c ?? "").trim())) errors.push(`Fila ${n + 2}: sin nombre, no se importa.`);
      return;
    }
    if (!nombre) { nombre = apellidos; apellidos = ""; }
    const paxRaw = get("pax");
    const pax = paxRaw ? Math.round(Number(String(paxRaw).replace(",", "."))) : 1;
    const ninos = Math.round(Number(String(get("ninos")).replace(",", ".")) || 0);
    if (paxRaw && !(pax >= 1)) errors.push(`Fila ${n + 2}: «${paxRaw}» no es un número de pax; se pone 1.`);
    const extra = {};
    for (const { index, column } of newColumns) {
      const v = String(cells[index] ?? "").trim();
      if (!v) continue;
      extra[column.id] = column.type === "check" ? truthy(v) : column.type === "number" ? Number(v.replace(",", ".")) : v;
    }
    out.push({ nombre, apellidos, pax: pax >= 1 ? Math.min(50, pax) : 1, ninos: Math.max(0, Math.min(ninos, 50)), movil: get("movil"), extra });
  });
  return { rows: out, errors };
}

export const fullKey = (r) => norm([r.nombre, r.apellidos].filter(Boolean).join(" "));
