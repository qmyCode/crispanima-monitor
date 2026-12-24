"use strict";
const POLL_MS = 60000;
const NAMES = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };
const state = { data: null, hist: null, bedah: null, failed: false, sort: "published", label: "", q: "", metric: "views" };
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
  return h("dl", { class: "kpis" }, cell("Views", v, 2, wait), cell("Followers", fol, 1, wait), cell("Likes", l, 3, wait),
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
function section(title, sub, ...kids) {
  return h("section", null, h("div", { class: "sec-head" }, h("h2", null, title), sub && h("p", { class: "sub" }, sub)), h("div", { class: "sec-body" }, kids));
}
const hasBedah = key => Boolean(state.bedah?.videos[key]);
/* Tiap konten = satu kolom: batang views dengan thumbnail di atasnya, urut tanggal tayang. */
function lineup(items) {
  const max = Math.max(1, ...items.map(i => i.total)), H = 230, platforms = [...new Set(items.flatMap(i => i.vs.map(v => v.platform)))];
  const box = h("div", { class: "lineup", tabindex: "0", role: "region", "aria-label": "Views tiap video, urut tanggal tayang" }, h("ol", null, items.map(i => {
    const lead = i.vs.find(v => hasBedah(v.key)), pic = i.vs.find(v => v.thumb) || i.vs[0];
    const inner = [h("span", { class: "val num" }, short(i.total)), thumb(pic),
      h("span", { class: "stack", style: `height:${Math.max(3, Math.round(H * i.total / max))}px` }, i.vs.filter(v => v.views).map(v => h("i", { class: v.platform, style: `flex:${v.views} 0 0` }))),
      h("span", { class: "day" }, i.date ? df.format(i.date * 1000) : "")];
    const t = tipOn([i.title, ...i.vs.map(v => `${NAMES[v.platform]}: ${full(v.views)} views`)].join("\n"));
    const label = `${i.title}, ${full(i.total)} views`;
    return h("li", null, lead ? h("a", { href: "#bedah/" + lead.key, "aria-label": label + ", buka bedah video", ...t }, inner) : h("a", { href: i.vs[0].url, target: "_blank", rel: "noopener", "aria-label": label, ...t }, inner));
  })));
  requestAnimationFrame(() => { box.scrollLeft = box.scrollWidth; });
  return h("div", { class: "hero-chart" }, legend(platforms), box, h("p", { class: "hint" }, "Klik satu video untuk melihat bedahnya."));
}
function lineupAll(accs) {
  const by = Object.fromEntries(videosOf(accs).map(v => [v.key, v]));
  return lineup(state.data.analysis.content.map(g => {
    const vs = g.keys.map(k => by[k]).filter(Boolean), dates = vs.map(v => v.published).filter(Boolean);
    return { title: clean(g.title), vs, total: vs.reduce((n, v) => n + (v.views || 0), 0), date: dates.length ? Math.min(...dates) : 0 };
  }).filter(i => i.vs.length).sort((x, y) => x.date - y.date).slice(-24));
}
function compare() {
  const by = Object.fromEntries(videosOf(state.data.accounts).map(v => [v.key, v])), ps = [...new Set(state.data.accounts.map(a => a.platform))];
  const rows = state.data.analysis.content.filter(g => g.keys.length > 1).sort((a, b) => b.views - a.views);
  if (!rows.length) return null;
  return section("Video yang sama, platform beda", "Kotak kuning adalah platform tempat video itu paling banyak ditonton.",
    h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Perbandingan platform" }, h("table", { class: "cmp" }, h("thead", null, h("tr", null, h("th", null, "Video"), ps.map(p => h("th", { class: "r" }, h("span", { class: "plat" }, dot(p), NAMES[p]))))),
      h("tbody", null, rows.map(g => {
        const vs = g.keys.map(k => by[k]), top = Math.max(...vs.map(v => v.views || 0));
        return h("tr", null, h("td", null, clean(g.title)), ps.map(p => { const v = vs.find(x => x.platform === p); return h("td", { class: "r" }, v ? h("span", { class: v.views === top && top > 0 ? "win" : "" }, full(v.views)) : h("span", { class: "dim" }, "–")); }));
      })))));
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
  return section("Pertumbuhan", "Skala tiap akun berbeda, jadi bandingkan bentuk garisnya, bukan tingginya.",
    charts.length ? [h("div", { class: "tools" }, h("label", { class: "f" }, "Tampilkan", h("select", { id: "metric", onchange: e => { state.metric = e.target.value; render(); } },
      [["views", "Views"], ["followers", "Followers"], ["likes", "Likes"]].map(([v, t]) => h("option", { value: v, selected: v === state.metric }, t))))),
      h("div", { class: "multi" }, charts.map(([a, r]) => h("div", null, h("h3", { class: "plat" }, dot(a.platform), `${NAMES[a.platform]} @${a.handle}`), lineChart(r, col, a.platform, a.handle))))]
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
      h("td", null, h("div", { class: "vid" }, thumb(v), h("div", null, h("a", hasBedah(v.key) ? { href: "#bedah/" + v.key } : { href: v.url, target: "_blank", rel: "noopener" }, clean(v.title)),
        h("small", null, h("span", { class: "plat" }, dot(v.platform), NAMES[v.platform]), ` ${v.published ? df.format(v.published * 1000) : ""}${v.duration ? `, ${v.duration} detik` : ""}`), v.seen && state.data.generated - v.seen > 10800 && h("small", null, `Angka terakhir: ${ago(v.seen)}`)))),
      h("td", { class: "r" }, full(v.views)), h("td", { class: "r" }, v.views_24h == null ? "–" : "+" + full(v.views_24h)), h("td", { class: "r" }, v.multiple == null ? "–" : nf.format(v.multiple) + "×"),
      h("td", { class: "r" }, pct(v.like_rate)), h("td", { class: "r" }, pct(v.share_rate)), h("td", { class: "r" }, ret(v)), h("td", null, tags(v)))) : [h("tr", null, h("td", { colspan: 8, class: "dim" }, "Tidak ada video yang cocok. Coba hapus filternya."))]));
  };
  fill();
  return section("Semua video", "Like dan share dihitung dari views. Kolom vs median membandingkan video dengan median akunnya sendiri.", h("div", { class: "tools" },
    h("label", { class: "f" }, "Cari judul", h("input", { id: "q", type: "search", value: state.q, oninput: e => { state.q = e.target.value; fill(); } })),
    h("label", { class: "f" }, "Urutkan", h("select", { id: "sort", onchange: e => { state.sort = e.target.value; fill(); } }, Object.entries(SORTS).map(([k, [t]]) => h("option", { value: k, selected: k === state.sort }, t)))),
    h("label", { class: "f" }, "Label", h("select", { id: "label", onchange: e => { state.label = e.target.value; fill(); } }, h("option", { value: "" }, "Semua"), labels.map(l => h("option", { value: l, selected: l === state.label }, l))))),
    h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Tabel video" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Video"),
      [["Views"], ["24 jam"], ["vs median", "Kelipatan dari median views akun ini"], ["Like"], ["Share"], ["Retention", "Rata-rata persen video yang ditonton"]].map(([t, d]) => h("th", { class: "r", title: d }, t)), h("th", null, "Label"))), body)));
}

