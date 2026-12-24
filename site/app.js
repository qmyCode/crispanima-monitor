"use strict";
const POLL_MS = 60000;
const NAMES = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };
const state = { data: null, hist: null, failed: false, sort: "published", label: "", q: "", metric: "views" };
const $ = s => document.querySelector(s);
const nf = new Intl.NumberFormat("id-ID"), cf = new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 });
const df = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });
const dtf = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const full = n => n == null ? "–" : nf.format(n), short = n => n == null ? "–" : n < 10000 ? nf.format(n) : cf.format(n);
const pct = n => n == null ? "–" : nf.format(n) + "%";
const clean = t => t.replace(/#\S+/g, "").trim() || t;

// Judul video berasal dari luar, jadi semua teks masuk lewat node teks, bukan innerHTML.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
function s(tag, props, ...kids) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props || {})) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}
const dot = p => h("i", { class: "dot " + p, "aria-hidden": "true" });
const ago = t => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  return m < 1 ? "baru saja" : m < 60 ? `${m} menit lalu` : m < 2880 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`;
};
const videosOf = accs => accs.flatMap(a => a.videos.map(v => ({ ...v, platform: a.platform, handle: a.handle })));
const sum = (vs, f) => vs.some(v => v[f] != null) ? vs.reduce((n, v) => n + (v[f] || 0), 0) : null;

/* tooltip */
const tip = $("#tip");
function showTip(text, x, y) {
  tip.textContent = text; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(x + 14, innerWidth - r.width - 8)) + "px";
  tip.style.top = (y + 18 + r.height > innerHeight ? y - r.height - 12 : y + 18) + "px";
}
const hideTip = () => { tip.hidden = true; };
const tipOn = text => ({ onpointermove: e => showTip(text, e.clientX, e.clientY), onpointerleave: hideTip });

/* komponen */
function deltaOf(accs, col) {
  let total = 0;
  for (const a of accs) {
    if (a.status === "setup" || a.status === "paused") continue;
    const rows = state.hist?.accounts[a.key] || [], cut = state.data.generated - 86400;
    const old = rows.filter(r => r[0] <= cut).at(-1), last = rows.at(-1);
    if (!old || old[col] == null || last[col] == null) return null;
    total += last[col] - old[col];
  }
  return total;
}
function kpis(accs) {
  const vs = videosOf(accs), fol = accs.some(a => a.followers != null) ? accs.reduce((n, a) => n + (a.followers || 0), 0) : null;
  const cell = (label, val, col, note) => {
    const d = col ? deltaOf(accs, col) : null;
    return h("div", null, h("dt", null, label), h("dd", { title: full(val) }, short(val)),
      h("dd", null, d == null ? note : [h("span", { class: d > 0 ? "up" : "" }, (d > 0 ? "+" : "") + full(d)), " dalam 24 jam"]));
  };
  const v = sum(vs, "views"), l = sum(vs, "likes"), wait = "Tren 24 jam muncul besok";
  return h("dl", { class: "card kpis" }, cell("Followers", fol, 1, wait), cell("Total views", v, 2, wait), cell("Total likes", l, 3, wait),
    cell("Video", vs.length, 0, vs.length ? "Rata-rata " + short(Math.round((v || 0) / vs.length)) + " views" : "Belum ada data"));
}
function notices(accs) {
  return accs.filter(a => a.status !== "ok").map(a => h("p", { class: "notice" },
    h("strong", null, a.status === "paused" ? `${NAMES[a.platform]} @${a.handle} sedang dijeda` : a.status === "setup" ? `${NAMES[a.platform]} @${a.handle} belum terbaca` : `Data ${NAMES[a.platform]} @${a.handle} belum terbarui`),
    a.status === "paused" ? (a.updated ? `Angkanya berhenti di data ${dtf.format(a.updated * 1000)} WIB dan tetap ikut dihitung di gabungan.` : "Belum ada data.") : a.status === "setup" ? `${a.message}. Akan dicoba lagi otomatis.`
      : `Angka di bawah masih data ${a.updated ? ago(a.updated) : "lama"}. Penyebab: ${a.message}.`));
}
function legend(platforms) {
  return platforms.length > 1 && h("div", { class: "legend" }, platforms.map(p => h("span", null, dot(p), NAMES[p] || p)));
}
function bars(rows) {
  const max = Math.max(1, ...rows.map(r => r.total));
  return h("ul", { class: "bars" }, rows.map(r => h("li", tipOn(r.tip),
    h("span", { class: "name" }, r.name, r.sub && h("small", null, " " + r.sub)),
    h("span", { class: "track" }, h("span", { class: "seg", style: `width:calc((100% - 64px)*${r.total / max})` },
      r.parts.filter(p => p.v > 0).map(p => h("i", { class: p.c, style: `flex:${p.v} 0 0` }))), h("span", { class: "num" }, short(r.total))))));
}
function contentCard() {
  const by = Object.fromEntries(videosOf(state.data.accounts).map(v => [v.key, v]));
  const groups = [...state.data.analysis.content].sort((a, b) => b.views - a.views).slice(0, 12);
  return h("section", { class: "card" }, h("h2", null, "Views per konten, semua platform"),
    h("p", { class: "sub" }, "Video yang sama di platform berbeda digabung jadi satu batang."),
    legend([...new Set(groups.flatMap(g => g.keys.map(k => by[k].platform)))]),
    bars(groups.map(g => {
      const vs = g.keys.map(k => by[k]);
      return { name: clean(g.title), total: g.views, parts: vs.map(v => ({ c: v.platform, v: v.views || 0 })),
        tip: [clean(g.title), ...vs.map(v => `${NAMES[v.platform]}: ${full(v.views)} views`)].join("\n") };
    })));
}
function accountBars(a) {
  const vs = videosOf([a]).sort((x, y) => y.views - x.views).slice(0, 12);
  return h("section", { class: "card" }, h("h2", null, "Views per video"), h("p", { class: "sub" }, "Diurutkan dari yang paling banyak ditonton."),
    bars(vs.map(v => ({ name: clean(v.title), total: v.views || 0, parts: [{ c: a.platform, v: v.views || 0 }],
      tip: `${clean(v.title)}\n${full(v.views)} views\nTayang ${v.published ? df.format(v.published * 1000) : "–"}` }))));
}
function lineChart(rows, col, platform, name) {
  const W = 320, H = 150, L = 46, B = 20, T = 12, pts = rows.filter(r => r[col] != null);
  let lo = Math.min(...pts.map(r => r[col])), hi = Math.max(...pts.map(r => r[col]));
  if (lo === hi) { lo = Math.max(0, lo - 1); hi += 1; }
  const x = t => L + (W - L - 8) * (t - pts[0][0]) / (pts.at(-1)[0] - pts[0][0]), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const svg = s("svg", { class: "line " + platform, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${name}: dari ${full(pts[0][col])} ke ${full(pts.at(-1)[col])}` });
  for (const v of [lo, hi]) svg.append(s("line", { x1: L, x2: W - 8, y1: y(v), y2: y(v), stroke: "var(--line)" }), s("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, short(Math.round(v))));
  svg.append(s("text", { x: L, y: H - 3 }, dtf.format(pts[0][0] * 1000)), s("text", { x: W - 8, y: H - 3, "text-anchor": "end" }, dtf.format(pts.at(-1)[0] * 1000)));
  svg.append(s("path", { d: "M" + pts.map(r => `${x(r[0]).toFixed(1)},${y(r[col]).toFixed(1)}`).join("L"), fill: "none", stroke: "var(--c)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  const mark = s("circle", { r: 4.5, fill: "var(--c)", stroke: "var(--card)", "stroke-width": 2, cx: x(pts.at(-1)[0]), cy: y(pts.at(-1)[col]) });
  svg.append(mark);
  const at = r => { mark.setAttribute("cx", x(r[0])); mark.setAttribute("cy", y(r[col])); };
  svg.addEventListener("pointermove", e => {
    const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()).x;
    const r = pts.reduce((a, b) => Math.abs(x(b[0]) - px) < Math.abs(x(a[0]) - px) ? b : a);
    at(r); showTip(`${full(r[col])}\n${dtf.format(r[0] * 1000)}`, e.clientX, e.clientY);
  });
  svg.addEventListener("pointerleave", () => { hideTip(); at(pts.at(-1)); });
  return svg;
}
function growth(accs) {
  const col = { followers: 1, views: 2, likes: 3 }[state.metric];
  const charts = accs.map(a => [a, (state.hist?.accounts[a.key] || []).filter(r => r[col] != null)]).filter(([, r]) => r.length > 1 && r.at(-1)[0] - r[0][0] >= 1800);
  return h("section", { class: "card" }, h("div", { class: "head" }, h("div", null, h("h2", null, "Pertumbuhan"), h("p", { class: "sub" }, "Skala tiap akun berbeda, jadi bandingkan bentuk garisnya, bukan tingginya.")),
    h("label", { class: "f" }, "Tampilkan", h("select", { id: "metric", onchange: e => { state.metric = e.target.value; render(); } },
      [["views", "Views"], ["followers", "Followers"], ["likes", "Likes"]].map(([v, t]) => h("option", { value: v, selected: v === state.metric }, t))))),
    charts.length ? h("div", { class: "multi" }, charts.map(([a, r]) => h("div", null, h("h3", { class: "plat" }, dot(a.platform), `${NAMES[a.platform]} @${a.handle}`), lineChart(r, col, a.platform, a.handle))))
      : h("p", { class: "empty" }, "Riwayat baru mulai direkam. Garis muncul setelah ada dua pengambilan data dengan jarak minimal 30 menit."));
}
const SORTS = { published: ["Terbaru", v => v.published], views: ["Views", v => v.views], views_24h: ["Views 24 jam", v => v.views_24h], like_rate: ["Like rate", v => v.like_rate], share_rate: ["Share rate", v => v.share_rate], retention: ["Retention", v => v.retention?.avg_percent] };
const thumb = v => v.thumb ? h("img", { src: v.thumb, alt: "", loading: "lazy", width: 42, height: 60 }) : h("span", { class: "ph" });
const tags = v => h("span", { class: "tags" }, v.labels.map(l => h("span", { class: "tag" + (/^High/.test(l) ? " hot" : "") }, l)));
const ret = v => !v.retention ? "–" : v.retention.avg_percent != null ? pct(v.retention.avg_percent) : nf.format(v.retention.avg_seconds) + " dtk";
function rowsFor(all) {
  const key = SORTS[state.sort][1], q = state.q.toLowerCase();
  return all.filter(v => (!state.label || v.labels.includes(state.label)) && v.title.toLowerCase().includes(q)).sort((a, b) => (key(b) ?? -1) - (key(a) ?? -1));
}
function table(accs) {
  const all = videosOf(accs), labels = [...new Set(all.flatMap(v => v.labels))].sort(), body = h("tbody");
  if (!labels.includes(state.label)) state.label = "";
  const fill = () => {
    const rows = rowsFor(all);
    body.replaceChildren(...(rows.length ? rows.map(v => h("tr", null,
      h("td", null, h("div", { class: "vid" }, thumb(v), h("div", null, h("a", { href: v.url, target: "_blank", rel: "noopener" }, clean(v.title)),
        h("small", null, h("span", { class: "plat" }, dot(v.platform), NAMES[v.platform]), ` · ${v.published ? df.format(v.published * 1000) : "–"}${v.duration ? ` · ${v.duration} dtk` : ""}`), v.seen && state.data.generated - v.seen > 10800 && h("small", null, `Angka terakhir: ${ago(v.seen)}`)))),
      h("td", { class: "r" }, full(v.views)), h("td", { class: "r" }, v.views_24h == null ? "–" : "+" + full(v.views_24h)), h("td", { class: "r" }, v.multiple == null ? "–" : nf.format(v.multiple) + "×"),
      h("td", { class: "r" }, pct(v.like_rate)), h("td", { class: "r" }, pct(v.share_rate)), h("td", { class: "r" }, ret(v)), h("td", null, tags(v)))) : [h("tr", null, h("td", { colspan: 8, class: "dim" }, "Tidak ada video yang cocok. Coba hapus filternya."))]));
  };
  fill();
  return h("section", { class: "card" }, h("h2", null, "Semua video"), h("div", { class: "tools" },
    h("label", { class: "f" }, "Cari judul", h("input", { id: "q", type: "search", value: state.q, oninput: e => { state.q = e.target.value; fill(); } })),
    h("label", { class: "f" }, "Urutkan", h("select", { id: "sort", onchange: e => { state.sort = e.target.value; fill(); } }, Object.entries(SORTS).map(([k, [t]]) => h("option", { value: k, selected: k === state.sort }, t)))),
    h("label", { class: "f" }, "Label", h("select", { id: "label", onchange: e => { state.label = e.target.value; fill(); } }, h("option", { value: "" }, "Semua"), labels.map(l => h("option", { value: l, selected: l === state.label }, l))))),
    h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Tabel video" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Video"),
      [["Views"], ["24 jam"], ["vs median", "Kelipatan dari median views akun ini"], ["Like"], ["Share"], ["Retention", "Rata-rata persen video yang ditonton"]].map(([t, d]) => h("th", { class: "r", title: d }, t)), h("th", null, "Label"))), body)));
}

