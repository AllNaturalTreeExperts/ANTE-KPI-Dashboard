// Reads All Natural Tree Experts' own reports out of SingleOps.
// SingleOps has no reporting API, so this signs in the way a person does and asks for the same
// report tables the website shows (Jobs, Visits, Invoices, Line Items). It never changes anything in SingleOps.
let BASE = "https://app.singleops.com";
const UA = "ANTE-KPI-Dashboard/1.0 (All Natural Tree Experts internal reporting)";
const STAGES = ["Sales Lead", "Proposed", "Proposal Rejected", "Lead Rejected", "Active", "Completed", "Approved"];
const TAIL = ["Current Stage", "Client Phone", "Customer Type"]; // columns that sit after the custom-input columns

const problem = (code, message) => Object.assign(new Error(message), { code, publicMessage: message });
const decode = s => String(s).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
const strip = h => decode(String(h == null ? "" : h).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const num = h => { const x = parseFloat(strip(h).replace(/[$,%*]/g, "")); return isNaN(x) ? 0 : x; };
const yes = h => /glyphicon-ok/.test(String(h));
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// "Mar 26, 2026 08:00AM" or "2026-03-26" -> "2026-03-26". SingleOps shows the account's local time, so no time zone maths.
function day(h) {
  const s = strip(h); if (!s) return null;
  let m = s.match(/(\d{4})-(\d\d)-(\d\d)/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})/); if (!m || !MONTHS[m[1].toLowerCase()]) return null;
  return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}
const attrs = tag => { const o = {}; tag.replace(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g, (_, k, __, a, b, c) => { o[k.toLowerCase()] = decode(a != null ? a : b != null ? b : c); }); return o; };
// The form that holds a password box, with its fields.
function passwordForm(html) {
  for (const f of html.match(/<form[\s\S]*?<\/form>/gi) || []) {
    const inputs = (f.match(/<input[^>]*>/gi) || []).map(attrs);
    if (inputs.some(i => (i.type || "").toLowerCase() === "password")) return { action: attrs(f.match(/<form[^>]*>/i)[0]).action || "/users/sign_in", inputs };
  }
  return null;
}
const meta = (html, name) => { const m = html.match(new RegExp(`<meta[^>]*name=["']${name}["'][^>]*>`, "i")); return m ? attrs(m[0]).content || "" : ""; };
// Column titles of the report table, in the order SingleOps sends each row's cells.
function headings(html, source) {
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
  const pick = tables.find(t => (attrs(t.match(/<table[^>]*>/i)[0])["data-source"] || "") === source) || tables.find(t => (t.match(/<th[\s>]/gi) || []).length > 8);
  if (!pick) throw problem("layout", "SingleOps sent a report page without its table. Its layout may have changed.");
  const head = (pick.match(/<thead[\s\S]*?<\/thead>/i) || [pick])[0];
  return (head.match(/<th[\s\S]*?<\/th>/gi) || []).map(strip);
}
// Same encoding the SingleOps pages use for their own requests.
function encode(obj) {
  const out = [];
  const add = (k, v) => {
    if (Array.isArray(v)) v.forEach((x, i) => add(x !== null && typeof x === "object" ? `${k}[${i}]` : `${k}[]`, x));
    else if (v !== null && typeof v === "object") for (const s of Object.keys(v)) add(`${k}[${s}]`, v[s]);
    else out.push(encodeURIComponent(k) + "=" + encodeURIComponent(v == null ? "" : v));
  };
  for (const k of Object.keys(obj)) add(k, obj[k]);
  return out.join("&");
}

