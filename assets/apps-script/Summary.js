/**
 * Summary.js — Haftalık Yönetici Özeti (executive summary).
 *  - Rapor > "Özet" sekmesi: seçilen haftanın özet slaytları (aynı HTML).
 *  - Her pazartesi SUMMARY_HOUR'da geçen haftanın (Pzt–Paz) özeti PDF (16:9 sunum) olarak SUMMARY_EMAILS listesine gider.
 *  Veriler: rapor küpü (harcama, GA4 satış/gelir/oturum, mecra ve kampanya kırılımı), ga4_web (huni), ga4_evt (New Customer),
 *  Hedefler sayfası (ay hedefi), günlük trend (son 2 hafta) ve ay başından bugüne (önceki ayın aynı günleri ile). Yorum cümleleri kurallarla otomatik üretilir.
 */
var SUM_TZ = 'Europe/Istanbul';

/* ---------------- dönem ---------------- */
function sum_dow_(d) { return new Date(d + 'T12:00:00Z').getUTCDay(); } // 0 = pazar
/** ref tarihinin içinde bulunduğu haftanın pazartesisi */
function sum_monday_(d) { var w = sum_dow_(d); return sh_addDays_(d, -((w + 6) % 7)); }
/** Son tamamlanmış hafta (Pzt–Paz) ya da verilen pazartesiden başlayan hafta */
function sum_period_(monday) {
  var from = monday && /^\d{4}-\d{2}-\d{2}$/.test(monday) ? sum_monday_(monday) : sh_addDays_(sum_monday_(sh_today_()), -7);
  var to = sh_addDays_(from, 6);
  return { from: from, to: to, pfrom: sh_addDays_(from, -7), pto: sh_addDays_(from, -1), label: sum_dlabel_(from) + ' – ' + sum_dlabel_(to) };
}
var SUM_MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
function sum_dlabel_(d) { return (+d.slice(8)) + ' ' + SUM_MONTHS[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4); }

/* ---------------- veri ---------------- */
function sum_objs_(out) {
  var cols = out.columns, off = cols.length - (out.totals || []).length, tot = {};
  (out.totals || []).forEach(function (v, i) { tot[cols[i + off].k] = v; });
  return { rows: out.rows.map(function (r) { var o = {}; cols.forEach(function (c, i) { o[c.k] = r[i]; }); return o; }), tot: tot };
}
function sum_kpi_(o) {
  o = o || {};
  var spend = +o.spend_usd || 0, rev = +(o.tot_revenue_usd != null ? o.tot_revenue_usd : o.ga_revenue_usd) || 0,
    pur = +(o.tot_purchases != null ? o.tot_purchases : o.ga_purchases) || 0, ses = +(o.tot_sessions != null ? o.tot_sessions : o.ga_sessions) || 0;
  var nc = +o.ga_newcust || 0;
  return { spend: spend, revenue: rev, purchases: pur, sessions: ses, clicks: +o.clicks || 0, impressions: +o.impressions || 0, nc: nc, cpnc: nc && spend ? spend / nc : null,
    roas: spend ? rev / spend : null, cpa: pur ? spend / pur : null, aov: pur ? rev / pur : null, cvr: ses ? pur / ses : null, cps: ses && spend ? spend / ses : null };
}
function sum_add_(a, b) { var o = {}; ['spend', 'revenue', 'purchases', 'sessions', 'clicks', 'impressions', 'nc'].forEach(function (k) { o[k] = (a[k] || 0) + (b[k] || 0); }); return sum_kpi_({ spend_usd: o.spend, tot_revenue_usd: o.revenue, tot_purchases: o.purchases, tot_sessions: o.sessions, clicks: o.clicks, impressions: o.impressions, ga_newcust: o.nc }); }
/** Yeni müşteri: rapor küpündeki (ga4_nc, kampanya kırılımlı) toplam; küpte henüz yoksa ga4_evt site toplamı. Maliyet = reklam harcaması / yeni müşteri. */
function sum_nc_(ss, tot, paidSpend, a, b) {
  var n = tot && tot.nc ? tot.nc : sum_event_(ss, a, b);
  return { n: n, cost: n && paidSpend ? paidSpend / n : null };
}

