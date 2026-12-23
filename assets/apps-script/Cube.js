/**
 * Cube.js — hız katmanı.
 *
 * 1) Rapor küpü: Google Ads + Meta kampanya/gün verisi, GA4 (web) ve Adjust (app) ile ÖNCEDEN eşleştirilmiş halde,
 *    tek bir gzip'li JSON dosyasında (Drive) tutulur. Eşleştirme sadece küp kurulurken bir kez yapılır.
 *    Toplam / Ülke / Platform / Hesap / Kampanya seviyeleri bu küpten okunur (onlarca Sheets dosyası yerine tek dosya).
 *    Küp; veri dosyaları güncellendiğinde runSync (10 dk tetikleyici) tarafından yeniden kurulur.
 * 2) Sorgu önbelleği: aynı parametreli sorgu sonucu CacheService'te tutulur (küp sürümüne bağlı → veri değişince geçersiz).
 */

var CUBE_MIN_REBUILD_MIN = 30;   // backfill sırasında en fazla 30 dk'da bir yeniden kur
var QCACHE_TTL = 6 * 3600;       // sn

// Küp satırı: [date, campIdx, spend, spend_usd, clicks, impressions, installs,
//              ga_sessions, ga_purchases, ga_revenue_usd, adj_sessions, adj_purchases, adj_revenue_usd, adj_installs,
//              adj_c_purchases, adj_c_revenue_usd,   (Adjust 0W cohort)
//              sis_impr, sis_elig, sis_lost_budget, sis_lost_rank, sis_top, sis_abs_top,   (Google Search gösterim payı, toplanabilir)
//              ga_newcust]   (GA4 'New Customer' olayı, ga4_nc)
var CUBE_SUM_KEYS = ['spend', 'spend_usd', 'clicks', 'impressions', 'installs',
  'ga_sessions', 'ga_purchases', 'ga_revenue_usd', 'adj_sessions', 'adj_purchases', 'adj_revenue_usd', 'adj_installs', 'adj_c_purchases', 'adj_c_revenue_usd',
  'sis_impr', 'sis_elig', 'sis_lost_budget', 'sis_lost_rank', 'sis_top', 'sis_abs_top', 'ga_newcust'];

/* Organik / Direct: reklam dışı trafik mecra kırılımında ayrı bir "mecra" olarak gösterilir.
   Web = GA4 (ga4_web) organik kanalları, App = Adjust'ta kampanyası olmayan (Organic) trafik. Harcaması yoktur. */
