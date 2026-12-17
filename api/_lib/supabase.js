// Acceso del servidor a Supabase con la clave secreta. Solo se usa en las funciones de /api:
// esta clave nunca llega al navegador.
//
// Variables de entorno (Vercel > Settings > Environment Variables):
//   SUPABASE_URL                 https://<proyecto>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    la clave secreta (sb_secret_... o la antigua service_role eyJ...)
//   SUPABASE_ANON_KEY            la clave publicable (sb_publishable_... o la antigua anon eyJ...)

export const config = () => ({
  url: (process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "",
  anonKey: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "",
});

export const isConfigured = () => {
  const c = config();
  return Boolean(c.url && c.serviceKey);
};

// Las claves nuevas (sb_secret_...) van solo en "apikey"; las antiguas (JWT) también como Bearer.
function headers(key, extra = {}) {
  const h = { apikey: key, "Content-Type": "application/json", ...extra };
  if (key.startsWith("eyJ")) h.Authorization = `Bearer ${key}`;
  return h;
}

export class SupabaseError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// asUser: el token de sesión de quien llama (para que la base de datos aplique SUS permisos).
async function request(path, { method = "GET", body, prefer, timeoutMs = 8000, asUser } = {}) {
  const { url, serviceKey, anonKey } = config();
  if (!url || !serviceKey) throw new SupabaseError("Supabase no está configurado (SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY).", 503);
  const h = asUser
    ? { apikey: anonKey, Authorization: `Bearer ${asUser}`, "Content-Type": "application/json" }
    : headers(serviceKey, prefer ? { Prefer: prefer } : {});
  const res = await fetch(`${url}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new SupabaseError(data?.message || data?.msg || `Supabase respondió ${res.status}`, res.status, data);
  return data;
}

// Llama a una función de la base de datos: rpc("api_submit_rsvp", { p_slug: "..." })
export const rpc = (name, args = {}) => request(`/rest/v1/rpc/${name}`, { method: "POST", body: args });

// Inserta filas en una tabla (p. ej. email_log). Devuelve las filas creadas.
export const insert = (table, rows) =>
  request(`/rest/v1/${table}`, { method: "POST", body: rows, prefer: "return=representation" });

// Lee filas de una tabla: select("orders?id=eq.<id>&select=client_id,lead_id").
export const select = (query) => request(`/rest/v1/${query}`);

// Cambia filas de una tabla: update("orders?id=eq.<id>", { campo: valor }). Devuelve las filas cambiadas.
export const update = (query, patch) =>
  request(`/rest/v1/${query}`, { method: "PATCH", body: patch, prefer: "return=representation" });

// La misma llamada, pero con los permisos del usuario que hace la petición (su token de sesión).
export const rpcAs = (token, name, args = {}) => request(`/rest/v1/rpc/${name}`, { method: "POST", body: args, asUser: token });

// API de administración de usuarios de Supabase Auth (solo servidor).
export const authAdmin = (path, body) => request(`/auth/v1/admin/${path}`, { method: "POST", body });

// ── Storage (fotos) ──
// La pareja sube sus fotos desde su seguimiento sin sesión: le damos una URL firmada para subir UNA
// foto directamente a Supabase (no pasa por Vercel, que corta a 4,5 MB) y luego comprobamos que está.
export async function signedUploadUrl(bucket, path) {
  const data = await request(`/storage/v1/object/upload/sign/${bucket}/${path}`, { method: "POST", body: {} });
  if (!data?.url) throw new SupabaseError("Storage no ha dado la URL de subida.", 502, data);
  return `${config().url}/storage/v1${data.url}`;
}
// Archivos de un cubo cuyo nombre empieza por <search> dentro de <prefix> (como supabase-js list()).
export const listObjects = (bucket, prefix, search, limit = 5) =>
  request(`/storage/v1/object/list/${bucket}`, { method: "POST", body: { prefix, search, limit, offset: 0 } });
export const publicObjectUrl = (bucket, path) => `${config().url}/storage/v1/object/public/${bucket}/${path}`;
// Borra con la lista de rutas en el cuerpo (como supabase-js): un DELETE sin cuerpo pero con
// Content-Type JSON lo rechaza Storage («Body cannot be empty…») y la foto se quedaba en el cubo.
export const removeObject = (bucket, path) => request(`/storage/v1/object/${bucket}`, { method: "DELETE", body: { prefixes: [path] } });

// Si la foto ya está subida (el cubo es público): su tamaño y tipo, o null.
export async function publicObjectHead(bucket, path) {
  const res = await fetch(publicObjectUrl(bucket, path), { method: "HEAD", signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  return { bytes: Number(res.headers.get("content-length")) || null, mime: (res.headers.get("content-type") || "").split(";")[0].trim() };
}
