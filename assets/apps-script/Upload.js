/**
 * Upload.js — "Mecra raporu" yükleme.
 *
 * API'si olmayan (ya da raporu ayrıca gelen) mecraların Excel / CSV raporunu Durum sekmesinden yetkili kişiler yükler:
 *   1) apiUploadAnalyze  → başlık satırı bulunur, kolonlar sistem metrikleriyle otomatik eşleştirilir (güven derecesiyle)
 *   2) apiUploadPreview  → kullanıcının onayladığı eşleştirmeyle dosya okunur; toplamlar, tarih aralığı, atlanan satırlar gösterilir
 *   3) apiUploadCommit   → "Evet, doğru" denince veri ext_upload veri setine yazılır, mecra rapora eklenir
 *   apiUploadList / apiUploadDelete → geçmiş yüklemeler ve geri alma
 *
 * Yetki: Durum adminleri + Settings > UPLOAD_EMAILS (ajans ya da marka ekibi). Diğerleri bu fonksiyonları çağıramaz.
 * Veri: mecra başına bir hesap (Accounts'a "Mecra raporu (yükleme)" notuyla otomatik eklenir, ID: up-<mecra>).
 * Aynı mecranın aynı tarih aralığı yeniden yüklenirse eski satırlar değiştirilir (çift sayım olmaz).
 */

var UPLOAD_DATASET = 'ext_upload';
var UPLOAD_NOTE = 'Mecra raporu (yükleme)';
var UPLOAD_LOG_SHEET = 'Yüklemeler';
var UPLOAD_LOG_HEADER = ['Zaman', 'Yükleyen', 'Dosya', 'Mecra', 'Hesap ID', 'İlk gün', 'Son gün', 'Satır', 'Harcama', 'Para birimi', 'Eşleştirme', 'Durum', 'ID'];
var UPLOAD_MAX_ROWS = 100000;
// Bu adlar API'den gelir; yükleme bunlara yazılırsa aynı veri iki kez sayılır
var UPLOAD_BLOCKED = ['Google Ads', 'Meta', 'GA4', 'Adjust', 'Organik / Direct', 'Diğer'];

// Sistem metrikleri. syn: başlık eşanlamlıları (küçük harf, Türkçe karakterler sadeleştirilmiş)
var UPLOAD_FIELDS = [
  { k: 'date', l: 'Tarih', type: 'date', syn: ['tarih', 'gun', 'date', 'day', 'rapor tarihi', 'report date', 'reporting starts', 'tarih gun', 'yayin tarihi', 'stat time day', 'donem', 'period', 'ay', 'month'] },
  { k: 'campaign_name', l: 'Kampanya adı', type: 'text', syn: ['kampanya', 'kampanya adi', 'kampanya ismi', 'campaign', 'campaign name', 'line item', 'line item name', 'insertion order', 'io', 'ilan', 'ilan adi', 'reklam', 'reklam adi', 'ad name', 'yayin', 'paket', 'proje'] },
  { k: 'campaign_id', l: 'Kampanya ID', type: 'text', syn: ['kampanya id', 'kampanya no', 'campaign id', 'campaignid', 'line item id', 'io id'] },
  { k: 'platform', l: 'Mecra (satır bazında)', type: 'text', syn: ['mecra', 'mecra adi', 'platform', 'publisher', 'yayinci', 'network', 'kanal', 'channel', 'site', 'kaynak', 'source', 'partner', 'ag'] },
  { k: 'spend', l: 'Harcama', type: 'num', syn: ['harcama', 'harcanan', 'harcanan butce', 'maliyet', 'toplam maliyet', 'net maliyet', 'tutar', 'net tutar', 'ucret', 'bedel', 'fatura', 'cost', 'spend', 'spent', 'amount spent', 'media cost', 'net cost', 'gross cost', 'total cost', 'budget spent', 'advertiser cost'] },
  { k: 'impressions', l: 'Gösterim', type: 'num', syn: ['gosterim', 'gosterim sayisi', 'gosterimler', 'impression', 'impressions', 'impr', 'imps', 'displays', 'goruntulenme', 'views'] },
  { k: 'clicks', l: 'Tıklama', type: 'num', syn: ['tiklama', 'tiklamalar', 'tiklanma', 'tiklama sayisi', 'click', 'clicks', 'link clicks', 'link tiklamasi', 'tik'] },
  { k: 'conversions', l: 'Dönüşüm (satış adedi)', type: 'num', syn: ['donusum', 'donusumler', 'donusum sayisi', 'satis', 'satis adedi', 'satis sayisi', 'siparis', 'siparis adedi', 'siparis sayisi', 'conversion', 'conversions', 'purchase', 'purchases', 'orders', 'order count', 'sales count', 'transactions', 'islem', 'islem sayisi', 'lead', 'leads'] },
  { k: 'conv_value', l: 'Dönüşüm değeri (gelir)', type: 'num', syn: ['donusum degeri', 'donusum tutari', 'gelir', 'ciro', 'satis tutari', 'satis geliri', 'siparis tutari', 'siparis degeri', 'revenue', 'conversion value', 'conv value', 'purchase value', 'sales', 'sales amount', 'gmv', 'order value', 'transaction revenue'] },
  { k: 'installs', l: 'Uygulama yükleme', type: 'num', syn: ['install', 'installs', 'yukleme', 'yuklemeler', 'indirme', 'indirmeler', 'app install', 'uygulama yukleme'] },
  { k: 'currency', l: 'Para birimi', type: 'text', syn: ['para birimi', 'currency', 'doviz', 'pb', 'kur'] }
];
var UPLOAD_NUM_KEYS = ['spend', 'impressions', 'clicks', 'conversions', 'conv_value', 'installs'];

