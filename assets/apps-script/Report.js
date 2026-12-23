/**
 * Report.js — ana rapor: Google Ads + Meta platform metrikleri, kampanya adı/ID'si ile eşleştirilmiş
 * GA4 (web) ve Adjust (app) metrikleri ve bunların toplamı (TOTAL).
 *
 * Kolon grupları:
 *   PLATFORM : Spend ($), ROAS, CPI, CPS, Spend (orig.), Clicks, Impressions, Avg. CPC, CTR, Installs (Platform), Cost / Install
 *   GA4 WEB  : GA4 Sessions, GA4 Purchase, GA4 Purchase Revenue
 *   ADJUST   : Adjust Sessions, Adjust Purchase, Adjust Purchase Revenue, Adjust Installs
 *   TOTAL    : Total Sessions, Total Purchase, Total Purchase Revenue, Total Installs
 *   Cohort ROAS = (GA4 Revenue + Adjust 0W cohort revenue) / Spend · Cohort Purchase/Revenue = GA4 + Adjust 0W
 *   ROAS = Total Purchase Revenue / Spend · CPI = Spend / Total Installs · CPS = Spend / Total Sessions
 */

var R_LEVELS = {
  total: [],
  country: ['country'],
  platform: ['country', 'platform'],
  account: ['country', 'platform', 'account_name', 'account_id'],
  cgroup: ['camp_group', 'platform'],
  campaign: ['country', 'platform', 'account_name', 'account_id', 'campaign_name', 'campaign_id'],
  adgroup: ['country', 'platform', 'account_name', 'account_id', 'campaign_name', 'campaign_id', 'adgroup_name', 'adgroup_id'],
  ad: ['country', 'platform', 'account_name', 'account_id', 'campaign_name', 'campaign_id', 'adgroup_name', 'adgroup_id', 'ad_name', 'ad_id', 'ad_type']
};

// Kampanya grubu (Brand.js > CAMPAIGN_GROUP) varsa en üstte "Kampanya grubu" seviyesi: rapor bununla açılır,
// satıra tıklayınca o gruba filtrelenip ülke (ya da mecra) seviyesine iner.
if (BRAND.CAMPAIGN_GROUP && BRAND.CAMPAIGN_GROUP.KEYWORD) {
  R_LEVELS = (function (o) { var n = { total: o.total, kgroup: ['kgroup'] }; Object.keys(o).forEach(function (k) { if (k !== 'total') n[k] = o[k]; }); return n; })(R_LEVELS);
}

// Tek pazarlı markada ülke boyutu raporda yer almaz: Ülke seviyesi kalkar, diğer seviyelerden ülke kolonu çıkar
if (!showCountry_()) {
  delete R_LEVELS.country;
  Object.keys(R_LEVELS).forEach(function (k) { R_LEVELS[k] = R_LEVELS[k].filter(function (f) { return f !== 'country'; }); });
}

function r_sum_(a, b) { return (a || 0) + (b || 0); }

/** Kullanıcının seçtiği boyutlar (Görünüm > Boyutlar). Seviyede izin verilenler dışında kalanlar atılır; boşsa seviyenin varsayılanı. */
var R_DIM_ALL = ['kgroup', 'platform', 'country', 'tip', 'camp_group', 'account_name', 'account_id', 'campaign_name', 'campaign_id', 'adgroup_name', 'adgroup_id', 'ad_name', 'ad_id', 'ad_type'];
function r_dims_(p, level) {
  var base = R_LEVELS[level] || R_LEVELS.campaign;
  // kampanya grubu tanımlıysa kampanya / ad group / ad seviyelerinde hesaptan önce "Kampanya grubu" kolonu
  if ((level === 'campaign' || level === 'adgroup' || level === 'ad') && cg_on_()) {
    base = base.slice(); base.splice(base.indexOf('account_name'), 0, 'camp_group');
  }
  if (!p || !p.dims || !p.dims.length) return base;
  var max = level === 'ad' ? 14 : level === 'adgroup' ? 11 : 9;
  var cgOn = cg_on_();
  var ok = R_DIM_ALL.slice(0, max).filter(function (f) { return (showCountry_() || f !== 'country') && (f !== 'kgroup' || !!R_LEVELS.kgroup) && (cgOn || f !== 'camp_group'); });
  var out = [];
  p.dims.forEach(function (f) { if (ok.indexOf(f) >= 0 && out.indexOf(f) < 0) out.push(f); });
  return out.length ? out : base;
}