var ORG_PLATFORM = 'Organik / Direct';
var ORG_CHANNELS_DEF = 'Direct,Organic Search,Organic Social,Organic Video,Organic Shopping,Referral';
function org_acct_(ss) {
  var g = sh_accounts_(ss, 'GA4').filter(function (a) { return a.active; })[0];
  var code = (g && g.code) || Object.keys((typeof BRAND !== 'undefined' && BRAND.MARKETS) || { TR: 1 })[0];
  return { platform: ORG_PLATFORM, id: 'organic', code: code, name: ORG_PLATFORM, tip: 'Organik', active: true, currency: '' };
}
/* Diğer: GA4'te reklam mecralarına ve Organik / Direct'e bağlanamayan kalan trafik (site toplamına tamamlar). Detaya inilmez. */
var OTH_PLATFORM = 'Diğer';
function oth_acct_(ss) {
  var o = org_acct_(ss);
  return { platform: OTH_PLATFORM, id: 'other', code: o.code, name: 'Diğer (eşleşmeyen trafik)', tip: 'Diğer', active: true, currency: '' };
}
function oth_enabled_(ss) { return sh_accounts_(ss, 'GA4').some(function (a) { return a.active; }); }
function org_enabled_(ss) {
  return sh_accounts_(ss, 'GA4').some(function (a) { return a.active; }) || !!String(sh_settings_(ss).ADJUST_APP_TOKENS || '').trim();
}
function cube_build_(ss) {
  var t0 = Date.now();
  var s = sh_settings_(ss);
  var from = s.START_DATE || '2025-01-01', to = sh_yesterday_();
  var perUsd = fx_loader_(ss);
  var camps = [], campIdx = {}, byKey = {}, byKeyP = {}, byId = {};
  var rows = {}, nRows = 0;
  function camp(platform, acct, cid, cname, cur) {
    var k = platform + '|' + acct + '|' + cid;
    var i = campIdx[k];
    if (i == null) {
      i = campIdx[k] = camps.length;
      camps.push([platform, String(acct), String(cid), String(cname), String(cur || '')]);
    } else camps[i][3] = String(cname); // en güncel ad
    return i;
  }
  function row(date, ci) {
    var k = date + '|' + ci;
    var r = rows[k];
    if (!r) { r = rows[k] = [date, ci, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; nRows++; }
    return r;
  }
  // 1) platform
  var gRead = function (r, ix) {
    var name = String(r[ix.campaign_name]), ch = String(r[ix.channel_type] || ''), cur = r[ix.currency];
    var ci = camp('Google Ads', r[1], r[ix.campaign_id], name, cur);
    var rr = row(r[0], ci), cost = +r[ix.cost] || 0, rate = perUsd(r[0], cur);
    rr[2] += cost; rr[3] += rate ? cost / rate : 0;
    rr[4] += +r[ix.clicks] || 0; rr[5] += +r[ix.impressions] || 0;
    if (ch === 'MULTI_CHANNEL' && !/engagement/i.test(name)) rr[6] += +r[ix.conversions] || 0;
    if (ix.sis_elig != null && +r[ix.sis_elig]) {
      rr[16] += +r[ix.sis_impr] || 0; rr[17] += +r[ix.sis_elig] || 0; rr[18] += +r[ix.sis_lost_budget] || 0;
      rr[19] += +r[ix.sis_lost_rank] || 0; rr[20] += +r[ix.sis_top] || 0; rr[21] += +r[ix.sis_abs_top] || 0;
    }
  };
  q_readShards_(ss, 'gads_campaign', from, to, gRead);
  q_readShards_(ss, 'gads_campaign_2', from, to, gRead);
  q_readShards_(ss, 'meta_campaign', from, to, function (r, ix) { if (cpas_is_(r[1])) return;
    var cur = r[ix.currency];
    var ci = camp('Meta', r[1], r[ix.campaign_id], r[ix.campaign_name], cur);
    var rr = row(r[0], ci), sp = +r[ix.spend] || 0, rate = perUsd(r[0], cur);
    rr[2] += sp; rr[3] += rate ? sp / rate : 0;
    rr[4] += +r[ix.link_clicks] || 0; rr[5] += +r[ix.impressions] || 0; rr[6] += +r[ix.installs] || 0;
  });
  // diğer platformlar (TikTok, Microsoft Ads, Yandex Direct, RTB House, manuel)
  ext_readAll_(ss, from, to, function (r, ix) {
    var cur = r[ix.currency];
    var ci = camp(String(r[ix.platform]), r[1], r[ix.campaign_id], r[ix.campaign_name], cur);
    var rr = row(r[0], ci), sp = +r[ix.spend] || 0, rate = perUsd(r[0], cur);
    rr[2] += sp; rr[3] += rate ? sp / rate : 0;
    rr[4] += +r[ix.clicks] || 0; rr[5] += +r[ix.impressions] || 0; rr[6] += +r[ix.installs] || 0;
  });
  camps.forEach(function (c, i) {
    var k = r_ckey_(c[3]);
    if (k && !(k in byKey)) byKey[k] = i;
    if (k) { var kp = byKeyP[k] || (byKeyP[k] = {}); if (!(c[0] in kp)) kp[c[0]] = i; }
    byId[c[2]] = i;
  });

  // 1b) Elle eşleştirme kuralları (Config > Eşleştirme): kampanya adı kalıbı → mecra (+ isteğe bağlı kampanya)
  var mapRules = map_rules_(ss);
  function mapLookup(src, name) {
    for (var i = 0; i < mapRules.length; i++) {
      var r = mapRules[i];
      if (r.src && r.src !== src) continue;
      if (!r.re.test(String(name || ''))) continue;
      for (var j = 0; j < camps.length; j++) {
        if (camps[j][0] !== r.platform) continue;
        if (r.camp && r_ckey_(camps[j][3]) !== r_ckey_(r.camp)) continue;
        return j;
      }
    }
    return null;
  }
  // 1c) Kampanya adı eşleşmezse kaynak / araçtan mecra: o mecranın "(Eşleşmeyen kampanyalar)" satırına yazılır
  var SM_RULES = [[/criteo/i, 'Criteo'], [/rtb ?house/i, 'RTB House'], [/yango/i, 'Yango Ads'], [/yandex/i, 'Yandex Direct'], [/tiktok/i, 'TikTok'],
    [/bing|microsoft|msn/i, 'Microsoft Ads'], [/facebook|instagram|\bfb\b|\big\b|meta|messenger|audience.?network/i, 'Meta'], [/google|youtube|dv360|\bgdn\b|adwords/i, 'Google Ads']];
  var smRules = mapRules.filter(function (r) { return /kaynak|source/i.test(r.src); });
  function smPlatform(sm) {
    sm = String(sm || '');
    if (!sm) return '';
    for (var i = 0; i < smRules.length; i++) if (smRules[i].re.test(sm)) return smRules[i].platform;
    if (!/\/\s*(cpc|ppc|cpm|cpv|paid\S*|display|banner|retargeting|remarketing|video|ads?|social_paid)\s*$/i.test(sm) && !/criteo|rtb ?house|yango/i.test(sm)) return '';
    for (var j = 0; j < SM_RULES.length; j++) if (SM_RULES[j][0].test(sm)) return SM_RULES[j][1];
    return '';
  }
  var unmCamp = {};
  function unmatchedCamp(platform) {
    if (unmCamp[platform] != null) return unmCamp[platform];
    var a = sh_accounts_(ss, platform).filter(function (x) { return x.active && !(platform === 'Meta' && cpas_is_(x.id)); })[0];
    return (unmCamp[platform] = a ? camp(platform, a.id, 'unmatched-ga4', '(Eşleşmeyen kampanyalar)', a.currency) : -1);
  }
  // 2) GA4 (web) + Adjust (app) eşleştirme — sadece burada, bir kez
  var unmatched = {}, diag = { ga4: { rows: 0, sessions: 0, matched: 0 }, adj: { rows: 0, sessions: 0, matched: 0 } };
  function miss(src, month, name, country, sess, pur) {
    var k = src + '|' + month + '|' + name + '|' + country;
    var u = unmatched[k] || (unmatched[k] = [month, src, name, country, 0, 0]);
    u[4] += sess; u[5] += pur;
  }
  ga4_rows_(ss, from, to, function (r, ix, pa, code) {
    var name = ix.sessionCampaignName != null ? String(r[ix.sessionCampaignName]) : '';
    var sess = ix.sessions != null ? +r[ix.sessions] || 0 : 0;
    var pur = ix.ecommercePurchases != null ? +r[ix.ecommercePurchases] || 0 : 0;
    diag.ga4.rows++; diag.ga4.sessions += sess;
    var id = r_cid_(name);
    var ci = id && byId[id] != null ? byId[id] : r_ckPick_(byKeyP, name, ix.sessionSourceMedium != null ? r[ix.sessionSourceMedium] : '', r_ckLookup_(byKey, name));
    if (ci == null) ci = mapLookup('GA4', name);
    if (ci == null && ix.sessionSourceMedium != null) { var spl = smPlatform(r[ix.sessionSourceMedium]); if (spl) { var uc = unmatchedCamp(spl); if (uc >= 0) { ci = uc; miss('GA4', r[0].slice(0, 7), name + ' [' + r[ix.sessionSourceMedium] + ' → ' + spl + ']', code || '', 0, 0); } } }
    if (ci == null) { miss('GA4', r[0].slice(0, 7), name, code || '', sess, pur); return; }
    diag.ga4.matched += sess;
    var rate = perUsd(r[0], (pa && pa.currency) || 'USD');
    var rev = ix.purchaseRevenue != null ? +r[ix.purchaseRevenue] || 0 : 0;
    var rr = row(r[0], ci);
    rr[7] += sess; rr[8] += pur; rr[9] += rate ? rev / rate : 0;
  });
  var pm = String(s.ADJUST_PURCHASE_METRIC || 'revenue_events').trim();
  var rm = String(s.ADJUST_REVENUE_METRIC || 'revenue').trim();
  var acur = String(s.ADJUST_CURRENCY || 'USD').trim().toUpperCase();
  q_readShards_(ss, 'adjust', from, to, function (r, ix) {
    var name = String(r[ix.campaign] || '');
    var sess = ix.sessions != null ? +r[ix.sessions] || 0 : 0;
    var pur = ix[pm] != null ? +r[ix[pm]] || 0 : 0;
    diag.adj.rows++; diag.adj.sessions += sess;
    var id = r_cid_(name);
    var ci = id && byId[id] != null ? byId[id] : r_ckLookup_(byKey, name);
    if (ci == null) ci = mapLookup('Adjust', name);
    if (ci == null && name === '(kampanyasız)') ci = camp(ORG_PLATFORM, 'organic', 'app-organic', 'App · Organic (Adjust)', acur);
    if (ci == null) { miss('Adjust', r[0].slice(0, 7), name, String(r[ix.country] || ''), sess, pur); return; }
    diag.adj.matched += sess;
    var rate = perUsd(r[0], acur);
    var rev = ix[rm] != null ? +r[ix[rm]] || 0 : 0;
    var rr = row(r[0], ci);
    rr[10] += sess; rr[11] += pur; rr[12] += rate ? rev / rate : 0; rr[13] += ix.installs != null ? +r[ix.installs] || 0 : 0;
    rr[14] += ix.cohort_purchases != null ? +r[ix.cohort_purchases] || 0 : 0;
    rr[15] += ix.cohort_revenue != null && rate ? (+r[ix.cohort_revenue] || 0) / rate : 0;
  });

  // Organik / Direct · Web: GA4 kanal verisinden (Web sekmesiyle aynı kaynak) reklam dışı kanallar
  try {
    var orgCh = String(s.ORGANIC_CHANNELS || ORG_CHANNELS_DEF).split(',').map(function (x) { return x.trim(); }).filter(String);
    var gcur = {}; sh_accounts_(ss, 'GA4').forEach(function (a) { gcur[a.id] = a.currency || 'TRY'; });
    q_readShards_(ss, 'ga4_web', from, to, function (r, ix) {
      var ch = String(r[ix.channel] || '');
      if (orgCh.indexOf(ch) < 0) return;
      var cur = gcur[String(r[1])] || 'TRY', rate = perUsd(r[0], cur);
      var ci = camp(ORG_PLATFORM, 'organic', 'web-' + ch.toLowerCase().replace(/\s+/g, '-'), 'Web · ' + ch, cur);
      var rr = row(r[0], ci);
      rr[7] += ix.sessions != null ? +r[ix.sessions] || 0 : 0;
      rr[8] += ix.ecommercePurchases != null ? +r[ix.ecommercePurchases] || 0 : 0;
      rr[9] += rate && ix.purchaseRevenue != null ? (+r[ix.purchaseRevenue] || 0) / rate : 0;
    });
  } catch (e) { sh_log_(ss, 'cube', 'WARN', 'organik web: ' + (e.message || e)); }

  // Diğer · Web: GA4 site toplamı (tüm kanallar) − rapordaki tüm satırların GA4 değerleri; kalan gün bazında "Diğer"e yazılır
  try {
    if (oth_enabled_(ss)) {
      var tot = {}, got = {}, gcur2 = {}, curD = 'TRY';
      sh_accounts_(ss, 'GA4').forEach(function (a) { gcur2[a.id] = a.currency || 'TRY'; });
      q_readShards_(ss, 'ga4_web', from, to, function (r, ix) {
        var cur = gcur2[String(r[1])] || 'TRY', rate = perUsd(r[0], cur); curD = cur;
        var t = tot[r[0]] || (tot[r[0]] = [0, 0, 0]);
        t[0] += ix.sessions != null ? +r[ix.sessions] || 0 : 0;
        t[1] += ix.ecommercePurchases != null ? +r[ix.ecommercePurchases] || 0 : 0;
        t[2] += rate && ix.purchaseRevenue != null ? (+r[ix.purchaseRevenue] || 0) / rate : 0;
      });
      for (var rk in rows) { var x = rows[rk], g = got[x[0]] || (got[x[0]] = [0, 0, 0]); g[0] += x[7]; g[1] += x[8]; g[2] += x[9]; }
      var oci = null;
      Object.keys(tot).forEach(function (d) {
        var t = tot[d], g = got[d] || [0, 0, 0];
        var ds = Math.max(0, t[0] - g[0]), dp = Math.max(0, t[1] - g[1]), dr = Math.max(0, t[2] - g[2]);
        if (!ds && !dp && !dr) return;
        if (oci == null) oci = camp(OTH_PLATFORM, 'other', 'web-other', 'Diğer (eşleşmeyen trafik)', curD);
        var rr = row(d, oci); rr[7] += ds; rr[8] += dp; rr[9] += dr;
      });
    }
  } catch (e) { sh_log_(ss, 'cube', 'WARN', 'diğer web: ' + (e.message || e)); }
  // Yeni müşteri (ga4_nc): kampanya adı → kampanya (GA4 oturumlarıyla aynı kurallar), organik kanal → Organik / Direct, kalan → Diğer
  try {
    var orgCh2 = String(s.ORGANIC_CHANNELS || ORG_CHANNELS_DEF).split(',').map(function (x) { return x.trim(); }).filter(String);
    var ncTot = {}, ncGot = {}, gcur3 = {};
    sh_accounts_(ss, 'GA4').forEach(function (a) { gcur3[a.id] = a.currency || 'TRY'; });
    q_readShards_(ss, 'ga4_nc', from, to, function (r, ix) {
      var n = +r[ix.new_customers] || 0;
      if (!n) return;
      ncTot[r[0]] = (ncTot[r[0]] || 0) + n;
      var name = String(r[ix.campaign] || ''), ch = String(r[ix.channel] || ''), sm = String(r[ix.source_medium] || ''), ci = null;
      if (!/^\((organic|direct|referral|not set|none)\)$/i.test(name)) {
        var id = r_cid_(name);
        ci = id && byId[id] != null ? byId[id] : r_ckPick_(byKeyP, name, sm, r_ckLookup_(byKey, name));
        if (ci == null) ci = mapLookup('GA4', name);
        if (ci == null) { var spl = smPlatform(sm); if (spl) { var uc = unmatchedCamp(spl); if (uc >= 0) ci = uc; } }
      }
      if (ci == null && orgCh2.indexOf(ch) >= 0) ci = camp(ORG_PLATFORM, 'organic', 'web-' + ch.toLowerCase().replace(/\s+/g, '-'), 'Web · ' + ch, gcur3[String(r[1])] || 'TRY');
      if (ci == null) return; // Diğer'e kalan olarak gider
      row(r[0], ci)[22] += n;
      ncGot[r[0]] = (ncGot[r[0]] || 0) + n;
    });
    if (oth_enabled_(ss)) {
      var oci2 = null;
      Object.keys(ncTot).forEach(function (d) {
        var rest = Math.max(0, ncTot[d] - (ncGot[d] || 0));
        if (!rest) return;
        if (oci2 == null) oci2 = camp(OTH_PLATFORM, 'other', 'web-other', 'Diğer (eşleşmeyen trafik)', 'TRY');
        row(d, oci2)[22] += rest;
      });
    }
  } catch (e) { sh_log_(ss, 'cube', 'WARN', 'yeni müşteri: ' + (e.message || e)); }
  var list = [];
  for (var k in rows) list.push(rows[k].map(function (v, i) { return i > 1 && typeof v === 'number' ? Math.round(v * 100) / 100 : v; }));
  var um = Object.keys(unmatched).map(function (k) { return unmatched[k]; });
  // eşleşmeyenlerin özeti (son 90 gün, en çok oturum) → State > UNMATCHED_TOP (teşhis ve Eşleştirme kuralları için)
  try {
    var since = sh_addDays_(to, -90).slice(0, 7), agg = {};
    um.forEach(function (u) { if (u[0] < since) return; var k = u[1] + '|' + u[2]; var a = agg[k] || (agg[k] = [u[1], u[2], 0, 0]); a[2] += u[4]; a[3] += u[5]; });
    var top = Object.keys(agg).map(function (k) { return agg[k]; }).sort(function (a, b) { return b[2] - a[2]; }).slice(0, 80);
    sh_setState_(ss, 'UNMATCHED_TOP', JSON.stringify(top));
  } catch (e) {}
  var cube = { v: sh_now_(), from: from, to: to, camps: camps, rows: list, unmatched: um, diag: diag };
  var blob = Utilities.gzip(Utilities.newBlob(JSON.stringify(cube), 'application/json', 'report_cube.json'), 'report_cube.json.gz');
  var props2 = PropertiesService.getScriptProperties();
  var fid = props2.getProperty('CUBE_FILE_ID');
  // gzip ikili olduğu için her kurulumda yeni dosya yazılır, eskisi çöpe atılır
  var folderId = s.DATA_FOLDER_ID;
  var folder = folderId ? DriveApp.getFolderById(folderId) : DriveApp.getRootFolder();
  var file = folder.createFile(blob);
  if (fid) { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {} }
  props2.setProperties({ CUBE_FILE_ID: file.getId(), CUBE_BUILT_AT: cube.v });
  CacheService.getScriptCache().remove('cube_meta');
  sh_log_(ss, 'cube', 'INFO', 'Rapor küpü kuruldu: ' + camps.length + ' kampanya, ' + list.length + ' satır, ' +
    Math.round(blob.getBytes().length / 1024) + ' KB, ' + Math.round((Date.now() - t0) / 1000) + ' sn. GA4 eşleşme: ' +
    pct_(diag.ga4.matched, diag.ga4.sessions) + ' · Adjust eşleşme: ' + pct_(diag.adj.matched, diag.adj.sessions));
  return { campaigns: camps.length, rows: list.length, diag: diag };
}

function pct_(a, b) { return b ? Math.round(a / b * 1000) / 10 + '%' : '—'; }

var CUBE_MEM_ = null;
function cube_load_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('CUBE_FILE_ID');
  if (!id) return null;
  var v = p.getProperty('CUBE_BUILT_AT');
  if (CUBE_MEM_ && CUBE_MEM_.v === v) return CUBE_MEM_;
  var blob = DriveApp.getFileById(id).getBlob();
  blob.setContentType('application/x-gzip');
  CUBE_MEM_ = JSON.parse(Utilities.ungzip(blob).getDataAsString());
  return CUBE_MEM_;
}