/* ---------------- yetki ---------------- */

function upload_emails_(ss) {
  var list = (BRAND.UPLOAD_EMAILS || []).map(function (x) { return String(x).toLowerCase().trim(); });
  try { list = list.concat(String(sh_settings_(ss || cfg_()).UPLOAD_EMAILS || '').toLowerCase().split(/[\s,;]+/)); } catch (e) {}
  return list.filter(function (x) { return /@/.test(x); });
}
function canUpload_(ss) {
  if (isAdmin_(ss)) return true;
  var me = String(who_() || '').toLowerCase();
  return !!me && upload_emails_(ss).indexOf(me) >= 0;
}
function requireUpload_(ss) { if (!canUpload_(ss)) throw new Error('Mecra raporu yükleme yetkiniz yok (Config > Settings > UPLOAD_EMAILS).'); }

/* ---------------- yükleme mecraları ---------------- */

function upload_platforms_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('UPLOAD_PLATFORMS') || '[]'); } catch (e) { return []; }
}
function upload_registerPlatform_(name) {
  var list = upload_platforms_();
  if (list.indexOf(name) < 0) { list.push(name); PropertiesService.getScriptProperties().setProperty('UPLOAD_PLATFORMS', JSON.stringify(list)); }
  if (EXT_PLATFORMS.indexOf(name) < 0) EXT_PLATFORMS.push(name);
}
function upload_slug_(s) {
  return 'up-' + upload_norm_(s).replace(/\s+/g, '-').slice(0, 40);
}
function upload_cleanPlatform_(s) {
  var name = String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!name) throw new Error('Mecra adı boş olamaz.');
  var bad = UPLOAD_BLOCKED.filter(function (b) { return upload_norm_(b) === upload_norm_(name); })[0];
  if (bad) throw new Error('"' + bad + '" verisi zaten API\'den geliyor; yüklenirse iki kez sayılır. Farklı bir mecra adı yazın.');
  // aynı mecra farklı yazıldıysa (büyük/küçük harf, Türkçe karakter) mevcut adı kullan
  var known = upload_platforms_().concat(EXT_PLATFORMS).filter(function (p) { return upload_norm_(p) === upload_norm_(name); })[0];
  return known || name;
}

/** Mecranın hesabını Accounts'a ekler (yoksa); hesap ID'sini döner. */
function upload_ensureAccount_(ss, platform, currency, code) {
  var id = upload_slug_(platform);
  var have = sh_accounts_(ss, platform).filter(function (a) { return a.id === id; })[0];
  if (have) return id;
  code = code || Object.keys(BRAND.MARKETS || { TR: 1 })[0];
  var m = (BRAND.MARKETS || {})[code];
  var sh = sh_sheet_(ss, SHEET_NAMES.accounts);
  var row = sh.getLastRow() + 1;
  sh.getRange(row, 5).setNumberFormat('@');
  sh.getRange(row, 1, 1, ACCOUNT_HEADER.length).setValues([[platform, code, m ? m.tr : '', platform, id, 'Performans', true, currency || '', '', UPLOAD_NOTE]]);
  try { sh.getRange(row, 7).insertCheckboxes(); sh.getRange(row, 7).setValue(true); } catch (e) {}
  return id;
}

/* ---------------- okuma yardımcıları ---------------- */

function upload_norm_(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[ıİ]/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[âà]/g, 'a').replace(/[îì]/g, 'i').replace(/[ûù]/g, 'u')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