/* halaman */
function overview() {
  const accs = state.data.accounts;
  return [h("div", null, h("h1", null, "Semua akun"), h("p", { class: "sub" }, `Gabungan ${accs.length} akun.`)), notices(accs), kpis(accs), contentCard(), growth(accs), table(accs)];
}
function account(a) {
  return [h("div", null, h("h1", null, `${NAMES[a.platform]} @${a.handle}`), h("p", { class: "sub" }, a.updated ? `Sumber: ${a.source}. Diperbarui ${ago(a.updated)}.` : "Belum ada data.")),
    notices([a]), a.videos.length ? [kpis([a]), accountBars(a), growth([a]), table([a])] : null];
}
function winners(keys, by, big) {
  return h("ol", { class: "winners" }, keys.map(k => by[k]).map(v => h("li", null, thumb(v), h("div", null, h("h3", null, h("a", { href: v.url, target: "_blank", rel: "noopener" }, clean(v.title))),
    v.note && h("p", null, v.note), tags(v)), h("div", { class: "big" }, big(v)))));
}
function analysis() {
  const { accounts, analysis: an, claude: c } = state.data, by = Object.fromEntries(videosOf(accounts).map(v => [v.key, v]));
  const pats = Object.entries(an.patterns).flatMap(([k, ps]) => ps.map(p => [accounts.find(a => a.key === k), p]));
  return [h("div", null, h("h1", null, "Analisis video"), h("p", { class: "sub" }, "Apa yang berhasil, dan apa yang layak dibuat berikutnya.")),
    c && h("section", { class: "card" }, h("h2", null, "Temuan Claude"), h("p", { class: "sub" }, `Ditulis ${df.format(new Date(c.date))}. Dasar: ${c.basis}`),
      h("div", { class: "points" }, c.findings.map(f => h("div", null, h("h3", null, f.title), h("p", null, f.text)))), h("p", { class: "empty" }, c.caveat)),
    c && h("section", { class: "card" }, h("h2", null, "Ide video berikutnya"), h("ol", { class: "points" }, c.ideas.map(f => h("li", null, h("h3", null, f.title), h("p", null, f.why))))),
    h("section", { class: "card" }, h("h2", null, "High views"), h("p", { class: "sub" }, "Lima video teratas, diperbarui otomatis."),
      winners(an.top_views, by, v => [short(v.views), h("small", null, v.multiple ? `${nf.format(v.multiple)}× median` : "views")])),
    h("section", { class: "card" }, h("h2", null, "High retention"),
      an.retention_count ? [h("p", { class: "sub" }, `Data tersedia untuk ${an.retention_count} dari ${an.video_count} video.`), winners(an.top_retention, by, v => [ret(v), h("small", null, `${nf.format(v.retention.avg_seconds ?? 0)} dtk, ${v.retention.source}`)])]
        : [h("p", { class: "empty" }, "Belum ada data retention. Angka ini cuma ada di dalam akun lu, jadi dashboard tidak menebaknya dari like atau views."),
          h("details", null, h("summary", null, "Cara mengisinya"), h("ul", null,
            h("li", null, "TikTok: buka TikTok Studio, pilih video, salin rata-rata waktu tonton ke ", h("code", null, "data/retention.csv"), "."),
            h("li", null, "YouTube: isi file yang sama dari YouTube Studio, atau sambungkan YouTube Analytics sesuai README supaya otomatis."),
            h("li", null, "Instagram: isi file yang sama dari Insights, atau pasang token API supaya otomatis.")))]),
    pats.length > 0 && h("section", { class: "card" }, h("h2", null, "Pola yang terlihat"), h("p", { class: "sub" }, "Median views per kelompok. Kelompok dengan 1 atau 2 video belum bisa dijadikan patokan."),
      h("div", { class: "multi" }, pats.map(([a, p]) => h("div", null, h("h3", { class: "plat" }, dot(a.platform), `${p.name}, ${NAMES[a.platform]}`),
        bars(p.rows.map(r => ({ name: r.label, sub: `(${r.n})`, total: r.median, parts: [{ c: a.platform, v: r.median }], tip: `${r.label}\nMedian ${full(r.median)} views dari ${r.n} video` })))))))];
}