var R_METRICS = [
  { k: 'spend_usd', l: 'Spend', u: 'usd', g: 'plat' },
  { k: 'spend', l: 'Spend (orig.)', u: 'money', g: 'plat', orig: 1 },
  { k: 'roas', l: 'ROAS', u: 'x', g: 'plat', web: 1, d: function (m) { return q_div_(r_sum_(m.ga_revenue_usd, m.adj_revenue_usd), m.spend_usd); } },
  { k: 'margin', l: 'Marjin', u: 'pct', g: 'plat', web: 1, d: function (m) { return q_div_(m.spend_usd, r_sum_(m.ga_revenue_usd, m.adj_revenue_usd)); } },
  { k: 'cohort_roas', l: 'Cohort ROAS', u: 'x', g: 'plat', web: 1, d: function (m) { return q_div_(r_sum_(m.ga_revenue_usd, m.adj_c_revenue_usd), m.spend_usd); } },
  { k: 'cpi', l: 'CPI', u: 'usd', g: 'plat', web: 1, d: function (m) { return q_div_(m.spend_usd, m.adj_installs); } },
  { k: 'cps', l: 'CPS', u: 'usd', g: 'plat', web: 1, d: function (m) { return q_div_(m.spend_usd, r_sum_(m.ga_sessions, m.adj_sessions)); } },
  { k: 'clicks', l: 'Clicks', u: 'int', g: 'plat' },
  { k: 'impressions', l: 'Impressions', u: 'int', g: 'plat' },
  { k: 'cpc', l: 'CPC', u: 'usd', g: 'plat', d: function (m) { return q_div_(m.spend_usd, m.clicks); } },
  { k: 'ctr', l: 'CTR', u: 'pct', g: 'plat', d: function (m) { return q_div_(m.clicks, m.impressions); } },
  { k: 'installs', l: 'Installs (Mecra)', u: 'int', g: 'plat' },
  { k: 'cost_per_install', l: 'Cost / Install', u: 'usd', g: 'plat', d: function (m) { return q_div_(m.spend_usd, m.installs); } },
  { k: 'ga_sessions', l: 'GA4 Sessions', u: 'int', g: 'ga4', web: 1 },
  { k: 'ga_purchases', l: 'GA4 Purchase', u: 'int', g: 'ga4', web: 1 },
  { k: 'ga_revenue_usd', l: 'GA4 Purchase Revenue', u: 'usd', g: 'ga4', web: 1 },
  { k: 'adj_sessions', l: 'Adjust Sessions', u: 'int', g: 'adj', web: 1 },
  { k: 'adj_purchases', l: 'Adjust Purchase', u: 'int', g: 'adj', web: 1 },
  { k: 'adj_revenue_usd', l: 'Adjust Purchase Revenue', u: 'usd', g: 'adj', web: 1 },
  { k: 'adj_installs', l: 'Adjust Installs', u: 'int', g: 'adj', web: 1 },
  { k: 'adj_c_purchases', l: 'Adjust 0W Purchase', u: 'int', g: 'adj', web: 1 },
  { k: 'adj_c_revenue_usd', l: 'Adjust 0W Revenue', u: 'usd', g: 'adj', web: 1 },
  { k: 'tot_sessions', l: 'Total Sessions', u: 'int', g: 'tot', web: 1, d: function (m) { return r_sum_(m.ga_sessions, m.adj_sessions); } },
  { k: 'tot_purchases', l: 'Total Purchase', u: 'int', g: 'tot', web: 1, d: function (m) { return r_sum_(m.ga_purchases, m.adj_purchases); } },
  { k: 'tot_revenue_usd', l: 'Total Purchase Revenue', u: 'usd', g: 'tot', web: 1, d: function (m) { return r_sum_(m.ga_revenue_usd, m.adj_revenue_usd); } },
  { k: 'coh_purchases', l: 'Cohort Purchase', u: 'int', g: 'tot', web: 1, d: function (m) { return r_sum_(m.ga_purchases, m.adj_c_purchases); } },
  { k: 'coh_revenue_usd', l: 'Cohort Revenue', u: 'usd', g: 'tot', web: 1, d: function (m) { return r_sum_(m.ga_revenue_usd, m.adj_c_revenue_usd); } },
  { k: 'tot_installs', l: 'Total Installs', u: 'int', g: 'tot', web: 1, d: function (m) { return m.adj_installs || 0; } },
  // Google Search gösterim payı (sadece Search kampanyaları, Google arama ağı). Oranlar toplanabilir sis_* tahminlerinden.
  { k: 'search_is', l: 'Search Impr. Share', u: 'pct', g: 'sis', d: function (m) { return q_div_(m.sis_impr, m.sis_elig); } },
  { k: 'search_lost_is_budget', l: 'Search Lost IS (Budget)', u: 'pct', g: 'sis', d: function (m) { return q_div_(m.sis_lost_budget, m.sis_elig); } },
  { k: 'search_lost_is_rank', l: 'Search Lost IS (Rank)', u: 'pct', g: 'sis', d: function (m) { return q_div_(m.sis_lost_rank, m.sis_elig); } },
  { k: 'search_top_is', l: 'Search Top IS', u: 'pct', g: 'sis', d: function (m) { return q_div_(m.sis_top, m.sis_elig); } },
  { k: 'search_abs_top_is', l: 'Search Abs. Top IS', u: 'pct', g: 'sis', d: function (m) { return q_div_(m.sis_abs_top, m.sis_elig); } },
  { k: 'sis_impr', l: 'Search Impr. (IS)', u: 'num', g: 'sis', raw: 1 },
  { k: 'sis_elig', l: 'Search Eligible Impr.', u: 'num', g: 'sis', raw: 1 },
  { k: 'sis_lost_budget', l: 'Search Lost Impr. (Budget)', u: 'num', g: 'sis', raw: 1 },
  { k: 'sis_lost_rank', l: 'Search Lost Impr. (Rank)', u: 'num', g: 'sis', raw: 1 },
  { k: 'sis_top', l: 'Search Top Impr.', u: 'num', g: 'sis', raw: 1 },
  { k: 'sis_abs_top', l: 'Search Abs. Top Impr.', u: 'num', g: 'sis', raw: 1 },
  { k: 'ga_newcust', l: 'New Customer', u: 'int', g: 'tot', web: 1 },
  { k: 'cpnc', l: 'Cost / New Customer', u: 'usd', g: 'plat', web: 1, d: function (m) { return q_div_(m.spend_usd, m.ga_newcust); } }
];
// Brand.js > APP_ENABLED: false → uygulama (Adjust) metrikleri rapordan, KPI'lardan ve trendden kalkar
var APP_ONLY_METRICS = ['cpi', 'installs', 'cost_per_install', 'adj_sessions', 'adj_purchases', 'adj_revenue_usd', 'adj_installs',
  'adj_c_purchases', 'adj_c_revenue_usd', 'cohort_roas', 'coh_purchases', 'coh_revenue_usd', 'tot_installs'];