/** "1.234,56" / "1,234.56" / "₺1.234" / 1234 → sayı; okunamazsa null */
function upload_num_(v) {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v).replace(/[\s ]/g, '').replace(/[₺$€£]|tl|try|usd|eur|gbp/gi, '');
  if (s === '' || s === '-' || s === '--') return null;
  var neg = /^\(.*\)$/.test(s); if (neg) s = s.slice(1, -1);
  if (/%$/.test(s)) s = s.slice(0, -1);
  var hasC = s.indexOf(',') >= 0, hasD = s.indexOf('.') >= 0;
  if (hasC && hasD) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasC) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (hasD) {
    if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '');
    else if (/^-?\d{1,3}\.\d{3}$/.test(s)) s = s.replace('.', ''); // TR binlik ayırıcı (1.234)
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  var n = +s;
  return neg ? -n : n;
}

var UPLOAD_MONTHS = { ocak: 1, subat: 2, mart: 3, nisan: 4, mayis: 5, haziran: 6, temmuz: 7, agustos: 8, eylul: 9, ekim: 10, kasim: 11, aralik: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function upload_pad_(n) { return (n < 10 ? '0' : '') + n; }
function upload_ymd_(y, m, d) {
  if (y < 100) y += 2000;
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  var dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return y + '-' + upload_pad_(m) + '-' + upload_pad_(d);
}
/**
 * Tarih → 'YYYY-MM-DD'. order: 'dmy' | 'mdy' (gün/ay sırası belirsiz tarihler için). Aylık değer ('2026-10', 'Ekim 2026') ayın 1'i olur.
 * Dönüş: { d: 'YYYY-MM-DD', monthly: bool } ya da null
 */
function upload_date_(v, order) {
  if (v instanceof Date) return { d: Utilities.formatDate(v, SHARED_TZ, 'yyyy-MM-dd'), monthly: false };
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) {
    var n = +v; // Excel seri tarihi
    if (n > 30000 && n < 80000) { var dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5); return { d: dt.toISOString().slice(0, 10), monthly: false }; }
    if (/^\d{8}$/.test(String(v))) { var s8 = String(v); var r8 = upload_ymd_(+s8.slice(0, 4), +s8.slice(4, 6), +s8.slice(6, 8)); return r8 ? { d: r8, monthly: false } : null; }
    return null;
  }
  var s = String(v == null ? '' : v).trim();
  if (!s) return null;
  var m;
  if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(s))) { var a = upload_ymd_(+m[1], +m[2], +m[3]); return a ? { d: a, monthly: false } : null; }
  if ((m = /^(\d{8})$/.exec(s))) { var b8 = upload_ymd_(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8)); return b8 ? { d: b8, monthly: false } : null; }
  if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/.exec(s))) {
    var x = +m[1], y = +m[2], yr = +m[3];
    var r = order === 'mdy' ? upload_ymd_(yr, x, y) : upload_ymd_(yr, y, x);
    return r ? { d: r, monthly: false } : null;
  }
  if ((m = /^(\d{4})[-\/.](\d{1,2})$/.exec(s))) { var c = upload_ymd_(+m[1], +m[2], 1); return c ? { d: c, monthly: true } : null; }
  var t = upload_norm_(s).split(' ');
  // "15 Ekim 2026", "Ekim 2026", "Oct 15, 2026"
  var mon = null, nums = [];
  t.forEach(function (w) { if (UPLOAD_MONTHS[w] && !mon) mon = UPLOAD_MONTHS[w]; else if (/^\d+$/.test(w)) nums.push(+w); });
  if (mon) {
    var yy = nums.filter(function (q) { return q > 1900; })[0], dd = nums.filter(function (q) { return q <= 31; })[0];
    if (yy && dd) { var e = upload_ymd_(yy, mon, dd); return e ? { d: e, monthly: false } : null; }
    if (yy) { var f = upload_ymd_(yy, mon, 1); return f ? { d: f, monthly: true } : null; }
  }
  return null;
}
/** Kolondaki örneklerden gün/ay sırasını bulur (TR varsayılan: gün.ay.yıl). */
function upload_dateOrder_(vals) {
  var dmy = 0, mdy = 0;
  vals.forEach(function (v) {
    var m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/.exec(String(v == null ? '' : v).trim());
    if (!m) return;
    if (+m[1] > 12) dmy++;
    if (+m[2] > 12) mdy++;
  });
  return mdy > dmy ? 'mdy' : 'dmy';
}
function upload_currencyOf_(s) {
  var n = ' ' + upload_norm_(s) + ' ', raw = String(s || '');
  if (/₺/.test(raw) || / (tl|try) /.test(n)) return 'TRY';
  if (/\$/.test(raw) || / usd /.test(n)) return 'USD';
  if (/€/.test(raw) || / eur(o)? /.test(n)) return 'EUR';
  if (/£/.test(raw) || / gbp /.test(n)) return 'GBP';
  return '';
}