/** Veri dosyaları küpten yeni mi? (registry updated_at > küp kurulum zamanı) */
function cube_stale_(ss) {
  var p = PropertiesService.getScriptProperties();
  var built = p.getProperty('CUBE_BUILT_AT') || '';
  if (!p.getProperty('CUBE_FILE_ID')) return true;
  var reg = st_registry_(ss), newest = '';
  for (var k in reg) {
    var u = reg[k].updated instanceof Date ? Utilities.formatDate(reg[k].updated, SHARED_TZ, 'yyyy-MM-dd HH:mm:ss') : String(reg[k].updated);
    if (u > newest) newest = u;
  }
  return newest > built;
}

/** runSync içinden: bayatsa ve son kurulumdan beri yeterli süre geçtiyse küpü yeniden kur. */
function cube_maybeRebuild_(ss, force) {
  var p = PropertiesService.getScriptProperties();
  var built = p.getProperty('CUBE_BUILT_AT') || '';
  if (!force) {
    if (!cube_stale_(ss)) return false;
    var m = /(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(built);
    if (m) {
      var age = (Date.now() - new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime()) / 60000;
      // saat dilimi farkı için tolerans: script TZ İstanbul
      if (age < CUBE_MIN_REBUILD_MIN) return false;
    }
  }
  cube_build_(ss);
  return true;
}

/** Küp üzerinden rapor (Toplam…Kampanya seviyeleri). */
function q_reportCube_(ss, p, cube) {
  var t0 = Date.now();
  var level = R_LEVELS[p.level] ? p.level : 'campaign';
  var groupFields = r_dims_(p, level);
  var hasAcct = groupFields.indexOf('account_id') >= 0;
  var metrics = R_METRICS.filter(function (m) { return hasAcct || !m.orig; });
  var acc = {};
  sh_accounts_(ss).forEach(function (a) { acc[a.platform + '|' + a.id] = a; });
  var f = p.filters || {};
  var plat = f.platforms && f.platforms.length ? q_set_(f.platforms) : null;
  var cset = f.countries && f.countries.length ? q_set_(f.countries) : null;
  var aset = f.accounts && f.accounts.length ? q_set_(f.accounts) : null;
  var tips = f.tips && f.tips.length ? f.tips : null;
  var inc = q_regex_(f.campInc), exc = q_regex_(f.campExc), kindFn = q_kindFn_(f);
  var eq = f.eq || {};
  var pickFn = r_pickFn_(f);
  var cgf = cg_fn_(cg_rules_(ss));

  // kampanya boyutlarını bir kez hesapla (filtre dışı = null)
  var orgA = org_acct_(ss), othA = oth_acct_(ss);
  var dims = cube.camps.map(function (c) {
    var a = acc[c[0] + '|' + c[1]] || (c[0] === ORG_PLATFORM ? orgA : c[0] === OTH_PLATFORM ? othA : null);
    if (!a || !a.active) return null;
    if (plat && !plat[c[0]]) return null;
    if (cset && !cset[a.code]) return null;
    if (aset && !aset[c[0] + '|' + c[1]]) return null;
    if (tips && !tips.some(function (t) { return a.tip.indexOf(t) >= 0; })) return null;
    if (inc && !inc.test(c[3])) return null;
    if (exc && exc.test(c[3])) return null;
    if (kindFn && c[0] !== ORG_PLATFORM && c[0] !== OTH_PLATFORM && !kindFn(c[3])) return null;
    var d = { platform: c[0], country: a.code, tip: a.tip, kgroup: q_kindOf_(c[3], c[0]), camp_group: cgf(c[0], c[3]), account_name: a.name, account_id: c[1], campaign_id: c[2], campaign_name: c[3], currency: c[4] };
    for (var k in eq) if (eq[k] !== '' && eq[k] != null && String(d[k]) !== String(eq[k])) return null;
    if (pickFn && !pickFn(d)) return null;
    return d;
  });
  var agg = q_agg_(groupFields, p.grain, R_SUMS);
  var rows = cube.rows, from = p.from, to = p.to;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r[0] < from || r[0] > to) continue;
    var d = dims[r[1]];
    if (!d) continue;
    agg.add({
      date: r[0], platform: d.platform, country: d.country, tip: d.tip, kgroup: d.kgroup, camp_group: d.camp_group, account_name: d.account_name, account_id: d.account_id,
      campaign_name: d.campaign_name, campaign_id: d.campaign_id, currency: d.currency,
      spend: r[2], spend_usd: r[3], clicks: r[4], impressions: r[5], installs: r[6],
      ga_sessions: r[7], ga_purchases: r[8], ga_revenue_usd: r[9],
      adj_sessions: r[10], adj_purchases: r[11], adj_revenue_usd: r[12], adj_installs: r[13], adj_c_purchases: r[14] || 0, adj_c_revenue_usd: r[15] || 0,
      sis_impr: r[16] || 0, sis_elig: r[17] || 0, sis_lost_budget: r[18] || 0, sis_lost_rank: r[19] || 0, sis_top: r[20] || 0, sis_abs_top: r[21] || 0, ga_newcust: r[22] || 0
    });
  }
  var out = r_build_(agg, groupFields, p.grain, metrics);
  out.warnings = [];
  if (!cube.rows.length) out.warnings.push('Henüz veri yok (senkron devam ediyor olabilir).');
  if (out.truncated) out.warnings.push(out.truncated + ' satırdan ilk 60.000 gösteriliyor. Filtre ekleyin.');

  // eşleşme özeti + eşleşmeyenler (seçili tarih ve ülke)
  var fm = from.slice(0, 7), tm = to.slice(0, 7), um = {};
  cube.unmatched.forEach(function (u) {
    if (u[0] < fm || u[0] > tm) return;
    if (cset && u[3] && !cset[u[3]]) return;
    var k = u[1] + '|' + u[2];
    var x = um[k] || (um[k] = { src: u[1], name: u[2], sessions: 0, purchases: 0 });
    x.sessions += u[4]; x.purchases += u[5];
  });
  out.unmatched = Object.keys(um).map(function (k) { return um[k]; }).sort(function (a, b) { return b.sessions - a.sessions; }).slice(0, 50);
  out.diag = cube.diag;
  out.cubeAt = cube.v;
  out.ms = Date.now() - t0;
  return out;
}

