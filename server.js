// All Natural Tree Experts KPI Dashboard: standalone server.
// Logins with three roles (same pattern as the Call Desk), a scheduled pull from SingleOps, and one data feed for the dashboard page.
const express = require("express"), cookieParser = require("cookie-parser"), compression = require("compression"), bcrypt = require("bcryptjs"), jwt = require("jsonwebtoken");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const so = require("./singleops"), { derive, addDays } = require("./derive");

const PORT = process.env.PORT || 3000;
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const PROD = process.env.NODE_ENV === "production";
const RANK = { viewer: 1, manager: 2, owner: 3 };
const SYNC_MINUTES = Math.max(15, +process.env.SYNC_MINUTES || 30);
const ZONE = process.env.TIME_ZONE || "America/New_York";
const EXCLUDE = (process.env.EXCLUDE_CLIENTS || "Brian Test").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);

/* ---------- storage: Postgres when DATABASE_URL is set, a local JSON file otherwise (for trying it on a laptop) ---------- */
let store;
if (process.env.DATABASE_URL) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
  const q = (t, p) => pool.query(t, p).then(r => r.rows);
  store = {
    async init() {
      await q(`create table if not exists users(id serial primary key, email text unique not null, name text not null default '', role text not null, pass_hash text, created_at timestamptz default now())`);
      await q(`create table if not exists kv(key text primary key, data jsonb not null, updated_at timestamptz not null default now())`);
    },
    users: () => q(`select id,email,name,role,(pass_hash is not null) as has_password from users order by id`),
    userByEmail: async e => (await q(`select * from users where lower(email)=lower($1)`, [e]))[0],
    userById: async id => (await q(`select * from users where id=$1`, [id]))[0],
    addUser: async u => (await q(`insert into users(email,name,role,pass_hash) values($1,$2,$3,$4) returning id`, [u.email, u.name || "", u.role, u.pass_hash || null]))[0].id,
    setUser: (id, u) => q(`update users set name=coalesce($2,name), role=coalesce($3,role), pass_hash=coalesce($4,pass_hash) where id=$1`, [id, u.name ?? null, u.role ?? null, u.pass_hash ?? null]),
    delUser: id => q(`delete from users where id=$1`, [id]),
    get: async key => { const r = (await q(`select data from kv where key=$1`, [key]))[0]; return r ? r.data : null; },
    set: (key, data) => q(`insert into kv(key,data,updated_at) values($1,$2,now()) on conflict(key) do update set data=$2, updated_at=now()`, [key, JSON.stringify(data)]),
  };
} else {
  const FILE = path.join(__dirname, "local-data.json");
  let d = { users: [], kv: {}, seq: 1 };
  try { d = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (_) {}
  const save = () => fs.writeFileSync(FILE, JSON.stringify(d));
  store = {
    async init() {},
    users: async () => d.users.map(u => ({ id: u.id, email: u.email, name: u.name, role: u.role, has_password: !!u.pass_hash })),
    userByEmail: async e => d.users.find(u => u.email.toLowerCase() === String(e).toLowerCase()),
    userById: async id => d.users.find(u => u.id === +id),
    addUser: async u => { const id = d.seq++; d.users.push({ id, email: u.email, name: u.name || "", role: u.role, pass_hash: u.pass_hash || null }); save(); return id; },
    setUser: async (id, u) => { const x = d.users.find(v => v.id === +id); if (x) { if (u.name != null) x.name = u.name; if (u.role != null) x.role = u.role; if (u.pass_hash != null) x.pass_hash = u.pass_hash; save(); } },
    delUser: async id => { d.users = d.users.filter(u => u.id !== +id); save(); },
    get: async key => (key in d.kv ? d.kv[key] : null),
    set: async (key, data) => { d.kv[key] = data; save(); },
  };
}

/* ---------- app ---------- */
const app = express();
app.set("trust proxy", 1);
app.use(compression());
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
const wrap = f => (req, res) => f(req, res).catch(e => { console.error(e); res.status(e.status || 500).json({ error: e.code || "server_error", message: e.publicMessage || "Something went wrong." }); });
const fail = (status, code, publicMessage) => Object.assign(new Error(code), { status, code, publicMessage });

function setSession(res, u) {
  res.cookie("kpi", jwt.sign({ id: u.id }, SECRET, { expiresIn: "30d" }), { httpOnly: true, sameSite: "lax", secure: PROD, maxAge: 30 * 864e5 });
}
async function auth(req, res, next) {
  try { const t = jwt.verify(req.cookies.kpi || "", SECRET); const u = await store.userById(t.id); if (!u) throw 0; req.user = u; next(); }
  catch (_) { res.status(401).json({ error: "session_expired", message: "Please sign in." }); }
}
const need = role => (req, res, next) => RANK[req.user.role] >= RANK[role] ? next() : res.status(403).json({ error: "forbidden", message: "Your role can't do that." });
const pub = u => ({ id: u.id, email: u.email, name: u.name, role: u.role });

/* ---------- sign in ---------- */
app.post("/api/login", wrap(async (req, res) => {
  const u = await store.userByEmail(String(req.body.email || "").trim());
  if (!u || !u.pass_hash || !(await bcrypt.compare(String(req.body.password || ""), u.pass_hash))) throw fail(401, "bad_login", "That email and password don't match.");
  setSession(res, u); res.json(pub(u));
}));
app.post("/api/logout", (req, res) => { res.clearCookie("kpi"); res.json({ ok: true }); });
app.get("/api/me", auth, (req, res) => res.json(pub(req.user)));
app.post("/api/password", auth, wrap(async (req, res) => {
  const p = String(req.body.password || ""); if (p.length < 10) throw fail(400, "weak", "Use at least 10 characters.");
  await store.setUser(req.user.id, { pass_hash: await bcrypt.hash(p, 11) }); res.json({ ok: true });
}));

/* ---------- people: owners manage everyone; managers manage viewers and managers ---------- */
app.get("/api/users", auth, need("manager"), wrap(async (req, res) => res.json(await store.users())));
const ownerOnly = (req, role) => { if (req.user.role !== "owner" && role === "owner") throw fail(403, "owner_only", "Only an owner can add or change an owner."); };
app.post("/api/users", auth, need("manager"), wrap(async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase(), role = String(req.body.role || "viewer"), pw = String(req.body.password || "");
  ownerOnly(req, role);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail(400, "bad_email", "Enter a full email address.");
  if (!RANK[role]) throw fail(400, "bad_role", "Pick viewer, manager or owner.");
  if (pw.length < 10) throw fail(400, "weak", "Use at least 10 characters for the password.");
  if (await store.userByEmail(email)) throw fail(409, "exists", "That email is already on the list.");
  res.json({ id: await store.addUser({ email, name: String(req.body.name || "").slice(0, 80), role, pass_hash: await bcrypt.hash(pw, 11) }) });
}));
app.patch("/api/users/:id", auth, need("manager"), wrap(async (req, res) => {
  const id = +req.params.id, role = req.body.role, pw = req.body.password, target = await store.userById(id);
  if (!target) throw fail(404, "not_found", "That person isn't on the list.");
  ownerOnly(req, target.role); ownerOnly(req, role);
  if (role != null && !RANK[role]) throw fail(400, "bad_role", "Pick viewer, manager or owner.");
  if (pw != null && String(pw).length < 10) throw fail(400, "weak", "Use at least 10 characters for the password.");
  if (role && role !== "owner" && id === req.user.id) throw fail(400, "self", "You can't remove your own owner role.");
  await store.setUser(id, { name: req.body.name, role, pass_hash: pw ? await bcrypt.hash(String(pw), 11) : null }); res.json({ ok: true });
}));
app.delete("/api/users/:id", auth, need("manager"), wrap(async (req, res) => {
  if (+req.params.id === req.user.id) throw fail(400, "self", "You can't remove yourself.");
  const target = await store.userById(+req.params.id); if (!target) throw fail(404, "not_found", "That person isn't on the list.");
  ownerOnly(req, target.role); await store.delUser(+req.params.id); res.json({ ok: true });
}));