/** İlk 20 satırda başlık satırını bulur: çoğu hücresi dolu ve sayı/tarih olmayan ilk satır. */
function upload_headerRow_(rows) {
  var maxC = 0;
  rows.slice(0, 30).forEach(function (r) { var n = r.filter(function (c) { return String(c).trim() !== ''; }).length; if (n > maxC) maxC = n; });
  for (var i = 0; i < Math.min(rows.length, 20); i++) {
    var cells = rows[i].filter(function (c) { return String(c).trim() !== ''; });
    if (cells.length < Math.max(2, Math.ceil(maxC * 0.6))) continue;
    var texty = cells.filter(function (c) { return typeof c === 'string' && upload_num_(c) == null && !upload_date_(c); }).length;
    if (texty >= Math.ceil(cells.length * 0.6)) return i;
  }
  return 0;
}

/** Başlık + örnek değerlere göre kolon → metrik önerisi. */
function upload_suggest_(headers, body) {
  var cols = headers.map(function (h, i) {
    var vals = body.map(function (r) { return r[i]; }).filter(function (v) { return String(v == null ? '' : v).trim() !== ''; }).slice(0, 60);
    var order = upload_dateOrder_(vals);
    var numOk = vals.length ? vals.filter(function (v) { return upload_num_(v) != null; }).length / vals.length : 0;
    var dateOk = vals.length ? vals.filter(function (v) { return !!upload_date_(v, order); }).length / vals.length : 0;
    return { i: i, h: String(h == null ? '' : h).trim(), n: upload_norm_(h), vals: vals, numOk: numOk, dateOk: dateOk };
  });
  // aday puanları
  var cands = [];
  cols.forEach(function (c) {
    if (!c.n) return;
    UPLOAD_FIELDS.forEach(function (f) {
      var best = 0;
      f.syn.forEach(function (s) {
        var sc = 0;
        if (c.n === s) sc = 100;
        else if ((' ' + c.n + ' ').indexOf(' ' + s + ' ') >= 0) sc = 60 + Math.min(s.length, 30);
        else if (s.length >= 4 && c.n.indexOf(s) >= 0) sc = 40 + Math.min(s.length, 20);
        if (sc > best) best = sc;
      });
      if (!best) return;
      // değer tipi kontrolü
      if (f.type === 'num' && c.numOk < 0.6) best -= 60;
      if (f.type === 'date' && c.dateOk < 0.6) best -= 60;
      if (f.type === 'text' && c.numOk > 0.95 && f.k !== 'campaign_id') best -= 30;
      // "satış tutarı" gelir, "satış" adet: tutar/değer/gelir geçiyorsa adet olamaz
      if (f.k === 'conversions' && /(tutar|deger|gelir|ciro|value|revenue|amount|cost|maliyet|oran|rate|basina|per)/.test(c.n)) best -= 80;
      if (f.k === 'spend' && /(basina|per|cpc|cpm|cpa|oran|rate|kalan|remaining)/.test(c.n)) best -= 80;
      if ((f.k === 'clicks' || f.k === 'impressions') && /(oran|rate|ctr|basina|per|cpc|cpm)/.test(c.n)) best -= 80;
      if (best > 0) cands.push({ col: c.i, k: f.k, sc: best });
    });
  });
  cands.sort(function (a, b) { return b.sc - a.sc; });
  var map = {}, usedF = {}, conf = {};
  cands.forEach(function (x) {
    if (map[x.col] || usedF[x.k]) return;
    map[x.col] = x.k; usedF[x.k] = 1; conf[x.col] = x.sc >= 90 ? 'yüksek' : x.sc >= 50 ? 'orta' : 'düşük';
  });
  // başlıktan bulunamadıysa: değerleri tarih olan ilk kolon = Tarih
  if (!usedF.date) {
    var dc = cols.filter(function (c) { return !map[c.i] && c.dateOk >= 0.8 && c.numOk < 0.5; })[0] ||
      cols.filter(function (c) { return !map[c.i] && c.dateOk >= 0.8; })[0];
    if (dc) { map[dc.i] = 'date'; conf[dc.i] = 'düşük'; }
  }
  // para birimi: başlıktaki (TL) / ($) ya da para birimi kolonu
  var cur = '';
  cols.forEach(function (c) { if (!cur && (map[c.i] === 'spend' || map[c.i] === 'conv_value')) cur = upload_currencyOf_(c.h) || upload_currencyOf_(c.vals[0]); });
  return { map: map, conf: conf, currency: cur,
    cols: cols.map(function (c) {
      return { i: c.i, h: c.h || ('Kolon ' + (c.i + 1)), sample: c.vals.slice(0, 4).map(function (v) { return v instanceof Date ? Utilities.formatDate(v, SHARED_TZ, 'yyyy-MM-dd') : String(v).slice(0, 40); }) };
    }) };
}