function app_enabled_() { return typeof BRAND === 'undefined' || BRAND.APP_ENABLED !== false; }
// Uygulama yoksa tek kaynak GA4: "GA4 …" ve "Total …" kopyaları yerine tek set (Sessions / Purchase / Revenue) kalır
var SINGLE_SOURCE_DROP = ['ga_sessions', 'ga_purchases', 'ga_revenue_usd'];
var SINGLE_SOURCE_LABELS = { tot_sessions: 'Sessions', tot_purchases: 'Purchase', tot_revenue_usd: 'Revenue' };
if (!app_enabled_()) {
  R_METRICS = R_METRICS.filter(function (m) { return APP_ONLY_METRICS.indexOf(m.k) < 0 && SINGLE_SOURCE_DROP.indexOf(m.k) < 0; });
  R_METRICS.forEach(function (m) { if (SINGLE_SOURCE_LABELS[m.k]) m.l = SINGLE_SOURCE_LABELS[m.k]; });
}
var R_SUMS = ['spend_usd', 'spend', 'clicks', 'impressions', 'installs',
  'ga_sessions', 'ga_purchases', 'ga_revenue_usd', 'adj_sessions', 'adj_purchases', 'adj_revenue_usd', 'adj_installs',
  'adj_c_purchases', 'adj_c_revenue_usd',
  'sis_impr', 'sis_elig', 'sis_lost_budget', 'sis_lost_rank', 'sis_top', 'sis_abs_top', 'ga_newcust'];

/**
 * Kampanya adı eşleştirme anahtarı: URL-decode, sondaki "(123456)" ID'si atılır, sadece harf+rakam kalır.
 * Böylece "ECOM_RS_SEM_FB_Sales_2407 girlslowproducts_dpa" = "ecom_rs_sem_fb_sales_2407+girlslowproducts_dpa".
 */
function r_ckey_(name) {
  var s = String(name || '');
  try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) {}
  return s.toLowerCase().replace(/\s*\(\d+\)\s*$/, '').replace(/[^a-z0-9]/g, '');
}
/** GA4 kaynak / aracından mecra (aynı kampanya adı birden fazla mecrada varsa doğru mecrayı seçmek için). */
var R_SM_PLAT = [[/criteo/i, 'Criteo'], [/rtb ?house/i, 'RTB House'], [/yango/i, 'Yango Ads'], [/yandex/i, 'Yandex Direct'], [/tiktok/i, 'TikTok'],
  [/bing|microsoft|msn/i, 'Microsoft Ads'], [/facebook|instagram|\bfb\b|\big\b|meta|messenger|audience.?network/i, 'Meta'], [/google|youtube|dv360|\bgdn\b|adwords/i, 'Google Ads']];
function r_smPlat_(sm) {
  sm = String(sm || '');
  for (var i = 0; i < R_SM_PLAT.length; i++) if (R_SM_PLAT[i][0].test(sm)) return R_SM_PLAT[i][1];
  return '';
}
/** Aynı kampanya anahtarı birden fazla mecrada varsa (mapP: anahtar → {mecra: değer}) kaynak / araca göre doğru mecrayı döndürür; yoksa def. */
function r_ckPick_(mapP, name, sm, def) {
  if (def == null || !mapP || !sm) return def;
  var k = r_ckey_(name), m = mapP[k];
  if (!m) { var k2 = k.replace(/20\d\d$/, ''); m = k2 !== k ? mapP[k2] : null; }
  if (!m || Object.keys(m).length < 2) return def;
  var pl = r_smPlat_(sm);
  return pl && m[pl] != null ? m[pl] : def;
}
/** Kampanya anahtarı ile arama; bulunamazsa sondaki yıl ekini ("…_All _2026") atıp tekrar dener. */
function r_ckLookup_(map, name) {
  var k = r_ckey_(name);
  if (map[k] != null) return map[k];
  var k2 = k.replace(/20\d\d$/, '');
  return k2 !== k && k2 && map[k2] != null ? map[k2] : undefined;
}
/** "Ad (ID)" ya da sadece ID ise kampanya ID'si */
function r_cid_(name) {
  var s = String(name || '').trim();
  if (/^\d{6,}$/.test(s)) return s;
  var m = /\((\d+)\)\s*$/.exec(s);
  return m ? m[1] : '';
}

