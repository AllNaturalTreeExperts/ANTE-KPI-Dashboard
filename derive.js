// Turns the raw SingleOps rows into the facts the dashboard page filters by date, location and service.
const SOLD = ["Active", "Approved", "Completed"];
const sold = j => !!(j.conv && SOLD.includes(j.stage));
const r2 = v => Math.round(v * 100) / 100;
const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

function derive(raw, today, from, excludeClients) {
  const skip = name => excludeClients.includes(String(name || "").trim().toLowerCase());
  const all = Object.values(raw.jobs || {}).filter(j => !skip(j.cl));
  const flags = {}; // job id -> { att, attWon, xt }
  const groups = [];
  for (const g of all.filter(j => j.group)) {
    const kids = ((raw.groups || {})[g.id] || []).map(id => raw.jobs[id]).filter(Boolean);
    const tree = kids.filter(k => k.line !== "PHC"), phc = kids.filter(k => k.line === "PHC" && k.price > 0);
    const phcWon = phc.some(sold);
    tree.forEach(k => { flags[k.id] = Object.assign(flags[k.id] || {}, { att: phc.length ? 1 : 0, attWon: phcWon ? 1 : 0 }); });
    kids.filter(sold).slice(1).forEach(k => { flags[k.id] = Object.assign(flags[k.id] || {}, { xt: 1 }); });
    if (g.prop && g.prop >= from) groups.push({ ref: g.ref, cl: g.cl, rep: g.rep, loc: (tree[0] || phc[0] || g).loc, prop: g.prop, stage: g.stage, total: g.price, tree: r2(tree.reduce((s, k) => s + k.price, 0)), phc: r2(phc.reduce((s, k) => s + k.price, 0)), signed: sold(g) ? 1 : 0, phcWon: phcWon ? 1 : 0, offered: tree.length && phc.length ? 1 : 0 });
  }
  const leaf = all.filter(j => !j.group);
  const jobs = [];
  for (const j of leaf) {
    const isProp = j.prop && j.stage !== "Sales Lead" && j.stage !== "Lead Rejected" ? j.prop : null, s = sold(j) ? j.conv : null;
    if (!((isProp && isProp >= from) || (s && s >= from))) continue;
    const c = (raw.costs || {})[j.ref], f = flags[j.id] || {};
    const cost = c && j.price ? r2(Math.abs(c[0] / j.price - 2) < 0.04 ? c[1] / 2 : c[1]) : null;
    jobs.push({ ref: j.ref, cl: j.cl, rep: j.rep, loc: j.loc, line: j.line, rec: j.rec ? 1 : 0, price: j.price, cost, prop: isProp, sold: s, won: s ? 1 : 0, att: f.att || 0, attWon: f.attWon || 0, xt: f.xt || 0 });
  }

  const doneByRef = {};
  const visits = [];
  for (const v of Object.values(raw.visits || {})) {
    if (!v.done || skip(v.cl)) continue;
    doneByRef[v.ref] = v.done;
    if (SOLD.includes(v.stage) && v.done >= from) visits.push({ d: v.done, crew: v.crew, loc: v.loc, line: v.line, price: v.price, bid: v.bid, actual: v.actual });
  }
  // Job stage by ref, so a receivable can be checked against its own job's stage (a split invoice like
  // "15768-2" shares its parent job's ref before the hyphen). Only one-time jobs are checked this way:
  // a recurring/PHC job's "Active" stage means the program is a live, billing membership, not a proposal
  // awaiting completion, so its invoices are never held back on that account. An invoice we can't match
  // to a known job (a fixed or rollup invoice not tied to one job) is kept rather than guessed at.
  const stageByRef = {};
  all.filter(j => !j.rec).forEach(j => { if (j.ref) stageByRef[j.ref] = j.stage; });
  const invoices = [];
  for (const i of Object.values(raw.invoices || {})) {
    if (skip(i.cl) || !(i.total > 0)) continue;
    const stage = stageByRef[i.ref] || stageByRef[String(i.ref).split("-")[0]];
    if (stage === "Active") continue; // not yet complete or approved: by the business's own rule, not a true receivable yet.
    const d = doneByRef[i.ref] || i.invd; if (!d) continue;
    const open = i.bal > 0.005;
    if (d < from && !open) continue;
    invoices.push({ ref: i.ref, cl: i.cl, loc: i.loc, line: i.line, type: i.type, total: i.total, bal: open ? i.bal : 0, rep: i.rep, d, paid: i.paid });
  }

  // Plant health care programs: one row per client who has held a recurring PHC job.
  const soon = addDays(today, 90), yearStart = today.slice(0, 4) + "-01-01";
  const byClient = {};
  leaf.filter(j => j.rec && j.line === "PHC" && j.start && j.stop).forEach(j => { (byClient[j.cl] = byClient[j.cl] || []).push(j); });
  const phc = [];
  for (const [cl, a] of Object.entries(byClient)) {
    const held = a.filter(j => SOLD.includes(j.stage)), cancelledMid = a.filter(j => j.stage === "Proposal Rejected" && j.conv);
    if (!held.length && !cancelledMid.length) continue;
    const current = held.filter(j => j.stage === "Active" && j.stop >= today), inForce = current.filter(j => j.start <= today), ahead = current.filter(j => j.start > today);
    const member = current.length > 0, total = q => q.reduce((s, j) => s + j.price, 0), latest = q => q.slice().sort((x, y) => (y.stop > x.stop ? 1 : -1))[0];
    const lastStart = held.length ? held.map(j => j.start).sort().pop() : "", next = a.filter(j => !held.includes(j) && j.start > lastStart);
    const up = () => next.some(j => j.stage === "Proposed") ? "P" : next.some(j => j.stage === "Proposal Rejected") ? "C" : "N";
    let status, value, end;
    if (member) {
      const set = inForce.length ? inForce : ahead; value = total(set); end = latest(set).stop;
      status = (inForce.length && held.some(j => j.start > today)) || !inForce.length ? "R" : end > soon ? "T" : up();
    } else {
      const last = latest(held.length ? held : cancelledMid);
      if (last.stop < yearStart && !cancelledMid.length) continue;
      value = last.price; end = last.stop; status = cancelledMid.length && !held.length ? "C" : up();
    }
    const rejected = a.filter(j => j.stage === "Proposal Rejected").sort((x, y) => ((y.updated || "") > (x.updated || "") ? 1 : -1))[0];
    phc.push({ name: cl, loc: a.some(j => j.loc === "Charlottesville") ? "Charlottesville" : "Christiansburg", member: member ? 1 : 0, status, value: r2(value), end, cancel: status === "C" && rejected ? rejected.updated : null });
  }
  phc.sort((x, y) => x.name.localeCompare(y.name));
  return { meta: { today, from }, jobs, groups, visits, invoices, phc };
}
module.exports = { derive, addDays };