var SUM_NOSPEND = { 'Organik / Direct': 1, 'Diğer': 1 };
function sum_data_(ss, per) {
  var cube = cube_load_();
  if (!cube) throw new Error('Rapor küpü henüz hazır değil.');
  var q = function (level, a, b, g) { return sum_objs_(q_reportCube_(ss, { level: level, from: a, to: b, grain: g || 'none', filters: {} }, cube)); };
  var cur = q('platform', per.from, per.to), prev = q('platform', per.pfrom, per.pto);
  var d = { period: per, brand: APP_NAME, generated: Utilities.formatDate(new Date(), SUM_TZ, 'yyyy-MM-dd HH:mm'), cur: REPORT_CUR };
  d.total = sum_kpi_(cur.tot); d.totalPrev = sum_kpi_(prev.tot);
  // mecralar (aynı mecra birden fazla ülke satırında olabilir → birleştir)
  var pm = {};
  function addP(rows, key) {
    rows.forEach(function (r) {
      var p = pm[r.platform] || (pm[r.platform] = { name: r.platform, cur: sum_kpi_({}), prev: sum_kpi_({}) });
      p[key] = sum_add_(p[key], sum_kpi_(r));
    });
  }
  addP(cur.rows, 'cur'); addP(prev.rows, 'prev');
  d.platforms = Object.keys(pm).map(function (k) { return pm[k]; }).filter(function (p) { return p.cur.spend || p.cur.revenue || p.prev.spend || p.prev.revenue; })
    .sort(function (a, b) { return (SUM_NOSPEND[a.name] ? 1 : 0) - (SUM_NOSPEND[b.name] ? 1 : 0) || b.cur.spend - a.cur.spend || b.cur.revenue - a.cur.revenue; });
  var paid = d.platforms.filter(function (p) { return !SUM_NOSPEND[p.name]; });
  d.paid = paid.reduce(function (a, p) { return sum_add_(a, p.cur); }, sum_kpi_({}));
  d.paidPrev = paid.reduce(function (a, p) { return sum_add_(a, p.prev); }, sum_kpi_({}));
  // günlük kırılım (son 2 hafta: önceki + bu hafta)
  var dmap = {};
  q('total', per.pfrom, per.to, 'day').rows.forEach(function (r) { dmap[r.period] = sum_kpi_(r); });
  d.days = [];
  for (var dd = per.pfrom; dd <= per.to; dd = sh_addDays_(dd, 1)) d.days.push({ date: dd, k: dmap[dd] || sum_kpi_({}), cur: dd >= per.from });
  // ay başından hazırlanan günün bir önceki gününe (haftanın son günü) kadar, önceki ayın aynı gün sayısı ile
  var me = per.to, m0 = me.slice(0, 8) + '01', nd = +me.slice(8), pm0 = sh_addDays_(m0, -1).slice(0, 8) + '01';
  var pme = sh_addDays_(pm0, Math.min(nd, +sh_monthEnd_(pm0).slice(8)) - 1);
  function blk(a, b) {
    var o = q('platform', a, b), pl = {};
    o.rows.forEach(function (r) { if (!SUM_NOSPEND[r.platform]) pl = sum_add_(pl, sum_kpi_(r)); });
    var tk = sum_kpi_(o.tot), pk = sum_add_(sum_kpi_({}), pl), ncx = sum_nc_(ss, tk, pk.spend, a, b);
    return { total: tk, paid: pk, newCust: ncx.n, ncCost: ncx.cost };
  }
  d.mtd = { from: m0, to: me, pfrom: pm0, pto: pme, days: nd, cur: blk(m0, me), prev: blk(pm0, pme) };
  // web hunisi (ga4_web)
  d.funnel = { cur: sum_funnel_(ss, per.from, per.to), prev: sum_funnel_(ss, per.pfrom, per.pto) };
  // ilk sipariş (GA4 "New Customer" key event)
  var ncc = sum_nc_(ss, d.total, d.paid.spend, per.from, per.to), ncp = sum_nc_(ss, d.totalPrev, d.paidPrev.spend, per.pfrom, per.pto);
  d.newCust = { cur: ncc.n, prev: ncp.n, cost: ncc.cost, costPrev: ncp.cost };
  // hedefler (haftanın bittiği ay, ayın başından haftanın sonuna)
  d.targets = sum_targets_(ss, cube, per.to);
  d.highlights = sum_highlights_(d);
  return d;
}
function sum_funnel_(ss, from, to) {
  var f = { sessions: 0, newUsers: 0, addToCarts: 0, checkouts: 0, purchases: 0 };
  try {
    q_readShards_(ss, 'ga4_web', from, to, function (r, ix) {
      f.sessions += +r[ix.sessions] || 0; f.newUsers += ix.newUsers != null ? +r[ix.newUsers] || 0 : 0;
      f.addToCarts += ix.addToCarts != null ? +r[ix.addToCarts] || 0 : 0; f.checkouts += ix.checkouts != null ? +r[ix.checkouts] || 0 : 0;
      f.purchases += ix.ecommercePurchases != null ? +r[ix.ecommercePurchases] || 0 : 0;
    });
  } catch (e) {}
  return f;
}
var SUM_NEWCUST_EVENT = 'New Customer';
function sum_event_(ss, from, to) {
  var n = null, ev = String(sh_settings_(ss).SUMMARY_NEWCUST_EVENT || SUM_NEWCUST_EVENT);
  try {
    q_readShards_(ss, 'ga4_evt', from, to, function (r, ix) { if (String(r[ix.event]) === ev) n = (n || 0) + (+r[ix.count] || 0); });
  } catch (e) {}
  return n;
}
function sum_targets_(ss, cube, to) {
  var month = to.slice(0, 7), items = tgt_list_(ss).filter(function (t) { return t.month === month && t.scope === 'Toplam'; });
  if (!items.length) return null;
  var m0 = month + '-01', dim = +sh_monthEnd_(m0).slice(8), el = +to.slice(8);
  var act = sum_kpi_(sum_objs_(q_reportCube_(ss, { level: 'total', from: m0, to: to, grain: 'none', filters: {} }, cube)).tot);
  var map = { revenue: ['Satış tutarı', act.revenue, 'money'], purchases: ['Satış adedi', act.purchases, 'int'], sessions: ['Oturum', act.sessions, 'int'], cost: ['Harcama', act.spend, 'money'] };
  return { month: month, label: SUM_MONTHS[+month.slice(5) - 1] + ' ' + month.slice(0, 4), elapsed: el, dim: dim, items: items.filter(function (t) { return map[t.metric]; }).map(function (t) {
    var m = map[t.metric], proj = el ? m[1] / el * dim : null;
    return { metric: t.metric, label: m[0], unit: m[2], target: t.target, actual: m[1], pct: t.target ? m[1] / t.target : null, proj: proj, projPct: t.target && proj != null ? proj / t.target : null, pace: el / dim };
  }) };
}