/* ---------------- sorgu önbelleği (CacheService, parçalı) ---------------- */

var QCACHE_CODE_VER = '43b'; // kod değişince eski sorgu önbelleği kullanılmasın diye artır
function qcache_key_(p) {
  var v = PropertiesService.getScriptProperties().getProperty('CUBE_BUILT_AT') || '';
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(p) + '|' + v + '|' + cg_ver_() + '|' + QCACHE_CODE_VER);
  return 'q' + Utilities.base64EncodeWebSafe(d).replace(/=+$/, '');
}

function qcache_get_(key) {
  try {
    var c = CacheService.getScriptCache();
    var n = c.get(key + ':n');
    if (!n) return null;
    var keys = [];
    for (var i = 0; i < +n; i++) keys.push(key + ':' + i);
    var parts = c.getAll(keys);
    var out = '';
    for (var j = 0; j < keys.length; j++) { if (parts[keys[j]] == null) return null; out += parts[keys[j]]; }
    return out;
  } catch (e) { return null; }
}

function qcache_put_(key, str) {
  try {
    if (str.length > 4 * 1024 * 1024) return;
    var c = CacheService.getScriptCache(), CH = 45000, obj = {}, n = Math.ceil(str.length / CH);
    for (var i = 0; i < n; i++) obj[key + ':' + i] = str.slice(i * CH, (i + 1) * CH);
    obj[key + ':n'] = String(n);
    c.putAll(obj, QCACHE_TTL);
  } catch (e) {}
}

