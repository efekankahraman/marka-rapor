/**
 * CampGroups.js — kampanya grupları.
 * Config > "Kampanya Grupları" sayfasındaki kurallar: adında (büyük/küçük harf ve Türkçe karakter fark etmeksizin)
 * "İçerir" kalıplarından biri geçen (ve "Hariç" kalıplarından hiçbiri geçmeyen) kampanyalar o gruba girer.
 * Kurallar sırayla denenir, ilk eşleşen geçerlidir. Mecra boşsa tüm mecralara uygulanır.
 * Hiçbir kurala uymayan reklam kampanyaları "Grupsuz" görünür; Organik / Direct ve Diğer kendi adlarıyla kalır.
 * En az bir kural varsa raporda "Kampanya grubu" seviyesi ve kampanya seviyesinde "Kampanya grubu" kolonu çıkar.
 */

var CG_SHEET = 'Kampanya Grupları';
var CG_HEADER = ['Sıra', 'Grup', 'İçerir (virgülle, biri yeterli)', 'Hariç (virgülle)', 'Mecra (boş = hepsi)'];
var CG_NONE = 'Grupsuz';
var CG_MEMO_ = null;

function cg_sheet_(ss, create) {
  var sh = ss.getSheetByName(CG_SHEET);
  if (!sh && create) {
    sh = ss.insertSheet(CG_SHEET);
    sh.getRange(1, 1, 1, CG_HEADER.length).setValues([CG_HEADER]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function cg_norm_(s) {
  return String(s || '').replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase()
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').trim();
}
function cg_terms_(s) { return String(s || '').split(',').map(cg_norm_).filter(String); }

/** Kurallar: [{ group, inc: [..], exc: [..], platform, incRaw, excRaw }] (sıra korunur). Bir çalışma içinde önbellekli. */
function cg_rules_(ss) {
  if (CG_MEMO_) return CG_MEMO_;
  var out = [];
  try {
    ss = ss || cfg_();
    var sh = cg_sheet_(ss, false);
    if (sh && sh.getLastRow() > 1) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues()
        .map(function (r, i) { return { ord: +r[0] || (i + 1), group: String(r[1] || '').trim(), incRaw: String(r[2] || '').trim(), excRaw: String(r[3] || '').trim(), platform: String(r[4] || '').trim() }; })
        .filter(function (r) { return r.group && r.incRaw; })
        .sort(function (a, b) { return a.ord - b.ord; })
        .forEach(function (r) { r.inc = cg_terms_(r.incRaw); r.exc = cg_terms_(r.excRaw); if (r.inc.length) out.push(r); });
    }
  } catch (e) {}
  CG_MEMO_ = cg_label_(out);
  return CG_MEMO_;
}
/** Aynı grup adı farklı mecralara ayrı kurallarla verildiyse mecra adı eklenir ("Reach · Meta", "Reach · TikTok"): gruplar mecraya göre ayrılır. */
function cg_label_(rules) {
  var pl = {};
  rules.forEach(function (r) { (pl[r.group] = pl[r.group] || {})[r.platform || '*'] = 1; });
  rules.forEach(function (r) { r.label = r.platform && Object.keys(pl[r.group]).length > 1 ? r.group + ' · ' + r.platform : r.group; });
  return rules;
}
function cg_on_(ss) { return cg_rules_(ss).length > 0; }
function cg_names_(ss) {
  var seen = {}, out = [];
  cg_rules_(ss).forEach(function (r) { var g = r.label || r.group; if (!seen[g]) { seen[g] = 1; out.push(g); } });
  return out;
}

/** (mecra, kampanya adı) → grup adı */
function cg_fn_(rules) {
  var memo = {};
  return function (platform, name) {
    if (platform === ORG_PLATFORM || platform === OTH_PLATFORM) return platform;
    var k = platform + '|' + name;
    if (memo[k] != null) return memo[k];
    var n = cg_norm_(name), g = CG_NONE;
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.platform && r.platform !== platform) continue;
      if (!r.inc.some(function (t) { return n.indexOf(t) >= 0; })) continue;
      if (r.exc.some(function (t) { return n.indexOf(t) >= 0; })) continue;
      g = r.label || r.group; break;
    }
    return (memo[k] = g);
  };
}

/** Rapor sorgu önbelleği anahtarına girer: kurallar değişince eski sonuçlar kullanılmaz. */
function cg_ver_() { return PropertiesService.getScriptProperties().getProperty('CG_VER') || ''; }

/* ---------------- Web API ---------------- */