function q_report_(ss, p) {
  var t0 = Date.now();
  var s = sh_settings_(ss);
  var level = R_LEVELS[p.level] ? p.level : 'campaign';
  var f = p.filters || {};
  var agInc = q_regex_(f.agInc), agExc = q_regex_(f.agExc), adInc = q_regex_(f.adInc), adExc = q_regex_(f.adExc);
  var adF = !!(agInc || agExc || adInc || adExc);
  var useAd = level === 'adgroup' || level === 'ad' || adF;
  var maxDays = +s.AD_LEVEL_MAX_DAYS || 186;
  if (useAd && q_daysBetween_(p.from, p.to) > maxDays) {
    throw new Error('Ad / ad group seviyesinde en fazla ' + maxDays + ' günlük aralık seçilebilir (şu an ' + q_daysBetween_(p.from, p.to) + ' gün). Tarih aralığını daraltın.');
  }
  var groupFields = r_dims_(p, level);
  // GA4/Adjust: kampanya seviyesine kadar kampanya adıyla; ad group seviyesinde kampanya + ad group adıyla;
  // ad seviyesinde Google Ads reklam ID'si (GA4 sessionGoogleAdsCreativeId) ya da utm_content (= reklam adı / {{ad.id}}) ile eşleşir
  var isAg = level === 'adgroup', isAd = level === 'ad';
  // ad set / ad adı filtresi varsa GA4 de ad (ya da ad group) seviyesinde eşleştirilip filtrelenir
  var matchAd = isAd || !!(adInc || adExc), matchAg = !matchAd && (isAg || adF);
  var withWeb = !useAd || matchAg || matchAd;
  var hasAcct = groupFields.indexOf('account_id') >= 0;
  var metrics = R_METRICS.filter(function (m) { return (withWeb || !m.web) && (hasAcct || !m.orig); });

  var acc = {};
  sh_accounts_(ss).forEach(function (a) { acc[a.platform + '|' + a.id] = a; });
  var perUsd = fx_loader_(ss);
  var plat = f.platforms && f.platforms.length ? f.platforms : ['Google Ads', 'Meta'].concat(EXT_PLATFORMS);
  var cset = f.countries && f.countries.length ? q_set_(f.countries) : null;
  var aset = f.accounts && f.accounts.length ? q_set_(f.accounts) : null;
  var tips = f.tips && f.tips.length ? f.tips : null;
  var inc = q_regex_(f.campInc), exc = q_regex_(f.campExc), kindFn = q_kindFn_(f);
  var eq = f.eq || {};
  var pickFn = r_pickFn_(f);
  var cgf = cg_fn_(cg_rules_(ss));
  var fxMissing = {};
  var agg = q_agg_(groupFields, p.grain, R_SUMS);
  var byKey = {}, byKeyP = {}, byId = {}, byAg = {}, agNoMatch = {};
  var byAdId = {}, byAd3 = {}, byAd2 = {}, byAd2dup = {}, adNoMatch = {}, byAdAg = {}, byAdAgDup = {}, byAdCamp = {}, byAdCampDup = {};

  function adPass(o) {
    if (!adF) return true;
    var ag = String(o.adgroup_name || ''), ad = String(o.ad_name || '');
    if (ag === '(eşleşmeyen ad group)' || ad === '(eşleşmeyen ad)') return false;
    if (agInc && !agInc.test(ag)) return false;
    if (agExc && ag && agExc.test(ag)) return false;
    if (adInc && !adInc.test(ad)) return false;
    if (adExc && ad && adExc.test(ad)) return false;
    return true;
  }
  function accept(o) {
    var a = acc[o.platform + '|' + o.account_id];
    if (!a || !a.active) return;
    o.country = a.code; o.tip = a.tip; o.account_name = a.name; o.kgroup = q_kindOf_(o.campaign_name, o.platform); o.camp_group = cgf(o.platform, o.campaign_name);
    if (cset && !cset[a.code]) return;
    if (aset && !aset[o.platform + '|' + o.account_id]) return;
    if (tips && !tips.some(function (t) { return a.tip.indexOf(t) >= 0; })) return;
    if (inc && !inc.test(o.campaign_name)) return;
    if (exc && exc.test(o.campaign_name)) return;
    if (kindFn && !kindFn(o.campaign_name)) return;
    for (var k in eq) if (eq[k] !== '' && eq[k] != null && String(o[k]) !== String(eq[k])) return;
    if (pickFn && !pickFn(o)) return;
    var rate = perUsd(o.date, o.currency);
    if (!rate) fxMissing[o.currency] = 1;
    o.spend_usd = rate ? o.spend / rate : 0;
    if (adPass(o)) agg.add(o); // eşleştirme indeksleri filtreden bağımsız kurulur (GA4 başka reklama yanlış bağlanmasın)
    var ck = r_ckey_(o.campaign_name);
    var kpm = byKeyP[ck] || (byKeyP[ck] = {});
    if (!kpm[o.platform]) kpm[o.platform] = { platform: o.platform, country: o.country, tip: o.tip, camp_group: o.camp_group, account_name: o.account_name, account_id: o.account_id,
      campaign_name: o.campaign_name, campaign_id: o.campaign_id, currency: o.currency };
    if (!byKey[ck]) {
      var dims = { platform: o.platform, country: o.country, tip: o.tip, kgroup: o.kgroup, camp_group: o.camp_group, account_name: o.account_name, account_id: o.account_id,
        campaign_name: o.campaign_name, campaign_id: o.campaign_id, currency: o.currency };
      byKey[ck] = dims;
      byId[String(o.campaign_id)] = dims;
    }
    if (matchAg) {
      var gk = ck + '|' + r_ckey_(o.adgroup_name);
      if (!byAg[gk]) {
        var gd = {}; for (var q in byKey[ck]) gd[q] = byKey[ck][q];
        gd.campaign_name = o.campaign_name; gd.campaign_id = o.campaign_id; gd.adgroup_name = o.adgroup_name; gd.adgroup_id = o.adgroup_id;
        byAg[gk] = gd;
      }
    }
    if (matchAd && o.ad_id !== '' && o.ad_id != null) {
      var aid = String(o.ad_id);
      if (!byAdId[aid]) {
        var dd = {}; for (var q2 in byKey[ck]) dd[q2] = byKey[ck][q2];
        dd.campaign_name = o.campaign_name; dd.campaign_id = o.campaign_id; dd.adgroup_name = o.adgroup_name; dd.adgroup_id = o.adgroup_id;
        dd.ad_name = o.ad_name; dd.ad_id = o.ad_id; dd.ad_type = o.ad_type;
        byAdId[aid] = dd;
        if (!byAdCamp[ck]) byAdCamp[ck] = dd; else if (byAdCamp[ck] !== dd) byAdCampDup[ck] = 1; // kampanyada tek reklam/asset group varsa
        var agk = ck + '|' + r_ckey_(o.adgroup_name);
        if (!byAdAg[agk]) byAdAg[agk] = dd; else if (byAdAg[agk] !== dd) byAdAgDup[agk] = 1; // set'te tek reklam varsa (PMax asset group) set adıyla eşleşir
        var ak = r_ckey_(o.ad_name);
        if (ak) {
          var k3 = ck + '|' + r_ckey_(o.adgroup_name) + '|' + ak, k2 = ck + '|' + ak;
          if (!byAd3[k3]) byAd3[k3] = dd;
          if (!byAd2[k2]) byAd2[k2] = dd; else if (byAd2[k2] !== dd) byAd2dup[k2] = 1; // aynı adlı reklam birden fazla sette
        }
      }
    }
  }

  var files = 0;
  if (plat.indexOf('Google Ads') >= 0) {
    var gReader = function (r, ix) {
      var name = String(r[ix.campaign_name]);
      var ch = String(r[ix.channel_type] || '');
      var conv = +r[ix.conversions] || 0;
      accept({
        date: r[0], platform: 'Google Ads', account_id: r[1], currency: r[ix.currency],
        campaign_id: String(r[ix.campaign_id]), campaign_name: name,
        adgroup_id: useAd ? r[ix.adgroup_id] : '', adgroup_name: useAd ? r[ix.adgroup_name] : '',
        ad_id: useAd ? r[ix.ad_id] : '', ad_name: useAd ? r[ix.ad_name] : '', ad_type: useAd ? r[ix.ad_type] : '',
        spend: +r[ix.cost] || 0, impressions: +r[ix.impressions] || 0, clicks: +r[ix.clicks] || 0,
        // Google'da install metriği yok: App (MULTI_CHANNEL) install kampanyalarında dönüşüm = install
        installs: ch === 'MULTI_CHANNEL' && !/engagement/i.test(name) ? conv : 0
      });
    };
    files += q_readShards_(ss, useAd ? 'gads_ad' : 'gads_campaign', p.from, p.to, gReader);
    files += q_readShards_(ss, useAd ? 'gads_ad_2' : 'gads_campaign_2', p.from, p.to, gReader);
  }
  if (plat.indexOf('Meta') >= 0) {
    files += q_readShards_(ss, useAd ? 'meta_ad' : 'meta_campaign', p.from, p.to, function (r, ix) { if (cpas_is_(r[1])) return;
      accept({
        date: r[0], platform: 'Meta', account_id: r[1], currency: r[ix.currency],
        campaign_id: String(r[ix.campaign_id]), campaign_name: String(r[ix.campaign_name]),
        adgroup_id: useAd ? r[ix.adset_id] : '', adgroup_name: useAd ? r[ix.adset_name] : '',
        ad_id: useAd ? r[ix.ad_id] : '', ad_name: useAd ? r[ix.ad_name] : '', ad_type: '',
        spend: +r[ix.spend] || 0, impressions: +r[ix.impressions] || 0,
        clicks: +r[ix.link_clicks] || 0, // Meta: link clicks
        installs: +r[ix.installs] || 0
      });
    });
  }
  // diğer platformlar: sadece kampanya seviyesine kadar veri var (ad group / ad yok)
  if (!useAd && plat.some(function (x) { return EXT_PLATFORMS.indexOf(x) >= 0; })) {
    files += ext_readAll_(ss, p.from, p.to, function (r, ix) {
      var pf = String(r[ix.platform]);
      if (plat.indexOf(pf) < 0) return;
      accept({ date: r[0], platform: pf, account_id: r[1], currency: r[ix.currency],
        campaign_id: String(r[ix.campaign_id]), campaign_name: String(r[ix.campaign_name]),
        adgroup_id: '', adgroup_name: '', ad_id: '', ad_name: '', ad_type: '',
        spend: +r[ix.spend] || 0, impressions: +r[ix.impressions] || 0, clicks: +r[ix.clicks] || 0, installs: +r[ix.installs] || 0 });
    });
  }

  var unmatched = {};
  function miss(src, name, country, sessions, purchases) {
    if (kindFn && !kindFn(name)) return; // seçili kampanya grubuna uymayanlar listelenmez
    if (cset && country && !cset[country]) return;
    var k = src + '|' + name;
    var u = unmatched[k] = unmatched[k] || { src: src, name: name, sessions: 0, purchases: 0 };
    u.sessions += sessions; u.purchases += purchases;
  }

  /** Ad group seviyesinde kaynak satırını rapor satırına bağlar: önce kampanya + ad group, yoksa kampanyanın "(eşleşmeyen ad group)" satırı */
  function agDims(campDims, campName, agName, strict) {
    var g = agName ? (byAg[r_ckey_(campDims.campaign_name) + '|' + r_ckey_(agName)] || byAg[r_ckey_(campName) + '|' + r_ckey_(agName)]) : null;
    if (g || strict) return g || null;
    var key = campDims.campaign_id + '|' + campDims.account_id;
    if (!agNoMatch[key]) {
      var d = {}; for (var q in campDims) d[q] = campDims[q];
      d.adgroup_name = '(eşleşmeyen ad group)'; d.adgroup_id = '';
      agNoMatch[key] = d;
    }
    return agNoMatch[key];
  }
  /** Ad seviyesinde GA4 satırını reklama bağlar: Google Ads reklam ID'si → utm_content reklam ID'si → set + reklam adı → reklam adı (tekse);
   *  bulunamazsa kampanyanın "(eşleşmeyen ad)" satırı */
  function adDims(campDims, campName, r, ix) {
    var col = function (h) { return ix[h] != null ? String(r[ix[h]] || '') : ''; };
    var gadId = col('gads_ad_id'), cont = col('utm_content'), term = col('utm_term'), gagn = col('gads_adgroup');
    var d = null;
    if (/^\d{5,}$/.test(gadId)) d = byAdId[gadId];
    if (!d && /^\d{5,}$/.test(cont)) d = byAdId[cont];
    var ak = r_ckey_(cont);
    if (!d && ak) {
      var cks = [r_ckey_(campDims.campaign_name), r_ckey_(campName)];
      [term, gagn].forEach(function (g) { if (!d && g) cks.forEach(function (c) { if (!d) d = byAd3[c + '|' + r_ckey_(g) + '|' + ak]; }); });
      cks.forEach(function (c) { if (!d && byAd2[c + '|' + ak] && !byAd2dup[c + '|' + ak]) d = byAd2[c + '|' + ak]; });
    }
    if (!d) {
      var cks2 = [r_ckey_(campDims.campaign_name), r_ckey_(campName)];
      [gagn, term].forEach(function (g) { if (!d && g) cks2.forEach(function (c) { var k = c + '|' + r_ckey_(g); if (!d && byAdAg[k] && !byAdAgDup[k]) d = byAdAg[k]; }); });
      cks2.forEach(function (c) { if (!d && byAdCamp[c] && !byAdCampDup[c]) d = byAdCamp[c]; });
    }
    if (d) return d;
    var key = campDims.campaign_id + '|' + campDims.account_id;
    if (!adNoMatch[key]) {
      var x = {}; for (var q in campDims) x[q] = campDims[q];
      x.adgroup_name = ''; x.adgroup_id = ''; x.ad_name = '(eşleşmeyen ad)'; x.ad_id = ''; x.ad_type = '';
      adNoMatch[key] = x;
    }
    return adNoMatch[key];
  }
  var agStart = String(s.AG_START_DATE || '2026-01-01');
  var gaProps = {};
  if (matchAg || matchAd) sh_accounts_(ss, 'GA4').forEach(function (a) { gaProps[String(a.id)] = a; });

  if (withWeb && (matchAg || matchAd)) {
    // GA4 (web) — ga4_ag: kampanya + ad group (köprü script'i yazar)
    q_readShards_(ss, 'ga4_ag', p.from, p.to, function (r, ix) {
      var name = String(r[ix.campaign] || '');
      var code = String(r[ix.country] || '').toUpperCase();
      var cands = ['gads_adgroup', 'utm_term', 'utm_content'].map(function (h) { return ix[h] != null ? String(r[ix[h]] || '') : ''; }).filter(String);
      var sess = +r[ix.sessions] || 0, pur = +r[ix.ecommercePurchases] || 0;
      var gid = r_cid_(name), mid = ix.campaign_id != null ? String(r[ix.campaign_id] || '') : '';
      var cd = (mid && byId[mid]) || (gid && byId[gid]) || r_ckLookup_(byKey, name);
      if (!cd) { miss('GA4', name, code, sess, pur); return; }
      var dims = null;
      if (matchAd) dims = adDims(cd, name, r, ix);
      else {
        for (var ci = 0; ci < cands.length && !dims; ci++) dims = agDims(cd, name, cands[ci], true);
        if (!dims) dims = agDims(cd, name, '');
      }
      if (!adPass(dims)) return;
      var pa = gaProps[String(r[1])];
      if (pa && !pa.active) return;
      var rate = perUsd(r[0], (pa && pa.currency) || 'USD');
      var o = { date: r[0], ga_sessions: sess, ga_purchases: pur, ga_revenue_usd: rate ? (+r[ix.purchaseRevenue] || 0) / rate : 0 };
      for (var k in dims) o[k] = dims[k];
      agg.add(o);
    });
    // Adjust (app) — adjust_ag: campaign_network + adgroup_network
    var pmA = String(s.ADJUST_PURCHASE_METRIC || 'revenue_events').trim();
    var rmA = String(s.ADJUST_REVENUE_METRIC || 'revenue').trim();
    var acurA = String(s.ADJUST_CURRENCY || 'USD').trim().toUpperCase();
    q_readShards_(ss, 'adjust_ag', p.from, p.to, function (r, ix) {
      var name = String(r[ix.campaign] || ''), agn = String(r[ix.adgroup] || '');
      var sess = +r[ix.sessions] || 0, pur = ix[pmA] != null ? +r[ix[pmA]] || 0 : 0;
      var id = r_cid_(name);
      var cd = (id && byId[id]) || r_ckLookup_(byKey, name);
      if (!cd) { miss('Adjust', name, '', sess, pur); return; }
      var dims = matchAd ? adDims(cd, name, [], {}) : agDims(cd, name, agn.replace(/\s*\(\d+\)\s*$/, ''));
      if (!adPass(dims)) return;
      var rate = perUsd(r[0], acurA);
      var o = { date: r[0], adj_sessions: sess, adj_purchases: pur, adj_revenue_usd: rate ? (ix[rmA] != null ? +r[ix[rmA]] || 0 : 0) / rate : 0,
        adj_installs: +r[ix.installs] || 0,
        adj_c_purchases: ix.cohort_purchases != null ? +r[ix.cohort_purchases] || 0 : 0,
        adj_c_revenue_usd: ix.cohort_revenue != null && rate ? (+r[ix.cohort_revenue] || 0) / rate : 0 };
      for (var k in dims) o[k] = dims[k];
      agg.add(o);
    });
  }

  if (withWeb && !matchAg && !matchAd) {
    // GA4 (web) — sessionCampaignName ile eşleşir
    ga4_rows_(ss, p.from, p.to, function (r, ix, pa, gcode) {
      var name = ix.sessionCampaignName != null ? String(r[ix.sessionCampaignName]) : '';
      var sess = ix.sessions != null ? +r[ix.sessions] || 0 : 0;
      var pur = ix.ecommercePurchases != null ? +r[ix.ecommercePurchases] || 0 : 0;
      var gid = r_cid_(name);
      var dims = (gid && byId[gid]) || r_ckPick_(byKeyP, name, ix.sessionSourceMedium != null ? r[ix.sessionSourceMedium] : '', r_ckLookup_(byKey, name));
      if (!dims) { miss('GA4', name, gcode, sess, pur); return; }
      var cur = pa && pa.currency ? pa.currency : 'USD';
      var rate = perUsd(r[0], cur);
      var rev = ix.purchaseRevenue != null ? +r[ix.purchaseRevenue] || 0 : 0;
      var o = { date: r[0], ga_sessions: sess, ga_purchases: pur, ga_revenue_usd: rate ? rev / rate : 0 };
      for (var k in dims) o[k] = dims[k];
      agg.add(o);
    });
    // Adjust (app) — campaign_network: "Kampanya Adı (ID)" → önce ID, sonra ad ile eşleşir
    var pm = String(s.ADJUST_PURCHASE_METRIC || 'revenue_events').trim();
    var rm = String(s.ADJUST_REVENUE_METRIC || 'revenue').trim();
    var acur = String(s.ADJUST_CURRENCY || 'USD').trim().toUpperCase();
    q_readShards_(ss, 'adjust', p.from, p.to, function (r, ix) {
      var name = String(r[ix.campaign] || '');
      var sess = ix.sessions != null ? +r[ix.sessions] || 0 : 0;
      var pur = ix[pm] != null ? +r[ix[pm]] || 0 : 0;
      var id = r_cid_(name);
      var dims = (id && byId[id]) || r_ckLookup_(byKey, name);
      if (!dims) { miss('Adjust', name, String(r[ix.country] || ''), sess, pur); return; }
      var rate = perUsd(r[0], acur);
      var rev = ix[rm] != null ? +r[ix[rm]] || 0 : 0;
      var o = { date: r[0], adj_sessions: sess, adj_purchases: pur, adj_revenue_usd: rate ? rev / rate : 0,
        adj_installs: ix.installs != null ? +r[ix.installs] || 0 : 0,
        adj_c_purchases: ix.cohort_purchases != null ? +r[ix.cohort_purchases] || 0 : 0,
        adj_c_revenue_usd: ix.cohort_revenue != null && rate ? (+r[ix.cohort_revenue] || 0) / rate : 0 };
      for (var k in dims) o[k] = dims[k];
      agg.add(o);
    });
  }

  var out = r_build_(agg, groupFields, p.grain, metrics);
  out.warnings = [];
  var fm = Object.keys(fxMissing);
  if (fm.length) out.warnings.push('Kur bulunamadı (USD = 0 sayıldı): ' + fm.join(', ') + ' — Durum > "Kurları güncelle".');
  if (out.truncated) out.warnings.push(out.truncated + ' satırdan ilk 60.000 gösteriliyor. Filtre ekleyin.');
  if (!files) out.warnings.push('Seçilen aralıkta veri dosyası yok (senkron henüz tamamlanmamış olabilir).');
  if (!withWeb) out.warnings.push('GA4 / Adjust metrikleri ad seviyesinde gösterilmez (ad group seviyesine kadar eşleşir).');
  if ((matchAg || matchAd) && p.from < agStart) out.warnings.push((isAd ? 'Ad' : 'Ad group') + ' seviyesinde GA4 verisi ' + agStart + ' tarihinden itibaren var.');
  if (matchAd && !adF && Object.keys(adNoMatch).length) out.warnings.push('Reklama bağlanamayan GA4 verisi kampanyanın "(eşleşmeyen ad)" satırında (Meta: utm_content = reklam adı ya da {{ad.id}}; Google Ads: otomatik etiketleme; PMax ve TikTok reklam kırılımı vermez).');
  if (isAd) { try { out.creatives = r_adCreatives_(ss, out, p); } catch (e) { out.warnings.push('Kreatif görselleri okunamadı: ' + (e.message || e)); } }
  if (matchAg && !adF && Object.keys(agNoMatch).length) out.warnings.push('Ad group adı eşleşmeyen GA4 / Adjust verisi kampanyanın "(eşleşmeyen ad group)" satırında gösteriliyor.');
  if (adF) out.warnings.push('Ad set / ad filtresi açık: GA4 satışları reklama bağlanabildiği kadarıyla sayılır, bağlanamayan GA4 verisi dahil edilmez (' + agStart + ' öncesinde GA4 reklam kırılımı yok).');
  out.unmatched = Object.keys(unmatched).map(function (k) { return unmatched[k]; })
    .sort(function (a, b) { return b.sessions - a.sessions; }).slice(0, 30);
  out.ms = Date.now() - t0;
  return out;
}