/**
 * GA4 satırlarını okur. Global property (Settings > GA4_GLOBAL_PROPERTY) ülke kırılımlıdır (country = ISO kod).
 * Aynı gün + ülke için global veri varsa o ülkenin kendi property'sinin satırları atlanır (çift sayım olmaz);
 * global'de olmayan dönemler (taşınmadan önce) ülke property'sinden gelir.
 * cb(row, ix, propertyAccount, countryCode)
 */
function ga4_rows_(ss, from, to, cb) {
  var gid = String(sh_settings_(ss).GA4_GLOBAL_PROPERTY || '').trim();
  var props = {};
  sh_accounts_(ss, 'GA4').forEach(function (a) { props[a.id] = a; });
  var buf = [], cover = {};
  q_readShards_(ss, 'ga4', from, to, function (r, ix) {
    var id = String(r[1]), pa = props[id];
    if (pa && !pa.active) return;
    var isG = !!gid && id === gid;
    var code = isG ? String(ix.country != null ? r[ix.country] : '').toUpperCase() : ((pa && pa.code) || '');
    if (isG) cover[r[0] + '|' + code] = 1;
    buf.push([r, ix, pa, code, isG]);
  });
  for (var i = 0; i < buf.length; i++) {
    var b = buf[i];
    if (!b[4] && b[3] && cover[b[0][0] + '|' + b[3]]) continue;
    cb(b[0], b[1], b[2], b[3]);
  }
}