/** Kurallar + seçili tarih aralığında grup özeti ve kampanya listesi. json: { from, to, rules? } (rules verilirse kaydedilmemiş kurallarla önizleme) */
function apiCampGroups(json, gk) { GK_ = gk || '';
  return api_(function () {
    var o = JSON.parse(json || '{}'), ss = cfg_();
    var saved = cg_rules_(ss).map(function (r) { return { group: r.group, inc: r.incRaw, exc: r.excRaw, platform: r.platform }; });
    var rules = o.rules ? cg_parse_(o.rules) : cg_rules_(ss);
    return { rules: saved, canEdit: !!who_(), preview: cg_preview_(ss, rules, o.from, o.to) };
  });
}

function apiSaveCampGroups(json, gk) { GK_ = gk || '';
  return api_(function () {
    if (!who_()) throw new Error('Bu işlem için giriş yapmış olmalısınız.');
    var o = JSON.parse(json || '{}'), ss = cfg_();
    var rows = (o.rules || []).map(function (r) { return { group: String(r.group || '').trim(), inc: String(r.inc || '').trim(), exc: String(r.exc || '').trim(), platform: String(r.platform || '').trim() }; })
      .filter(function (r) { return r.group && r.inc; });
    var sh = cg_sheet_(ss, true);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, CG_HEADER.length).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, CG_HEADER.length).setValues(rows.map(function (r, i) { return [i + 1, r.group, r.inc, r.exc, r.platform]; }));
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties().setProperty('CG_VER', String(Date.now()));
    CG_MEMO_ = null;
    sh_log_(ss, 'gruplar', 'INFO', 'Kampanya grupları güncellendi (' + rows.length + ' kural) · ' + who_());
    return { rules: rows, canEdit: true, preview: cg_preview_(ss, cg_rules_(ss), o.from, o.to) };
  });
}

function cg_parse_(list) {
  return cg_label_((list || []).map(function (r) {
    var x = { group: String(r.group || '').trim(), incRaw: String(r.inc || '').trim(), excRaw: String(r.exc || '').trim(), platform: String(r.platform || '').trim() };
    x.inc = cg_terms_(x.incRaw); x.exc = cg_terms_(x.excRaw);
    return x;
  }).filter(function (r) { return r.group && r.inc.length; }));
}

/** Grup bazında harcama / satış tutarı / ROAS ve gruba düşen kampanyalar (küp üzerinden). */
function cg_preview_(ss, rules, from, to) {
  var cube = cube_load_();
  if (!cube) return { groups: [], from: from, to: to };
  to = to || sh_yesterday_(); from = from || sh_addDays_(to, -29);
  var fn = cg_fn_(rules), acc = {};
  sh_accounts_(ss).forEach(function (a) { acc[a.platform + '|' + a.id] = a; });
  var camp = {};
  cube.rows.forEach(function (r) {
    if (r[0] < from || r[0] > to) return;
    var c = camp[r[1]] || (camp[r[1]] = { spend: 0, rev: 0, pur: 0 });
    c.spend += r[3] || 0; c.rev += (r[9] || 0) + (r[12] || 0); c.pur += (r[8] || 0) + (r[11] || 0);
  });
  var G = {};
  cube.camps.forEach(function (c, i) {
    var m = camp[i];
    if (!m || (!m.spend && !m.rev)) return;
    if (c[0] === ORG_PLATFORM || c[0] === OTH_PLATFORM) return;
    var a = acc[c[0] + '|' + c[1]];
    if (a && !a.active) return;
    var g = fn(c[0], c[3]);
    var x = G[g] || (G[g] = { name: g, spend: 0, revenue: 0, purchases: 0, camps: [], plats: {} });
    x.spend += m.spend; x.revenue += m.rev; x.purchases += m.pur;
    var xp = x.plats[c[0]] || (x.plats[c[0]] = { platform: c[0], spend: 0, revenue: 0, purchases: 0 });
    xp.spend += m.spend; xp.revenue += m.rev; xp.purchases += m.pur;
    x.camps.push({ platform: c[0], name: c[3], spend: m.spend, revenue: m.rev });
  });
  var order = rules.map(function (r) { return r.label || r.group; }).concat([CG_NONE]);
  var groups = Object.keys(G).map(function (k) {
    var x = G[k];
    x.camps.sort(function (a, b) { return b.spend - a.spend; });
    x.roas = x.spend ? x.revenue / x.spend : null;
    x.n = x.camps.length;
    x.plats = Object.keys(x.plats).map(function (k) { var q = x.plats[k]; q.roas = q.spend ? q.revenue / q.spend : null; return q; })
      .sort(function (a, b) { return b.spend - a.spend; });
    x.camps = x.camps.slice(0, 200);
    return x;
  }).sort(function (a, b) { return order.indexOf(a.name) - order.indexOf(b.name); });
  return { groups: groups, from: from, to: to };
}