/** Kolonlar: {k, l, t, g, orig, d} + gizli _cur; toplamlar metrik sırasıyla. */
function r_build_(agg, groupFields, grain, metrics) {
  var cols = [];
  if (grain && grain !== 'none') cols.push({ k: 'period', l: grain === 'week' ? 'Hafta (Pzt)' : 'Dönem', t: 'text' });
  groupFields.forEach(function (fld) { cols.push({ k: fld, l: FIELD_LABELS[fld] || fld, t: 'text' }); });
  metrics.forEach(function (m) { cols.push({ k: m.k, l: m.l, t: m.u, g: m.g, orig: !!m.orig, d: !!m.d, raw: !!m.raw }); });
  var withCur = metrics.some(function (m) { return m.orig; });
  if (withCur) cols.push({ k: '_cur', l: 'currency', t: 'hidden' });

  function metricRow(sv) {
    var o = {};
    R_SUMS.forEach(function (k, i) { o[k] = sv[i]; });
    return metrics.map(function (m) { var v = m.d ? m.d(o) : o[m.k]; return v == null || !isFinite(v) ? null : v; });
  }
  var groups = agg.groups();
  var si = R_SUMS.indexOf('spend_usd');
  groups.sort(function (a, b) {
    if (a.period !== b.period) return a.period < b.period ? -1 : 1;
    return b.s[si] - a.s[si];
  });
  var MAX = 60000;
  var rows = groups.slice(0, MAX).map(function (gr) {
    var r = grain && grain !== 'none' ? [gr.period] : [];
    r = r.concat(gr.gv, metricRow(gr.s));
    if (withCur) r.push(gr.cur);
    return r;
  });
  var totals = metricRow(agg.total());
  if (withCur) {
    var tc = agg.currencies();
    metrics.forEach(function (m, i) { if (m.orig && tc.length !== 1) totals[i] = null; });
    totals.push(tc.length === 1 ? tc[0] : '');
  }
  return { columns: cols, rows: rows, totals: totals, truncated: groups.length > MAX ? groups.length : 0, scanned: agg.count() };
}