class Session {
  constructor(log) { this.jar = new Map(); this.log = log || (() => {}); this.requests = 0; }
  async req(path, opt = {}, hops = 0) {
    const url = path.startsWith("http") ? path : BASE + path;
    if (!url.startsWith(BASE + "/")) throw problem("redirect", "SingleOps sent the sign-in somewhere unexpected, so the sync stopped.");
    this.requests++;
    const res = await fetch(url, {
      method: opt.method || "GET", redirect: "manual", body: opt.body, signal: AbortSignal.timeout(opt.timeout || 180000),
      headers: Object.assign({ "user-agent": UA, accept: opt.accept || "text/html,application/xhtml+xml", cookie: [...this.jar].map(([k, v]) => k + "=" + v).join("; ") }, opt.headers || {}),
    });
    for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const kv = c.split(";")[0], i = kv.indexOf("="); if (i > 0) this.jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
    if ([301, 302, 303, 307, 308].includes(res.status) && hops < 6) return this.req(new URL(res.headers.get("location"), url).href, { accept: opt.accept }, hops + 1);
    return { status: res.status, url, text: await res.text() };
  }
  async signIn(email, password) {
    const page = await this.req("/users/sign_in");
    const form = passwordForm(page.text);
    if (!form) throw problem("signin_page", "SingleOps did not show its usual sign-in form. It may be asking for a verification step that only a person can do.");
    if (/recaptcha|hcaptcha|turnstile/i.test(page.text)) throw problem("captcha", "SingleOps is asking for a robot check on sign-in, which this dashboard will not get around. Ask SingleOps how to allow scheduled report access.");
    const body = new URLSearchParams();
    let gaveEmail = false;
    for (const i of form.inputs) {
      const t = (i.type || "text").toLowerCase(); if (!i.name) continue;
      if (t === "hidden") body.append(i.name, i.value || "");
      else if (t === "password") body.append(i.name, password);
      else if ((t === "email" || t === "text") && !gaveEmail) { body.append(i.name, email); gaveEmail = true; }
    }
    const done = await this.req(form.action, { method: "POST", body: body.toString(), headers: { "content-type": "application/x-www-form-urlencoded", origin: BASE, referer: page.url } });
    if (passwordForm(done.text)) throw problem("bad_signin", "SingleOps did not accept the sign-in. Check SINGLEOPS_EMAIL and SINGLEOPS_PASSWORD in Render.");
    if (!meta(done.text, "csrf-token")) throw problem("signin_step", "SingleOps signed in but showed an extra step instead of the app (for example a verification code). A person needs to clear that for this user.");
  }
  // One report table, every row, as { ths, rows }.
  async table(pagePath, source, params, opt = {}) {
    const page = await this.req(pagePath);
    if (passwordForm(page.text)) throw problem("signed_out", "SingleOps signed this dashboard out part-way through a sync.");
    const csrf = meta(page.text, "csrf-token"), ths = headings(page.text, source), rows = [];
    const extra = opt.columns ? {
      columns: ths.map((_, i) => ({ data: i, name: "", searchable: true, orderable: true, search: { value: "", regex: false } })),
      order: [{ column: 0, dir: "asc" }], search: { value: "", regex: false }, custom_input_columns: "[]",
    } : {};
    for (let start = 0, draw = 1; ; draw++) {
      const body = encode(Object.assign({ draw, start, length: 500 }, extra, params, { settings_initialized: true }));
      let res = null;
      for (let attempt = 0; attempt < 3 && !(res && res.status === 200); attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 4000 * attempt));
        res = await this.req(source, { method: "POST", body, accept: "application/json, text/javascript, */*; q=0.01", headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8", "x-csrf-token": csrf, "x-requested-with": "XMLHttpRequest", origin: BASE, referer: page.url } });
      }
      if (res.status !== 200) throw problem("report_failed", `SingleOps answered ${res.status} for ${source}.`);
      let j; try { j = JSON.parse(res.text); } catch (_) { throw problem("report_failed", `SingleOps sent something other than data for ${source}.`); }
      const data = j.data || [];
      rows.push(...data); start += data.length;
      if (!data.length || start >= (j.recordsFiltered || 0)) break;
    }
    return { ths, rows };
  }
}
// Cell of a row by its column title.
const cell = (t, row, name) => { const i = t.ths.indexOf(name); if (i < 0) return ""; return row[TAIL.includes(name) && row.length !== t.ths.length ? row.length - (t.ths.length - i) : i]; };
const need = (t, names, what) => { const miss = names.filter(n => !t.ths.includes(n)); if (miss.length) throw problem("layout", `SingleOps' ${what} report no longer has these columns: ${miss.join(", ")}.`); };

