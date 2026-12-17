// The arithmetic behind every number on the dashboard. Works in the browser and in Node (for the tests).
(function (root) {
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const at = s => new Date(s + "T00:00:00");
  const sum = (a, f) => a.reduce((s, r) => s + (+f(r) || 0), 0);
  const pc = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);
  const inR = (d, b) => !!d && d >= b[0] && d <= b[1];
  const byLoc = (r, f) => f.loc === "all" || r.loc === f.loc;
  const byLine = (r, f) => f.line === "all" || r.line === f.line;

  // First and last day of the chosen range, counted from "today" in the business's time zone.
  function bounds(f, today) {
    const t = at(today), d = n => iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n));
    switch (f.range) {
      case "today": return [d(0), d(0)];
      case "yesterday": return [d(-1), d(-1)];
      case "last7": return [d(-6), d(0)];
      case "last14": return [d(-13), d(0)];
      case "last_month": return [iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), iso(new Date(t.getFullYear(), t.getMonth(), 0))];
      case "ytd": return [t.getFullYear() + "-01-01", d(0)];
      case "custom": if (f.from && f.to) return f.from <= f.to ? [f.from, f.to] : [f.to, f.from];
      // falls through to this month when the custom dates are not both set
      default: return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), d(0)];
    }
  }

  function salesAgg(rows, b, f) {
    let rev = 0, jobs = 0, xt = 0, cost = 0, basis = 0, props = 0, acc = 0, won = 0, tree = 0, offered = 0, closed = 0;
    for (const r of rows) {
      // Accepted follows the acceptance date, as SingleOps' Sales Rep Report does: a job sold in the range that
      // came from a proposal. A PHC renewal has no proposal, so it adds revenue but is not an accepted proposal.
      if (inR(r.sold, b)) { rev += r.price; jobs++; xt += r.xt; if (r.prop) acc++; if (r.cost != null) { cost += r.cost; basis += r.price; } }
      if (inR(r.prop, b)) { props++; won += r.won; if (r.line === "Tree care") { tree++; offered += r.att; closed += r.attWon; } }
    }
    const tickets = jobs - (f.line === "all" ? xt : 0);
    return { revenue: rev, sold: jobs, tickets, avgTicket: acc ? rev / acc : null, proposals: props, accepted: acc, won, closing: pc(won, props), margin: basis ? pc(basis - cost, basis) : null, treeProposals: tree, offered, closed, offeredPct: pc(offered, tree), closedPct: pc(closed, tree) };
  }
  function sales(data, f) {
    const b = bounds(f, data.meta.today), rows = data.jobs.filter(r => byLoc(r, f) && byLine(r, f));
    const total = salesAgg(rows, b, f), byRep = {};
    rows.forEach(r => { if (inR(r.sold, b) || inR(r.prop, b)) (byRep[r.rep] = byRep[r.rep] || []).push(r); });
    // With one location chosen, only reps who sold a job there are listed.
    const reps = Object.keys(byRep).map(n => Object.assign({ rep: n }, salesAgg(byRep[n], b, f))).filter(r => f.loc === "all" || r.sold > 0).sort((x, y) => y.revenue - x.revenue || y.proposals - x.proposals);
    const days = Math.round((at(b[1]) - at(b[0])) / 864e5) + 1, grain = days <= 31 ? "day" : days <= 120 ? "week" : "month";
    const key = d => { if (grain === "day") return d; if (grain === "month") return d.slice(0, 7); const x = at(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); };
    const m = {};
    rows.forEach(r => { if (!inR(r.sold, b)) return; const k = key(r.sold), o = (m[k] = m[k] || { bucket: k, grain, tree: 0, phc: 0 }); if (r.line === "PHC") o.phc += r.price; else o.tree += r.price; });
    const trend = Object.values(m).sort((x, y) => (x.bucket < y.bucket ? -1 : 1));
    const groups = data.groups.filter(g => inR(g.prop, b) && byLoc(g, f)).sort((x, y) => (x.prop < y.prop ? 1 : -1));
    return { b, total, reps, trend, groups };
  }

  function phc(data, f) {
    const b = bounds(f, data.meta.today), clients = data.phc.filter(r => byLoc(r, f)), members = clients.filter(c => c.member);
    const sold = data.jobs.filter(r => r.line === "PHC" && byLoc(r, f) && inR(r.sold, b)), rec = sold.filter(r => r.rec), one = sold.filter(r => !r.rec);
    return {
      b, members, mrr: sum(members, c => c.value) / 12,
      recurring: sum(rec, r => r.price), recurringCount: rec.length, oneOff: sum(one, r => r.price), oneOffCount: one.length,
      renewals: clients.filter(c => c.status === "N" || c.status === "P").sort((x, y) => (x.end < y.end ? -1 : 1)),
      cancelled: clients.filter(c => c.status === "C" && inR(c.cancel, b)),
    };
  }

  function ops(data, f) {
    const b = bounds(f, data.meta.today), inRange = data.visits.filter(v => inR(v.d, b) && byLoc(v, f)), rows = inRange.filter(v => byLine(v, f));
    const hours = a => { const h = a.filter(v => v.bid > 0 && v.actual > 0); return { bid: sum(h, v => v.bid), actual: sum(h, v => v.actual) }; };
    const one = a => { const h = hours(a), p = a.filter(v => v.line === "PHC"); return { visits: a.length, production: sum(a, v => v.price), tree: sum(a.filter(v => v.line !== "PHC"), v => v.price), phc: sum(p, v => v.price), phcVisits: p.length, bid: h.bid, actual: h.actual, efficiency: pc(h.bid, h.actual) }; };
    const byCrew = {};
    rows.forEach(v => { (byCrew[v.crew] = byCrew[v.crew] || []).push(v); });
    return { b, total: one(rows), split: one(inRange), crews: Object.keys(byCrew).map(c => Object.assign({ crew: c }, one(byCrew[c]))).sort((x, y) => y.production - x.production) };
  }

  function ar(data, f) {
    const today = data.meta.today, b = bounds(f, today), inv = data.invoices.filter(i => byLoc(i, f) && byLine(i, f));
    const sel = inv.filter(i => inR(i.d, b));
    const open = sel.filter(i => i.bal > 0 && i.d <= today).sort((x, y) => (x.d < y.d ? -1 : 1)).map(i => Object.assign({ days: Math.round((at(today) - at(i.d)) / 864e5) }, i));
    const later = sel.filter(i => i.bal > 0 && i.d > today);
    const paid = sel.filter(i => !(i.bal > 0) && i.paid);
    const weekEnd = d => { const x = at(d); x.setDate(x.getDate() + (6 - ((x.getDay() + 6) % 7))); return iso(x); };
    const sameDay = paid.filter(i => i.paid <= i.d).length, sameWeek = paid.filter(i => i.paid <= weekEnd(i.d)).length, within7 = paid.filter(i => (at(i.paid) - at(i.d)) / 864e5 <= 7).length;
    return { b, open, totalAr: sum(open, i => i.bal), later: sum(later, i => i.bal), laterCount: later.length, invoices: sel.length, unpaid: sel.filter(i => i.bal > 0).length, sameDay: pc(sameDay, sel.length), sameWeek: pc(sameWeek, sel.length), within7: pc(within7, sel.length) };
  }

  const api = { bounds, sales, phc, ops, ar };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.KPI = api;
})(typeof window !== "undefined" ? window : globalThis);