/* halaman */
function overview() {
  const accs = state.data.accounts;
  return [h("h1", null, `${short(sum(videosOf(accs), "views"))} views dari ${state.data.analysis.content.length} cerita`), lineupAll(accs), kpis(accs), notices(accs), compare(), growth(accs), table(accs)];
}
function account(a) {
  return [h("div", null, h("h1", null, `${NAMES[a.platform]} @${a.handle}`), h("p", { class: "sub" }, a.updated ? `Sumber: ${a.source}. Diperbarui ${ago(a.updated)}.` : "Belum ada data.")),
    notices([a]), a.videos.length ? [lineupAll([a]), kpis([a]), growth([a]), table([a])] : null];
}
const mmss = t => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
function meters(v, a) {
  const med = f => { const x = a.videos.map(y => y[f]).filter(n => n != null).sort((p, q) => p - q); return x.length ? (x[(x.length - 1) >> 1] + x[x.length >> 1]) / 2 : null; };
  const row = (t, f, fmt) => {
    if (v[f] == null) return null;
    const m = med(f), max = Math.max(...a.videos.map(y => y[f] || 0), 1e-9);
    return h("div", { class: "meter", title: `Median akun: ${fmt(m)}` }, h("span", null, t), h("span", { class: "rail" }, h("i", { style: `width:${100 * v[f] / max}%` }), h("b", { style: `left:${100 * m / max}%` })), h("span", { class: "num" }, fmt(v[f])));
  };
  return h("div", { class: "meters" }, row("Views", "views", short), row("Like", "like_rate", pct), row("Share", "share_rate", pct), row("Save", "save_rate", pct), row("Kata per detik", "pace", n => nf.format(n)),
    h("p", { class: "hint" }, "Garis tegak adalah median akun. Panjang penuh adalah video terbaik di akun."));
}
function storyboard(v, b) {
  const id = v.key.split(":")[1], long = v.duration || Math.max(...b.beats.map(x => x.t)) + 8;
  const at = (x, w) => `left:${100 * x / long}%` + (w ? `;width:${100 * w / long}%` : "");
  return h("div", { class: "board" },
    h("div", { class: "time", "aria-hidden": "true" }, b.risk && h("i", { class: "risk", style: at(b.risk[0], b.risk[1] - b.risk[0]) }), b.beats.map(x => h("i", { class: "tick", style: at(x.t) }))),
    h("ol", { class: "frames" }, b.beats.map((x, i) => h("li", null, h("img", { src: `frames/${id}_${i}.jpg`, alt: "", loading: "lazy", width: 300, height: 533 }), h("p", null, h("strong", null, `${mmss(x.t)} ${x.label}`), x.text)))));
}
function bedah(key) {
  const d = state.bedah, accs = state.data.accounts, by = Object.fromEntries(videosOf(accs).map(v => [v.key, v]));
  const keys = Object.keys(d?.videos || {}).filter(k => by[k]).sort((a, b) => by[b].views - by[a].views);
  if (!keys.length) return [h("h1", null, "Bedah video"), h("p", { class: "empty" }, "Belum ada video yang dibedah.")];
  const k = keys.includes(key) ? key : keys[0], v = by[k], b = d.videos[k], c = d.claude, acc = accs.find(a => a.videos.some(x => x.key === k));
  const ig = state.data.analysis.content.find(g => g.keys.includes(k)).keys.filter(x => x !== k).map(x => by[x]);
  const pats = Object.entries(state.data.analysis.patterns).flatMap(([a, ps]) => ps.map(p => [accs.find(x => x.key === a), p]));
  const an = state.data.analysis;
  return [h("div", null, h("h1", null, c.headline), h("p", { class: "sub" }, c.basis)),
    h("ul", { class: "findings" }, c.findings.map(f => h("li", null, h("h2", null, f.title), h("p", null, f.text), h("p", { class: "do" }, f.do)))),
    h("p", { class: "sub" }, c.caveat),
    h("section", { class: "wide", id: "video" }, h("h2", null, "Bedah tiap video"),
      h("nav", { class: "picker", "aria-label": "Pilih video" }, keys.map(x => h("a", { href: "#bedah/" + x, "aria-current": x === k ? "true" : null }, thumb(by[x]), h("span", null, clean(by[x].title), h("small", null, short(by[x].views) + " views"))))),
      h("article", null, h("div", { class: "v-head" }, h("h3", null, clean(v.title)), h("p", { class: "quote" }, `“${b.hook}”`), tags(v),
        h("p", { class: "sub" }, `TikTok ${df.format(v.published * 1000)}, ${v.duration} detik. `, ig.map(x => `${NAMES[x.platform]}: ${full(x.views)} views. `), h("a", { href: v.url, target: "_blank", rel: "noopener" }, "Tonton di TikTok"))),
        storyboard(v, b),
        h("div", { class: "why" }, h("div", null, h("h4", null, "Kenapa hasilnya begini"), h("ul", null, b.why.map(t => h("li", null, t)))),
          h("div", null, b.risk && [h("h4", null, `Rawan ditinggal, ${mmss(b.risk[0])} sampai ${mmss(b.risk[1])}`), h("p", null, b.risk[2])], h("h4", null, "Kalau dibuat lagi"), h("p", null, b.fix)),
          h("div", null, h("h4", null, "Dibanding video lain"), meters(v, acc))))),
    section("Video berikutnya", "Lima ide yang memakai pola terkuat, siap dijadikan naskah.", h("div", { class: "ideas" }, c.ideas.map((f, i) => h("details", { open: i === 0 }, h("summary", null, h("span", null, f.title), h("small", null, `Turunan ${f.from}`)),
      h("p", { class: "quote" }, `“${f.hook}”`), h("dl", null, h("dt", null, "Frame pertama"), h("dd", null, f.open), h("dt", null, "Panjang"), h("dd", null, f.length), h("dt", null, "Alasannya"), h("dd", null, f.why)),
      h("ol", { class: "plan" }, f.beats.map(([t, x]) => h("li", null, h("strong", null, mmss(t)), x))))))),
    section("Yang perlu diuji", "Supaya dugaan di atas jadi bukti.", h("ul", { class: "tests" }, c.tests.map(t => h("li", null, h("h3", null, t.title), h("p", null, t.text))))),
    pats.length > 0 && section("Pola angka", "Median views per kelompok, dihitung ulang tiap data masuk. Angka dalam kurung adalah jumlah video.",
      h("div", { class: "multi" }, pats.map(([a, p]) => h("div", null, h("h3", { class: "plat" }, dot(a.platform), `${p.name}, ${NAMES[a.platform]}`),
        bars(p.rows.map(r => ({ name: r.label, sub: `(${r.n})`, total: r.median, parts: [{ c: a.platform, v: r.median }], tip: `${r.label}\nMedian ${full(r.median)} views dari ${r.n} video` }))))))),
    section("Retention", an.retention_count ? `Data tersedia untuk ${an.retention_count} dari ${an.video_count} video.` : "Belum ada data. Angka ini cuma ada di dalam akun, jadi dashboard tidak menebaknya.",
      an.retention_count ? h("ol", { class: "ret" }, an.top_retention.map(x => by[x]).map(x => h("li", null, h("span", null, clean(x.title)), h("strong", { class: "num" }, ret(x)), h("small", null, `${nf.format(x.retention.avg_seconds ?? 0)} detik, ${x.retention.source}`))))
        : h("p", { class: "empty" }, "Buka TikTok Studio, pilih video, lalu salin rata-rata waktu tonton ke ", h("code", null, "data/retention.csv"), ". Titik rawan di atas bisa langsung dicek kebenarannya."))];
}

