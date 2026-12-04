/**
 * GA4 Köprü Script'i
 * ------------------------------------------------------------
 * GA4 yetkisi raporu kuran hesapta değil de başka bir Google hesabındaysa bu script O HESAPLA çalıştırılır.
 * GA4 verisini çekip rapordaki ga4 veri dosyalarına yazar; ana rapor bu veriyi okur.
 *
 * Kurulum (skill clasp ile yapar): ga4-script/project klasörü GA4 yetkisi olan hesaba push edilir,
 *  web uygulaması o hesapla açılıp izin verilir → kurulum() çalışır:
 *   - Brand.js'teki GA4 property'lerini ve erişilebilir property'leri Config > Accounts'a ekler
 *     (adı Brand.js > GA4_PROPERTY_MATCH ile eşleşen ve pazarı tahmin edilenler aktif)
 *   - Saatlik tetikleyiciyi kurar, ilk çekimi başlatır.
 *  Not: Config dosyası bu hesapla da DÜZENLEME yetkisiyle paylaşılmış olmalı.
 *
 * Mantık: Her property için START_DATE'ten düne ay ay backfill (en yeni ay önce); her gün DAILY_REFRESH_HOUR'dan sonra
 * bir kez son GA4_LOOKBACK_DAYS günü yeniler. Veri bugünü içermez.
 * Ana projede Settings > GA4_MODE = external olur; ana proje GA4'ü kendisi çekmeye çalışmaz.
 */

var CONFIG_URL = '__CONFIG_URL__';
var PREFIX = 'GA4X_';
var BUDGET_MS = 300 * 1000; // Apps Script 6 dk sınırı için

/** Web uygulaması olarak açılırsa kurulumu çalıştırır (tek tık kurulum). */
function doGet() {
  var msg;
  try { msg = kurulum(); } catch (e) { msg = 'HATA: ' + (e.message || e); }
  return HtmlService.createHtmlOutput('<div style="font:14px sans-serif;padding:24px;white-space:pre-wrap">' +
    String(msg).replace(/</g, '&lt;') + '</div>').setTitle(BRAND.REPORT_NAME + ' · GA4 köprü');
}

function kurulum() {
  var ss = SpreadsheetApp.openByUrl(CONFIG_URL);
  sh_setSetting_(ss, 'GA4_MODE', 'external');
  sh_seedGa4_(ss);
  ga4_globalSetup_(ss);
  var found = ga4_discover_(ss);
  var have = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'main'; });
  if (!have) ScriptApp.newTrigger('main').timeBased().everyHours(1).create();
  main(90 * 1000);
  var props = sh_accounts_(ss, 'GA4');
  return 'Kurulum tamam.\n\nGA4 property\'leri (Config > Accounts, Platform = GA4):\n' + props.map(function (a) {
    return (a.active ? '✓ ' : '✗ ') + a.id + '  ' + a.name + '  [' + (a.code || '?') + ', ' + (a.currency || '?') + ']';
  }).join('\n') + '\n\n' + found + '\n✓ = rapora giriyor. Yanlış eşleşme varsa Accounts\'ta Aktif kutusunu / Ülke Kodu\'nu düzeltin.\nSaatlik tetikleyici kuruldu; geçmiş veri birkaç saat içinde tamamlanır.';
}

/* ---------- GA4 property keşfi (Analytics Admin API) ---------- */
// Pazar ipuçları Brand.js > MARKETS'tan üretilir: kod, Türkçe/İngilizce ad, alan adı uzantısı
var GA4_COUNTRY_HINTS = (function () {
  var o = {};
  Object.keys(BRAND.MARKETS || {}).forEach(function (c) { var m = BRAND.MARKETS[c]; o[c] = [c, m.en, m.tr, '.' + c.toLowerCase()].filter(Boolean); });
  return o;
})();
var GA4_SINGLE_MARKET = Object.keys(BRAND.MARKETS || {}).length === 1 ? Object.keys(BRAND.MARKETS)[0] : '';