function upload_sig_(headers) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, headers.map(upload_norm_).join('|'));
  return Utilities.base64EncodeWebSafe(d).replace(/=+$/, '').slice(0, 16);
}

/* ---------------- dosyayı eşleştirmeyle oku ---------------- */

/**
 * o: { rows, headerRow, map: {kolonIndex: alan}, platform, currency }
 * Dönüş: { recs: [{platform, date, campaign_id, campaign_name, currency, spend, ...}], skipped: [{row, reason}], monthly, summary }
 */
function upload_parse_(o) {
  var rows = o.rows || [];
  if (rows.length > UPLOAD_MAX_ROWS) throw new Error('Dosya çok büyük (' + rows.length + ' satır). En fazla ' + UPLOAD_MAX_ROWS + ' satır yüklenebilir; dosyayı bölün.');
  var hr = +o.headerRow || 0;
  var map = o.map || {}, byF = {};
  Object.keys(map).forEach(function (ci) { if (map[ci]) byF[map[ci]] = +ci; });
  if (byF.date == null) throw new Error('Tarih kolonu seçilmedi. Hangi kolonun tarih olduğunu seçin.');
  if (!UPLOAD_NUM_KEYS.some(function (k) { return byF[k] != null; })) throw new Error('En az bir metrik kolonu (harcama, gösterim, tıklama, dönüşüm…) seçin.');
  var fixedPlat = byF.platform == null ? upload_cleanPlatform_(o.platform) : '';
  var defCur = String(o.currency || REPORT_CUR).toUpperCase();
  var body = rows.slice(hr + 1);
  var order = upload_dateOrder_(body.slice(0, 300).map(function (r) { return r[byF.date]; }));
  var agg = {}, skipped = [], monthly = 0, platNames = {};
  body.forEach(function (r, i) {
    var rowNo = hr + i + 2; // dosyadaki satır numarası (1'den)
    if (!r || !r.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) return;
    var dd = upload_date_(r[byF.date], order);
    if (!dd) {
      var first = String(r[byF.date] == null ? '' : r[byF.date]).trim();
      skipped.push({ row: rowNo, reason: /toplam|total|genel|sum/i.test(r.join(' ')) ? 'toplam satırı' : 'tarih okunamadı: "' + first.slice(0, 30) + '"' });
      return;
    }
    if (dd.monthly) monthly++;
    var plat = fixedPlat;
    if (!plat) {
      var pv = String(r[byF.platform] == null ? '' : r[byF.platform]).trim();
      if (!pv) { skipped.push({ row: rowNo, reason: 'mecra boş' }); return; }
      try { plat = platNames[pv] || (platNames[pv] = upload_cleanPlatform_(pv)); } catch (e) { skipped.push({ row: rowNo, reason: e.message }); return; }
    }
    var cname = byF.campaign_name != null ? String(r[byF.campaign_name] == null ? '' : r[byF.campaign_name]).trim() : '';
    var cid = byF.campaign_id != null ? String(r[byF.campaign_id] == null ? '' : r[byF.campaign_id]).trim() : '';
    if (!cname) cname = cid || '(' + plat + ')';
    if (!cid) cid = cname;
    var cur = byF.currency != null ? (upload_currencyOf_(r[byF.currency]) || String(r[byF.currency] || '').trim().toUpperCase().slice(0, 3)) : '';
    if (!/^[A-Z]{3}$/.test(cur)) cur = defCur;
    var k = plat + '|' + dd.d + '|' + cid;
    var a = agg[k] || (agg[k] = { platform: plat, date: dd.d, campaign_id: cid, campaign_name: cname, currency: cur, spend: 0, impressions: 0, clicks: 0, conversions: 0, conv_value: 0, installs: 0 });
    var bad = [];
    UPLOAD_NUM_KEYS.forEach(function (f) {
      if (byF[f] == null) return;
      var v = r[byF[f]];
      if (String(v == null ? '' : v).trim() === '') return;
      var n = upload_num_(v);
      if (n == null) bad.push(f); else a[f] += n;
    });
    if (bad.length) skipped.push({ row: rowNo, reason: 'sayı okunamadı (' + bad.join(', ') + '), 0 sayıldı', soft: true });
  });
  var recs = Object.keys(agg).map(function (k) { return agg[k]; }).sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
  // özet
  var sum = { rows: recs.length, srcRows: body.length, from: recs.length ? recs[0].date : '', to: recs.length ? recs[recs.length - 1].date : '', days: 0, campaigns: 0, platforms: [], totals: {}, currencies: [] };
  var days = {}, camps = {}, plats = {}, curs = {};
  UPLOAD_NUM_KEYS.forEach(function (f) { sum.totals[f] = 0; });
  recs.forEach(function (r) {
    days[r.date] = 1; camps[r.platform + '|' + r.campaign_id] = 1; curs[r.currency] = 1;
    var p = plats[r.platform] || (plats[r.platform] = { name: r.platform, rows: 0, spend: 0, from: r.date, to: r.date });
    p.rows++; p.spend += r.spend; if (r.date < p.from) p.from = r.date; if (r.date > p.to) p.to = r.date;
    UPLOAD_NUM_KEYS.forEach(function (f) { sum.totals[f] += r[f]; });
  });
  sum.days = Object.keys(days).length; sum.campaigns = Object.keys(camps).length;
  sum.platforms = Object.keys(plats).map(function (k) { return plats[k]; });
  sum.currencies = Object.keys(curs);
  sum.used = UPLOAD_NUM_KEYS.filter(function (f) { return byF[f] != null; });
  return { recs: recs, skipped: skipped, monthly: monthly, summary: sum, order: order };
}

