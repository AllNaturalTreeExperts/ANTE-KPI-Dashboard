// Checks the SingleOps reader, the fact builder and the KPI arithmetic against a pretend SingleOps running on this machine.
// Run with: npm test
const assert = require("assert"), express = require("express");
const so = require("./singleops"), { derive } = require("./derive"), KPI = require("./public/kpi");

const ok = "<i class='glyphicon-ok glyphicon green'/>", no = "<i class='glyphicon-remove glyphicon red'/>";
const cols = (n, named) => { const a = Array.from({ length: n }, (_, i) => "Col " + i); for (const [k, i] of Object.entries(named)) a[i] = k; return a; };
const JOB_TH = cols(80, { "Ref #": 1, "Is Recurring?": 4, "Job Name": 7, Operation: 9, Start: 15, Stop: 16, "Updated On": 21, "Sales Rep": 24, "Proposal Date": 28, "Converted to Active": 29, "Total Price": 39, "Client First": 42, "Client Last": 44, "Client Company": 45, "Current Stage": 75 });
const VISIT_TH = cols(81, { "Ref #": 1, Operation: 8, Assignees: 26, "Sales Rep": 27, "Completion Date": 34, "Total Price": 42, "Client First": 47, "Client Last": 49, "Client Company": 50, "Total Estimated Hours": 57, "Actual Hours": 58, "Current Stage": 78, "Client Phone": 79, "Customer Type": 80 });
const INV_TH = cols(38, { "Ref #": 1, Client: 3, Operation: 4, "Invoice Type": 5, "Invoice Total": 8, Balance: 9, "Sales Rep(s)": 10, "Invoice Date": 11, "Date Paid": 15 });
const LINE_TH = cols(74, { Source: 2, "Job Ref #": 3, Quantity: 15, "Unit Cost": 25, "Line Total": 28 });
const row = (n, o) => { const r = Array(n).fill(""); for (const [i, v] of Object.entries(o)) r[i] = v; return r; };
const job = (id, ref, o) => row(80, { 1: `<a data-job-id="${id}"><span>${ref}</span></a>`, 4: o.group ? "" : o.rec ? ok : no, 7: o.name || "Job", 9: o.op, 15: o.start || "", 16: o.stop || "", 21: o.updated || "Dec 10, 2026 09:00AM", 24: o.rep, 28: o.prop || "", 29: o.conv || "", 39: "$" + o.price.toLocaleString("en-US", { minimumFractionDigits: 2 }), 42: o.first, 44: o.last, 75: o.stage });
const C = "Christiansburg, VA", CP = "Christiansburg, VA (PHC)", V = "Charlottesville, VA";
const JOBS = [
  job(1, 100, { op: C, rep: "Rep One", prop: "Dec 01, 2026 08:00AM", conv: "Dec 02, 2026 09:00AM", price: 6000, first: "Ann", last: "Tree", stage: "Approved" }),
  job(2, 101, { op: C, rep: "Rep One", prop: "Dec 03, 2026 08:00AM", price: 2000, first: "Bob", last: "Lost", stage: "Proposal Rejected" }),
  job(3, 102, { op: V, rep: "Rep Three", prop: "Dec 04, 2026 08:00AM", conv: "Dec 05, 2026 09:00AM", price: 3000, first: "Cara", last: "Ville", stage: "Active" }),
  // a proposal group: tree care sold, PHC sold
  job(10, 110, { group: true, op: C + ", " + CP, rep: "Rep Two", prop: "Dec 08, 2026 08:00AM", conv: "Dec 08, 2026 10:00AM", price: 7210, first: "Vru", last: "Group", stage: "Active" }),
  job(11, 111, { op: C, rep: "Rep Two", prop: "Dec 08, 2026 08:00AM", conv: "Dec 08, 2026 10:00AM", price: 6300, first: "Vru", last: "Group", stage: "Active" }),
  job(12, 112, { rec: true, op: CP, rep: "Rep Two", prop: "Dec 08, 2026 08:00AM", conv: "Dec 08, 2026 10:00AM", price: 910, first: "Vru", last: "Group", stage: "Active", start: "Mar 01, 2027", stop: "Nov 01, 2027" }),
  // a proposal group: PHC offered but not accepted
  job(20, 120, { group: true, op: C + ", " + CP, rep: "Rep One", prop: "Dec 09, 2026 08:00AM", price: 2760, first: "Ash", last: "Offer", stage: "Proposed" }),
  job(21, 121, { op: C, rep: "Rep One", prop: "Dec 09, 2026 08:00AM", price: 2160, first: "Ash", last: "Offer", stage: "Proposed" }),
  job(22, 122, { rec: true, op: CP, rep: "Rep One", prop: "Dec 09, 2026 08:00AM", price: 600, first: "Ash", last: "Offer", stage: "Proposed", start: "Mar 01, 2027", stop: "Nov 01, 2027" }),
  // a PHC member in term, and a lapsed one
  job(30, 130, { rec: true, op: CP, rep: "Rep One", prop: "Feb 01, 2026 08:00AM", conv: "Feb 02, 2026 08:00AM", price: 1200, first: "Mem", last: "Ber", stage: "Active", start: "Mar 01, 2026", stop: "Aug 01, 2027" }),
  job(31, 131, { rec: true, op: CP, rep: "Rep One", prop: "Feb 01, 2026 08:00AM", conv: "Feb 02, 2026 08:00AM", price: 480, first: "Lap", last: "Sed", stage: "Approved", start: "Mar 01, 2026", stop: "Sep 01, 2026" }),
  job(40, 140, { op: C, rep: "Rep Four", prop: "Dec 05, 2026 08:00AM", conv: "Dec 05, 2026 09:00AM", price: 9999, first: "Brian", last: "Test", stage: "Active" }),
  job(41, 141, { op: C, rep: "Rep One", price: 0, first: "Just", last: "Lead", stage: "Sales Lead" }),
];
const visit = (id, ref, o) => row(65, { 1: `<a data-visit-id="${id}"><span>${ref}</span></a>`, 8: o.op, 26: o.crew, 27: "Rep One", 34: o.done, 42: "$" + o.price + ".00", 47: o.first || "Ann", 49: o.last || "Tree", 57: String(o.bid), 58: String(o.actual), 62: "Approved" });
const VISITS = [visit(900, "100", { op: C, crew: "Crew A | Crew B", done: "Dec 07, 2026 02:00PM", price: 6000, bid: 10, actual: 8 }), visit(901, "130-2", { op: CP, crew: "Crew C", done: "Dec 08, 2026 01:00PM", price: 300, bid: 0, actual: 0, first: "Mem", last: "Ber" }), visit(902, "102", { op: V, crew: "Crew D", done: "Dec 09, 2026 01:00PM", price: 3000, bid: 6, actual: 8, first: "Cara", last: "Ville" })];
const inv = (ref, o) => row(22, { 1: ref, 3: o.cl, 4: o.op, 5: "Per Visit", 8: "$" + o.total + ".00", 9: "$" + o.bal + ".00", 10: "Rep One", 11: o.invd, 15: o.paid || "" });
// "102" belongs to job 102 (Cara Ville), which is still in "Active" stage: an open balance on a job
// that isn't complete or approved yet, so it should never show up as a receivable. "130-2" belongs to
// job 130, which is also "Active" but is the recurring PHC program's own in-term stage, not a pending
// proposal, so its invoice counts as usual (and is left open here to keep an open-invoice case covered).
const INVOICES = [inv("100", { cl: "Ann Tree", op: C, total: 6000, bal: 0, invd: "2026-12-07", paid: "2026-12-07" }), inv("102", { cl: "Cara Ville", op: V, total: 3000, bal: 1000, invd: "2026-12-09" }), inv("130-2", { cl: "Mem Ber", op: CP, total: 300, bal: 150, invd: "2026-12-08" })];
const line = (jobRef, qty, uc, total) => row(57, { 2: "Visit", 3: String(jobRef), 15: String(qty), 25: String(uc), 28: String(total) });
const LINES = [line(100, 30, 107, 6000), line(102, 20, 100, 3000), line(111, 20, 107, 6300), line(112, 2, 107, 910), row(57, { 2: "Fixed Invoice", 3: "112", 15: "1", 25: "", 28: "455" })];

