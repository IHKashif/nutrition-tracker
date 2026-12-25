/* Nutrition Tracker demo. All data is fictional. */
"use strict";

const COL = {normal: "#3B8B5A", mam: "#D38B22", sam: "#C0443A", teal: "#0F5C5C", coral: "#E46F55", muted: "#9AA4A8", line: "#E6DED2"};
const STATUS = ["Normal", "MAM", "SAM"];
const SCOL = [COL.normal, COL.mam, COL.sam];
const LOCAL_KEY = "nut-demo-subs-v1";
const S = {data: null, user: null, page: null, charts: [], f: {}, child: null, sub: null};
const $ = (q, el = document) => el.querySelector(q);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

/* ---------------------------------------------------------------- dates */
let START, AS_OF_DAY, END_DAY;
const DAY = 864e5;
const toDate = d => new Date(START.getTime() + d * DAY);
const toDay = date => Math.round((date - START) / DAY);
const parseISO = s => new Date(s + "T00:00:00Z");
const iso = d => toDate(d).toISOString().slice(0, 10);
const fmt = d => d == null ? "" : toDate(d).toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric", timeZone: "UTC"});
const month = d => iso(d).slice(0, 7);
const monthLabel = m => new Date(m + "-01T00:00:00Z").toLocaleDateString("en-GB", {month: "short", year: "2-digit", timeZone: "UTC"});
function ageMonths(dobDay, day) {
  const a = toDate(dobDay), b = toDate(day);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) m--;
  return m;
}
const ageText = m => m < 24 ? `${m} months` : `${Math.floor(m / 12)} y ${m % 12} m`;

/* ---------------------------------------------------------------- WHO z-scores (same method as nutrition/who.py) */
function lms(y, [L, M, Sg]) { return L === 0 ? Math.log(y / M) / Sg : (Math.pow(y / M, L) - 1) / (L * Sg); }
function valAt(z, [L, M, Sg]) { return L === 0 ? M * Math.exp(Sg * z) : M * Math.pow(1 + L * Sg * z, 1 / L); }
function zRestricted(y, p) {
  let z = lms(y, p);
  if (z > 3) { const a = valAt(3, p), b = valAt(2, p); z = 3 + (y - a) / (a - b); }
  else if (z < -3) { const a = valAt(-3, p), b = valAt(-2, p); z = -3 + (y - a) / (b - a); }
  return z;
}
function whoRow(ind, sex, key) { const t = S.data.who[ind][sex]; return t.lms[key - t.start]; }
function zscores(w, h, ageDays, sex) {
  const out = {whz: null, haz: null, waz: null};
  if (ageDays < 0 || ageDays > 1856) return out;
  if (w > 0) out.waz = +zRestricted(w, whoRow("wfa", sex, ageDays)).toFixed(2);
  if (h > 0) out.haz = +lms(h, whoRow("lhfa", sex, ageDays)).toFixed(2);
  if (w > 0 && h > 0) {
    const row = whoRow(ageDays < 731 ? "wfl" : "wfh", sex, Math.round(h * 10));
    if (row) out.whz = +zRestricted(w, row).toFixed(2);
  }
  return out;
}
function classify(whz, muac, months) {
  const R = S.data.rules, useMuac = muac != null && months >= R.muac_from_months;
  if (whz == null && !useMuac) return null;
  if ((whz != null && whz < R.whz_sam) || (useMuac && muac < R.muac_sam)) return 2;
  if ((whz != null && whz < R.whz_mam) || (useMuac && muac < R.muac_mam)) return 1;
  return 0;
}
function reasonText(whz, muac, months) {
  const R = S.data.rules, p = [];
  if (whz != null && whz < R.whz_mam) p.push(`WHZ ${whz > 0 ? "+" : ""}${whz.toFixed(2)}`);
  if (muac != null && months >= R.muac_from_months && muac < R.muac_mam) p.push(`MUAC ${muac} mm`);
  return p.join(" and ");
}
const interval = s => s === 1 ? S.data.rules.revisit_mam : S.data.rules.revisit_normal;
const entitlement = s => S.data.rules.entitlements[STATUS[s]];

/* ---------------------------------------------------------------- data model */
function build(data) {
  S.data = data;
  START = parseISO(data.meta.start);
  AS_OF_DAY = toDay(parseISO(data.meta.as_of));
  END_DAY = toDay(parseISO(data.meta.end));
  const kids = data.children.map((r, i) => ({i, id: r[0], name: r[1], sex: r[2], dob: toDay(parseISO(r[3])), fam: r[4], mother: r[5], site: r[6]}));
  data.kids = kids;
  data.byId = new Map(kids.map(k => [k.id, k]));
  data.byFam = new Map();
  kids.forEach(k => { if (!data.byFam.has(k.fam)) data.byFam.set(k.fam, []); data.byFam.get(k.fam).push(k); });
  data.V = kids.map(() => []);
  data.vis = data.visits.map(r => {
    const v = {c: r[0], day: r[1], w: r[2], h: r[3], muac: r[4], whz: r[5], haz: r[6], waz: r[7], s: r[8], plw: r[9], deo: r[10], typed: r[11], flag: r[12]};
    data.V[v.c].push(v);
    return v;
  });
  data.refs = data.referrals.map(r => ({c: r[0], day: r[1], back: r[2], backStatus: r[3], reason: r[4]}));
  data.eps = data.episodes.map(r => ({c: r[0], start: r[1], end: r[2], outcome: r[3], visits: r[4]}));
  data.sitesById = new Map(data.sites.map((s, i) => [s.site_id, i]));
  data.orgName = Object.fromEntries(data.orgs.map(o => [o.org_id, o.name]));
  loadLocal();
}
function loadLocal() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]"); } catch (e) { list = []; }
  S.local = list;
  for (const v of list) {
    const k = S.data.byId.get(v.id);
    if (!k || S.data.V[k.i].some(x => x.local && x.day === v.day)) continue;
    const row = {...v, c: k.i, local: true};
    S.data.V[k.i].push(row);
    S.data.V[k.i].sort((a, b) => a.day - b.day);
  }
}
function saveLocal(entry) {
  S.local.push(entry);
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(S.local)); } catch (e) { /* storage may be unavailable */ }
}

/* scope: which sites this account may see */
function allowedSites(u) {
  const sites = S.data.sites;
  const ok = sites.map((s, i) => {
    if (u.role === "wfp_admin" || u.role === "wfp_programme") return true;
    if (u.role === "wfp_area") return s.area === u.scope;
    if (u.role === "cp") return s.org_id === u.scope;
    if (u.role === "data_entry") return s.site_id === u.site_id;
    return false;
  });
  return new Set(ok.map((b, i) => b ? i : -1).filter(i => i >= 0));
}
const PAGES = {
  wfp_admin: ["overview", "children", "followups", "quality", "reports"],
  wfp_programme: ["overview", "children", "followups", "quality", "reports"],
  wfp_area: ["overview", "children", "followups", "reports"],
  cp: ["overview", "children", "followups", "reports"],
  data_entry: ["capture", "children", "mine"],
};
const PAGE_NAME = {overview: "Overview", children: "Child history", followups: "Follow-ups", quality: "Data quality", reports: "Reports", capture: "New visit", mine: "My visits"};
const ROLE_NAME = {wfp_admin: "WFP admin", wfp_programme: "WFP nutrition programme", wfp_area: "WFP area office", cp: "Partner organisation", data_entry: "Data entry operator"};

/* ---------------------------------------------------------------- shell */
function destroyCharts() { S.charts.forEach(c => c.destroy()); S.charts = []; }
function chart(el, cfg) {
  if (typeof Chart === "undefined") { el.innerHTML = '<p class="muted">Charts need an internet connection (Chart.js).</p>'; return; }
  Chart.defaults.font.family = '"Nunito Sans", system-ui, sans-serif';
  Chart.defaults.color = "#66737A";
  const c = document.createElement("canvas");
  el.innerHTML = ""; el.appendChild(c);
  S.charts.push(new Chart(c, cfg));
}

const growthIcon = (size = 26, stroke = "currentColor") => `<svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
  <rect x="2" y="2" width="28" height="28" rx="9" stroke="${stroke}" stroke-width="2"/>
  <path d="M7 23c4-1 6-4 8.5-8S21 9 25 8.5" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="15.5" cy="15" r="2.2" fill="${stroke}"/></svg>`;