/* ---------------- API ---------------- */

/** 1) Kolonları otomatik eşleştir. a: { fileName, rows (ilk ~300 satır), headerRow? } */
function apiUploadAnalyze(json, gk) { GK_ = gk || '';
  return api_(function () {
    var ss = cfg_(); requireUpload_(ss);
    var o = JSON.parse(json);
    var rows = (o.rows || []).map(function (r) { return Array.isArray(r) ? r : []; });
    if (rows.length < 2) throw new Error('Dosyada veri satırı bulunamadı.');
    var hr = o.headerRow != null && o.headerRow !== '' ? Math.max(0, +o.headerRow) : upload_headerRow_(rows);
    var width = 0; rows.forEach(function (r) { if (r.length > width) width = r.length; });
    var headers = []; for (var i = 0; i < width; i++) headers.push(rows[hr][i] == null ? '' : rows[hr][i]);
    var sug = upload_suggest_(headers, rows.slice(hr + 1));
    // daha önce aynı başlıklarla onaylanmış eşleştirme varsa onu kullan
    var sig = upload_sig_(headers), tpl = null;
    try { tpl = JSON.parse(PropertiesService.getScriptProperties().getProperty('UPLOAD_TPL_' + sig) || 'null'); } catch (e) {}
    if (tpl && tpl.map) {
      sug.map = {}; sug.conf = {};
      headers.forEach(function (h, i) { var f = tpl.map[upload_norm_(h)]; if (f) { sug.map[i] = f; sug.conf[i] = 'şablon'; } });
    }
    var plats = upload_platforms_();
    return { headerRow: hr, headers: sug.cols, map: sug.map, conf: sug.conf,
      currency: (tpl && tpl.currency) || sug.currency || REPORT_CUR,
      platform: (tpl && tpl.platform) || (plats.length === 1 ? plats[0] : guessPlatformFromFile_(o.fileName)),
      template: !!tpl, templateAt: tpl ? tpl.at : '',
      fields: UPLOAD_FIELDS.map(function (f) { return { k: f.k, l: f.l }; }),
      platforms: plats, apiPlatforms: EXT_PLATFORMS.filter(function (p) { return plats.indexOf(p) < 0; }),
      currencies: ['TRY', 'USD', 'EUR', 'GBP'], reportCur: REPORT_CUR };
  });
}
function guessPlatformFromFile_(name) {
  var n = upload_norm_(String(name || '').replace(/\.[a-z0-9]+$/i, ''));
  var hit = upload_platforms_().concat(EXT_PLATFORMS).filter(function (p) { return n.indexOf(upload_norm_(p)) >= 0; })[0];
  return hit || '';
}