function pretendSingleOps() {
  const app = express(); app.use(express.urlencoded({ extended: true, limit: "5mb" }));
  const cookie = req => (req.headers.cookie || "").includes("_s=in");
  const page = (source, ths) => (req, res) => cookie(req) ? res.send(`<html><head><meta name="csrf-token" content="tok123"></head><body><table class="x" data-source="${source}"><thead><tr>${ths.map(t => `<th>${t}</th>`).join("")}</tr></thead></table></body></html>`) : res.redirect("/users/sign_in");
  const data = (rows, check) => (req, res) => {
    if (!cookie(req) || req.headers["x-csrf-token"] !== "tok123") return res.status(401).end();
    if (check && !check(req.body)) return res.status(500).end();
    const start = +req.body.start || 0, size = Math.min(+req.body.length || 10, 2); // tiny pages, to exercise paging
    res.json({ recordsFiltered: rows.length, data: rows.slice(start, start + size) });
  };
  app.get("/users/sign_in", (req, res) => res.send(`<form action="/users/sign_in" method="post"><input type="hidden" name="authenticity_token" value="abc&amp;1"><input type="email" name="user[email]"><input type="password" name="user[password]"><input type="checkbox" name="user[remember_me]"><input type="submit" name="commit" value="Log in"></form>`));
  app.post("/users/sign_in", (req, res) => { if (req.body.authenticity_token === "abc&1" && req.body.user && req.body.user.email === "kpi@example.com" && req.body.user.password === "secret-pw") { res.setHeader("set-cookie", "_s=in; path=/; HttpOnly"); return res.redirect("/"); } res.send(`<form action="/users/sign_in"><input type="password" name="user[password]"></form>`); });
  app.get("/", (req, res) => res.send(`<html><head><meta name="csrf-token" content="tok123"></head><body>home</body></html>`));
  app.get("/reports/jobs_report", page("/jobs/jobs_report_datatable", JOB_TH)); app.post("/jobs/jobs_report_datatable", data(JOBS, b => b.date_filter_on === "updated_on" && b.settings_initialized === "true"));
  app.get("/reports/visits_report", page("/jobs/visits_report_datatable", VISIT_TH)); app.post("/jobs/visits_report_datatable", data(VISITS));
  app.get("/reports/invoices_report", page("/invoices/data_table", INV_TH)); app.post("/invoices/data_table", data(INVOICES, b => b.table_filter_start === "12/01/2026" || b.include_paid === "false" || true));
  app.get("/reports/master_line_item", page("/reports/master_line_item", LINE_TH)); app.post("/reports/master_line_item", data(LINES, b => b.custom_input_columns === "[]" && Array.isArray(b.columns) && b.columns.length === 74));
  app.get("/jobs/:id", (req, res) => res.send({ 10: '<a href="/jobs/11">a</a><a href="/jobs/12">b</a><a href="/jobs/10">self</a>', 20: '<a href="/jobs/21">a</a><a href="/jobs/22">b</a>' }[req.params.id] || ""));
  return new Promise(r => { const srv = app.listen(0, "127.0.0.1", () => r(srv)); });
}