/* ---------------- otomatik yorum ---------------- */
function sum_chg_(a, b) { return b ? (a - b) / b : null; }
function sum_highlights_(d) {
  var H = [], t = d.total, tp = d.totalPrev, p = d.paid, pp = d.paidPrev;
  var rc = sum_chg_(t.revenue, tp.revenue);
  if (rc != null) H.push('Toplam satış tutarı ' + sum_money_(t.revenue) + ' ile geçen haftaya göre ' + sum_dir_(rc) + '; satış adedi ' + sum_int_(t.purchases) + ' (' + sum_signp_(sum_chg_(t.purchases, tp.purchases)) + ').');
  var sc = sum_chg_(p.spend, pp.spend);
  if (p.spend) H.push('Reklam harcaması ' + sum_money_(p.spend) + ' (' + sum_signp_(sc) + '), reklamla eşleşen ROAS ' + sum_x_(p.roas) + (pp.roas ? ' (geçen hafta ' + sum_x_(pp.roas) + ')' : '') + '.');
  var paid = d.platforms.filter(function (x) { return !SUM_NOSPEND[x.name] && x.cur.spend > 0; });
  if (paid.length > 1) {
    var best = paid.slice().sort(function (a, b) { return (b.cur.roas || 0) - (a.cur.roas || 0); })[0];
    if (best.cur.roas) H.push('En verimli mecra ' + best.name + ': ' + sum_x_(best.cur.roas) + ' ROAS, harcama payı %' + Math.round(best.cur.spend / p.spend * 100) + '.');
    var mv = paid.filter(function (x) { return x.prev.spend > 0; }).map(function (x) { return { x: x, c: sum_chg_(x.cur.roas || 0, x.prev.roas || 0) }; })
      .filter(function (o) { return o.c != null && Math.abs(o.c) >= 0.2 && o.x.cur.spend >= p.spend * 0.1; }).sort(function (a, b) { return Math.abs(b.c) - Math.abs(a.c); })[0];
    if (mv) H.push(mv.x.name + ' ROAS\'ı ' + sum_x_(mv.x.prev.roas) + ' → ' + sum_x_(mv.x.cur.roas) + ' (' + sum_signp_(mv.c) + ').');
  }
  if (d.newCust && d.newCust.cur != null) H.push('Yeni müşteri ' + sum_int_(d.newCust.cur) + (d.newCust.prev ? ' (' + sum_signp_(sum_chg_(d.newCust.cur, d.newCust.prev)) + ')' : '') + (d.newCust.cost ? ', yeni müşteri maliyeti ' + sum_money_(d.newCust.cost) : '') + '.');
  if (d.mtd && d.mtd.prev.total.revenue) {
    var mm = SUM_MONTHS[+d.mtd.to.slice(5, 7) - 1], pm = SUM_MONTHS[+d.mtd.pto.slice(5, 7) - 1];
    H.push(mm + ' ayının ilk ' + d.mtd.days + ' gününde satış tutarı ' + sum_money_(d.mtd.cur.total.revenue) + '; ' + pm + ' ayının aynı dönemine göre ' + sum_dir_(sum_chg_(d.mtd.cur.total.revenue, d.mtd.prev.total.revenue)) + '.');
  }
  return H.slice(0, 8);
}

/* ---------------- biçim ---------------- */
var SUM_SYM = { TRY: '₺', USD: '$', EUR: '€', GBP: '£' };
function sum_num_(v, dec) {
  if (v == null || isNaN(v)) return '–';
  var s = (+v).toFixed(dec || 0).split('.'), i = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return s[1] ? i + ',' + s[1] : i;
}
function sum_money_(v) { if (v == null) return '–'; var a = Math.abs(v), sym = SUM_SYM[REPORT_CUR] || REPORT_CUR + ' ';
  return (v < 0 ? '-' : '') + sym + (a >= 1e6 ? sum_num_(a / 1e6, 2) + ' Mn' : a >= 1e4 ? sum_num_(a / 1e3, 1) + ' B' : sum_num_(a, a < 100 ? 2 : 0)); }
function sum_int_(v) { return v == null ? '–' : sum_num_(Math.round(v)); }
function sum_x_(v) { return v == null ? '–' : sum_num_(v, 2); }
function sum_pct_(v, dec) { return v == null ? '–' : '%' + sum_num_(v * 100, dec == null ? 1 : dec); }
function sum_signp_(c) { return c == null ? '–' : (c >= 0 ? '+' : '-') + '%' + sum_num_(Math.abs(c) * 100, 1); }
function sum_dir_(c) { return c == null ? 'değişmedi' : Math.abs(c) < 0.005 ? 'yatay' : '%' + sum_num_(Math.abs(c) * 100, 1) + (c > 0 ? ' arttı' : ' azaldı'); }
function sum_fmt_(v, u) { return u === 'money' ? sum_money_(v) : u === 'x' ? sum_x_(v) : u === 'pct' ? sum_pct_(v) : sum_int_(v); }
function sum_esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
/** değişim rozeti; inv = düşüş iyidir (maliyet) */
function sum_badge_(a, b, inv) {
  var c = sum_chg_(a, b);
  if (c == null || !isFinite(c)) return '<span class="chg">–</span>';
  // inv: true = düşüş iyi; 'n' = nötr (harcama gibi tercih olan metrikler, hep siyah)
  var good = inv ? c < 0 : c > 0, cls = inv === 'n' ? ' nt' : Math.abs(c) < 0.005 ? '' : good ? ' up' : ' down';
  return '<span class="chg' + cls + '">' + (c >= 0 ? '▲ ' : '▼ ') + '%' + sum_num_(Math.abs(c) * 100, 1) + '</span>';
}

