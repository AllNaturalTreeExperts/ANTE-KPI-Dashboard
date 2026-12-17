// The dashboard page: reads one data feed from the server and redraws for the chosen dates, location and service.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const usd = v => (v == null ? "—" : "$" + Math.round(v).toLocaleString("en-US"));
const usd2 = v => (v == null ? "—" : "$" + (+v).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(+v) ? 0 : 2, maximumFractionDigits: 2 }));
const int = v => (v == null ? "—" : Math.round(v).toLocaleString("en-US"));
const pct = v => (v == null ? "—" : v.toFixed(1) + "%");
const hrs = v => (v == null ? "—" : (+v).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const date = d => { if (!d) return "—"; const p = d.split("-"); return MO[+p[1] - 1] + " " + +p[2] + ", " + p[0]; };
const GREEN = "#2e5d2e", ORANGE = "#ea6c00";
const TITLES = { sales: "Sales", phc: "Plant Health Care", ops: "Operations", ar: "Accounts Receivable" };
const STATUS = { R: "Signed for next season", T: "Active, in term", N: "Up for renewal, no proposal yet", P: "Renewal proposal sent", C: "Cancelled or declined" };

let me = null, feed = null, sync = null;
const saved = (() => { try { return JSON.parse(localStorage.getItem("kpi-view") || "{}"); } catch (_) { return {}; } })();
const view = Object.assign({ tab: "sales", range: "this_month", from: "", to: "", loc: "all", line: "all", renew: "all", member: "" }, saved);
const keep = () => { try { localStorage.setItem("kpi-view", JSON.stringify(view)); } catch (_) {} };

const api = async (m, u, b) => {
  const r = await fetch(u, { method: m, headers: b ? { "content-type": "application/json" } : {}, body: b ? JSON.stringify(b) : undefined, credentials: "same-origin" });
  if (r.status === 401) { location.href = "/login"; throw new Error(""); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message || "That didn't work."); return j;
};
const tile = (label, value, note) => `<div class="card tile"><span class="label">${esc(label)}</span><b class="num">${esc(value)}</b>${note ? `<span class="sub">${esc(note)}</span>` : ""}</div>`;
// cols: [title, cell(row), alignRight]
const table = (cols, rows, empty) => rows.length
  ? `<div class="scroll tall"><table><thead><tr>${cols.map(c => `<th${c[2] ? ' class="r"' : ""}>${esc(c[0])}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => `<td${c[2] ? ' class="r"' : ""}>${esc(c[1](r))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
  : `<p class="empty">${esc(empty || "Nothing here for this selection.")}</p>`;
const rangeText = b => (b[0] === b[1] ? date(b[0]) : date(b[0]) + " to " + date(b[1]));

function drawSales(d) {
  const s = KPI.sales(d, filt()), t = s.total, top = s.reps.find(r => r.revenue > 0);
  return `<p class="lead">${esc(rangeText(s.b))}: ${top ? `<b>${esc(top.rep)}</b> leads with <b>${usd(top.revenue)}</b> sold.` : "no sales in this selection."}</p>
  <div class="tiles">${tile("Sold revenue", usd(t.revenue))}${tile("Closing %", pct(t.closing), `${int(t.won)} of ${int(t.proposals)} proposals written`)}${tile("Average ticket", usd(t.avgTicket))}${tile("Proposal margin", pct(t.margin))}${tile("PHC attachment rate", pct(t.closedPct), `${int(t.closed)} accepted of ${int(t.treeProposals)} tree proposals`)}</div>
  <div class="card"><h2>By sales rep</h2>${table([["Sales rep", r => r.rep], ["Sold revenue", r => usd(r.revenue), 1], ["Avg ticket", r => usd(r.avgTicket), 1], ["Proposals", r => int(r.proposals), 1], ["Accepted", r => int(r.accepted), 1], ["Closing %", r => pct(r.closing), 1], ["Proposal margin", r => pct(r.margin), 1], ["Tree proposals", r => int(r.treeProposals), 1], ["PHC offered", r => pct(r.offeredPct), 1], ["PHC closed", r => pct(r.closedPct), 1]], s.reps)}
    <p class="sub">Closing % goes by proposal created date; Accepted and Avg ticket go by accepted date. PHC offered: tree proposals grouped with a PHC proposal. PHC closed: the customer accepted the PHC. With one location chosen, only reps who sold a job there are listed.</p></div>
  <div class="card"><h2>Sold revenue over the selected dates</h2><div class="legend"><span><i class="sw" style="background:${GREEN}"></i>Tree care</span><span><i class="sw" style="background:${ORANGE}"></i>Plant health care</span></div><div class="chart" id="trend"></div></div>
  <div class="card"><h2>Proposal groups</h2>${table([["Group #", g => g.ref], ["Client", g => g.cl], ["Sales rep", g => g.rep], ["Proposed", g => date(g.prop), 1], ["Stage", g => g.stage], ["Group total", g => usd2(g.total), 1], ["Tree care", g => usd2(g.tree), 1], ["PHC", g => usd2(g.phc), 1], ["PHC accepted", g => (g.phcWon ? "Yes" : "No")]], s.groups, "No proposal groups written in this selection.")}</div>`;
}
function drawTrend(d) {
  const el = $("#trend"); if (!el) return;
  const rows = KPI.sales(d, filt()).trend;
  if (!rows.length) { el.innerHTML = '<p class="empty">No sales in this selection.</p>'; return; }
  const w = el.clientWidth || 600, h = 240, L = 50, R = 8, T = 8, B = 24, max = Math.max(...rows.map(r => r.tree + r.phc), 1);
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); return Math.ceil(max / p) * p; })();
  const band = (w - L - R) / rows.length, bw = Math.min(band * 0.72, 90), y = v => T + (h - T - B) * (1 - v / nice);
  const lab = r => { const p = r.bucket.split("-"); return r.grain === "month" ? MO[+p[1] - 1] : (r.grain === "week" ? "Wk of " : "") + MO[+p[1] - 1] + " " + +p[2]; };
  const step = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor((w - L - R) / 80))));
  const k = v => (v >= 1e6 ? "$" + v / 1e6 + "M" : v >= 1e3 ? "$" + v / 1e3 + "k" : "$" + v);
  let g = "";
  for (let i = 0; i <= 4; i++) { const v = (nice / 4) * i; g += `<line x1="${L}" x2="${w - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e3e6e0"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${k(v)}</text>`; }
  rows.forEach((r, i) => {
    const x = L + band * i + (band - bw) / 2;
    g += `<g data-i="${i}"><rect x="${L + band * i}" y="${T}" width="${band}" height="${h - T - B}" fill="transparent"/><rect x="${x}" y="${y(r.tree)}" width="${bw}" height="${y(0) - y(r.tree)}" fill="${GREEN}"/><rect x="${x}" y="${y(r.tree + r.phc)}" width="${bw}" height="${y(r.tree) - y(r.tree + r.phc)}" fill="${ORANGE}"/></g>`;
    if (i % step === 0) g += `<text x="${L + band * i + band / 2}" y="${h - 6}" text-anchor="middle">${esc(lab(r))}</text>`;
  });
  el.innerHTML = `<svg width="${w}" height="${h}" role="img" aria-label="Sold revenue over the selected dates, tree care and plant health care stacked">${g}</svg><div class="tip" hidden></div>`;
  const tip = el.querySelector(".tip");
  el.querySelectorAll("g[data-i]").forEach(n => {
    n.addEventListener("mousemove", e => { const r = rows[+n.dataset.i], box = el.getBoundingClientRect(); tip.hidden = false; tip.textContent = `${lab(r)}: ${usd(r.tree)} tree care, ${usd(r.phc)} PHC`; tip.style.left = Math.max(0, Math.min(e.clientX - box.left + 10, w - 270)) + "px"; tip.style.top = Math.max(0, e.clientY - box.top - 34) + "px"; });
    n.addEventListener("mouseleave", () => { tip.hidden = true; });
  });
}
function drawPhc(d) {
  const p = KPI.phc(d, filt()), label = c => (c.status === "N" && !c.member ? "Lapsed, no renewal proposal" : STATUS[c.status]);
  const renew = p.renewals.filter(c => view.renew === "all" || c.status === view.renew), members = p.members.filter(c => !view.member || c.name === view.member);
  const cols = [["Client", c => c.name], ["Location", c => c.loc], ["Program value", c => usd2(c.value), 1], ["Term ends", c => date(c.end), 1], ["Status", label]];
  return `<div class="tiles">${tile("Active PHC members", int(p.members.length))}${tile("Monthly recurring revenue", usd(p.mrr))}${tile("Recurring PHC sales", usd(p.recurring), `${int(p.recurringCount)} programs sold`)}${tile("One-off PHC sales", usd(p.oneOff), `${int(p.oneOffCount)} jobs sold`)}${tile("Cancellations", int(p.cancelled.length), "in the selected dates")}${tile("Up for renewal now", int(p.renewals.length))}</div>
  <div class="card"><div class="row"><h2>Who is up for renewal</h2><select id="renew" aria-label="Renewal status"><option value="all">All up for renewal</option><option value="N">No renewal proposal yet</option><option value="P">Renewal proposal sent</option></select></div>${table(cols, renew)}<p class="sub">Clients whose program has ended this year or ends within 90 days and who have not signed the next one.</p></div>
  <div class="card"><h2>Who cancelled in the selected dates</h2>${table([["Client", c => c.name], ["Location", c => c.loc], ["Program value", c => usd2(c.value), 1], ["Cancelled", c => date(c.cancel), 1]], p.cancelled, "No cancellations in this selection.")}</div>
  <div class="card"><div class="row"><h2>Active members</h2><select id="member" aria-label="PHC member"><option value="">All active members (${p.members.length})</option>${p.members.map(c => `<option${c.name === view.member ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>${table(cols, members)}</div>`;
}
function drawOps(d) {
  const o = KPI.ops(d, filt()), t = o.total, withHours = o.crews.filter(c => c.actual > 0), max = Math.max(...withHours.map(c => Math.max(c.bid, c.actual)), 1);
  const bar = (v, color) => `<div class="barrow"><div class="bar" style="width:${(v / max) * 78}%;background:${color}"></div><span>${hrs(v)} h</span></div>`;
  return `<div class="tiles">${tile("Crew production", usd(t.production))}${tile("Visits completed", int(t.visits))}${tile("Crew efficiency", pct(t.efficiency), "bid hours / actual hours")}${tile("Tree care production", usd(o.split.tree))}${tile("Plant health care production", usd(o.split.phc), `${int(o.split.phcVisits)} PHC visits`)}</div>
  <div class="card"><h2>Production and efficiency by crew</h2>${table([["Crew lead", c => c.crew], ["Visits", c => int(c.visits), 1], ["Production", c => usd(c.production), 1], ["Tree care", c => usd(c.tree), 1], ["PHC", c => usd(c.phc), 1], ["Bid hours", c => hrs(c.bid), 1], ["Actual hours", c => hrs(c.actual), 1], ["Efficiency", c => pct(c.efficiency), 1]], o.crews, "No completed visits in this selection.")}
    <p class="sub">A crew is the first person assigned to a visit. Hours count only visits with time logged; over 100% means the crew beat the bid. The two production tiles on the right ignore the service toggle so tree care and PHC always show side by side.</p></div>
  <div class="card"><h2>Bid hours vs actual hours</h2><div class="legend"><span><i class="sw" style="background:${GREEN}"></i>Bid</span><span><i class="sw" style="background:${ORANGE}"></i>Actual</span></div>${withHours.length ? `<div class="bars">${withHours.map(c => `<div>${esc(c.crew)}</div><div>${bar(c.bid, GREEN)}${bar(c.actual, ORANGE)}</div>`).join("")}</div>` : '<p class="empty">No logged hours in this selection.</p>'}</div>`;
}
function drawAr(d) {
  const a = KPI.ar(d, filt());
  return `<div class="tiles">${tile("Total accounts receivable", usd2(a.totalAr), `${int(a.open.length)} open invoices`)}${tile("Paid same day", pct(a.sameDay))}${tile("Paid within the same week", pct(a.sameWeek))}${tile("Paid within 7 days", pct(a.within7))}${tile("Jobs invoiced", int(a.invoices), `${int(a.unpaid)} still unpaid`)}</div>
  <div class="card"><h2>Jobs not paid in the week they were completed</h2>${table([["Job #", i => i.ref], ["Client", i => i.cl], ["Location", i => i.loc], ["Completed", i => date(i.d), 1], ["Days open", i => int(i.days), 1], ["Invoice total", i => usd2(i.total), 1], ["Balance due", i => usd2(i.bal), 1], ["Sales rep", i => i.rep]], a.open, "Nothing is owed for this selection.")}
    <p class="sub">Every invoice with a balance, oldest first, among invoices dated in the selected range, for jobs that are complete or approved (a one-time job still in progress isn't counted as a receivable yet; an ongoing PHC program is). Weeks run Monday to Sunday.${a.laterCount ? ` Another ${usd2(a.later)} on ${int(a.laterCount)} invoices dated later in the range is left out of "Total accounts receivable" until it's due.` : ""} All five tiles and this list follow the date range, location and service you've selected above.</p></div>`;
}
function footer() {
  const m = feed && feed.meta, when = m && m.pulledAt ? new Date(m.pulledAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null, manager = me && me.role !== "viewer";
  return `${sync && sync.error ? `<div class="alert">${esc(sync.error)}</div>` : ""}<div class="foot"><span>${when ? `Last pulled from SingleOps ${esc(when)}. Refreshes every ${m.everyMinutes || 30} minutes.` : "Nothing has been pulled from SingleOps yet."}${sync && sync.state === "running" ? ` Pulling now: ${esc(sync.step || "working")}…` : ""}</span>${manager ? '<button id="syncnow">Sync now</button>' : ""}</div>
  <details class="notes"><summary>How each number is worked out</summary><ul>
  <li>Sold revenue: total price of jobs by the date they converted to active in SingleOps, still active, approved or completed.</li>
  <li>Accepted: jobs sold in the selected dates that came from a proposal, by accepted date, the way the SingleOps Sales Rep Report counts them. A PHC renewal has no proposal, so it adds to sold revenue but not to accepted.</li>
  <li>Closing %: of the proposals created in the selected dates, the share accepted so far, by proposal created date as SingleOps reports it. It is not Accepted divided by Proposals: Accepted goes by accepted date and can include proposals written earlier.</li>
  <li>Average ticket: sold revenue divided by accepted proposals.</li>
  <li>Proposal margin: sold price less estimated cost on the line items of jobs sold in the selected dates.</li>
  <li>PHC attachment rate: of tree care proposals created in the selected dates, the share in a proposal group where the customer accepted a priced PHC proposal. A PHC-only proposal is not an attachment.</li>
  <li>Active PHC member: a client with a recurring PHC job in the Active stage whose term has not ended. Monthly recurring revenue is each member's current program value divided by 12.</li>
  <li>Cancellations: a recurring PHC job rejected after it was sold, or a renewal that was rejected.</li>
  <li>Paid same day, same week, within 7 days: invoice paid date against the visit completion date; fixed and rollup invoices use the invoice date.</li>
  <li>Location and service come from the SingleOps operation. Work in an Unassigned operation counts only under All.</li></ul></details>`;
}
function draw() {
  $$("#nav button[data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === view.tab)));
  $("#title").textContent = TITLES[view.tab]; $("#avatar").src = view.tab === "phc" ? "doctor.png" : "lumberjack.png";
  $("#range").value = view.range; $("#custom").hidden = view.range !== "custom"; $("#from").value = view.from; $("#to").value = view.to;
  $("#lineseg").hidden = view.tab !== "sales" && view.tab !== "ops" && view.tab !== "ar";
  $$(".seg button").forEach(b => b.setAttribute("aria-pressed", String(view[b.dataset.k] === b.dataset.v)));
  if (!feed) { $("#main").innerHTML = `<p class="empty">The first pull from SingleOps hasn't finished yet. This page fills in by itself once it has.</p>${footer()}`; return; }
  $("#main").innerHTML = ({ sales: drawSales, phc: drawPhc, ops: drawOps, ar: drawAr })[view.tab](feed) + footer();
  if (view.tab === "sales") drawTrend(feed);
  const rn = $("#renew"); if (rn) rn.value = view.renew;
}
// The filter the numbers use: the view, with the service toggle switched off on tabs that don't show one.
const filt = () => Object.assign({}, view, { line: view.tab === "sales" || view.tab === "ops" || view.tab === "ar" ? view.line : "all" });

async function load() {
  const j = await api("GET", "/api/data"); feed = j.data; sync = j.status; draw();
}
document.addEventListener("click", async e => {
  const t = e.target;
  if (t.dataset.tab) { view.tab = t.dataset.tab; keep(); draw(); }
  if (t.dataset.k) { view[t.dataset.k] = t.dataset.v; keep(); draw(); }
  if (t.id === "signout") { await api("POST", "/api/logout"); location.href = "/login"; }
  if (t.id === "syncnow") { t.disabled = true; t.textContent = "Pulling…"; await api("POST", "/api/sync", {}).catch(() => {}); setTimeout(load, 4000); }
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "range") { view.range = t.value; if (t.value === "custom" && feed && !(view.from && view.to)) { const b = KPI.bounds({ range: "this_month" }, feed.meta.today); view.from = b[0]; view.to = b[1]; } }
  else if (t.id === "from" || t.id === "to") { if (!t.value) return; view[t.id] = t.value; }
  else if (t.id === "renew") view.renew = t.value;
  else if (t.id === "member") view.member = t.value;
  else return;
  keep(); draw();
});
let resizeTimer; window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (feed && view.tab === "sales") drawTrend(feed); }, 150); });
(async () => {
  me = await api("GET", "/api/me"); $("#people").hidden = me.role === "viewer";
  await load();
  setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 5 * 60000); // pick up each new pull without a page reload
})();