(async () => {
  const t = so._test;
  assert.strictEqual(t.day("Mar 26, 2026 08:00AM"), "2026-03-26"); assert.strictEqual(t.day("2026-12-01"), "2026-12-01"); assert.strictEqual(t.day(""), null);
  assert.strictEqual(t.encode({ a: null, b: true, c: ["1", "2"], d: [{ x: 1, s: { v: "" } }], e: { v: "q" } }), "a=&b=true&c%5B%5D=1&c%5B%5D=2&d%5B0%5D%5Bx%5D=1&d%5B0%5D%5Bs%5D%5Bv%5D=&e%5Bv%5D=q");
  assert.deepStrictEqual(t.months("2026-11-15", "2027-01-10"), [["2026-11-15", "2026-11-30"], ["2026-12-01", "2026-12-31"], ["2027-01-01", "2027-01-10"]]);

  const srv = await pretendSingleOps(); t.setBase("http://127.0.0.1:" + srv.address().port);
  try {
    await assert.rejects(new so.Session().signIn("kpi@example.com", "wrong"), /did not accept/);
    const s = new so.Session(); await s.signIn("kpi@example.com", "secret-pw");
    const raw = { from: "2025-11-01", groups: {} };
    raw.jobs = await so.jobs(s, "2025-11-01", "2026-12-15"); assert.strictEqual(Object.keys(raw.jobs).length, JOBS.length);
    assert.deepStrictEqual([raw.jobs[1].stage, raw.jobs[1].loc, raw.jobs[1].line, raw.jobs[1].price, raw.jobs[1].conv, raw.jobs[10].group, raw.jobs[12].rec, raw.jobs[12].line], ["Approved", "Christiansburg", "Tree care", 6000, "2026-12-02", true, true, "PHC"]);
    raw.visits = await so.visits(s, "2025-11-01", "2026-12-15"); assert.deepStrictEqual([raw.visits[900].crew, raw.visits[900].stage, raw.visits[900].done, raw.visits[901].line], ["Crew A", "Approved", "2026-12-07", "PHC"]);
    raw.invoices = await so.invoices(s, "2026-12-01", "2026-12-31"); assert.strictEqual(raw.invoices["102"].bal, 1000);
    raw.costs = await so.costs(s, "2026-12-01", "2026-12-14"); assert.deepStrictEqual(raw.costs["100"], [6000, 3210]); assert.deepStrictEqual(raw.costs["112"], [910, 214]);
    for (const g of Object.values(raw.jobs).filter(j => j.group)) raw.groups[g.id] = await so.groupChildren(s, g.id);
    assert.deepStrictEqual(raw.groups[10], ["11", "12"]);

    const data = derive(raw, "2026-12-14", "2025-11-01", ["brian test"]);
    assert.ok(!data.jobs.some(j => j.cl === "Brian Test") && !data.jobs.some(j => j.ref === "110") && !data.jobs.some(j => j.ref === "141"));
    const f = { range: "this_month", loc: "all", line: "all" };
    const sales = KPI.sales(data, f), tot = sales.total;
    assert.strictEqual(tot.revenue, 6000 + 3000 + 6300 + 910); assert.strictEqual(tot.tickets, 3); // the group counts once
    assert.strictEqual(tot.proposals, 7); assert.strictEqual(tot.accepted, 4);
    assert.strictEqual(tot.avgTicket, (6000 + 3000 + 6300 + 910) / 4); // sold revenue over accepted proposals
    // a PHC renewal has no proposal: its revenue counts, but it is not an accepted proposal
    const renew = { jobs: [{ rep: "R", loc: "Christiansburg", line: "PHC", price: 500, prop: null, sold: "2026-12-08", xt: 0 }, { rep: "R", loc: "Christiansburg", line: "Tree care", price: 1500, prop: "2026-11-20", sold: "2026-12-09", xt: 0 }], groups: [], meta: { today: "2026-12-14" } };
    const rt = KPI.sales(renew, f).total;
    assert.strictEqual(rt.revenue, 2000); assert.strictEqual(rt.accepted, 1); assert.strictEqual(rt.avgTicket, 2000); assert.strictEqual(rt.proposals, 0); assert.strictEqual(rt.closing, null);
    assert.strictEqual(tot.won, 4); assert.strictEqual(tot.closing, Math.round((4 / 7) * 1000) / 10); // closing goes by proposal created date
    assert.strictEqual(tot.treeProposals, 5); assert.strictEqual(tot.offered, 2); assert.strictEqual(tot.closed, 1); assert.strictEqual(tot.closedPct, 20); assert.strictEqual(tot.offeredPct, 40);
    assert.strictEqual(tot.margin, Math.round(((16210 - (3210 + 2000 + 2140 + 214)) / 16210) * 1000) / 10);
    assert.deepStrictEqual(KPI.sales(data, Object.assign({}, f, { loc: "Charlottesville" })).reps.map(r => r.rep), ["Rep Three"]); // only reps who sold there
    assert.strictEqual(KPI.sales(data, Object.assign({}, f, { line: "PHC" })).total.revenue, 910);
    assert.strictEqual(KPI.sales(data, Object.assign({}, f, { range: "custom", from: "2026-12-08", to: "2026-12-08" })).total.revenue, 7210);
    assert.deepStrictEqual(sales.groups.map(g => [g.ref, g.phcWon, g.offered]), [["120", 0, 1], ["110", 1, 1]]);
    const phc = KPI.phc(data, f);
    assert.deepStrictEqual(phc.members.map(c => c.name).sort(), ["Mem Ber", "Vru Group"]); assert.strictEqual(Math.round(phc.mrr), Math.round((1200 + 910) / 12));
    assert.deepStrictEqual(phc.renewals.map(c => c.name), ["Lap Sed"]); assert.strictEqual(phc.recurring, 910);
    assert.strictEqual(KPI.phc(data, Object.assign({}, f, { loc: "Charlottesville" })).members.length, 0);
    const ops = KPI.ops(data, f);
    assert.strictEqual(ops.total.production, 9300); assert.strictEqual(ops.split.phc, 300); assert.strictEqual(ops.total.efficiency, 100); assert.strictEqual(ops.crews[0].crew, "Crew A");
    assert.strictEqual(KPI.ops(data, Object.assign({}, f, { line: "PHC" })).total.production, 300);
    assert.ok(!data.invoices.some(i => i.ref === "102")); // job 102 is Active, not Approved/Completed: never a receivable
    const ar = KPI.ar(data, f);
    assert.strictEqual(ar.totalAr, 150); assert.strictEqual(ar.invoices, 2); assert.strictEqual(ar.sameDay, 50); assert.strictEqual(ar.unpaid, 1);
    assert.deepStrictEqual(ar.open.map(i => i.ref), ["130-2"]);
    assert.strictEqual(KPI.ar(data, Object.assign({}, f, { loc: "Charlottesville" })).totalAr, 0); // the open invoice is in Christiansburg
    assert.strictEqual(KPI.ar(data, Object.assign({}, f, { range: "today" })).totalAr, 0); // the open invoice is dated the 8th, outside "today"
    assert.strictEqual(KPI.ar(data, Object.assign({}, f, { line: "Tree care" })).totalAr, 0); // the open invoice is PHC, not Tree care
    if (process.env.FIXTURE_OUT) require("fs").writeFileSync(process.env.FIXTURE_OUT, JSON.stringify(Object.assign(data, { meta: Object.assign(data.meta, { pulledAt: "2026-12-14T15:00:00Z", everyMinutes: 30 }) })));
    console.log("All checks passed.");
  } finally { srv.close(); }
})().catch(e => { console.error(e); process.exit(1); });