function ga4_guessCountry_(name) {
  var n = ' ' + String(name) + ' ';
  for (var c in GA4_COUNTRY_HINTS) {
    var hit = GA4_COUNTRY_HINTS[c].some(function (h) {
      if (h.length === 2) return new RegExp('(^|[^A-Za-z])' + h + '([^A-Za-z]|$)').test(n); // büyük harf kod
      return n.toLowerCase().indexOf(h.toLowerCase()) >= 0;
    });
    if (hit) return c;
  }
  return GA4_SINGLE_MARKET;
}

/** Erişilebilir tüm GA4 property'lerini Accounts'a ekler (yeni olanları). Adı GA4_PROPERTY_MATCH ile eşleşen ve pazarı bulunanlar aktif, diğerleri pasif. */
function ga4_discover_(ss) {
  var existing = {};
  sh_accounts_(ss, 'GA4').forEach(function (a) { existing[a.id] = 1; });
  var found = [], token = null;
  do {
    var r = AnalyticsAdmin.AccountSummaries.list({ pageSize: 200, pageToken: token || undefined });
    (r.accountSummaries || []).forEach(function (acc) {
      (acc.propertySummaries || []).forEach(function (p) {
        found.push({ id: p.property.split('/')[1], name: p.displayName, account: acc.displayName });
      });
    });
    token = r.nextPageToken;
  } while (token);
  var sh = sh_sheet_(ss, SHEET_NAMES.accounts);
  var added = 0;
  found.forEach(function (p) {
    if (existing[p.id]) return;
    var code = ga4_guessCountry_(p.name + ' ' + p.account);
    var cur = '';
    try { cur = AnalyticsAdmin.Properties.get('properties/' + p.id).currencyCode || ''; } catch (e) {}
    var re = BRAND.GA4_PROPERTY_MATCH ? new RegExp(BRAND.GA4_PROPERTY_MATCH, 'i') : null;
    var active = !!re && !!code && !ga4Excluded_(code) && !/test|server/i.test(p.name) && re.test(p.name + ' ' + p.account);
    var row = sh.getLastRow() + 1;
    sh.getRange(row, 5).setNumberFormat('@');
    sh.getRange(row, 1, 1, 10).setValues([['GA4', code, (BRAND.MARKETS[code] || {}).tr || '', p.name, p.id, '', active, cur, '', 'Otomatik bulundu · hesap: ' + p.account]]);
    sh.getRange(row, 7).insertCheckboxes();
    added++;
  });
  // para birimi boş olan GA4 satırlarını doldur (gelirin USD çevrimi için)
  sh_accounts_(ss, 'GA4').forEach(function (a) {
    if (a.currency) return;
    try { var c = AnalyticsAdmin.Properties.get('properties/' + a.id).currencyCode; if (c) sh.getRange(a.row, 8).setValue(c); } catch (e) {}
  });
  return found.length + ' property bulundu, ' + added + ' yeni satır eklendi.';
}