function render() {
  if (!state.data) return;
  hideTip();
  const accs = state.data.accounts, id = decodeURIComponent(location.hash.slice(1)) || "semua", acc = accs.find(a => a.key === id);
  const deep = id === "analisis" || id.startsWith("bedah"), page = deep ? bedah(id.split("/")[1]) : acc ? account(acc) : overview(), current = deep ? "bedah" : acc ? id : "semua";
  const link = (k, ...kids) => h("a", { href: "#" + k, "aria-current": k === current ? "page" : null }, kids), many = p => accs.filter(a => a.platform === p).length > 1;
  $("#nav").replaceChildren(link("semua", "Semua"), ...accs.map(a => link(a.key, dot(a.platform), many(a.platform) ? "@" + a.handle : NAMES[a.platform])), link("bedah", "Bedah video"));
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
    if (fresh) { [state.hist, state.bedah] = await Promise.all([get("history"), get("bedah").catch(() => state.bedah)]); state.data = data; }
    state.failed = false;
    // Jangan bongkar halaman saat orang sedang mengetik pencarian.
    if (fresh && document.activeElement?.id !== "q") render();
  } catch {
    state.failed = true;
    if (!state.data) $("#main").replaceChildren(h("p", { class: "empty" }, "Data belum bisa dimuat. Halaman ini akan mencoba lagi otomatis tiap menit."));
  }
  freshness();
}
addEventListener("hashchange", () => {
  const y = scrollY, stay = $(".picker") && location.hash.startsWith("#bedah/"), x = $(".picker")?.scrollLeft;
  render();
  if (stay) { scrollTo(0, y); $(".picker").scrollLeft = x; $('.picker [aria-current]')?.focus({ preventScroll: true }); }
  else if (location.hash.startsWith("#bedah/")) $("#video")?.scrollIntoView();
  else scrollTo(0, 0);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
$("#theme").addEventListener("click", () => {
  const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme:dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});
load().then(() => { if (location.hash.startsWith("#bedah/")) $("#video")?.scrollIntoView(); });
setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