/* ---------------- HTML (sekme + PDF aynı tasarım) ---------------- */
function sum_css_(pdf) {
  return '.exs{font-family:Arial,Helvetica,sans-serif;color:#0b1b33;}' +
    '.exs .slide{background:#fff;' + (pdf ? 'width:1280px;height:720px;page-break-after:always;overflow:hidden;' : 'max-width:1280px;margin:0 auto 18px;border:1px solid #e3e8ef;border-radius:12px;box-shadow:0 2px 10px rgba(0,0,0,.05);') + 'position:relative;padding:0;box-sizing:border-box;}' +
    '.exs .slide:last-child{page-break-after:auto;}' +
    '.exs .hd{background:#000E24;color:#fff;padding:22px 40px;border-bottom:5px solid #06AEEF;}' +
    '.exs .hd table{width:100%;border-collapse:collapse;}' +
    '.exs .hd h1{margin:0;font-size:26px;font-weight:bold;letter-spacing:.2px;}' +
    '.exs .hd .sub{color:#9fc8e8;font-size:14px;margin-top:4px;}' +
    '.exs .hd .br{text-align:right;font-size:15px;color:#fff;font-weight:bold;white-space:nowrap;}.exs .hd .br img{vertical-align:middle;display:inline-block;}.exs .hd .lb{height:40px;}.exs .hd .ls{height:24px;}.exs .hd .lx{display:inline-block;vertical-align:middle;margin:0 14px;color:#8a97a8;font-weight:normal;font-size:18px;}' +
    '.exs .bd{padding:26px 40px;}' +
    '.exs h2{font-size:18px;margin:0 0 14px;color:#000E24;}' +
    '.exs .kg{width:100%;border-collapse:separate;border-spacing:12px 12px;margin:-12px;}' +
    '.exs .k{background:#f3f7fb;border-radius:10px;padding:16px 18px;vertical-align:top;width:25%;}' +
    '.exs .k .l{font-size:12px;color:#5b6b80;text-transform:uppercase;letter-spacing:.4px;}' +
    '.exs .k .v{font-size:28px;font-weight:bold;margin:6px 0 4px;color:#000E24;}' +
    '.exs .k .p{font-size:12px;color:#5b6b80;}' +
    '.exs .kg.k5 .v{font-size:26px;}.exs .kg.k5 .l{font-size:11px;}.exs .kg.k5 td.k{width:20%;}' +
    '.exs .chg{font-size:12px;font-weight:bold;color:#5b6b80;}.exs .chg.up{color:#12805c;}.exs .chg.down{color:#c2362f;}.exs .chg.nt{color:#0b1b33;}' +
    '.exs .tb{width:100%;border-collapse:collapse;font-size:13px;}' +
    '.exs .tb th{background:#eef3f8;color:#3a4a5e;text-align:right;padding:9px 10px;font-size:12px;}' +
    '.exs .tb th:first-child,.exs .tb td:first-child{text-align:left;}' +
    '.exs .tb td{padding:9px 10px;border-bottom:1px solid #e8edf3;text-align:right;}' +
    '.exs .tb tr.tot td{font-weight:bold;background:#f7f9fc;}' +
    '.exs .tb .mut{color:#8a97a8;}' +
    '.exs .hl{margin:0;padding:0;list-style:none;}' +
    '.exs .hl li{font-size:16px;line-height:1.45;padding:9px 0 9px 26px;border-bottom:1px solid #eef2f6;position:relative;}' +
    '.exs .hl li .dt{position:absolute;left:2px;top:8px;color:#06AEEF;font-size:16px;}' +
    '.exs .ft{position:absolute;left:40px;right:40px;bottom:14px;font-size:11px;color:#8a97a8;}' +
    '.exs table.bar{width:100%;border-collapse:collapse;}.exs table.bar td{padding:0 !important;border:0 !important;}.exs table.bar img{display:block;width:100%;height:10px;}' +
    '.exs .cr{width:100%;border-collapse:separate;border-spacing:14px 0;margin:0 -14px;}' +
    '.exs .cr td{vertical-align:top;width:25%;}' +
    '.exs .cr .im{width:100%;height:250px;background:#f0f3f7 center/cover no-repeat;border-radius:10px;}' +
    '.exs .cr .im img{width:100%;height:250px;object-fit:cover;border-radius:10px;display:block;}' +
    '.exs .cr .n{font-size:12px;font-weight:bold;margin:8px 0 2px;word-break:break-all;}' +
    '.exs .cr .m{font-size:12px;color:#3a4a5e;line-height:1.5;}' +
    '.exs .fn td{padding:0 6px;vertical-align:bottom;text-align:center;}' +
    '.exs .tb.sm td,.exs .tb.sm th{padding:6px 10px;}.exs .tb.xs{font-size:12.5px;}.exs .tb.xs td,.exs .tb.xs th{padding:4px 10px;}.exs .tb tr.sep td{border-top:2px solid #c9d5e2;}' +
    '.exs .hl.sm li{font-size:13.5px;padding:6px 0 6px 22px;}.exs .hl.sm li .dt{top:5px;font-size:13px;}' +
    '.exs .lg{font-size:12px;color:#5b6b80;margin:-8px 0 6px;text-align:right;}.exs .lg img{width:12px;height:12px;vertical-align:-1px;}' +
    '.exs .ch{margin-bottom:8px;}.exs .ct{font-size:13.5px;margin-bottom:2px;color:#000E24;}' +
    '.exs .cg{width:100%;border-collapse:collapse;table-layout:fixed;}.exs .cg td{text-align:center;padding:0 5px;}' +
    '.exs .cb{vertical-align:bottom;border-bottom:1px solid #c9d5e2;}.exs .cb img{display:block;width:100%;}.exs .cv{font-size:10px;color:#3a4a5e;margin-bottom:2px;white-space:nowrap;}' +
    '.exs .ca{font-size:10px;color:#8a97a8;padding-top:3px !important;}.exs .cg td.s{border-left:1px dashed #c9d5e2;}' +
    '.exs .hd{background:none;color:#000E24;padding:24px 40px 16px;}.exs .hd h1{color:#000E24;font-size:28px;}.exs .hd .sub{color:#5b6b80;}.exs .hd .br{color:#000E24;}' +
    (pdf ? '.exs .k{background:none;border:1px solid #d9e2ec;}.exs .tb th{background:none;border-bottom:2px solid #d9e2ec;}.exs .tb tr.tot td{background:none;border-top:2px solid #d9e2ec;}' : '');
}
var SUM_PX_ = { l: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNYducbAASkAnnHeBWsAAAAAElFTkSuQmCC', b: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgW/ceAAJhAaRmsftBAAAAAElFTkSuQmCC', t: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN48fYzAAWJAsl1aQq3AAAAAElFTkSuQmCC' };
function sum_bar_(pct) {
  var w = Math.max(0, Math.min(100, Math.round((pct || 0) * 100)));
  return '<table class="bar"><tr>' + (w > 0 ? '<td style="width:' + w + '%"><img src="' + SUM_PX_.b + '"></td>' : '') + (w < 100 ? '<td><img src="' + SUM_PX_.t + '"></td>' : '') + '</tr></table>';
}
var SUM_WD = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
function sum_dshort_(d, long) { return (long ? (+d.slice(8)) + ' ' + SUM_MONTHS[+d.slice(5, 7) - 1].slice(0, 3) + ' ' : (+d.slice(8)) + '.' + d.slice(5, 7) + ' ') + SUM_WD[sum_dow_(d)]; }
/** günlük çizgi grafik: bu hafta ile önceki hafta gün gün üst üste (Pzt–Paz), inline SVG */
function sum_chart_(days, m) {
  var key = m[1], unit = m[2], W = 1200, H = 96, L = 70, R = 70, T = 18, B = 18;
  var cur = days.filter(function (x) { return x.cur; }), prv = days.filter(function (x) { return !x.cur; });
  var cv = cur.map(function (x) { return x.k[key] || 0; }), pv = prv.map(function (x) { return x.k[key] || 0; });
  var mx = Math.max.apply(null, cv.concat(pv, [0])) || 1;
  var X = function (i) { return L + i * (W - L - R) / 6; }, Y = function (v) { return T + (H - T - B) * (1 - v / mx); };
  var path = function (vs) { return vs.map(function (v, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); }).join(' '); };
  var g = '<line x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '" stroke="#d9e2ec" stroke-width="1"/>';
  g += '<path d="' + path(pv) + '" fill="none" stroke="#9fb3c8" stroke-width="2" stroke-dasharray="6 4"/>';
  g += '<path d="' + path(cv) + '" fill="none" stroke="#06AEEF" stroke-width="3"/>';
  cv.forEach(function (v, i) {
    g += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="4" fill="#06AEEF"/>' +
      '<text x="' + X(i).toFixed(1) + '" y="' + (Y(v) - 8).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#0b1b33" font-family="Arial">' + sum_esc_(sum_fmt_(v, unit)) + '</text>';
  });
  cur.forEach(function (x, i) { g += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 3) + '" text-anchor="middle" font-size="10.5" fill="#8a97a8" font-family="Arial">' + sum_esc_(SUM_WD[sum_dow_(x.date)]) + '</text>'; });
  var cw = cv.reduce(function (a, v) { return a + v; }, 0), pw = pv.reduce(function (a, v) { return a + v; }, 0);
  return '<div class="ch"><div class="ct"><b>' + m[0] + '</b> &nbsp;<span class="mut">Bu hafta ' + sum_fmt_(cw, unit) + ' · önceki ' + sum_fmt_(pw, unit) + '</span> ' + sum_badge_(cw, pw, m[3]) + '</div>' +
    '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ' + W + ' ' + H + '" style="display:block;width:100%;height:auto">' + g + '</svg></div>';
}
function sum_slide_(title, body, d, n) {
  return '<div class="slide"><div class="hd"><table><tr><td><h1>' + sum_esc_(title) + '</h1><div class="sub">Haftalık Yönetici Özeti · ' + sum_esc_(d.period.label) + '</div></td>' +
    '<td class="br">' + sum_logo_(SUM_LOGO_BRAND, 'lb', d.brand) + '<span class="lx">×</span>' + sum_logo_(SUM_LOGO_SEM, 'ls', 'SEM') + '</td></tr></table></div><div class="bd">' + body + '</div>' +
    '<div class="ft">Kaynak: reklam panelleri (harcama) ve GA4 (oturum, satış, gelir) · Önceki hafta: ' + sum_esc_(sum_dlabel_(d.period.pfrom) + ' – ' + sum_dlabel_(d.period.pto)) + ' · Sayfa ' + n + '</div></div>';
}
function sum_kcard_(l, v, prevTxt, badge) { return '<td class="k"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="p">' + badge + ' &nbsp;' + prevTxt + '</div></td>'; }
function sum_html_(d, opt) {
  opt = opt || {};
  var t = d.total, tp = d.totalPrev, p = d.paid, pp = d.paidPrev, S = [], n = 0;
  // 1) özet
  var nk = d.newCust || {};
  var k1 = '<table class="kg k5"><tr>' +
    sum_kcard_('Satış tutarı (GA4)', sum_money_(t.revenue), 'Önceki: ' + sum_money_(tp.revenue), sum_badge_(t.revenue, tp.revenue)) +
    sum_kcard_('Reklam harcaması', sum_money_(p.spend), 'Önceki: ' + sum_money_(pp.spend), sum_badge_(p.spend, pp.spend, 'n')) +
    sum_kcard_('ROAS (reklam)', sum_x_(p.roas), 'Önceki: ' + sum_x_(pp.roas), sum_badge_(p.roas, pp.roas)) +
    sum_kcard_('Satış adedi', sum_int_(t.purchases), 'Önceki: ' + sum_int_(tp.purchases), sum_badge_(t.purchases, tp.purchases)) +
    sum_kcard_('Satış başı maliyet', sum_money_(p.cpa), 'Önceki: ' + sum_money_(pp.cpa), sum_badge_(p.cpa, pp.cpa, true)) +
    '</tr><tr>' +
    sum_kcard_('Oturum', sum_int_(t.sessions), 'Önceki: ' + sum_int_(tp.sessions), sum_badge_(t.sessions, tp.sessions)) +
    sum_kcard_('Dönüşüm oranı', sum_pct_(t.cvr, 2), 'Önceki: ' + sum_pct_(tp.cvr, 2), sum_badge_(t.cvr, tp.cvr)) +
    sum_kcard_('Sepet ortalaması', sum_money_(t.aov), 'Önceki: ' + sum_money_(tp.aov), sum_badge_(t.aov, tp.aov)) +
    sum_kcard_('Yeni müşteri', sum_int_(nk.cur), 'Önceki: ' + sum_int_(nk.prev), sum_badge_(nk.cur, nk.prev)) +
    sum_kcard_('Yeni müşteri maliyeti', sum_money_(nk.cost), 'Önceki: ' + sum_money_(nk.costPrev), sum_badge_(nk.cost, nk.costPrev, true)) +
    '</tr></table>';
  S.push(sum_slide_('Haftanın özeti', k1 + '<div style="height:18px"></div><h2>Öne çıkanlar</h2><ul class="hl">' + d.highlights.slice(0, 3).map(function (h) { return '<li><span class="dt">●</span>' + sum_esc_(h) + '</li>'; }).join('') + '</ul>', d, ++n));
  // 2) mecralar + huni + diğer öne çıkanlar
  var rows = d.platforms.map(function (x) {
    var ns = SUM_NOSPEND[x.name];
    return '<tr><td>' + sum_esc_(x.name) + '</td><td>' + (ns ? '<span class="mut">–</span>' : sum_money_(x.cur.spend) + ' ' + sum_badge_(x.cur.spend, x.prev.spend, 'n')) + '</td>' +
      '<td>' + sum_money_(x.cur.revenue) + ' ' + sum_badge_(x.cur.revenue, x.prev.revenue) + '</td><td>' + (ns ? '<span class="mut">–</span>' : sum_x_(x.cur.roas) + ' ' + sum_badge_(x.cur.roas, x.prev.roas)) + '</td>' +
      '<td>' + sum_int_(x.cur.purchases) + '</td><td>' + (ns ? '<span class="mut">–</span>' : sum_money_(x.cur.cpa) + ' ' + sum_badge_(x.cur.cpa, x.prev.cpa, true)) + '</td><td>' + sum_int_(x.cur.sessions) + '</td><td>' + sum_pct_(x.cur.cvr, 2) + ' ' + sum_badge_(x.cur.cvr, x.prev.cvr) + '</td>' +
      '<td>' + sum_int_(x.cur.nc) + ' ' + sum_badge_(x.cur.nc, x.prev.nc) + '</td><td>' + (ns ? '<span class="mut">–</span>' : sum_money_(x.cur.cpnc) + ' ' + sum_badge_(x.cur.cpnc, x.prev.cpnc, true)) + '</td></tr>';
  }).join('');
  rows += '<tr class="tot"><td>Toplam</td><td>' + sum_money_(p.spend) + '</td><td>' + sum_money_(t.revenue) + '</td><td>' + sum_x_(t.revenue && p.spend ? t.revenue / p.spend : null) + '<span class="mut"> (blended)</span></td><td>' + sum_int_(t.purchases) + '</td><td>' + sum_money_(p.spend && t.purchases ? p.spend / t.purchases : null) + '</td><td>' + sum_int_(t.sessions) + '</td><td>' + sum_pct_(t.cvr, 2) + '</td><td>' + sum_int_(nk.cur) + '</td><td>' + sum_money_(nk.cost) + '</td></tr>';
  var fc = d.funnel.cur, fp = d.funnel.prev;
  var fsteps = [['Oturum', fc.sessions, fp.sessions], ['Sepete ekleme', fc.addToCarts, fp.addToCarts], ['Ödeme adımı', fc.checkouts, fp.checkouts], ['Satış', fc.purchases, fp.purchases]];
  var fmax = Math.max.apply(null, fsteps.map(function (s) { return s[1] || 0; })) || 1;
  var fun = '<table class="tb sm"><tr><th>Web hunisi (GA4)</th><th>Bu hafta</th><th>Oran</th><th>Değişim</th></tr>' + fsteps.map(function (s, i) {
    return '<tr><td style="width:46%">' + s[0] + '<div style="margin-top:4px">' + sum_bar_(Math.max(0.01, (s[1] || 0) / fmax)) + '</div></td><td>' + sum_int_(s[1]) + '</td><td>' + (i ? sum_pct_(fsteps[i - 1][1] ? s[1] / fsteps[i - 1][1] : null, 1) : '') + '</td><td>' + sum_badge_(s[1], s[2]) + '</td></tr>';
  }).join('') + '</table>';
  var rest = d.highlights.slice(3);
  S.push(sum_slide_('Mecra performansı', '<table class="tb sm"><tr><th>Mecra</th><th>Harcama</th><th>Satış tutarı</th><th>ROAS</th><th>Satış</th><th>Satış başı maliyet</th><th>Oturum</th><th>Dönüşüm oranı</th><th>Yeni müşteri</th><th>Yeni müşteri maliyeti</th></tr>' + rows + '</table>' +
    '<div class="mut" style="font-size:11px;margin-top:6px;color:#8a97a8">Değişimler önceki haftaya göre. "Diğer": GA4\'te reklam mecralarına ve organik kanallara bağlanamayan kalan trafik.</div>' +
    '<table style="width:100%;border-collapse:collapse;margin-top:18px"><tr><td style="width:48%;vertical-align:top;padding-right:24px"><h2>Site hunisi</h2>' + fun + '</td>' +
    '<td style="vertical-align:top">' + (rest.length ? '<h2>Diğer öne çıkanlar</h2><ul class="hl sm">' + rest.map(function (h) { return '<li><span class="dt">●</span>' + sum_esc_(h) + '</li>'; }).join('') + '</ul>' : '') + '</td></tr></table>', d, ++n));
  // 3) trend grafikleri (son 2 hafta, günlük)
  var days = d.days || [];
  var TR = [['Harcama', 'spend', 'money', 'n'], ['Satış tutarı (ciro)', 'revenue', 'money'], ['Satış adedi (sipariş)', 'purchases', 'int'], ['Oturum', 'sessions', 'int']];
  var charts = TR.map(function (m) { return sum_chart_(days, m); }).join('');
  S.push(sum_slide_('Trendler · bu hafta ve önceki hafta', '<div class="lg"><svg xmlns="http://www.w3.org/2000/svg" width="26" height="10"><line x1="0" y1="5" x2="26" y2="5" stroke="#9fb3c8" stroke-width="2" stroke-dasharray="6 4"/></svg> Önceki hafta &nbsp;&nbsp; <svg xmlns="http://www.w3.org/2000/svg" width="26" height="10"><line x1="0" y1="5" x2="26" y2="5" stroke="#06AEEF" stroke-width="3"/></svg> Bu hafta (gün gün karşılaştırma)</div>' + charts, d, ++n));
  // 4) günlük kırılım tablosu
  function drow(lbl, k, cls) {
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + lbl + '</td><td>' + sum_money_(k.spend) + '</td><td>' + sum_money_(k.revenue) + '</td><td>' + sum_int_(k.purchases) + '</td><td>' + sum_int_(k.sessions) + '</td><td>' + sum_x_(k.roas) + '</td><td>' + sum_money_(k.cpa) + '</td><td>' + sum_money_(k.aov) + '</td><td>' + sum_pct_(k.cvr, 2) + '</td><td>' + sum_int_(k.nc) + '</td><td>' + sum_money_(k.cpnc) + '</td></tr>';
  }
  var wk = function (cur) { return days.filter(function (x) { return x.cur === cur; }).reduce(function (a, x) { return sum_add_(a, x.k); }, sum_kpi_({})); };
  var dt = '<table class="tb xs"><tr><th>Gün</th><th>Harcama</th><th>Satış tutarı</th><th>Sipariş</th><th>Oturum</th><th>ROAS</th><th>Satış başı maliyet</th><th>Sepet ort.</th><th>Dönüşüm oranı</th><th>Yeni müşteri</th><th>YM maliyeti</th></tr>' +
    days.map(function (x, i) { return drow(sum_dshort_(x.date, true), x.k, i === 7 ? 'sep' : ''); }).join('') +
    drow('Önceki hafta', wk(false), 'tot sep') + drow('Bu hafta', wk(true), 'tot') + '</table>';
  S.push(sum_slide_('Günlük kırılım · son 2 hafta', dt + '<div class="mut" style="font-size:11px;margin-top:6px;color:#8a97a8">Harcama reklam panellerinden, diğer metrikler GA4\'ten (sitenin tamamı). ROAS = satış tutarı / harcama.</div>', d, ++n));
  // 5) ay başından bugüne (MTD) + hedefler
  if (d.mtd) {
    var M = d.mtd, c = M.cur, pv = M.prev, mLbl = SUM_MONTHS[+M.to.slice(5, 7) - 1], pLbl = SUM_MONTHS[+M.pto.slice(5, 7) - 1];
    var pt = function (v) { return pLbl + ': ' + v; };
    var cpsC = c.paid.spend && c.total.purchases ? c.paid.spend / c.total.purchases : null, cpsP = pv.paid.spend && pv.total.purchases ? pv.paid.spend / pv.total.purchases : null;
    var km = '<table class="kg k5"><tr>' +
      sum_kcard_('Satış tutarı', sum_money_(c.total.revenue), pt(sum_money_(pv.total.revenue)), sum_badge_(c.total.revenue, pv.total.revenue)) +
      sum_kcard_('Reklam harcaması', sum_money_(c.paid.spend), pt(sum_money_(pv.paid.spend)), sum_badge_(c.paid.spend, pv.paid.spend, 'n')) +
      sum_kcard_('ROAS (reklam)', sum_x_(c.paid.roas), pt(sum_x_(pv.paid.roas)), sum_badge_(c.paid.roas, pv.paid.roas)) +
      sum_kcard_('Satış adedi', sum_int_(c.total.purchases), pt(sum_int_(pv.total.purchases)), sum_badge_(c.total.purchases, pv.total.purchases)) +
      sum_kcard_('Satış başı maliyet', sum_money_(cpsC), pt(sum_money_(cpsP)), sum_badge_(cpsC, cpsP, true)) +
      '</tr><tr>' +
      sum_kcard_('Oturum', sum_int_(c.total.sessions), pt(sum_int_(pv.total.sessions)), sum_badge_(c.total.sessions, pv.total.sessions)) +
      sum_kcard_('Dönüşüm oranı', sum_pct_(c.total.cvr, 2), pt(sum_pct_(pv.total.cvr, 2)), sum_badge_(c.total.cvr, pv.total.cvr)) +
      sum_kcard_('Sepet ortalaması', sum_money_(c.total.aov), pt(sum_money_(pv.total.aov)), sum_badge_(c.total.aov, pv.total.aov)) +
      sum_kcard_('Yeni müşteri', sum_int_(c.newCust), pt(sum_int_(pv.newCust)), sum_badge_(c.newCust, pv.newCust)) +
      sum_kcard_('Yeni müşteri maliyeti', sum_money_(c.ncCost), pt(sum_money_(pv.ncCost)), sum_badge_(c.ncCost, pv.ncCost, true)) +
      '</tr></table>';
    var tg = '';
    if (d.targets && d.targets.items.length) {
      tg = '<div style="height:16px"></div><h2>' + sum_esc_(d.targets.label) + ' hedefleri <span class="mut" style="font-size:13px;font-weight:normal">(ayın ' + d.targets.elapsed + '/' + d.targets.dim + ' günü)</span></h2><table class="tb sm"><tr><th>Hedef</th><th>Gerçekleşen</th><th>Ay hedefi</th><th style="width:44%">Gerçekleşme</th></tr>' +
        d.targets.items.map(function (i) {
          return '<tr><td>' + sum_esc_(i.label) + '</td><td>' + sum_fmt_(i.actual, i.unit) + '</td><td>' + sum_fmt_(i.target, i.unit) + '</td><td><table style="width:100%;border-collapse:collapse"><tr><td style="padding:0;border:0">' + sum_bar_(i.pct) + '</td><td style="padding:0 0 0 10px;border:0;width:48px;font-weight:bold">' + sum_pct_(i.pct, 0) + '</td></tr></table></td></tr>';
        }).join('') + '</table>';
    }
    S.push(sum_slide_('Ay başından bugüne · ' + mLbl, '<div class="mut" style="font-size:13px;margin:-6px 0 12px;color:#5b6b80">' + sum_esc_(sum_dlabel_(M.from) + ' – ' + sum_dlabel_(M.to)) + ' (' + M.days + ' gün), ' +
      sum_esc_(sum_dlabel_(M.pfrom) + ' – ' + sum_dlabel_(M.pto)) + ' ile karşılaştırma</div>' + km + tg, d, ++n));
  }
  var css = '<style>' + sum_css_(!!opt.pdf) + (opt.pdf ? '@page{size:1280px 720px;margin:0}html,body{margin:0;padding:0;}' : '') + '</style>';
  return css + '<div class="exs">' + S.join('') + '</div>';
}