function main(budget) {
  var t0 = Date.now();
  var LIMIT = typeof budget === 'number' ? budget : BUDGET_MS; // tetikleyici event objesi gönderir → varsayılan
  var ss = SpreadsheetApp.openByUrl(CONFIG_URL);
  var s = sh_settings_(ss);
  if (String(s.GA4_MODE || '').toLowerCase() !== 'external') sh_setSetting_(ss, 'GA4_MODE', 'external');
  var start = s.START_DATE || '2025-01-01';
  var today = sh_yesterday_(); // veri bugünü içermez
  sh_setState_(ss, PREFIX + 'LAST_RUN', sh_now_());
  ga4_globalSetup_(ss);
  s = sh_settings_(ss);
  var gid = String(s.GA4_GLOBAL_PROPERTY || '');
  // Global property önce işlensin (ülke sitelerinin güncel verisi orada)
  var props = sh_accounts_(ss, 'GA4').filter(function (a) { return a.active; })
    .sort(function (a, b) { return (b.id === gid) - (a.id === gid); });
  if (!props.length) { sh_setState_(ss, PREFIX + 'STATUS', 'Config > Accounts\'ta GA4 satırı yok'); return; }

  // 1) Yenileme
  var last = sh_getState_(ss, PREFIX + 'LAST_REFRESH');
  if (sh_dailyDue_(last, +s.DAILY_REFRESH_HOUR || 3)) { // her gün 03:00'ten sonra bir kez
    var from = sh_addDays_(today, -(+s.GA4_LOOKBACK_DAYS || 3));
    if (from < start) from = start;
    var allOk = true;
    props.forEach(function (p) {
      sh_setState_(ss, PREFIX + 'PHASE', 'yenileme ' + p.id + ' başladı ' + sh_now_());
      try { ga4_sync_(ss, p.id, from, today); }
      catch (e) { allOk = false; sh_log_(ss, 'ga4x', 'ERROR', p.id + ' yenileme: ' + (e.message || e)); }
    });
    if (allOk) sh_setState_(ss, PREFIX + 'LAST_REFRESH', sh_now_());
  }

  // 1b) Ad group seviyesi (global property): günlük yenileme + AG_START_DATE'e kadar aylık backfill
  if (gid) {
    var agStart = String(s.AG_START_DATE || '2026-01-01');
    var agLast = sh_getState_(ss, PREFIX + 'AG_LAST_REFRESH');
    if (sh_dailyDue_(agLast, +s.DAILY_REFRESH_HOUR || 3) && Date.now() - t0 < LIMIT) {
      try { ga4_agSync_(ss, sh_addDays_(today, -(+s.GA4_LOOKBACK_DAYS || 3)), today); sh_setState_(ss, PREFIX + 'AG_LAST_REFRESH', sh_now_()); }
      catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'ad group yenileme: ' + (e.message || e)); }
    }
    // ga4_ag'ye yeni boyut eklendiğinde (v2: Google Ads reklam ID'si) geçmiş bir kez yeniden çekilir
    if (sh_getState_(ss, PREFIX + 'AG_SCHEMA') !== '2') { sh_setState_(ss, PREFIX + 'AG_CURSOR', today.slice(0, 7)); sh_setState_(ss, PREFIX + 'AG_SCHEMA', '2'); }
    var agc = sh_getState_(ss, PREFIX + 'AG_CURSOR') || today.slice(0, 7);
    while (agc >= agStart.slice(0, 7) && Date.now() - t0 < LIMIT * 0.6) {
      var aFrom = agc + '-01', aTo = sh_monthEnd_(aFrom);
      if (aTo > today) aTo = today;
      try {
        sh_setState_(ss, PREFIX + 'PHASE', 'ad group backfill ' + aFrom + ' başladı ' + sh_now_());
        var an = ga4_agSync_(ss, aFrom, aTo);
        sh_log_(ss, 'ga4x', 'INFO', 'ad group ' + aFrom + '→' + aTo + ': ' + an + ' satır');
      } catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'ad group ' + aFrom + ': ' + (e.message || e)); break; }
      agc = sh_addDays_(aFrom, -1).slice(0, 7);
      sh_setState_(ss, PREFIX + 'AG_CURSOR', agc);
    }
  }
  // 1b2) teşhis (bir kez): Criteo trafiğinin GA4'teki kaynak / kampanya adları
  if (sh_getState_(ss, PREFIX + 'CRITEO_DIAG') !== '1') {
    try {
      var gp = String(s.GA4_GLOBAL_PROPERTY || '').trim();
      var rr = AnalyticsData.Properties.runReport({ dateRanges: [{ startDate: sh_addDays_(today, -90), endDate: today }],
        dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }, { name: 'sessionCampaignName' }], metrics: [{ name: 'sessions' }, { name: 'ecommercePurchases' }, { name: 'purchaseRevenue' }],
        dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { value: 'criteo', matchType: 'CONTAINS', caseSensitive: false } } },
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 25 }, 'properties/' + gp);
      sh_log_(ss, 'ga4x', 'INFO', 'Criteo teşhisi (GA4, son 90 gün): ' + ((rr.rows || []).map(function (r) {
        return r.dimensionValues.map(function (x) { return x.value; }).join(' / ') + ' = ' + r.metricValues.map(function (x) { return x.value; }).join(' · ');
      }).join(' | ') || 'criteo kaynaklı oturum yok'));
    } catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'Criteo teşhisi: ' + (e.message || e)); }
    sh_setState_(ss, PREFIX + 'CRITEO_DIAG', '1');
  }
  // 1b2) Özet: key event sayıları (ga4_evt) — ilk çalıştırmada başlangıçtan, sonra her gün son 7 gün
  if (Date.now() - t0 < LIMIT) {
    try {
      var eInit = sh_getState_(ss, PREFIX + 'EVT_INIT') === '1', eLast = sh_getState_(ss, PREFIX + 'EVT_LAST_REFRESH');
      if (!eInit || sh_dailyDue_(eLast, +s.DAILY_REFRESH_HOUR || 3)) {
        var en = ga4_evtSync_(ss, eInit ? sh_addDays_(today, -7) : start, today);
        sh_setState_(ss, PREFIX + 'EVT_INIT', '1'); sh_setState_(ss, PREFIX + 'EVT_LAST_REFRESH', sh_now_());
        if (!eInit) sh_log_(ss, 'ga4x', 'INFO', 'key event backfill: ' + en + ' satır');
      }
    } catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'key event: ' + (e.message || e)); }
  }
  // 1b3) Yeni müşteri, kampanya / kaynak-araç / kanal kırılımlı (ga4_nc): ilk çalıştırmada aylık backfill (START_DATE'e kadar), sonra her gün son 7 gün
  if (Date.now() - t0 < LIMIT) {
    try {
      var nLast = sh_getState_(ss, PREFIX + 'NC_LAST_REFRESH');
      if (sh_getState_(ss, PREFIX + 'NC_INIT') === '1' && sh_dailyDue_(nLast, +s.DAILY_REFRESH_HOUR || 3)) {
        ga4_ncSync_(ss, sh_addDays_(today, -7), today); sh_setState_(ss, PREFIX + 'NC_LAST_REFRESH', sh_now_());
      }
      var nc = sh_getState_(ss, PREFIX + 'NC_CURSOR') || today.slice(0, 7);
      while (sh_getState_(ss, PREFIX + 'NC_INIT') !== '1' && Date.now() - t0 < LIMIT * 0.8) {
        var nFrom = nc + '-01', nTo = sh_monthEnd_(nFrom);
        if (nTo > today) nTo = today;
        if (nFrom < start) nFrom = start;
        var nn = ga4_ncSync_(ss, nFrom, nTo);
        sh_log_(ss, 'ga4x', 'INFO', 'yeni müşteri ' + nFrom + '→' + nTo + ': ' + nn + ' satır');
        nc = sh_addDays_(nFrom.slice(0, 7) + '-01', -1).slice(0, 7);
        sh_setState_(ss, PREFIX + 'NC_CURSOR', nc);
        if (nc < start.slice(0, 7)) { sh_setState_(ss, PREFIX + 'NC_INIT', '1'); sh_setState_(ss, PREFIX + 'NC_LAST_REFRESH', sh_now_()); }
      }
    } catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'yeni müşteri: ' + (e.message || e)); }
  }
  // 1c) Web sekmesi verisi (ga4_web): günlük yenileme + START_DATE'e kadar aylık backfill
  var wLast = sh_getState_(ss, PREFIX + 'WEB_LAST_REFRESH');
  if (sh_dailyDue_(wLast, +s.DAILY_REFRESH_HOUR || 3) && Date.now() - t0 < LIMIT) {
    try { ga4_webSync_(ss, sh_addDays_(today, -(+s.GA4_LOOKBACK_DAYS || 3)), today); sh_setState_(ss, PREFIX + 'WEB_LAST_REFRESH', sh_now_()); }
    catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'web yenileme: ' + (e.message || e)); }
  }
  var wc = sh_getState_(ss, PREFIX + 'WEB_CURSOR') || today.slice(0, 7);
  while (wc >= start.slice(0, 7) && Date.now() - t0 < LIMIT * 0.7) {
    var wFrom = wc + '-01', wTo = sh_monthEnd_(wFrom);
    if (wTo > today) wTo = today;
    if (wFrom < start) wFrom = start;
    try {
      sh_setState_(ss, PREFIX + 'PHASE', 'web backfill ' + wFrom + ' başladı ' + sh_now_());
      var wn = ga4_webSync_(ss, wFrom, wTo);
      sh_log_(ss, 'ga4x', 'INFO', 'web ' + wFrom + '→' + wTo + ': ' + wn + ' satır');
    } catch (e) { sh_log_(ss, 'ga4x', 'ERROR', 'web ' + wFrom + ': ' + (e.message || e)); break; }
    wc = sh_addDays_(wFrom.slice(0, 7) + '-01', -1).slice(0, 7);
    sh_setState_(ss, PREFIX + 'WEB_CURSOR', wc);
  }
  // 2) Backfill (property başına ay imleci)
  var pending = 0;
  for (var i = 0; i < props.length; i++) {
    var key = PREFIX + 'CURSOR_' + props[i].id;
    var cursor = sh_getState_(ss, key) || today.slice(0, 7);
    while (cursor >= start.slice(0, 7)) {
      if (Date.now() - t0 > LIMIT) break;
      var mFrom = cursor + '-01', mTo = sh_monthEnd_(mFrom);
      if (mTo > today) mTo = today;
      if (mFrom < start) mFrom = start;
      try {
        sh_setState_(ss, PREFIX + 'PHASE', 'backfill ' + props[i].id + ' ' + mFrom + ' başladı ' + sh_now_());
        var n = ga4_sync_(ss, props[i].id, mFrom, mTo);
        sh_log_(ss, 'ga4x', 'INFO', props[i].id + ' ' + mFrom + '→' + mTo + ': ' + n + ' satır');
      } catch (e) {
        sh_log_(ss, 'ga4x', 'ERROR', props[i].id + ' ' + mFrom + ': ' + (e.message || e));
        break; // bu property'yi sonraki çalıştırmada tekrar dene
      }
      cursor = sh_addDays_(mFrom.slice(0, 7) + '-01', -1).slice(0, 7);
      sh_setState_(ss, key, cursor);
    }
    if (cursor >= start.slice(0, 7)) pending++;
  }
  sh_setState_(ss, PREFIX + 'PHASE', 'bitti ' + sh_now_());
  sh_setState_(ss, PREFIX + 'STATUS', props.length + ' property · ' + (pending ? 'backfill devam ediyor (' + pending + ')' : 'backfill tamam'));
}