/* ---------- the pull from SingleOps ---------- */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date());
const hourNow = () => +new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", hour12: false }).format(new Date()) % 24;
// History kept: from the first day of the month 13 months back, so "Year to date" and "Last month" always have their days.
const windowStart = t => { let y = +t.slice(0, 4), m = +t.slice(5, 7) - 13; while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, "0")}-01`; };
let status = { state: "idle", lastOk: null, lastFull: null, error: null, counts: null, kind: null, startedAt: null, step: "" };
let running = false, cache = null;

async function sync(kind) {
  if (running) return;
  const email = process.env.SINGLEOPS_EMAIL, password = process.env.SINGLEOPS_PASSWORD;
  if (!email || !password) { status.error = "SingleOps sign-in isn't set up yet. Add SINGLEOPS_EMAIL and SINGLEOPS_PASSWORD in Render."; return; }
  running = true;
  let raw = await store.get("raw");
  if (!raw || !raw.from) kind = "full";
  Object.assign(status, { state: "running", kind, startedAt: new Date().toISOString(), step: "Signing in to SingleOps" });
  const step = t => { status.step = t; };
  try {
    const t = today(), from = windowStart(t), s = new so.Session();
    await s.signIn(email, password);
    if (kind === "full") {
      raw = { from, jobs: {}, visits: {}, invoices: {}, costs: {}, groups: (raw && raw.groups) || {} };
      step("Reading jobs"); raw.jobs = await so.jobs(s, from, addDays(t, 1));
      step("Reading visits"); raw.visits = await so.visits(s, from, addDays(t, 1));
      step("Reading invoices"); raw.invoices = await so.invoices(s, from, addDays(t, 31));
      // Older invoices that still have a balance, a year at a time, so total receivables is complete.
      for (let y = +from.slice(0, 4); y >= +from.slice(0, 4) - 6; y--) {
        const a = `${y}-01-01`, b = y === +from.slice(0, 4) ? addDays(from, -1) : `${y}-12-31`; if (b < a) continue;
        Object.assign(raw.invoices, await so.invoices(s, a, b, true));
      }
      step("Reading line items"); raw.costs = await so.costs(s, from, t);
    } else {
      const since = addDays(t, -3);
      step("Reading recent jobs"); Object.assign(raw.jobs, await so.jobs(s, since, addDays(t, 1)));
      step("Reading recent visits"); Object.assign(raw.visits, await so.visits(s, since, addDays(t, 1)));
      step("Reading recent invoices"); Object.assign(raw.invoices, await so.invoices(s, addDays(t.slice(0, 8) + "01", -1).slice(0, 8) + "01", addDays(t, 31)));
      step("Reading recent line items"); Object.assign(raw.costs, await so.costs(s, addDays(t, -14), t));
    }
    step("Reading proposal groups");
    const recent = addDays(t, -3), wanted = Object.values(raw.jobs).filter(j => j.group && (kind === "full" || !raw.groups[j.id] || (j.updated || "") >= recent));
    const kept = {}; Object.values(raw.jobs).filter(j => j.group).forEach(j => { if (raw.groups[j.id]) kept[j.id] = raw.groups[j.id]; });
    for (const g of wanted) kept[g.id] = await so.groupChildren(s, g.id);
    raw.groups = kept;
    const data = derive(raw, t, from, EXCLUDE);
    data.meta.pulledAt = new Date().toISOString(); data.meta.everyMinutes = SYNC_MINUTES;
    await store.set("raw", raw); await store.set("data", data); cache = data;
    Object.assign(status, { lastOk: data.meta.pulledAt, error: null, counts: { jobs: data.jobs.length, visits: data.visits.length, invoices: data.invoices.length, members: data.phc.filter(p => p.member).length, requests: s.requests } });
    if (kind === "full") status.lastFull = data.meta.pulledAt;
  } catch (e) {
    console.error("SingleOps sync failed:", e);
    status.error = e.publicMessage || "The pull from SingleOps stopped unexpectedly. The numbers shown are from the last good pull.";
  } finally {
    running = false; Object.assign(status, { state: "idle", step: "" });
    await store.set("status", status).catch(() => {});
  }
}
// Every tick: a quick pull of what changed. Once a night (1am to 4am): a full pull that also clears out anything deleted in SingleOps.
function tick() {
  const stale = !status.lastFull || Date.now() - Date.parse(status.lastFull) > 20 * 3600e3, h = hourNow();
  sync(!status.lastOk || (stale && h >= 1 && h <= 4) ? "full" : "quick");
}

app.get("/api/data", auth, wrap(async (req, res) => {
  if (!cache) cache = await store.get("data");
  res.json({ data: cache, status: Object.assign({}, status, RANK[req.user.role] >= RANK.manager ? {} : { error: status.error ? "The last pull from SingleOps didn't finish. A manager can see why." : null }) });
}));
app.post("/api/sync", auth, need("manager"), (req, res) => { if (!running) sync(req.body && req.body.full ? "full" : "quick"); res.json({ ok: true, status }); });

/* ---------- pages ---------- */
app.get("/healthz", (req, res) => res.send("ok"));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

(async () => {
  await store.init();
  // First start: create the account owner from OWNER_EMAIL / OWNER_PASSWORD so someone can sign in and add everyone else.
  if (!(await store.users()).length && process.env.OWNER_EMAIL && process.env.OWNER_PASSWORD) {
    await store.addUser({ email: process.env.OWNER_EMAIL.trim().toLowerCase(), name: process.env.OWNER_NAME || "Account owner", role: "owner", pass_hash: await bcrypt.hash(process.env.OWNER_PASSWORD, 11) });
    console.log("Created the account owner " + process.env.OWNER_EMAIL);
  }
  const saved = await store.get("status"); if (saved) status = Object.assign(status, saved, { state: "idle", step: "" });
  if (process.env.SYNC_OFF !== "1") { setTimeout(tick, 15000); setInterval(tick, SYNC_MINUTES * 60000); }
  app.listen(PORT, () => console.log("KPI Dashboard listening on " + PORT));
})();