/* ---------------- PDF + mail ---------------- */
function sum_inlineImages_(d) {
  var out = {};
  (d.creatives || []).forEach(function (c) {
    if (!c.img || out[c.img]) return;
    try {
      var r = UrlFetchApp.fetch(c.img, { muteHttpExceptions: true, followRedirects: true });
      if (r.getResponseCode() !== 200) return;
      var b = r.getBlob(), ct = String(b.getContentType() || 'image/jpeg');
      if (!/image\/(jpe?g|png|gif)/.test(ct)) { try { b = b.getAs('image/png'); ct = 'image/png'; } catch (e) { return; } }
      out[c.img] = 'data:' + ct + ';base64,' + Utilities.base64Encode(b.getBytes());
    } catch (e) {}
  });
  return out;
}
function sum_pdf_(d) {
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' + sum_html_(d, { pdf: true }) + '</body></html>';
  var name = (d.brand + ' - Haftalık Yönetici Özeti - ' + d.period.from + '_' + d.period.to).replace(/[\\/:*?"<>|]/g, '-') + '.pdf';
  return Utilities.newBlob(html, 'text/html', 'summary.html').getAs('application/pdf').setName(name);
}
function sum_reportUrl_() {
  return GUEST_DEPLOYMENT_ID ? 'https://script.google.com/macros/s/' + GUEST_DEPLOYMENT_ID + '/exec' : ScriptApp.getService().getUrl();
}
function sum_send_(ss, d, to, test) {
  var pdf = sum_pdf_(d), t = d.total, p = d.paid;
  var body = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#0b1b33;line-height:1.5">' +
    '<p>Selamlar,</p><p>' + sum_esc_(d.period.label) + ' haftasının yönetici özeti sunumu ektedir.</p>' +
    '<p><b>Satış tutarı:</b> ' + sum_money_(t.revenue) + ' · <b>Harcama:</b> ' + sum_money_(p.spend) + ' · <b>ROAS:</b> ' + sum_x_(p.roas) + ' · <b>Satış:</b> ' + sum_int_(t.purchases) + '</p>' +
    '<ul>' + d.highlights.slice(0, 4).map(function (h) { return '<li>' + sum_esc_(h) + '</li>'; }).join('') + '</ul>' +
    '<p>Detaylı rapor: <a href="' + sum_reportUrl_() + '">' + sum_esc_(d.brand) + '</a></p><p>Sevgiler,</p></div>';
  MailApp.sendEmail({ to: to.join(','), subject: (test ? '[TEST] ' : '') + d.brand + ' · Haftalık Yönetici Özeti · ' + d.period.label,
    htmlBody: body, attachments: [pdf], name: d.brand });
  sh_log_(ss, 'ozet', 'INFO', (test ? 'Test ' : '') + 'yönetici özeti gönderildi (' + d.period.from + ' – ' + d.period.to + ') → ' + to.join(', '));
}
function sum_emails_(s) { return String(s.SUMMARY_EMAILS || '').toLowerCase().split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(function (x) { return /@/.test(x); }); }

/** Pazartesi tetikleyicisi: geçen haftanın özetini listeye gönderir. */
function summary_weekly() {
  var ss = cfg_(), s = sh_settings_(ss);
  if (String(s.SUMMARY_ENABLED).toLowerCase() !== 'true') return;
  var to = sum_emails_(s);
  if (!to.length) { sh_log_(ss, 'ozet', 'WARN', 'Executive summary: alıcı listesi boş, gönderilmedi.'); return; }
  try { sum_send_(ss, sum_data_(ss, sum_period_()), to, false); sh_setState_(ss, 'SUMMARY_LAST', sh_now_()); }
  catch (e) { sh_log_(ss, 'ozet', 'ERROR', 'Executive summary: ' + (e.message || e)); }
}
/** runSync'ten çağrılır: haftalık tetikleyiciyi kurar (pazartesi SUMMARY_HOUR, İstanbul). */
function sum_ensureTrigger_(ss) {
  var s = sh_settings_(ss), hm = String(s.SUMMARY_HOUR || '07:30').split(':'), sig = hm.join(':');
  var pp = PropertiesService.getScriptProperties();
  var have = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'summary_weekly'; });
  if (have.length && pp.getProperty('SUMMARY_TRIG') === sig) return;
  have.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('summary_weekly').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(+hm[0] || 7).nearMinute(+hm[1] || 0).inTimezone(SUM_TZ).create();
  pp.setProperty('SUMMARY_TRIG', sig);
}