function render() {
  if (!state.data) return;
  hideTip();
  const accs = state.data.accounts, id = decodeURIComponent(location.hash.slice(1)) || "semua", acc = accs.find(a => a.key === id);
  const page = id === "analisis" ? analysis() : acc ? account(acc) : overview(), current = id === "analisis" || acc ? id : "semua";
  const link = (k, ...kids) => h("a", { href: "#" + k, "aria-current": k === current ? "page" : null }, kids);
  $("#nav").replaceChildren(link("semua", "Semua akun"), ...accs.map(a => link(a.key, dot(a.platform), h("span", null, NAMES[a.platform], h("small", null, "@" + a.handle)))), link("analisis", "Analisis video"));
  const focus = document.activeElement?.id;
  $("#main").replaceChildren(...page.flat(9).filter(Boolean));
  if (["metric", "sort", "label", "q"].includes(focus)) document.getElementById(focus)?.focus();
  freshness();
}
function freshness() {
  if (!state.data) return;
  const late = Date.now() / 1000 - state.data.generated > 5400;
  $("#fresh").textContent = (state.failed ? "Koneksi terputus. " : "") + `Data ${ago(state.data.generated)}` + (late ? ", update otomatis terlambat" : "");
}
async function load() {
  try {
    const get = async f => { const r = await fetch(`data/${f}.json?t=${Date.now()}`, { cache: "no-store" }); if (!r.ok) throw Error(r.status); return r.json(); };
    const data = await get("latest"), fresh = data.generated !== state.data?.generated;
    if (fresh) { state.hist = await get("history"); state.data = data; }
    state.failed = false;
    // Jangan bongkar halaman saat orang sedang mengetik pencarian.
    if (fresh && document.activeElement?.id !== "q") render();
  } catch {
    state.failed = true;
    if (!state.data) $("#main").replaceChildren(h("p", { class: "empty" }, "Data belum bisa dimuat. Halaman ini akan mencoba lagi otomatis tiap menit."));
  }
  freshness();
}
addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
$("#theme").addEventListener("click", () => {
  const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme:dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});
load();
setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