/** Hangi mecralar / tarihler değişecek: mevcut yüklemelerle çakışma uyarısı. */
function upload_overlaps_(ss, sum) {
  var out = [];
  var accts = {};
  sh_accounts_(ss).forEach(function (a) { accts[a.platform] = accts[a.platform] || []; accts[a.platform].push(a); });
  sum.platforms.forEach(function (p) {
    var api = (accts[p.name] || []).filter(function (a) { return a.id.indexOf('up-') !== 0 && a.active; });
    if (api.length) out.push('⚠ ' + p.name + ' verisi API\'den de geliyor (' + api.map(function (a) { return a.name; }).join(', ') + '). Aynı dönemi yüklerseniz harcama iki kez sayılır.');
    var prev = upload_log_(ss).filter(function (u) { return u.platform === p.name && u.status === 'Yüklendi' && !(u.to < p.from || u.from > p.to); });
    if (prev.length) out.push(p.name + ': ' + p.from + ' → ' + p.to + ' arasındaki mevcut yüklenmiş veri bu dosyayla değiştirilecek (önceki: ' +
      prev.slice(0, 3).map(function (u) { return u.file + ' · ' + u.from + '→' + u.to; }).join('; ') + ').');
  });
  return out;
}

/** 2) Onaylanacak eşleştirmeyle önizleme. */
function apiUploadPreview(json, gk) { GK_ = gk || '';
  return api_(function () {
    var ss = cfg_(); requireUpload_(ss);
    var o = JSON.parse(json);
    var r = upload_parse_(o);
    if (!r.recs.length) throw new Error('Okunabilen satır yok. Tarih kolonunu ve başlık satırını kontrol edin.' + (r.skipped.length ? ' Örnek: satır ' + r.skipped[0].row + ' — ' + r.skipped[0].reason : ''));
    var warn = upload_overlaps_(ss, r.summary);
    if (r.monthly) warn.push(r.monthly + ' satır aylık (gün yok); ayın 1. gününe yazılacak. Günlük kırılımda o ayın ilk günü görünür.');
    if (r.summary.currencies.some(function (c) { return c !== REPORT_CUR; })) warn.push('Para birimi ' + r.summary.currencies.join(', ') + ': rapor için günlük kurla ' + REPORT_CUR + '\'ye çevrilecek.');
    var hard = r.skipped.filter(function (s) { return !s.soft; });
    return { summary: r.summary, sample: r.recs.slice(0, 8), skipped: r.skipped.slice(0, 15), skippedCount: hard.length, softCount: r.skipped.length - hard.length,
      warnings: warn, order: r.order };
  });
}

/** 3) "Evet, doğru" → sisteme yaz. */
function apiUploadCommit(json, gk) { GK_ = gk || '';
  return api_(function () {
    var ss = cfg_(); requireUpload_(ss);
    var o = JSON.parse(json);
    var r = upload_parse_(o);
    if (!r.recs.length) throw new Error('Okunabilen satır yok.');
    var hr = +o.headerRow || 0, headers = (o.rows[hr] || []).map(function (h) { return h == null ? '' : h; });
    var me = who_(), id = Utilities.getUuid().replace(/-/g, '').slice(0, 10), now = sh_now_();
    var byPlat = {};
    r.recs.forEach(function (x) { (byPlat[x.platform] = byPlat[x.platform] || []).push(x); });
    var mapNamed = {};
    Object.keys(o.map || {}).forEach(function (ci) { if (o.map[ci]) mapNamed[String(headers[ci] || ('Kolon ' + (+ci + 1)))] = o.map[ci]; });
    var done = [];
    Object.keys(byPlat).forEach(function (plat) {
      var rows = byPlat[plat];
      var cur = rows[0].currency;
      upload_registerPlatform_(plat);
      var acc = upload_ensureAccount_(ss, plat, cur, o.code);
      var from = rows[0].date, to = rows[rows.length - 1].date;
      var n = ext_write_(ss, plat, acc, from, to, rows, UPLOAD_DATASET);
      var spend = rows.reduce(function (s, x) { return s + x.spend; }, 0);
      upload_logSheet_(ss).appendRow([now, me, String(o.fileName || '').slice(0, 120), plat, acc, from, to, n, Math.round(spend * 100) / 100, cur,
        JSON.stringify(mapNamed).slice(0, 3000), 'Yüklendi', id]);
      sh_log_(ss, 'yükleme', 'INFO', me + ' · ' + (o.fileName || '') + ' → ' + plat + ' ' + from + '→' + to + ': ' + n + ' satır, harcama ' + Math.round(spend) + ' ' + cur);
      done.push(plat + ' (' + from + ' → ' + to + ', ' + n + ' satır)');
    });
    // eşleştirmeyi şablon olarak sakla: aynı başlıklı dosya bir dahaki sefere hazır gelir
    var tmap = {};
    headers.forEach(function (h, i) { if (o.map[i]) tmap[upload_norm_(h)] = o.map[i]; });
    try { PropertiesService.getScriptProperties().setProperty('UPLOAD_TPL_' + upload_sig_(headers), JSON.stringify({ map: tmap, platform: o.platform || '', currency: o.currency || '', at: now })); } catch (e) {}
    upload_scheduleCube_();
    return { message: 'Sisteme eklendi: ' + done.join(' · ') + '. Rapor birkaç dakika içinde güncellenir.', list: upload_list_(ss) };
  });
}

