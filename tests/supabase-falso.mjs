#!/usr/bin/env node
// Un Supabase de mentira para probar en un ordenador sin Docker: las migraciones de verdad sobre PGlite
// (PostgreSQL dentro de Node) y lo justo de su API (datos, funciones y acceso) para el panel, la pareja y /api.
// Los permisos por filas son los de verdad. No sirve para producción ni imita Storage.
//
//   PGLITE=<carpeta con @electric-sql/pglite> node tests/supabase-falso.mjs     -> http://localhost:54321
//
// Claves para .env.local (de mentira): SUPABASE_URL=http://localhost:54321, SUPABASE_SERVICE_ROLE_KEY=sb_secret_prueba,
// SUPABASE_ANON_KEY=sb_publishable_prueba
import http from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "sb_secret_prueba", PUBLIC = "sb_publishable_prueba";

async function openDb() {
  const need = createRequire(join(process.env.PGLITE || ROOT, "x.js"));
  const load = (n) => import(pathToFileURL(need.resolve(n)).href);
  const { PGlite } = await load("@electric-sql/pglite");
  const { pgcrypto } = await load("@electric-sql/pglite/contrib/pgcrypto");
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin; create role authenticator nologin;
create schema extensions; grant usage on schema extensions to public; create schema auth; grant usage on schema auth to public; create schema storage; grant usage on schema storage to public; create schema cron; create schema net;
create table auth.users(id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid); alter table storage.objects enable row level security;
create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
create table cron.job(jobid bigint, jobname text);
create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  const dir = join(ROOT, "supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(dir, f), "utf8").replace(/create extension[^;]*(pg_cron|pg_net)[^;]*;/g, ""))
      .catch((e) => { throw new Error(`${f}: ${e.message}`); });
  }
  return db;
}

const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error(`nombre raro: ${s}`), { http: 400 }); return `"${s}"`; };
const lit = (v) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);

// select=a,b,alias:fk(name),hija(*)  ->  columnas SQL
function splitTop(s) {
  const out = []; let depth = 0, cur = "";
  for (const c of s) { if (c === "(") depth++; if (c === ")") depth--; if (c === "," && !depth) { out.push(cur); cur = ""; } else cur += c; }
  return cur ? [...out, cur] : out;
}