/** Config > Eşleştirme sekmesi: [Kaynak (GA4/Adjust/boş=hepsi), Kampanya adı kalıbı (metin ya da regex), Mecra, Hedef kampanya (boş = mecranın ilk kampanyası), Not] */
var MAP_HEADER = ['Kaynak (GA4 / Adjust / boş)', 'Kampanya adı kalıbı (içerir; regex olabilir)', 'Mecra (Accounts > Platform)', 'Hedef kampanya adı (boş = mecradaki ilk kampanya)', 'Not'];
function map_sheet_(ss) {
  var sh = ss.getSheetByName('Eşleştirme');
  if (!sh) {
    sh = ss.insertSheet('Eşleştirme');
    sh.getRange(1, 1, 1, MAP_HEADER.length).setValues([MAP_HEADER]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, MAP_HEADER.length + 2).setValue('GA4 / Adjust kampanya adı reklam kampanyalarıyla eşleşmediğinde bu kurallar sırayla denenir. Durum > "Rapor önbelleğini yenile" ile hemen uygulanır.').setFontStyle('italic');
  }
  return sh;
}
function map_rules_(ss) {
  var out = [];
  try {
    var vals = map_sheet_(ss).getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      var pat = String(vals[i][1] || '').trim(), plat = String(vals[i][2] || '').trim();
      if (!pat || !plat) continue;
      var re; try { re = new RegExp(pat, 'i'); } catch (e) { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
      out.push({ src: String(vals[i][0] || '').trim(), re: re, platform: plat, camp: String(vals[i][3] || '').trim() });
    }
  } catch (e) {}
  return out;
}