/** Rapor küpünü ~1 dk sonra yeniden kurdurur (yükleme çağrısı beklemesin). */
function upload_scheduleCube_() {
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'upload_rebuildCube') ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('upload_rebuildCube').timeBased().after(60 * 1000).create();
  } catch (e) { try { sh_log_(cfg_(), 'yükleme', 'WARN', 'Küp tetikleyicisi kurulamadı, bir sonraki senkronda kurulacak: ' + e.message); } catch (e2) {} }
}
function upload_rebuildCube() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'upload_rebuildCube') ScriptApp.deleteTrigger(t); });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(240000)) return; // senkron çalışıyorsa o kuracak
  try { cube_build_(cfg_()); } catch (e) { sh_log_(cfg_(), 'cube', 'ERROR', e.message || e); } finally { lock.releaseLock(); }
}

/* ---------------- geçmiş + geri alma ---------------- */

function upload_logSheet_(ss) {
  var sh = ss.getSheetByName(UPLOAD_LOG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(UPLOAD_LOG_SHEET);
    sh.getRange(1, 1, 1, UPLOAD_LOG_HEADER.length).setValues([UPLOAD_LOG_HEADER]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:M').setNumberFormat('@');
  }
  return sh;
}
function upload_log_(ss) {
  var sh = upload_logSheet_(ss), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, UPLOAD_LOG_HEADER.length).getValues().map(function (r, i) {
    var d = function (v) { return v instanceof Date ? Utilities.formatDate(v, SHARED_TZ, 'yyyy-MM-dd') : String(v); };
    return { row: i + 2, at: r[0] instanceof Date ? Utilities.formatDate(r[0], SHARED_TZ, 'yyyy-MM-dd HH:mm') : String(r[0]).slice(0, 16), by: String(r[1]), file: String(r[2]),
      platform: String(r[3]), account: String(r[4]), from: d(r[5]), to: d(r[6]), rows: +r[7] || 0, spend: +r[8] || 0, currency: String(r[9]),
      map: String(r[10]), status: String(r[11]), id: String(r[12]) };
  });
}
function upload_list_(ss) {
  return upload_log_(ss).reverse().slice(0, 40).map(function (u) { delete u.row; return u; });
}
function apiUploadList(_a, gk) { GK_ = gk || '';
  return api_(function () { var ss = cfg_(); requireUpload_(ss); return { list: upload_list_(ss), platforms: upload_platforms_() }; });
}
/** Bir yüklemeyi geri alır: o mecranın o tarih aralığındaki yüklenmiş satırları silinir. */
function apiUploadDelete(id, gk) { GK_ = gk || '';
  return api_(function () {
    var ss = cfg_(); requireUpload_(ss);
    var rows = upload_log_(ss).filter(function (u) { return u.id === String(id) && u.status === 'Yüklendi'; });
    if (!rows.length) throw new Error('Yükleme bulunamadı ya da zaten geri alınmış.');
    var sh = upload_logSheet_(ss), me = who_();
    rows.forEach(function (u) {
      st_upsert_(ss, UPLOAD_DATASET, EXT_HEADER, [], { accounts: [u.account], from: u.from, to: u.to }, EXT_TEXT);
      sh.getRange(u.row, 12).setValue('Geri alındı · ' + me + ' · ' + sh_now_().slice(0, 16));
      sh_log_(ss, 'yükleme', 'INFO', me + ' geri aldı: ' + u.file + ' → ' + u.platform + ' ' + u.from + '→' + u.to);
    });
    upload_scheduleCube_();
    return { message: 'Geri alındı: ' + rows.map(function (u) { return u.platform + ' ' + u.from + ' → ' + u.to; }).join(', ') + '. Rapor birkaç dakika içinde güncellenir.', list: upload_list_(ss) };
  });
}