function signIn() {
  destroyCharts();
  S.user = null;
  const u = S.data.users, groups = [
    ["WFP", u.filter(x => x.role.startsWith("wfp"))],
    ["Partner organisations (see only their own sites)", u.filter(x => x.role === "cp")],
    ["Data entry (ODK-style visit form)", u.filter(x => x.role === "data_entry").filter((x, i, a) => a.findIndex(y => y.site_id === x.site_id) === i).slice(0, 4)],
  ];
  $("#app").innerHTML = `<div class="signin"><div class="signin-card">
    <div class="signin-side">${growthIcon(40, "#fff")}
      <h1>Nutrition Tracker</h1>
      <p>Screening children under five at nutrition sites: weight, height and MUAC, WHO z-scores, MAM and SAM status, follow-up visits and referrals.</p>
      <p>Each account sees a different part of the system. All people, sites and numbers are fictional.</p>
      <svg class="curve" viewBox="0 0 300 90" preserveAspectRatio="none" width="100%" height="90"><path d="M0 80 C60 75 90 60 130 45 S220 15 300 10" stroke="#fff" stroke-width="2" fill="none"/><path d="M0 88 C60 84 90 72 130 60 S220 34 300 28" stroke="#fff" stroke-width="1" fill="none" stroke-dasharray="4 4"/></svg>
    </div>
    <div class="signin-main"><h2>Sign in with a demo account</h2>
      <p class="muted" style="margin:0 0 6px">Type an email or pick one below. No password needed.</p>
      <form id="sf" class="filters" style="margin-top:8px"><input id="se" type="email" placeholder="name@organisation.example" style="flex:1" autocomplete="off"><button class="btn primary">Sign in</button></form>
      <div id="serr" class="err hidden" style="margin-top:8px"></div>
      ${groups.map(([label, list]) => `<div class="role-label">${label}</div>` + list.map(x => `<button class="acct" data-e="${esc(x.email)}"><span><b>${esc(x.name)}</b><small>${esc(x.email)}</small></span><span class="chip st">${esc(roleScope(x))}</span></button>`).join("")).join("")}
    </div></div></div>`;
  const go = email => {
    const user = S.data.users.find(x => x.email.toLowerCase() === email.trim().toLowerCase());
    if (!user) { const e = $("#serr"); e.textContent = "That email is not one of the demo accounts."; e.classList.remove("hidden"); return; }
    S.user = user; S.sites = allowedSites(user);
    S.f = {from: 0, to: END_DAY, site: "all", preset: "all"};
    try { sessionStorage.setItem("nut-user", user.email); } catch (e) {}
    nav(PAGES[user.role][0]);
  };
  $("#sf").onsubmit = e => { e.preventDefault(); go($("#se").value); };
  document.querySelectorAll(".acct").forEach(b => b.onclick = () => go(b.dataset.e));
}
function roleScope(x) {
  if (x.role === "cp") return S.data.orgName[x.scope];
  if (x.role === "wfp_area") return `${x.scope} area`;
  if (x.role === "data_entry") return `Site ${x.site_id}`;
  return ROLE_NAME[x.role];
}

function nav(page, arg) {
  destroyCharts();
  S.page = page;
  const pages = PAGES[S.user.role];
  $("#app").innerHTML = `<header class="top"><div class="top-in">
      <div class="brand">${growthIcon()} Nutrition Tracker</div>
      <nav class="tabs">${pages.map(p => `<button data-p="${p}" class="${p === page ? "on" : ""}">${PAGE_NAME[p]}</button>`).join("")}</nav>
      <div class="who"><span><b>${esc(S.user.name)}</b><br>${esc(roleScope(S.user))}</span><button class="btn" id="out">Sign out</button></div>
    </div></header><main id="main"></main>
    <footer class="foot">Portfolio demo with fictional data (Jan 2021 to Dec 2022). Z-scores use the WHO Child Growth Standards. Not affiliated with WFP, UNICEF or UNHCR. <a href="https://github.com/IHKashif/nutrition-tracker">Code on GitHub</a></footer>`;
  document.querySelectorAll("nav.tabs button").forEach(b => b.onclick = () => nav(b.dataset.p));
  $("#out").onclick = () => { try { sessionStorage.removeItem("nut-user"); } catch (e) {} signIn(); };
  ({overview, children: childPage, followups, quality, reports, capture, mine})[page](arg);
  window.scrollTo(0, 0);
}