/* ---------------- web uygulaması ---------------- */
function apiSummary(json, gk) { GK_ = gk || '';
  return api_(function () {
    var o = JSON.parse(json || '{}'), ss = cfg_(), per = sum_period_(o.monday), admin = isAdmin_(ss);
    var c = CacheService.getScriptCache(), ck = 'SUMH4_' + per.from + '_' + (PropertiesService.getScriptProperties().getProperty('CUBE_BUILT_AT') || ''), hit = null;
    try { hit = c.get(ck); } catch (e) {}
    var html = hit;
    if (!html) { html = sum_html_(sum_data_(ss, per), {}); try { c.put(ck, html, 21600); } catch (e) {} }
    var weeks = [], m = sh_addDays_(sum_monday_(sh_today_()), -7);
    for (var i = 0; i < 12; i++) { weeks.push({ v: m, l: sum_dlabel_(m) + ' – ' + sum_dlabel_(sh_addDays_(m, 6)) }); m = sh_addDays_(m, -7); }
    var out = { html: html, period: per, weeks: weeks };
    if (admin) { var s = sh_settings_(ss); out.cfg = { emails: s.SUMMARY_EMAILS || '', enabled: String(s.SUMMARY_ENABLED).toLowerCase() === 'true', hour: s.SUMMARY_HOUR || '07:30', last: sh_getState_(ss, 'SUMMARY_LAST') || '' }; }
    return out;
  });
}
function apiSummarySave(json, gk) { GK_ = gk || '';
  return api_(function () {
    requireAdmin_();
    var o = JSON.parse(json), ss = cfg_();
    var em = String(o.emails || '').toLowerCase().split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); });
    sh_setSetting_(ss, 'SUMMARY_EMAILS', em.join(', '));
    sh_setSetting_(ss, 'SUMMARY_ENABLED', o.enabled ? 'true' : 'false');
    if (/^\d{1,2}:\d{2}$/.test(String(o.hour || ''))) sh_setSetting_(ss, 'SUMMARY_HOUR', String(o.hour));
    try { sum_ensureTrigger_(ss); } catch (e) {}
    sh_log_(ss, 'ozet', 'INFO', 'Executive summary ayarları: ' + (o.enabled ? 'açık' : 'kapalı') + ', ' + em.length + ' alıcı (' + who_() + ')');
    return { emails: em.join(', '), enabled: !!o.enabled };
  });
}
function apiSummarySend(json, gk) { GK_ = gk || '';
  return api_(function () {
    requireAdmin_();
    var o = JSON.parse(json || '{}'), ss = cfg_(), per = sum_period_(o.monday), d = sum_data_(ss, per);
    var to = o.all ? sum_emails_(sh_settings_(ss)) : [who_()].filter(String);
    if (!to.length) throw new Error(o.all ? 'Alıcı listesi boş.' : 'Hesap e-postası bulunamadı.');
    sum_send_(ss, d, to, !o.all);
    return 'Gönderildi: ' + to.join(', ');
  });
}
function apiSummaryPdf(json, gk) { GK_ = gk || '';
  return api_(function () {
    var o = JSON.parse(json || '{}'), ss = cfg_(), pdf = sum_pdf_(sum_data_(ss, sum_period_(o.monday)));
    return { name: pdf.getName(), b64: Utilities.base64Encode(pdf.getBytes()) };
  });
}

/** Özet başlığındaki logo: SummaryLogos.js'te base64 PNG varsa görsel, yoksa ad (yazı) */
function sum_logo_(src, cls, alt) {
  return src ? '<img class="' + cls + '" src="' + src + '" alt="' + sum_esc_(alt) + '">' : '<span style="color:#0b1b2e;font-size:18px;font-weight:bold;vertical-align:middle;">' + sum_esc_(alt) + '</span>';
}