const mdy = d => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const place = op => /Charlottesville/i.test(op) ? "Charlottesville" : /Christiansburg/i.test(op) ? "Christiansburg" : "Unassigned";
const service = op => /PHC/i.test(op) ? "PHC" : /^\s*Unassigned\s*$/i.test(op) || !op ? "Unassigned" : "Tree care";
const firstName = s => (strip(s).split(",")[0] || "").trim() || "Unassigned";
// Month-sized date windows between two days, because SingleOps fails on long ranges for some reports.
function months(from, to) {
  const out = []; let y = +from.slice(0, 4), m = +from.slice(5, 7);
  for (;;) {
    const a = `${y}-${String(m).padStart(2, "0")}-01`, last = new Date(Date.UTC(y, m, 0)).getUTCDate(), b = `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
    out.push([a < from ? from : a, b > to ? to : b]); if (b >= to) break; if (++m > 12) { m = 1; y++; }
  }
  return out;
}

const JOB_FILTERS = { all_stage_ids_dropdown: "", is_separate_report: true, operation_id: null, client_id: "", assignee_id: null, sales_rep_id: null, include_tag_ids: null, exclude_tag_ids: null, tags_any: false, manual_progress_type: false, milestone_progress_type: false, items: null, item_groups: null, on_hold: null, include_recurring: false, include_one_offs: false, include_proposal_groups: false, include_unlimited_job: false, include_pickups: false, include_deliveries: false, portal_leads: false, requires_deposit: false, deposit_paid: false, unpaid_deposit: false, flyout: true };
const VISIT_FILTERS = { all_stage_ids_dropdown: "", is_separate_report: true, operation_id: null, client_id: "", assignee_id: null, sales_rep_id: null, include_tag_ids: null, exclude_tag_ids: null, tags_any: false, manual_progress_type: false, milestone_progress_type: false, items: null, item_groups: null, include_recurring: true, include_one_offs: true, include_proposal_groups: true, include_on_hold: true, include_off_hold: true, include_unlimited_job: false, include_pickups: false, include_deliveries: false, requires_deposit: false, deposit_paid: true, unpaid_deposit: true, flyout: false };
const INVOICE_FILTERS = { report_range_cache: true, is_invoice_report: true, operation_id: null, client_id: "", show_zero_dollar_invoices: false, include_upcoming: false, include_open: true, include_paid: true, include_progress: true, include_synced: true, include_unsynced: true, include_sent: true, include_unsent: true, include_on_hold: false, include_per_visit: true, include_fixed: true, include_combined: true };
const LINE_FILTERS = { report_range_cache: true, filter_date: "converted_to_active", operation_id: null, client_id: "", assignee_id: null, sales_rep_id: null, actual: true, billable: true, accepted: true, rejected: false, invoice_per_visit: true, invoice_fixed: true, invoice_combined: true, item: null, tags: null, visit_stage: null };

async function jobs(s, from, to) {
  const t = await s.table("/reports/jobs_report", "/jobs/jobs_report_datatable", Object.assign({}, JOB_FILTERS, { from_date: mdy(from), to_date: mdy(to), date_filter_on: "updated_on" }));
  need(t, ["Ref #", "Is Recurring?", "Job Name", "Operation", "Start", "Stop", "Updated On", "Sales Rep", "Proposal Date", "Converted to Active", "Total Price", "Client First", "Client Last", "Client Company", "Current Stage"], "Jobs");
  const out = {};
  for (const r of t.rows) {
    const refCell = String(cell(t, r, "Ref #")), id = (refCell.match(/data-job-id\s*=\s*["']?(\d+)/) || [])[1]; if (!id) continue;
    const op = strip(cell(t, r, "Operation")), recCell = String(cell(t, r, "Is Recurring?"));
    out[id] = {
      id, ref: (strip(refCell).match(/\d+/) || [""])[0], name: strip(cell(t, r, "Job Name")).slice(0, 80),
      cl: (strip(cell(t, r, "Client First")) + " " + strip(cell(t, r, "Client Last"))).trim() || strip(cell(t, r, "Client Company")) || "(No name on record)",
      op, loc: place(op), line: service(op), group: !/glyphicon/.test(recCell), rec: yes(recCell), price: num(cell(t, r, "Total Price")),
      prop: day(cell(t, r, "Proposal Date")), conv: day(cell(t, r, "Converted to Active")), updated: day(cell(t, r, "Updated On")),
      start: day(cell(t, r, "Start")), stop: day(cell(t, r, "Stop")), stage: strip(cell(t, r, "Current Stage")), rep: firstName(cell(t, r, "Sales Rep")),
    };
  }
  const list = Object.values(out);
  if (list.length > 20 && list.filter(j => STAGES.includes(j.stage)).length < list.length * 0.8) throw problem("layout", "SingleOps' Jobs report columns no longer line up, so nothing was saved.");
  return out;
}
async function visits(s, from, to) {
  const t = await s.table("/reports/visits_report", "/jobs/visits_report_datatable", Object.assign({}, VISIT_FILTERS, { from_date: mdy(from), to_date: mdy(to), date_filter_on: "updated_on" }));
  need(t, ["Ref #", "Operation", "Assignees", "Sales Rep", "Completion Date", "Total Price", "Total Estimated Hours", "Actual Hours", "Client First", "Client Last", "Client Company", "Current Stage"], "Visits");
  const out = {};
  for (const r of t.rows) {
    const refCell = String(cell(t, r, "Ref #")), id = (refCell.match(/data-visit-id\s*=\s*["']?(\d+)/) || [])[1]; if (!id) continue;
    const op = strip(cell(t, r, "Operation")), asg = strip(cell(t, r, "Assignees"));
    out[id] = {
      id, ref: (strip(refCell).match(/\d+(-\d+)?/) || [""])[0], op, loc: place(op), line: service(op), crew: (asg.split("|")[0] || "").trim() || "Unassigned",
      cl: (strip(cell(t, r, "Client First")) + " " + strip(cell(t, r, "Client Last"))).trim() || strip(cell(t, r, "Client Company")),
      rep: firstName(cell(t, r, "Sales Rep")), done: day(cell(t, r, "Completion Date")), price: num(cell(t, r, "Total Price")),
      bid: num(cell(t, r, "Total Estimated Hours")), actual: num(cell(t, r, "Actual Hours")), stage: strip(cell(t, r, "Current Stage")),
    };
  }
  return out;
}
async function invoices(s, from, to, openOnly) {
  const out = {};
  for (const [a, b] of openOnly ? [[from, to]] : months(from, to)) {
    const t = await s.table("/reports/invoices_report", "/invoices/data_table", Object.assign({}, INVOICE_FILTERS, { table_filter_start: mdy(a), table_filter_end: mdy(b) }, openOnly ? { include_paid: false } : {}));
    need(t, ["Ref #", "Client", "Operation", "Invoice Type", "Invoice Total", "Balance", "Sales Rep(s)", "Invoice Date", "Date Paid"], "Invoices");
    for (const r of t.rows) {
      const ref = strip(cell(t, r, "Ref #")), op = strip(cell(t, r, "Operation")); if (!ref) continue;
      out[ref] = { ref, cl: strip(cell(t, r, "Client")), op, loc: place(op), line: service(op), type: strip(cell(t, r, "Invoice Type")), total: num(cell(t, r, "Invoice Total")), bal: num(cell(t, r, "Balance")), rep: firstName(cell(t, r, "Sales Rep(s)")), invd: day(cell(t, r, "Invoice Date")), paid: day(cell(t, r, "Date Paid")) };
    }
  }
  return out;
}
// Estimated cost and price per job, from the line items on jobs sold in the window. { ref: [lineTotal, cost] }
async function costs(s, from, to) {
  const out = {};
  for (const [a, b] of months(from, to)) {
    const t = await s.table("/reports/master_line_item", "/reports/master_line_item", Object.assign({}, LINE_FILTERS, { table_filter_start: mdy(a), table_filter_end: mdy(b) }), { columns: true });
    need(t, ["Source", "Job Ref #", "Quantity", "Unit Cost", "Line Total"], "Line Item");
    const part = {};
    for (const r of t.rows) {
      if (strip(cell(t, r, "Source")) !== "Visit") continue;
      const ref = strip(cell(t, r, "Job Ref #")); if (!ref) continue;
      const o = part[ref] = part[ref] || [0, 0]; o[0] += num(cell(t, r, "Line Total")); o[1] += num(cell(t, r, "Quantity")) * num(cell(t, r, "Unit Cost"));
    }
    for (const k of Object.keys(part)) out[k] = [Math.round(part[k][0] * 100) / 100, Math.round(part[k][1] * 100) / 100];
  }
  return out;
}
// The jobs inside one proposal group.
async function groupChildren(s, id) {
  const r = await s.req("/jobs/" + id, { headers: { "x-requested-with": "XMLHttpRequest" } });
  return [...new Set((r.text.match(/\/jobs\/(\d+)/g) || []).map(x => x.slice(6)))].filter(x => x !== String(id));
}

module.exports = { Session, jobs, visits, invoices, costs, groupChildren, problem, _test: { day, encode, headings, passwordForm, months, cell, strip, setBase: b => { BASE = b; } } };