export async function supabaseFalso() {
  const db = await openDb();
  const fks = (await db.query(`select c.conrelid::regclass::text t, a.attname c, c.confrelid::regclass::text ft from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1] where c.contype='f' and array_length(c.conkey,1)=1`)).rows
    .map((r) => ({ t: r.t.replace("public.", ""), c: r.c, ft: r.ft.replace("public.", "") }));
  const sessions = new Map(), oneUse = new Map();

  function columns(table, alias, select, depth = 0) {
    return splitTop(select || "*").map((raw) => {
      const p = raw.trim();
      if (p === "*") return `${alias}.*`;
      const m = /^(?:(\w+):)?(\w+)(?:!\w+)?\((.*)\)$/s.exec(p);
      if (m) {
        const [, name, target, inner] = m, sub = `t${depth + 1}_${name || target}`;
        const byColumn = fks.find((f) => f.t === table && f.c === target) || fks.find((f) => f.t === table && f.ft === target);
        if (byColumn) return `(select to_jsonb(x) from (select ${columns(byColumn.ft, sub, inner, depth + 1)} from public.${ident(byColumn.ft)} ${sub} where ${sub}.id = ${alias}.${ident(byColumn.c)}) x) as ${ident(name || target)}`;
        const child = fks.find((f) => f.t === target && f.ft === table);
        if (child) return `(select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select ${columns(target, sub, inner, depth + 1)} from public.${ident(target)} ${sub} where ${sub}.${ident(child.c)} = ${alias}.id) x) as ${ident(name || target)}`;
        throw Object.assign(new Error(`no sé unir ${table} con ${target}`), { http: 400 });
      }
      const j = /^(?:(\w+):)?(\w+)((?:->>?\w+)+)$/.exec(p);
      if (j) {
        const path = j[3].replace(/->>?/g, (x) => ` ${x} `).trim().split(/\s+/).map((x) => (x.startsWith("->") ? x : lit(x))).join(" ");
        return `${alias}.${ident(j[2])} ${path} as ${ident(j[1] || j[3].split(/->>?/).at(-1))}`;
      }
      const a = /^(?:(\w+):)?(\w+)$/.exec(p);
      return `${alias}.${ident(a[2])}${a[1] ? ` as ${ident(a[1])}` : ""}`;
    }).join(", ");
  }
  function condition(alias, col, v) {
    if (col === "or" || col === "and") return `(${splitTop(v.replace(/^\(|\)$/g, "")).map((x) => { const [c, ...r] = x.split("."); return condition(alias, c, r.join(".")); }).join(col === "or" ? " or " : " and ")})`;
    const not = v.startsWith("not."); if (not) v = v.slice(4);
    const i = v.indexOf("."), op = v.slice(0, i), val = v.slice(i + 1), c = `${alias}.${ident(col)}`;
    const ops = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
    const sql = ops[op] ? `${c} ${ops[op]} ${lit(val)}` : op === "is" ? `${c} is ${/^(null|true|false)$/.test(val) ? val : "null"}`
      : op === "in" ? `${c} in (${splitTop(val.slice(1, -1)).map((x) => lit(x.replace(/^"|"$/g, ""))).join(",") || "null"})`
      : op === "ilike" || op === "like" ? `${c} ${op} ${lit(val.replace(/\*/g, "%"))}` : null;
    if (!sql) throw Object.assign(new Error(`filtro sin imitar: ${op}`), { http: 400 });
    return not ? `not (${sql})` : sql;
  }
  function query(params, alias) {
    const where = [], special = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
    for (const [k, v] of params) if (!special.has(k)) where.push(condition(alias, k, v));
    const order = (params.get("order") || "").split(",").filter(Boolean).map((o) => { const [c, ...m] = o.split("."); return `${alias}.${ident(c)} ${m.includes("desc") ? "desc" : "asc"}${m.includes("nullslast") ? " nulls last" : m.includes("nullsfirst") ? " nulls first" : ""}`; });
    return { where: where.length ? `where ${where.join(" and ")}` : "", order: order.length ? `order by ${order.join(", ")}` : "", limit: params.get("limit") ? `limit ${Number(params.get("limit"))}` : "" };
  }

  // Cada petición, en su transacción y con el papel de quien llama: los permisos los aplica PostgreSQL.
  const as = (who, fn) => db.transaction(async (tx) => {
    await tx.exec(`set local role ${who.role}; select set_config('request.jwt.claims', ${lit(JSON.stringify({ role: who.role, sub: who.sub || "" }))}, true)`);
    return fn(tx);
  });
  function whoIs(req) {
    const key = req.headers.apikey, bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (bearer && sessions.has(bearer)) return { role: "authenticated", sub: sessions.get(bearer).id };
    if (bearer && bearer !== key) return null;
    return key === SECRET ? { role: "service_role" } : key === PUBLIC ? { role: "anon" } : null;
  }

  async function user(email) { return (await db.query("select id, email from auth.users where email = $1", [email.toLowerCase()])).rows[0]; }
  function session(u) {
    const token = `a.${Buffer.from(JSON.stringify({ sub: u.id, n: randomUUID() })).toString("base64url")}.b`;
    sessions.set(token, u);
    return { access_token: token, refresh_token: randomUUID(), expires_in: 36000, user: u };
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*, authorization, apikey, content-type, prefer");
    res.setHeader("Access-Control-Allow-Methods", "*");
    res.setHeader("Access-Control-Expose-Headers", "content-range");
    if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
    const send = (status, data) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(data === undefined ? "" : JSON.stringify(data)); };
    const url = new URL(req.url, "http://x"), q = url.searchParams;
    const chunks = []; for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString();
    try {
      const body = text ? JSON.parse(text) : {};
      const path = url.pathname;
      if (path === "/auth/v1/user") { const w = whoIs(req); return w?.sub ? send(200, { id: w.sub }) : send(401, { msg: "invalid" }); }
      if (path === "/auth/v1/token") { const u = body.email && await user(body.email); return u ? send(200, session(u)) : send(400, { msg: "Invalid login credentials" }); }
      if (path === "/auth/v1/verify") { const u = oneUse.get(body.token_hash); oneUse.delete(body.token_hash); return u ? send(200, session(u)) : send(403, { msg: "expired", error_code: "otp_expired" }); }
      if (path === "/auth/v1/logout") return send(204);
      if (path.startsWith("/auth/v1/admin/") && req.headers.apikey === SECRET) {
        if (path.endsWith("/users")) { if (await user(body.email)) return send(422, { msg: "ya existe" }); await db.query("insert into auth.users (email) values ($1)", [body.email.toLowerCase()]); return send(200, await user(body.email)); }
        const key = createHash("sha256").update(randomUUID()).digest("hex"); oneUse.set(key, await user(body.email)); return send(200, { hashed_token: key });
      }
      const who = whoIs(req);
      if (!who) return send(401, { message: "JWT expired" });
      const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(path);
      if (rpc) {
        const args = Object.entries(body).map(([k, v]) => ({ k, v }));
        const r = await as(who, async (tx) => {
          const sig = (await tx.query("select p.proretset, p.prorettype::regtype::text rt, t.typtype, p.proargnames names, array(select unnest(p.proargtypes)::regtype::text) types from pg_proc p join pg_type t on t.oid = p.prorettype join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1", [rpc[1]])).rows
            .find((s) => args.every((a) => (s.names || []).includes(a.k)));
          if (!sig) throw Object.assign(new Error(`no existe ${rpc[1]}`), { http: 404 });
          const list = args.map(({ k, v }) => {
            const type = sig.types[sig.names.indexOf(k)];
            const val = v === null ? "null" : /^jsonb?$/.test(type) ? lit(JSON.stringify(v)) : Array.isArray(v) ? `array[${v.map(lit).join(",")}]` : lit(v);
            return `${ident(k)} => ${val}::${type}`;
          }).join(", ");
          const call = `public.${ident(rpc[1])}(${list})`;
          if (sig.proretset) return (await tx.query(`select to_jsonb(x) v from ${call} x`)).rows.map((x) => x.v);
          if (sig.rt === "void") { await tx.query(`select ${call}`); return null; }
          return (await tx.query(`select to_jsonb(${call}) v`)).rows[0].v;
        });
        return r === null ? send(200, null) : send(200, r);
      }
      const table = /^\/rest\/v1\/(\w+)$/.exec(path)?.[1];
      if (!table) return send(404, { message: "sin imitar" });
      const t = `public.${ident(table)}`;
      const rows = await as(who, async (tx) => {
        const f = query(q, "m");
        if (req.method === "GET") return (await tx.query(`select to_jsonb(x) v from (select ${columns(table, "m", q.get("select"))} from ${t} m ${f.where} ${f.order} ${f.limit}) x`)).rows;
        if (req.method === "DELETE") return (await tx.query(`delete from ${t} m ${f.where} returning to_jsonb(m) v`)).rows;
        const list = [].concat(body), cols = [...new Set(list.flatMap(Object.keys))];
        if (req.method === "PATCH") return (await tx.query(`update ${t} m set ${cols.map((c) => `${ident(c)} = r.${ident(c)}`).join(", ")} from jsonb_populate_record(null::${t}, ${lit(JSON.stringify(list[0]))}::jsonb) r ${f.where} returning to_jsonb(m) v`)).rows;
        return (await tx.query(`insert into ${t} as m (${cols.map(ident).join(",")}) select ${cols.map((c) => `r.${ident(c)}`).join(",")} from jsonb_populate_recordset(null::${t}, ${lit(JSON.stringify(list))}::jsonb) r returning to_jsonb(m) v`)).rows;
      });
      res.setHeader("Content-Range", `0-${Math.max(rows.length - 1, 0)}/${rows.length}`);
      return send(req.method === "POST" ? 201 : 200, rows.map((r) => r.v));
    } catch (e) {
      const status = e.http || (e.code === "42501" ? 403 : e.code === "23505" ? 409 : 400);
      if (process.env.VER_FALLOS || !e.code) console.error("supabase:", req.method, req.url.slice(0, 200), status, e.message);
      return send(status, { message: e.message, code: e.code });
    }
  });
  return { db, server, SECRET, PUBLIC, listen: (port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))),
    close: async () => { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); await db.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await supabaseFalso();
  await s.db.exec(`insert into auth.users (id, email) values ('d0000000-0000-4000-8000-000000000001', 'luis@example.com');
    insert into public.staff (user_id, email, name, role) values ('d0000000-0000-4000-8000-000000000001', 'luis@example.com', 'Luis', 'owner');`);
  s.server.listen(Number(process.env.PUERTO || 54321), () => console.log(`Supabase de mentira en http://localhost:${process.env.PUERTO || 54321}`));
}