/** Seçili satır filtresi: filters.pick = { fields: ['country','platform'], keys: ['KZ|Meta', ...] } → o => bool */
function r_pickFn_(f) {
  var pk = f && f.pick;
  if (!pk || !pk.fields || !pk.fields.length || !pk.keys) return null;
  var set = {};
  pk.keys.forEach(function (k) { set[String(k)] = 1; });
  return function (o) { return !!set[pk.fields.map(function (fl) { return String(o[fl] == null ? '' : o[fl]); }).join('|')]; };
}

/**
 * Ad seviyesindeki satırlar için kreatif görselleri: { "platform|ad_id": {p,id,n,th,im,vi,pv,pl,ti,bo,ty,note} }
 *  Meta: Kreatifler sayfası (günlük senkron). Google Ads: reklamın ad group'undaki (PMax'ta asset group) en çok gösterim alan görsel / video varlığı.
 */
function r_adCreatives_(ss, out, p) {
  var ix = {}; out.columns.forEach(function (c, i) { ix[c.k] = i; });
  if (ix.platform == null || ix.ad_id == null) return {};
  var want = {}, wantG = {};
  out.rows.slice(0, 3000).forEach(function (r) {
    var pl = r[ix.platform], id = String(r[ix.ad_id] || '');
    if (!id) return;
    want[pl + '|' + id] = r;
    if (pl === 'Google Ads') { wantG[id] = 1; if (ix.adgroup_id != null && r[ix.adgroup_id]) wantG[String(r[ix.adgroup_id])] = 1; }
  });
  var res = {}, meta = cr_meta_(ss);
  Object.keys(want).forEach(function (k) {
    var m = meta[k]; if (!m || k.indexOf('Meta|') !== 0) return;
    if (!m.th && !m.im && !m.vi) return;
    res[k] = { p: 'Meta', id: k.slice(5), th: m.th || m.im, im: m.im, vi: m.vi, pv: m.pv, pl: m.pl, ti: m.ti, bo: m.bo, ty: m.ty };
  });
  if (Object.keys(wantG).length) {
    var best = {};
    var aR = function (r, ix2) {
      var cont = String(r[ix2.container_id] || ''); if (!wantG[cont]) return;
      var ty = String(r[ix2.asset_type] || ''), ft = String(r[ix2.field_type] || '');
      if ((ty !== 'IMAGE' && ty !== 'YOUTUBE_VIDEO') || /LOGO/i.test(ft)) return;
      var yt = String(r[ix2.youtube_id] || ''), img = String(r[ix2.image_url] || '');
      if (!yt && !img) return;
      var aid = String(r[ix2.asset_id] || ''), b = best[cont] = best[cont] || {};
      var x = b[aid] = b[aid] || { i: 0, yt: yt, img: img, n: String(r[ix2.asset_name] || ''), ft: ft };
      x.i += +r[ix2.impressions] || 0;
    };
    q_readShards_(ss, 'gads_asset', p.from, p.to, aR);
    q_readShards_(ss, 'gads_asset_2', p.from, p.to, aR);
    var pick = function (cont) {
      var b = best[cont]; if (!b) return null;
      var top = null; Object.keys(b).forEach(function (a) { if (!top || b[a].i > top.i) top = b[a]; });
      return top;
    };
    Object.keys(want).forEach(function (k) {
      if (k.indexOf('Google Ads|') !== 0) return;
      var r = want[k], id = k.slice(11), t = pick(id) || (ix.adgroup_id != null ? pick(String(r[ix.adgroup_id] || '')) : null);
      if (!t) return;
      res[k] = { p: 'Google Ads', id: id, th: t.yt ? 'https://i.ytimg.com/vi/' + t.yt + '/hqdefault.jpg' : t.img, im: t.img, vi: t.yt,
        pv: t.yt ? 'https://youtu.be/' + t.yt : t.img, ti: t.n, ty: t.ft, note: pick(id) ? '' : 'Ad group\'un en çok gösterim alan görseli' };
    });
  }
  return res;
}