/* ---------------------------------------------------------------- shared helpers */
const kidOk = k => S.sites.has(k.site);
const siteName = i => { const s = S.data.sites[i]; return `${s.site_id} · Camp ${s.camp}`; };
const chip = s => s == null ? '<span class="chip sg">Not classified</span>' : `<span class="chip s${s}">${STATUS[s]}</span>`;
const zfmt = z => z == null ? '<span class="muted">n/a</span>' : (z > 0 ? "+" : "") + z.toFixed(2);
function filterBar(onChange, withSite = true) {
  const sites = [...S.sites];
  const presets = [["all", "Jan 2021 to Dec 2022"], ["2022", "2022"], ["2021", "2021"], ["q4", "Last 3 months"], ["custom", "Custom dates"]];
  const html = `<div class="filters">
    <select id="fp">${presets.map(([v, l]) => `<option value="${v}" ${S.f.preset === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <input type="date" id="ff" value="${iso(S.f.from)}" min="${S.data.meta.start}" max="${S.data.meta.end}" class="${S.f.preset === "custom" ? "" : "hidden"}">
    <input type="date" id="ft" value="${iso(S.f.to)}" min="${S.data.meta.start}" max="${S.data.meta.end}" class="${S.f.preset === "custom" ? "" : "hidden"}">
    ${withSite && sites.length > 1 ? `<select id="fs"><option value="all">All sites (${sites.length})</option>${sites.map(i => `<option value="${i}" ${String(S.f.site) === String(i) ? "selected" : ""}>${siteName(i)}</option>`).join("")}</select>` : ""}
  </div>`;
  setTimeout(() => {
    const p = $("#fp");
    if (!p) return;
    p.onchange = () => {
      S.f.preset = p.value;
      const y21 = toDay(parseISO("2021-01-01")), y22 = toDay(parseISO("2022-01-01"));
      if (p.value === "all") [S.f.from, S.f.to] = [0, END_DAY];
      if (p.value === "2021") [S.f.from, S.f.to] = [0, y22 - 1];
      if (p.value === "2022") [S.f.from, S.f.to] = [y22, END_DAY];
      if (p.value === "q4") [S.f.from, S.f.to] = [toDay(parseISO("2022-10-01")), END_DAY];
      onChange();
    };
    const f = $("#ff"), t = $("#ft"), s = $("#fs");
    if (f) f.onchange = () => { S.f.from = toDay(parseISO(f.value)); onChange(); };
    if (t) t.onchange = () => { S.f.to = toDay(parseISO(t.value)); onChange(); };
    if (s) s.onchange = () => { S.f.site = s.value; onChange(); };
  });
  return html;
}
function inFilter(k, day) {
  if (!kidOk(k)) return false;
  if (S.f.site !== "all" && String(k.site) !== String(S.f.site)) return false;
  return day >= S.f.from && day <= S.f.to;
}
function csvDownload(name, header, rows) {
  const q = v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = [header, ...rows].map(r => r.map(q).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], {type: "text/csv"}));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function table(header, rows, onClick) {
  return `<div class="tablewrap"><table><thead><tr>${header.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="${onClick ? "click" : ""} ${r.cls || ""}" data-i="${i}">${r.cells.map(c => `<td>${c}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${header.length}" class="muted">Nothing to show for this selection.</td></tr>`}
  </tbody></table></div>`;
}
function bindRows(el, rows, fn) { el.querySelectorAll("tr.click").forEach(tr => tr.onclick = () => fn(rows[+tr.dataset.i])); }
const kidLink = k => `<b>${esc(k.name)}</b><br><span class="mono muted">${k.id}</span>`;
const mom = k => S.data.mothers[k.mother] || ["", "", "", ""];

/* ---------------------------------------------------------------- overview */
function overview() {
  const m = $("#main");
  m.innerHTML = `<div class="page-head"><div><h1>Overview</h1><p>${S.sites.size === S.data.sites.length ? "All 10 nutrition sites" : [...S.sites].map(siteName).join(", ")}</p></div>${filterBar(overview)}</div>
    <div class="kpis" id="kpis"></div>
    <div class="grid g2">
      <div class="card"><h3>Children seen each month</h3><p class="sub">By their status at the month's last visit</p><div class="chart" id="c1"></div></div>
      <div class="card"><h3>Share of visits with MAM</h3><p class="sub">Monsoon months (June to September) shaded</p><div class="chart" id="c2"></div></div>
      <div class="card"><h3>MAM by site</h3><p class="sub">Share of visits with MAM, and SAM referrals</p><div class="chart" id="c3"></div></div>
      <div class="card"><h3>MAM by age and sex</h3><p class="sub">Share of visits with MAM</p><div class="chart" id="c4"></div></div>
      <div class="card"><h3>How MAM episodes ended</h3><p class="sub">Episodes that started in the period</p><div class="chart" id="c5"></div></div>
      <div class="card"><h3>Camp map</h3><p class="sub">Share of visits with MAM, by camp (schematic, not to scale)</p><div id="map"></div></div>
      <div class="card"><h3>Mothers (contact points)</h3><p class="sub">Status at their child's latest visit in the period</p><div class="chart" id="c6"></div></div>
      <div class="card"><h3>Status by area</h3><p class="sub">Visits in the period</p><div id="areas"></div></div>
    </div>`;
  const D = S.data, vis = [], kidsSeen = new Set(), last = new Map();
  for (const k of D.kids) {
    for (const v of D.V[k.i]) if (!v.local && inFilter(k, v.day)) { vis.push([k, v]); kidsSeen.add(k.i); last.set(k.i, v); }
  }
  const nMam = vis.filter(([, v]) => v.s === 1).length;
  const mamKids = new Set(vis.filter(([, v]) => v.s === 1).map(([k]) => k.i)).size;
  const refs = D.refs.filter(r => inFilter(D.kids[r.c], r.day));
  const ended = D.eps.filter(e => e.end != null && inFilter(D.kids[e.c], e.end) || (e.end == null && e.outcome === "Defaulted" && inFilter(D.kids[e.c], e.start)));
  const rec = ended.filter(e => e.outcome === "Recovered").length;
  const denom = ended.filter(e => ["Recovered", "Moved to SAM", "Defaulted"].includes(e.outcome)).length;
  const defaulters = D.kids.filter(k => kidOk(k) && (S.f.site === "all" || String(k.site) === String(S.f.site)) && D.current[k.i] && D.current[k.i][0] === 2).length;
  const k = [["Children seen", kidsSeen.size, ""], ["Visits", vis.length, ""], ["Children with MAM", mamKids, "mam"],
    ["Referred to UNICEF (SAM)", refs.length, "sam"], ["MAM recovery rate", denom ? Math.round(rec / denom * 100) + "%" : "n/a", "normal"],
    ["Defaulters on 31 Dec 2022", defaulters, "coral"]];
  $("#kpis").innerHTML = k.map(([l, n, c]) => `<div class="kpi ${c}"><div class="n">${typeof n === "number" ? n.toLocaleString("en") : n}</div><div class="l">${l}</div></div>`).join("");

  // monthly children by status (last visit in month)
  const months = [];
  for (let d = S.f.from; d <= S.f.to; d += 1) { const mm = month(d); if (months[months.length - 1] !== mm) months.push(mm); }
  const lastInMonth = new Map();
  for (const [k, v] of vis) lastInMonth.set(month(v.day) + "|" + k.i, v.s);
  const counts = months.map(() => [0, 0, 0]);
  for (const [key, s] of lastInMonth) counts[months.indexOf(key.split("|")[0])][s]++;
  chart($("#c1"), {type: "bar", data: {labels: months.map(monthLabel), datasets: STATUS.map((n, i) => ({label: n, data: counts.map(c => c[i]), backgroundColor: SCOL[i], borderRadius: 3}))},
    options: {maintainAspectRatio: false, scales: {x: {stacked: true, grid: {display: false}}, y: {stacked: true, grid: {color: COL.line}}}, plugins: {legend: {position: "bottom"}}}});
  const vm = months.map(mm => { const t = vis.filter(([, v]) => month(v.day) === mm); return t.length ? +(t.filter(([, v]) => v.s === 1).length / t.length * 100).toFixed(1) : null; });
  const monsoon = {id: "monsoon", beforeDraw(c) {
    const {ctx, chartArea: a, scales: {x}} = c; ctx.save(); ctx.fillStyle = "rgba(15,92,92,.06)";
    months.forEach((mm, i) => { const mo = +mm.slice(5); if (mo >= 6 && mo <= 9) { const w = x.getPixelForValue(1) - x.getPixelForValue(0) || 20; ctx.fillRect(x.getPixelForValue(i) - w / 2, a.top, w, a.bottom - a.top); } });
    ctx.restore(); }};
  chart($("#c2"), {type: "line", data: {labels: months.map(monthLabel), datasets: [{label: "MAM %", data: vm, borderColor: COL.mam, backgroundColor: COL.mam, tension: .3, pointRadius: 2}]},
    options: {maintainAspectRatio: false, scales: {y: {beginAtZero: true, ticks: {callback: v => v + "%"}, grid: {color: COL.line}}, x: {grid: {display: false}}}, plugins: {legend: {display: false}}}, plugins: [monsoon]});
  const siteIx = [...S.sites];
  const bySite = siteIx.map(i => { const t = vis.filter(([k]) => k.site === i); return t.length ? +(t.filter(([, v]) => v.s === 1).length / t.length * 100).toFixed(1) : 0; });
  const samSite = siteIx.map(i => refs.filter(r => D.kids[r.c].site === i).length);
  chart($("#c3"), {type: "bar", data: {labels: siteIx.map(i => S.data.sites[i].site_id), datasets: [
      {label: "MAM % of visits", data: bySite, backgroundColor: COL.mam, borderRadius: 4, yAxisID: "y"},
      {label: "SAM referrals", data: samSite, backgroundColor: COL.sam, borderRadius: 4, yAxisID: "y2"}]},
    options: {maintainAspectRatio: false, scales: {y: {beginAtZero: true, ticks: {callback: v => v + "%"}, grid: {color: COL.line}}, y2: {beginAtZero: true, position: "right", grid: {display: false}}, x: {grid: {display: false}}}, plugins: {legend: {position: "bottom"}}}});
  const bands = [[0, 5, "0-5 m"], [6, 11, "6-11 m"], [12, 23, "12-23 m"], [24, 35, "24-35 m"], [36, 47, "36-47 m"], [48, 59, "48-59 m"]];
  const ageRate = sex => bands.map(([a, b]) => { const t = vis.filter(([k, v]) => k.sex === sex && (m => m >= a && m <= b)(ageMonths(k.dob, v.day))); return t.length ? +(t.filter(([, v]) => v.s === 1).length / t.length * 100).toFixed(1) : 0; });
  chart($("#c4"), {type: "bar", data: {labels: bands.map(b => b[2]), datasets: [{label: "Boys", data: ageRate("M"), backgroundColor: COL.teal, borderRadius: 4}, {label: "Girls", data: ageRate("F"), backgroundColor: COL.coral, borderRadius: 4}]},
    options: {maintainAspectRatio: false, scales: {y: {beginAtZero: true, ticks: {callback: v => v + "%"}, grid: {color: COL.line}}, x: {grid: {display: false}}}, plugins: {legend: {position: "bottom"}}}});
  const started = D.eps.filter(e => inFilter(D.kids[e.c], e.start));
  const outs = ["Recovered", "Moved to SAM", "Defaulted", "Ongoing", "Turned five"];
  chart($("#c5"), {type: "doughnut", data: {labels: outs, datasets: [{data: outs.map(o => started.filter(e => e.outcome === o).length), backgroundColor: [COL.normal, COL.sam, COL.coral, COL.mam, COL.muted], borderWidth: 0}]},
    options: {maintainAspectRatio: false, cutout: "62%", plugins: {legend: {position: "right"}}}});
  const momLast = new Map();
  for (const [kk, v] of last) momLast.set(D.kids[kk].mother, v.plw);
  const plw = D.rules.plw.map((p, i) => [...momLast.values()].filter(x => x === i).length);
  chart($("#c6"), {type: "doughnut", data: {labels: D.rules.plw, datasets: [{data: plw, backgroundColor: [COL.coral, COL.teal, "#7A4E8C", "#D9D2C6"], borderWidth: 0}]},
    options: {maintainAspectRatio: false, cutout: "62%", plugins: {legend: {position: "right"}}}});
  // camp map
  const byCamp = {};
  for (const [kk, v] of vis) { const c = D.sites[kk.site].camp; byCamp[c] = byCamp[c] || [0, 0]; byCamp[c][0]++; if (v.s === 1) byCamp[c][1]++; }
  const shade = r => r == null ? null : r < 6 ? "#7FB38F" : r < 9 ? "#E2B65E" : r < 12 ? "#D38B22" : "#B5562B";
  $("#map").innerHTML = `<div class="map">${Array.from({length: 32}, (_, i) => i + 1).map(c => { const b = byCamp[c]; const r = b ? b[1] / b[0] * 100 : null;
    return `<div class="camp ${b ? "has" : ""}" style="${b ? `background:${shade(r)}` : ""}" title="Camp ${c}${b ? `: ${r.toFixed(1)}% MAM, ${b[0]} visits` : ": no site in this selection"}"><b>${c}</b>${b ? r.toFixed(0) + "%" : ""}</div>`; }).join("")}</div>
    <div class="legend"><span><i style="background:#7FB38F"></i>under 6%</span><span><i style="background:#E2B65E"></i>6-9%</span><span><i style="background:#D38B22"></i>9-12%</span><span><i style="background:#B5562B"></i>12% or more</span><span><i style="background:#F1ECE4"></i>no site</span></div>`;
  const areas = {};
  for (const [kk, v] of vis) { const a = D.sites[kk.site].area; areas[a] = areas[a] || [0, 0, 0]; areas[a][v.s]++; }
  $("#areas").innerHTML = table(["Area", "Visits", "Normal", "MAM", "SAM"], Object.entries(areas).map(([a, c]) => ({cells: [a, (c[0] + c[1] + c[2]).toLocaleString("en"), c[0].toLocaleString("en"), c[1], c[2]]})));
}

/* ---------------------------------------------------------------- child history */
function childPage(id) {
  const m = $("#main");
  m.innerHTML = `<div class="page-head"><div><h1>Child history</h1><p>Search by child ID, child's name or mother's phone number.</p></div></div>
    <div style="max-width:760px"><div class="search">${growthIcon(22, COL.teal)}<input id="q" placeholder="e.g. IND-0000123, Fatema, or 01712" autocomplete="off"><button class="btn primary" id="qb">Open</button></div>
    <div id="sg"></div><div class="examples" id="ex"></div></div><div id="prof"></div>`;
  const D = S.data, pool = D.kids.filter(k => kidOk(k) && D.V[k.i].length);
  const q = $("#q");
  const find = text => {
    const t = text.trim().toLowerCase(), digits = t.replace(/\D/g, "");
    if (!t) return [];
    return pool.filter(k => k.id.toLowerCase().includes(t) || (digits.length >= 3 && k.id.includes(digits)) || k.name.toLowerCase().includes(t) ||
      (digits.length >= 4 && mom(k)[1].replace(/\D/g, "").includes(digits))).slice(0, 8);
  };
  q.oninput = () => {
    const res = find(q.value);
    $("#sg").innerHTML = res.length ? `<div class="suggest">${res.map(k => { const v = D.V[k.i][D.V[k.i].length - 1]; return `<button data-id="${k.id}"><span><b>${esc(k.name)}</b> <span class="mono muted">${k.id}</span><br><small class="muted">Mother ${esc(mom(k)[0])} · ${esc(mom(k)[1])}</small></span>${chip(v.s)}</button>`; }).join("")}</div>` :
      (q.value.trim().length > 2 ? '<div class="suggest"><button disabled>No child in your sites matches that.</button></div>' : "");
    document.querySelectorAll(".suggest button[data-id]").forEach(b => b.onclick = () => openChild(b.dataset.id));
  };
  q.onkeydown = e => { if (e.key === "Enter") { const r = find(q.value); if (r[0]) openChild(r[0].id); } };
  $("#qb").onclick = () => { const r = find(q.value); if (r[0]) openChild(r[0].id); };
  // examples to try
  const ex = [];
  const okIx = new Set(pool.map(k => k.i));
  const rec = D.eps.find(e => okIx.has(e.c) && e.outcome === "Recovered" && e.visits >= 3); if (rec) ex.push(["Recovered from MAM", D.kids[rec.c].id]);
  const back = D.refs.find(r => okIx.has(r.c) && r.back != null); if (back) ex.push(["Referred to UNICEF, came back", D.kids[back.c].id]);
  const away = D.refs.find(r => okIx.has(r.c) && r.back == null); if (away) ex.push(["Still with UNICEF care", D.kids[away.c].id]);
  const def = pool.find(k => D.current[k.i] && D.current[k.i][0] === 2 && D.V[k.i].length > 4); if (def) ex.push(["Defaulter", def.id]);
  const young = pool.find(k => ageMonths(k.dob, D.V[k.i][0].day) < 3 && D.V[k.i].length > 15); if (young) ex.push(["Followed from birth", young.id]);
  $("#ex").innerHTML = `<span class="muted" style="align-self:center">Try:</span>` + ex.map(([l, i]) => `<button data-id="${i}">${l}</button>`).join("");
  document.querySelectorAll("#ex button").forEach(b => b.onclick = () => openChild(b.dataset.id));
  if (id) openChild(id);
}
function openChild(id) {
  const D = S.data, k = D.byId.get(id);
  $("#sg").innerHTML = ""; $("#q").value = id;
  if (!k || !kidOk(k)) { $("#prof").innerHTML = `<div class="err" style="margin-top:16px">No child with ID ${esc(id)} in your sites.</div>`; return; }
  destroyCharts();
  const V = D.V[k.i], last = V[V.length - 1], cur = D.current[k.i], [mName, mPhone, mDob, fam] = mom(k);
  const site = D.sites[k.site], sibs = (D.byFam.get(k.fam) || []).filter(x => x.i !== k.i);
  const ageNow = ageMonths(k.dob, Math.min(AS_OF_DAY, last.day));
  const state = cur ? D.rules.states[cur[0]] : "Active";
  const stateCls = {Active: "st", "Missed last visit": "s1", Defaulter: "sc", "With UNICEF care": "s2", "Turned five": "sg"}[state];
  const refs = D.refs.filter(r => r.c === k.i);
  $("#prof").innerHTML = `<div class="profile-head">
      <div class="card idcard"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><span class="mono muted">${k.id}</span><h2>${esc(k.name)}</h2></div>
        <div style="text-align:right">${chip(last.s)}<div style="margin-top:6px"><span class="chip ${stateCls}">${state}</span></div></div></div>
        <div class="facts">
          <div><small>Sex</small><b>${k.sex === "M" ? "Boy" : "Girl"}</b></div>
          <div><small>Date of birth</small><b>${fmt(k.dob)}</b></div>
          <div><small>Age at last visit</small><b>${ageText(ageMonths(k.dob, last.day))}</b></div>
          <div><small>Site</small><b>${site.site_id} · Camp ${site.camp}</b></div>
          <div><small>Run by</small><b>${esc(D.orgName[site.org_id])}</b></div>
          <div><small>Visits</small><b>${V.length}</b> <span class="muted">since ${fmt(V[0].day)}</span></div>
          <div><small>Last visit</small><b>${fmt(last.day)}</b></div>
          <div><small>Entitlement</small><b>${last.s === 2 ? "Referred to UNICEF" : entitlement(last.s)}</b></div>
          <div><small>Next visit</small><b>${last.s === 2 ? "When back from UNICEF care" : fmt(last.day + interval(last.s))}</b>${cur && cur[2] > 0 && cur[0] !== 3 && cur[0] !== 4 ? ` <span class="chip sc">${cur[2]} days overdue</span>` : ""}</div>
        </div></div>
      <div class="card mother"><h3>Mother (contact point)</h3>
        <div class="facts" style="grid-template-columns:1fr 1fr">
          <div><small>Name</small><b>${esc(mName)}</b></div><div><small>Individual ID</small><b class="mono">${k.mother}</b></div>
          <div><small>Phone</small><b><a href="tel:${esc(mPhone.replace(/\s/g, ""))}">${esc(mPhone)}</a></b></div>
          <div><small>At last visit</small><b>${esc(D.rules.plw[last.plw] || "")}</b></div>
          <div><small>Household</small><b class="mono">${esc(fam)}</b></div><div><small>Age</small><b>${mDob ? Math.floor((parseISO(D.meta.as_of) - parseISO(mDob)) / (365.25 * DAY)) : ""}</b></div>
        </div>
        <div class="role-label">Other children in the household</div>
        <div class="sibs">${sibs.length ? sibs.map(s => `<button data-id="${s.id}" ${D.V[s.i].length && kidOk(s) ? "" : "disabled"}>${esc(s.name.split(" ")[0])} · ${s.sex === "M" ? "boy" : "girl"}, born ${toDate(s.dob).getUTCFullYear()}${D.V[s.i].length ? "" : " (no visits)"}</button>`).join("") : '<span class="muted">None registered</span>'}</div>
      </div></div>
    <div class="grid g3">
      <div class="card"><h3>Weight for age</h3><p class="sub">Against WHO lines for ${k.sex === "M" ? "boys" : "girls"}: median, -2 and -3 SD</p><div class="chart" id="p1"></div></div>
      <div class="card"><h3>Weight for height (WHZ)</h3><p class="sub">Below -2 is MAM, below -3 is SAM</p><div class="chart" id="p2"></div></div>
      <div class="card"><h3>MUAC</h3><p class="sub">Below 125 mm is MAM, below 115 mm is SAM (from 6 months)</p><div class="chart" id="p3"></div></div>
    </div>
    <div class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h3>Visit history</h3><button class="btn" id="dl">Download CSV</button></div>
      <div id="tl"></div></div>`;
  document.querySelectorAll(".sibs button[data-id]").forEach(b => b.onclick = () => openChild(b.dataset.id));
  // timeline with missed visits and referral events
  const rows = [];
  V.forEach((v, idx) => {
    const age = ageMonths(k.dob, v.day);
    rows.push({cls: v.local ? "event" : "", cells: [fmt(v.day), ageText(age), v.w ?? "", v.h ?? '<span class="muted">not used</span>', v.muac ?? "", zfmt(v.whz), zfmt(v.haz), zfmt(v.waz), chip(v.s) + (v.flag ? ' <span class="chip sc" title="This visit has a data quality flag">checked</span>' : "") + (v.local ? ' <span class="chip st">added in this browser</span>' : ""),
      v.s === 2 ? "Referred to UNICEF care centre" : entitlement(v.s)], raw: [iso(v.day), age, v.w, v.h, v.muac, v.whz, v.haz, v.waz, STATUS[v.s], v.s === 2 ? "Referred to UNICEF care centre" : entitlement(v.s)]});
    const ref = refs.find(r => r.day === v.day);
    if (ref) rows.push({cls: "event", cells: [fmt(v.day), "", `<b>Referred to ${esc(site.care_centre)}</b>`, "", "", "", "", "", `<span class="muted">${esc(ref.reason)}</span>`, ""], raw: [iso(v.day), "", "", "", "", "", "", "", "Referred", site.care_centre]});
    const nxt = V[idx + 1];
    if (ref && nxt) rows.push({cls: "event", cells: [fmt(nxt.day), "", `<b>Back from UNICEF care after ${nxt.day - v.day} days</b>`, "", "", "", "", "", "", ""], raw: [iso(nxt.day), "", "", "", "", "", "", "", "Returned", ""]});
    if (v.s !== 2) {
      let due = v.day + interval(v.s), n = 0;
      const until = nxt ? nxt.day : AS_OF_DAY;
      while (due + D.rules.missed_after_days < until && ageMonths(k.dob, due) <= D.rules.max_age_months) {
        n++; if (!nxt && n > 2) break;
        rows.push({cls: "missed", cells: [fmt(due), "", "Missed visit", "", "", "", "", "", "", ""], raw: [iso(due), "", "", "", "", "", "", "", "Missed visit", ""]});
        due += interval(v.s);
      }
    }
  });
  rows.sort((a, b) => a.raw[0] < b.raw[0] ? -1 : a.raw[0] > b.raw[0] ? 1 : 0);
  rows.reverse();
  $("#tl").innerHTML = table(["Date", "Age", "Weight kg", "Height cm", "MUAC mm", "WHZ", "HAZ", "WAZ", "Status", "Entitlement"], rows);
  $("#dl").onclick = () => csvDownload(`${k.id}_history.csv`, ["date", "age_months", "weight_kg", "height_cm", "muac_mm", "whz", "haz", "waz", "status", "entitlement"], rows.map(r => r.raw).reverse());
  // charts
  const pts = V.map(v => ({x: +(ageMonths(k.dob, v.day) + ((toDate(v.day).getUTCDate() - toDate(k.dob).getUTCDate() + 30) % 30) / 30).toFixed(2), y: v.w, s: v.s}));
  const curve = z => Array.from({length: 61}, (_, mo) => ({x: mo, y: +valAt(z, whoRow("wfa", k.sex, Math.min(1856, Math.round(mo * 30.4375)))).toFixed(2)}));
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map(p => p.x))) - 2), x1 = Math.min(60, Math.ceil(Math.max(...pts.map(p => p.x))) + 2);
  const line = (z, c, dash) => ({type: "line", label: z === 0 ? "WHO median" : `${z} SD`, data: curve(z).filter(p => p.x >= x0 && p.x <= x1), borderColor: c, borderWidth: 1.5, borderDash: dash, pointRadius: 0, fill: false});
  chart($("#p1"), {type: "scatter", data: {datasets: [{label: "Weight", data: pts, pointBackgroundColor: pts.map(p => SCOL[p.s]), pointRadius: 4, showLine: true, borderColor: "#1F2A2E", borderWidth: 1},
      line(0, COL.normal, []), line(-2, COL.mam, [5, 4]), line(-3, COL.sam, [5, 4])]},
    options: {maintainAspectRatio: false, scales: {x: {type: "linear", min: x0, max: x1, title: {display: true, text: "Age (months)"}, grid: {color: COL.line}}, y: {title: {display: true, text: "kg"}, grid: {color: COL.line}}}, plugins: {legend: {display: false}}}});
  const labels = V.map(v => fmt(v.day));
  const band = (lo, hi, color) => ({id: "b" + lo, beforeDraw(c) { const {ctx, chartArea: a, scales: {y}} = c; const t = Math.max(y.getPixelForValue(hi), a.top), b = Math.min(y.getPixelForValue(lo), a.bottom); if (b > t) { ctx.save(); ctx.fillStyle = color; ctx.fillRect(a.left, t, a.right - a.left, b - t); ctx.restore(); } }});
  chart($("#p2"), {type: "line", data: {labels, datasets: [{label: "WHZ", data: V.map(v => v.whz), borderColor: "#1F2A2E", borderWidth: 1.5, pointBackgroundColor: V.map(v => SCOL[v.s]), pointRadius: 4, spanGaps: true, tension: .2}]},
    options: {maintainAspectRatio: false, scales: {y: {suggestedMin: -4, suggestedMax: 1, grid: {color: COL.line}}, x: {ticks: {maxTicksLimit: 6}, grid: {display: false}}}, plugins: {legend: {display: false}}},
    plugins: [band(-10, -3, "rgba(192,68,58,.10)"), band(-3, -2, "rgba(211,139,34,.12)")]});
  const mu = V.map(v => ageMonths(k.dob, v.day) >= 6 ? v.muac : null);
  chart($("#p3"), {type: "line", data: {labels, datasets: [{label: "MUAC", data: mu, borderColor: "#1F2A2E", borderWidth: 1.5, pointBackgroundColor: V.map(v => SCOL[v.s]), pointRadius: 4, spanGaps: true, tension: .2}]},
    options: {maintainAspectRatio: false, scales: {y: {suggestedMin: 100, suggestedMax: 160, grid: {color: COL.line}}, x: {ticks: {maxTicksLimit: 6}, grid: {display: false}}}, plugins: {legend: {display: false}}},
    plugins: [band(0, 115, "rgba(192,68,58,.10)"), band(115, 125, "rgba(211,139,34,.12)")]});
  $("#prof").scrollIntoView({behavior: "smooth", block: "start"});
}

/* ---------------------------------------------------------------- follow-ups */
function followups(tab = "missed") {
  const D = S.data, m = $("#main");
  const tabs = [["due", "Due in the next 7 days"], ["missed", "Missed last visit"], ["defaulters", "Defaulters"], ["unicef", "With UNICEF care"], ["back", "Back from UNICEF"]];
  const pool = D.kids.filter(k => kidOk(k) && D.current[k.i]);
  let rows = [], header = [];
  const lastV = k => D.V[k.i][D.V[k.i].length - 1];
  const contact = k => `${esc(mom(k)[0])}<br><span class="muted">${esc(mom(k)[1])}</span>`;
  if (tab === "due" || tab === "missed" || tab === "defaulters") {
    const want = {due: 0, missed: 1, defaulters: 2}[tab];
    let list = pool.filter(k => D.current[k.i][0] === want);
    if (tab === "due") list = list.filter(k => D.current[k.i][1] != null && D.current[k.i][1] <= AS_OF_DAY + 7);
    list.sort((a, b) => (D.current[a.i][1] ?? 0) - (D.current[b.i][1] ?? 0));
    header = ["Child", "Mother and phone", "Site", "Last visit", "Status", tab === "due" ? "Due" : "Due date", tab === "due" ? "" : "Overdue"];
    rows = list.map(k => ({k, cells: [kidLink(k), contact(k), siteName(k.site), fmt(lastV(k).day), chip(lastV(k).s), fmt(D.current[k.i][1]), tab === "due" ? "" : `<span class="chip sc">${D.current[k.i][2]} days</span>`]}));
  } else if (tab === "unicef") {
    const list = D.refs.filter(r => r.back == null && kidOk(D.kids[r.c])).sort((a, b) => a.day - b.day);
    header = ["Child", "Mother and phone", "Site", "Referred", "Reason", "Care centre", "Days since referral"];
    rows = list.map(r => { const k = D.kids[r.c]; return {k, cells: [kidLink(k), contact(k), siteName(k.site), fmt(r.day), esc(r.reason), esc(D.sites[k.site].care_centre), AS_OF_DAY - r.day]}; });
  } else {
    const list = D.refs.filter(r => r.back != null && kidOk(D.kids[r.c])).sort((a, b) => b.back - a.back);
    header = ["Child", "Site", "Referred", "Back on", "Days away", "Status on return", "Now"];
    rows = list.map(r => { const k = D.kids[r.c]; return {k, cells: [kidLink(k), siteName(k.site), fmt(r.day), fmt(r.back), r.back - r.day, chip(r.backStatus), chip(lastV(k).s)]}; });
  }
  const counts = {due: pool.filter(k => D.current[k.i][0] === 0 && D.current[k.i][1] <= AS_OF_DAY + 7).length, missed: pool.filter(k => D.current[k.i][0] === 1).length,
    defaulters: pool.filter(k => D.current[k.i][0] === 2).length, unicef: D.refs.filter(r => r.back == null && kidOk(D.kids[r.c])).length, back: D.refs.filter(r => r.back != null && kidOk(D.kids[r.c])).length};
  m.innerHTML = `<div class="page-head"><div><h1>Follow-ups</h1><p>As of ${fmt(AS_OF_DAY)}. Normal children come back every ${D.rules.revisit_normal} days, MAM children every ${D.rules.revisit_mam} days. A visit counts as missed ${D.rules.missed_after_days} days after its due date; two missed visits in a row make a defaulter.</p></div></div>
    <div class="subtabs">${tabs.map(([t, l]) => `<button data-t="${t}" class="${t === tab ? "on" : ""}">${l} (${counts[t]})</button>`).join("")}</div>
    <div class="card"><div style="display:flex;justify-content:flex-end;margin-bottom:6px"><button class="btn" id="dl">Download CSV</button></div><div id="ft"></div></div>`;
  document.querySelectorAll(".subtabs button").forEach(b => b.onclick = () => followups(b.dataset.t));
  $("#ft").innerHTML = table(header, rows, true);
  bindRows($("#ft"), rows, r => nav("children", r.k.id));
  $("#dl").onclick = () => csvDownload(`followups_${tab}.csv`, ["child_id", "child_name", "mother", "phone", "site", "last_visit", "last_status", "next_due", "days_overdue"],
    rows.map(r => { const k = r.k, v = lastV(k), c = D.current[k.i]; return [k.id, k.name, mom(k)[0], mom(k)[1], D.sites[k.site].site_id, iso(v.day), STATUS[v.s], c[1] != null ? iso(c[1]) : "", c[2] ?? ""]; }));
}

/* ---------------------------------------------------------------- data quality */
function quality(type = "all") {
  const D = S.data, m = $("#main");
  const kind = f => f.startsWith("Duplicate") ? "Duplicate visit" : f.startsWith("Child ID") ? "Unknown child ID" : f.startsWith("MUAC") ? "MUAC unit" :
    f.startsWith("Height") ? "Height lower than last visit" : f.startsWith("Form said") ? "Form status differs" : /implausible/.test(f) ? "Implausible z-score" : "Other";
  const all = D.issues.filter(r => r[3] == null || S.sites.has(r[3]));
  const types = ["Duplicate visit", "MUAC unit", "Unknown child ID", "Height lower than last visit", "Form status differs", "Implausible z-score"];
  const list = all.filter(r => type === "all" || kind(r[5]) === type);
  const why = {"Duplicate visit": "The same child submitted twice on one day. The first form is kept.",
    "MUAC unit": "A value like 13.4 is centimetres typed into the millimetre field. On the device it made the child look like SAM. The pipeline multiplies by 10.",
    "Unknown child ID": "A typed ID with a wrong digit that matches nobody in the registry.",
    "Height lower than last visit": "Children do not shrink. More than 2 cm below the last visit means a measuring error, so height-based z-scores are not used.",
    "Form status differs": "The status saved on the form does not match the WHO calculation from the same measurements.",
    "Implausible z-score": "Outside WHO's plausible ranges (WHZ beyond ±5, WAZ below -6 or above +5), usually a typing error in weight."};
  m.innerHTML = `<div class="page-head"><div><h1>Data quality</h1><p>Checks the pipeline runs on every submission before it reaches the dashboards.</p></div></div>
    <div class="kpis">${types.map(t => `<div class="kpi coral" style="cursor:pointer" data-t="${t}"><div class="n">${all.filter(r => kind(r[5]) === t).length}</div><div class="l">${t}</div></div>`).join("")}</div>
    ${type !== "all" ? `<div class="note" style="margin-bottom:12px"><b>${type}.</b> ${why[type]} <a href="#" id="clr">Show all</a></div>` : ""}
    <div class="card"><div id="qt"></div></div>`;
  document.querySelectorAll(".kpi[data-t]").forEach(b => b.onclick = () => quality(b.dataset.t));
  if ($("#clr")) $("#clr").onclick = e => { e.preventDefault(); quality(); };
  const rows = list.map(r => ({id: r[1], cells: [fmt(r[2]), `<span class="mono">${r[0]}</span>`, `<span class="mono">${r[1]}</span>`, r[3] != null ? siteName(r[3]) : "", `<span class="muted">${esc(r[4])}</span>`, esc(r[5]),
    r[6] ? `${chip(STATUS.indexOf(r[6]))} → ${r[7] ? chip(STATUS.indexOf(r[7])) : "n/a"}` : "", r[8] ? "Kept (corrected)" : "Excluded"]}));
  $("#qt").innerHTML = table(["Date", "Submission", "Child ID", "Site", "Submitted by", "Issue", "Form → WHO status", "Result"], rows, true);
  bindRows($("#qt"), rows, r => { if (S.data.byId.has(r.id)) nav("children", r.id); });
}

/* ---------------------------------------------------------------- reports */
function reports(type) {
  const D = S.data, m = $("#main");
  type = type || S.f.report || "monthly";
  S.f.report = type;
  const types = [["monthly", "Monthly site report"], ["visits", "Visit list"], ["entitlements", "Entitlement list"], ["mam", "MAM episodes"], ["sam", "SAM referrals"], ["defaulters", "Defaulters"]];
  m.innerHTML = `<div class="page-head"><div><h1>Reports</h1><p>Pick a report and a date range, check the preview, then download the CSV.</p></div>
    <div class="filters"><select id="rt">${types.map(([v, l]) => `<option value="${v}" ${v === type ? "selected" : ""}>${l}</option>`).join("")}</select>${filterBar(() => reports(type))}</div></div>
    <div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:10px;flex-wrap:wrap"><span id="rc" class="muted"></span><button class="btn primary" id="dl">Download CSV</button></div><div id="rp"></div></div>`;
  $("#rt").onchange = e => reports(e.target.value);
  let header = [], rows = [];
  if (type === "monthly") {
    const agg = new Map();
    for (const k of D.kids) for (const v of D.V[k.i]) {
      if (v.local || !inFilter(k, v.day)) continue;
      const key = month(v.day) + "|" + k.site;
      if (!agg.has(key)) agg.set(key, {kids: new Set(), n: 0, s: [0, 0, 0]});
      const a = agg.get(key); a.kids.add(k.i); a.n++; a.s[v.s]++;
    }
    const newMam = new Map(), rec = new Map();
    D.eps.forEach(e => { const k = D.kids[e.c]; if (inFilter(k, e.start)) { const key = month(e.start) + "|" + k.site; newMam.set(key, (newMam.get(key) || 0) + 1); }
      if (e.end != null && e.outcome === "Recovered" && inFilter(k, e.end)) { const key = month(e.end) + "|" + k.site; rec.set(key, (rec.get(key) || 0) + 1); } });
    header = ["month", "site", "camp", "organisation", "children", "visits", "normal", "mam", "sam_referred", "new_mam", "recovered"];
    rows = [...agg.entries()].sort().map(([key, a]) => { const [mm, si] = key.split("|"); const s = D.sites[+si]; return [mm, s.site_id, s.camp, D.orgName[s.org_id], a.kids.size, a.n, a.s[0], a.s[1], a.s[2], newMam.get(key) || 0, rec.get(key) || 0]; });
  } else if (type === "visits" || type === "entitlements") {
    header = type === "visits" ? ["date", "child_id", "name", "sex", "age_months", "weight_kg", "height_cm", "muac_mm", "whz", "haz", "waz", "status", "entitlement", "site", "mother_status"]
      : ["date", "site", "child_id", "child_name", "mother", "phone", "status", "entitlement", "next_visit"];
    for (const k of D.kids) for (const v of D.V[k.i]) {
      if (!inFilter(k, v.day)) continue;
      const ent = v.s === 2 ? "Referred to UNICEF care centre" : entitlement(v.s);
      rows.push(type === "visits" ? [iso(v.day), k.id, k.name, k.sex, ageMonths(k.dob, v.day), v.w, v.h, v.muac, v.whz, v.haz, v.waz, STATUS[v.s], ent, D.sites[k.site].site_id, D.rules.plw[v.plw]]
        : [iso(v.day), D.sites[k.site].site_id, k.id, k.name, mom(k)[0], mom(k)[1], STATUS[v.s], ent, v.s === 2 ? "" : iso(v.day + interval(v.s))]);
    }
    rows.sort((a, b) => a[0] < b[0] ? -1 : 1);
  } else if (type === "mam") {
    header = ["child_id", "name", "site", "started", "ended", "outcome", "mam_visits"];
    rows = D.eps.filter(e => inFilter(D.kids[e.c], e.start)).map(e => { const k = D.kids[e.c]; return [k.id, k.name, D.sites[k.site].site_id, iso(e.start), e.end != null ? iso(e.end) : "", e.outcome, e.visits]; });
  } else if (type === "sam") {
    header = ["child_id", "name", "site", "referred", "reason", "care_centre", "returned", "days_away", "status_on_return"];
    rows = D.refs.filter(r => inFilter(D.kids[r.c], r.day)).map(r => { const k = D.kids[r.c]; return [k.id, k.name, D.sites[k.site].site_id, iso(r.day), r.reason, D.sites[k.site].care_centre, r.back != null ? iso(r.back) : "", r.back != null ? r.back - r.day : "", r.backStatus != null ? STATUS[r.backStatus] : ""]; });
  } else {
    header = ["child_id", "name", "site", "mother", "phone", "last_visit", "last_status", "due_date", "days_overdue"];
    rows = D.kids.filter(k => kidOk(k) && (S.f.site === "all" || String(k.site) === String(S.f.site)) && D.current[k.i] && D.current[k.i][0] === 2).map(k => { const v = D.V[k.i][D.V[k.i].length - 1], c = D.current[k.i]; return [k.id, k.name, D.sites[k.site].site_id, mom(k)[0], mom(k)[1], iso(v.day), STATUS[v.s], iso(c[1]), c[2]]; });
  }
  $("#rc").textContent = `${rows.length.toLocaleString("en")} rows${rows.length > 100 ? ", first 100 shown" : ""}`;
  $("#rp").innerHTML = table(header, rows.slice(0, 100).map(r => ({cells: r.map(c => esc(c ?? ""))})));
  $("#dl").onclick = () => csvDownload(`${type}_${iso(S.f.from)}_${iso(S.f.to)}.csv`, header, rows);
}

/* ---------------------------------------------------------------- capture (data entry operator) */
function capture(prefill) {
  const D = S.data, m = $("#main"), siteIx = [...S.sites][0], site = D.sites[siteIx];
  const kids = D.kids.filter(k => k.site === siteIx && D.V[k.i].length);
  const today = AS_OF_DAY;
  const due = kids.filter(k => { const c = D.current[k.i]; return c && c[0] <= 1 && c[1] != null; }).sort((a, b) => D.current[a.i][1] - D.current[b.i][1]);
  m.innerHTML = `<div class="page-head"><div><h1>New visit</h1><p>${site.site_id}, Camp ${site.camp} · ${esc(D.orgName[site.org_id])}. Works like the ODK Collect form: scan the QR code or type the ID, enter the measurements, and the status is worked out on the spot.</p></div></div>
    <div class="capture">
      <div class="phone"><div class="phone-in"><div class="phone-bar"><span>nutrition_visit_v3</span><span>${site.site_id}</span></div><div class="phone-body" id="form"></div></div></div>
      <div class="grid">
        <div class="card"><h3>Due at this site</h3><p class="sub">Children due by ${fmt(today)}, oldest first</p><div id="due"></div></div>
        <div class="card"><h3>How the status is decided</h3>
          <p style="margin:0 0 8px">WHO cut-offs, children 6 to 59 months:</p>
          <p style="margin:0">${chip(2)} WHZ below -3, or MUAC below 115 mm → referred to the UNICEF care centre</p>
          <p style="margin:6px 0">${chip(1)} WHZ -3 to below -2, or MUAC 115 to 124 mm → MAM entitlement, back in 14 days</p>
          <p style="margin:0">${chip(0)} Otherwise → regular entitlement, back in 28 days</p>
          <p class="muted" style="margin:8px 0 0;font-size:13px">Under 6 months, only weight-for-length is used. Children under 2 are measured lying down.</p></div>
      </div></div>`;
  const dueRows = due.slice(0, 12).map(k => ({k, cells: [kidLink(k), chip(D.V[k.i][D.V[k.i].length - 1].s), fmt(D.current[k.i][1]), `<button class="btn">Use</button>`]}));
  $("#due").innerHTML = table(["Child", "Last status", "Due", ""], dueRows, true);
  bindRows($("#due"), dueRows, r => form(r.k.id, "typed"));
  const form = (id, method) => {
    const k = id ? D.byId.get(id) : null;
    const f = $("#form");
    if (!k) {
      f.innerHTML = `<div class="step">1 · Identify the child</div>
        <button class="btn coral" id="scan" style="width:100%;padding:12px">Scan QR code</button>
        <p class="muted" style="text-align:center;margin:8px 0">or type the individual ID</p>
        <div class="field"><input id="tid" placeholder="IND-0000123" autocomplete="off"></div><button class="btn primary" id="find" style="width:100%">Find child</button>
        <div id="ferr"></div>`;
      $("#scan").onclick = () => { const pick = due[Math.floor(Math.random() * Math.min(due.length, 25))] || kids[0]; form(pick.id, "qr"); };
      const go = () => { const raw = $("#tid").value.match(/\d+/); const t = raw ? `IND-${String(+raw[0]).padStart(7, "0")}` : "";
        const kk = D.byId.get(t);
        $("#ferr").innerHTML = !kk ? `<div class="err" style="margin-top:10px">${esc(t || $("#tid").value)} is not in the registry. Check the digits.</div>` :
          kk.site !== siteIx ? `<div class="err" style="margin-top:10px">${t} belongs to ${siteName(kk.site)}, not this site.</div>` : "";
        if (kk && kk.site === siteIx) form(t, "typed"); };
      $("#find").onclick = go; $("#tid").onkeydown = e => { if (e.key === "Enter") go(); };
      return;
    }
    const V = D.V[k.i], last = V[V.length - 1], [mName, mPhone] = mom(k);
    const lastH = [...V].reverse().find(v => v.h != null);
    f.innerHTML = `<div class="step">1 · Child ${method === "qr" ? "(from QR code)" : "(typed ID)"}</div>
      <div style="background:#FBF8F3;border-radius:14px;padding:10px 12px">
        <b>${esc(k.name)}</b> <span class="mono muted">${k.id}</span><br>
        <span class="muted">${k.sex === "M" ? "Boy" : "Girl"}, born ${fmt(k.dob)} · Mother ${esc(mName)}, ${esc(mPhone)}</span><br>
        <span class="muted">Last visit ${fmt(last.day)}: ${last.w} kg, ${last.h ?? "?"} cm, MUAC ${last.muac ?? "n/a"}</span> ${chip(last.s)}
      </div>
      <div class="step" style="display:flex;justify-content:space-between">2 · Measurements <a href="#" id="ex1" style="text-transform:none;letter-spacing:0">Fill example values</a></div>
      <div class="field"><label>Visit date</label><input type="date" id="vd" value="${iso(today)}" min="${iso(last.day + 1)}"></div>
      <div class="row2"><div class="field"><label>Weight (kg)</label><input id="w" inputmode="decimal" placeholder="e.g. 9.4"></div>
        <div class="field"><label id="hl">Height (cm)</label><input id="h" inputmode="decimal" placeholder="e.g. 78.5"></div></div>
      <div class="field"><label>MUAC (mm)</label><input id="mu" inputmode="numeric" placeholder="e.g. 132"></div>
      <div class="field"><label>Mother's status</label><select id="plw">${D.rules.plw.map((p, i) => `<option value="${i}" ${i === last.plw ? "selected" : ""}>${p}</option>`).join("")}</select></div>
      <div id="res"></div>
      <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" id="back">Cancel</button><button class="btn primary" id="sub" style="flex:1" disabled>Save visit</button></div>`;
    const calc = () => {
      const day = toDay(parseISO($("#vd").value || iso(today)));
      const ad = day - k.dob, months = ageMonths(k.dob, day);
      $("#hl").textContent = ad < 731 ? "Length, lying down (cm)" : "Height, standing (cm)";
      const w = parseFloat($("#w").value), h = parseFloat($("#h").value), mu = parseFloat($("#mu").value);
      const warn = [], errs = [];
      if (V.some(v => v.day === day)) errs.push("This child already has a visit on this date.");
      if (months > D.rules.max_age_months) errs.push("The child is over 59 months on this date.");
      if (mu && mu < 30) warn.push(`MUAC ${mu} looks like centimetres. Enter millimetres (${Math.round(mu * 10)}).`);
      if (h && lastH && h < lastH.h - 2) warn.push(`Height is ${(lastH.h - h).toFixed(1)} cm below the last visit (${lastH.h} cm). Measure again.`);
      const z = zscores(w || 0, h || 0, ad, k.sex);
      if (z.whz != null && Math.abs(z.whz) > 5) warn.push("Weight for height is outside the plausible range. Check the weight.");
      const muUse = mu && mu >= 30 ? mu : null;
      const s = (w && h) || muUse ? classify(z.whz, muUse, months) : null;
      const ok = w && h && !errs.length && !warn.length && s != null;
      $("#res").innerHTML = (errs.length ? `<div class="err" style="margin-top:10px">${errs.join("<br>")}</div>` : "") + (warn.length ? `<div class="warn" style="margin-top:10px">${warn.join("<br>")}</div>` : "") +
        (s != null ? `<div class="result s${s}"><div style="display:flex;justify-content:space-between;align-items:center"><b>${ageText(months)}</b>${chip(s)}</div>
          <div class="zrow"><div><small>WHZ</small><b>${zfmt(z.whz)}</b></div><div><small>HAZ</small><b>${zfmt(z.haz)}</b></div><div><small>WAZ</small><b>${zfmt(z.waz)}</b></div></div>
          ${s ? `<div class="muted" style="font-size:13px">Because of ${esc(reasonText(z.whz, muUse, months))}</div>` : ""}
          <div style="margin-top:6px"><b>${s === 2 ? "Refer to " + esc(site.care_centre) : entitlement(s)}</b><br><span class="muted">${s === 2 ? "No WFP revisit until the child is back from UNICEF care" : "Next visit " + fmt(day + interval(s))}</span></div></div>` : "");
      $("#sub").disabled = !ok;
      return {day, w, h, mu: muUse, z, s, months};
    };
    ["vd", "w", "h", "mu"].forEach(i => $("#" + i).oninput = calc);
    $("#ex1").onclick = e => {
      e.preventDefault();
      const gap = Math.max(14, toDay(parseISO($("#vd").value)) - last.day);
      $("#w").value = (last.w + 0.004 * gap + (Math.random() - .4) * 0.3).toFixed(1);
      $("#h").value = ((lastH ? lastH.h : 70) + 0.025 * gap).toFixed(1);
      $("#mu").value = last.muac != null ? Math.round(last.muac + (Math.random() - .4) * 4) : "";
      calc();
    };
    $("#back").onclick = () => form(null);
    $("#sub").onclick = () => {
      const r = calc();
      if ($("#sub").disabled) return;
      const entry = {id: k.id, day: r.day, w: r.w, h: r.h, muac: r.mu != null ? Math.round(r.mu) : null, whz: r.z.whz, haz: r.z.haz, waz: r.z.waz, s: r.s, plw: +$("#plw").value, typed: method === "typed" ? 1 : 0, flag: 0, by: S.user.email, at: new Date().toISOString()};
      saveLocal(entry);
      D.V[k.i].push({...entry, c: k.i, local: true}); D.V[k.i].sort((a, b) => a.day - b.day);
      $("#form").innerHTML = `<div class="step">Saved</div><div class="result s${r.s}"><b>${esc(k.name)}</b> ${chip(r.s)}<p style="margin:6px 0 0">${r.s === 2 ? "Referral to " + esc(site.care_centre) + " recorded." : entitlement(r.s) + ". Next visit " + fmt(r.day + interval(r.s)) + "."}</p></div>
        <p class="muted" style="font-size:13px">Saved in this browser only. Try saving the same child again on the same date to see the duplicate check.</p>
        <div style="display:flex;gap:8px"><button class="btn" id="hist">Open history</button><button class="btn primary" id="again" style="flex:1">Next child</button></div>`;
      $("#hist").onclick = () => nav("children", k.id);
      $("#again").onclick = () => form(null);
    };
    calc();
  };
  form(prefill || null);
}
function mine() {
  const D = S.data, m = $("#main");
  const list = S.local.filter(e => e.by === S.user.email).slice().reverse();
  const deoIx = D.deos.indexOf(S.user.email);
  const hist = deoIx >= 0 ? D.vis.filter(v => v.deo === deoIx) : [];
  const byMonth = {};
  hist.forEach(v => { const mm = month(v.day); byMonth[mm] = (byMonth[mm] || 0) + 1; });
  m.innerHTML = `<div class="page-head"><div><h1>My visits</h1><p>${hist.length.toLocaleString("en")} visits submitted from your device in 2021 and 2022, plus any you add in this browser.</p></div></div>
    <div class="grid g2"><div class="card"><h3>Added in this browser</h3><div id="ml"></div></div><div class="card"><h3>Visits submitted each month</h3><div class="chart" id="mc"></div></div></div>`;
  const rows = list.map(e => { const k = D.byId.get(e.id); return {k, cells: [fmt(e.day), kidLink(k), e.w, e.h, e.muac ?? "", chip(e.s)]}; });
  $("#ml").innerHTML = rows.length ? table(["Date", "Child", "kg", "cm", "MUAC", "Status"], rows, true) : '<p class="muted">Nothing yet. Use "New visit" to add one.</p>';
  bindRows($("#ml"), rows, r => nav("children", r.k.id));
  const ms = Object.keys(byMonth).sort();
  chart($("#mc"), {type: "bar", data: {labels: ms.map(monthLabel), datasets: [{data: ms.map(x => byMonth[x]), backgroundColor: COL.teal, borderRadius: 3}]}, options: {maintainAspectRatio: false, plugins: {legend: {display: false}}, scales: {x: {grid: {display: false}}, y: {grid: {color: COL.line}}}}});
}

/* ---------------------------------------------------------------- start */
fetch("data/app.json").then(r => r.json()).then(data => {
  build(data);
  let email = null;
  try { email = sessionStorage.getItem("nut-user"); } catch (e) {}
  const u = email && data.users.find(x => x.email === email);
  if (u) { S.user = u; S.sites = allowedSites(u); S.f = {from: 0, to: END_DAY, site: "all", preset: "all"}; nav(PAGES[u.role][0]); }
  else signIn();
}).catch(err => { $("#app").innerHTML = `<div class="signin"><div class="err">Could not load the data: ${esc(err.message)}</div></div>`; });