/**
 * Brand.js > GA4_GLOBAL_PROPERTY: tüm pazarları içeren property ülke kırılımıyla (countryId) çekilir.
 * Pazar property'leri de çekilmeye devam eder; rapor aynı gün + ülke için global veri varsa pazar property'sini yok sayar.
 */
function ga4_globalSetup_(ss) {
  var gid = String(BRAND.GA4_GLOBAL_PROPERTY || '').trim();
  if (!gid || sh_getState_(ss, PREFIX + 'GLOBAL_V1') === gid) return;
  sh_setSetting_(ss, 'GA4_GLOBAL_PROPERTY', gid);
  var sh = sh_sheet_(ss, SHEET_NAMES.accounts);
  var acc = sh_accounts_(ss, 'GA4').filter(function (a) { return a.id === gid; })[0];
  if (acc) {
    sh.getRange(acc.row, 6).setValue('Global (ülke kırılımlı)');
    sh.getRange(acc.row, 7).setValue(true);
    if (!acc.currency) { try { var c = AnalyticsAdmin.Properties.get('properties/' + gid).currencyCode; if (c) sh.getRange(acc.row, 8).setValue(c); } catch (e) {} }
  } else {
    var row = sh.getLastRow() + 1;
    sh.getRange(row, 5).setNumberFormat('@');
    sh.getRange(row, 1, 1, 10).setValues([['GA4', '', '', BRAND.REPORT_NAME + ' GA4', gid, 'Global (ülke kırılımlı)', true, '', '', 'Pazarlar ülke kırılımıyla ayrılır']]);
    sh.getRange(row, 7).insertCheckboxes();
  }
  sh_setState_(ss, PREFIX + 'GLOBAL_V1', gid);
  sh_log_(ss, 'ga4x', 'INFO', 'Global GA4 (' + gid + ') eklendi, ülke kırılımıyla backfill başlıyor');
}

function tsOf_(s) {
  var m = /(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(s);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
}


