# Rapor: ne gösterir, nasıl çalışır

Kullanıcıya raporu anlatırken ya da "şu metrik nereden geliyor" sorusuna cevap verirken buradan yararlan.

## Mimari

```
Google Ads MCC Script ───────┐
Meta Marketing API ──────────┤
Adjust Report API ───────────┤   Apps Script (10 dk'da bir)    ┌─ Config (hesaplar, ayarlar, kuyruk, kurlar, log,
GA4 Data API (köprüyle de) ──┼──────────────────────────────▶  │   Eşleştirme, Views, Hedefler, Kreatifler, Manuel Veri)
TikTok / Yandex / RTB House ─┤                                  ├─ data/     günlük kampanya / ad / varlık dosyaları (Sheets)
Criteo / Yango API ──────────┤                                  └─ exports/  "Sheets'e aktar" ile oluşan tablolar
Microsoft Ads Script (POST) ─┤                                         │
Config > Manuel Veri ────────┘                                         ▼
  Web uygulaması: Haftalık Yönetici Özeti · Rapor · Web · App · Kreatif · CPAS · Hedefler · Kampanya Grupları · Durum (admin)
```

- Hepsi raporu kuran ajans hesabının Drive'ında durur. Ücretli bağlayıcı (Supermetrics vb.) yok.
- Veri **günlük** tutulur, START_DATE'ten itibaren. Kampanya seviyesi yıllık, ad / varlık seviyesi aylık dosyalarda (Sheets 10M hücre sınırı için).
- İlk çekim (backfill) en yeni aydan geriye doğru ilerler; son aylar ilk 1-2 saatte hazır olur, geçmişin tamamı birkaç saat sürer.
- Her gece REFRESH_HOUR'dan sonra son günler yeniden çekilir (attribution gecikmesi için): Meta/Adjust 7 gün, GA4 3 gün, Google Ads 14 gün, diğer platformlar 7 gün.
- Veri bugünü içermez; en fazla dün.
- Tüm harcama ve gelir günlük kurla **raporun para birimine** çevrilir (Brand.js > REPORT_CURRENCY, ör. TRY). Kolon başlıklarında para simgesi yok, değerlerde var.
- Kampanya seviyesi sorgular önceden eşleştirilmiş tek bir "küp" dosyasından gelir (hızlı). Ad group / ad seviyesi canlı hesaplanır.

## Sekmeler

### Haftalık Yönetici Özeti (açılış sekmesi)
- Geçen haftanın (Pzt–Paz) yönetici özeti, ekranda ve 16:9 PDF olarak. Her pazartesi `SUMMARY_HOUR`'da (varsayılan 07:30) `SUMMARY_EMAILS`'e mail atılır; `SUMMARY_ENABLED` varsayılan kapalı. Alıcı, saat ve "şimdi gönder" sekmenin altındaki admin kartında (gönder düğmesi iki tıklamalı onaylı).
- Sayfalar: 10 KPI kartı (harcama, ciro, sipariş, ROAS, CPS, CR, oturum, yeni müşteri, yeni müşteri maliyeti…) · mecra tablosu (CPS ve CR önceki haftayla, yeni müşteri ve maliyeti) + huni + öne çıkanlar · trend çizgileri (harcama, ciro, sipariş, oturum; bu hafta düz, önceki hafta kesikli) · son 14 günün günlük tablosu · ay başından düne kadar (MTD) önceki ayın aynı gün sayısıyla + hedef çubukları.
- Harcama değişimi siyah gösterilir (artış/azalış iyi ya da kötü sayılmaz). Ölçüm uyarısı, hedef temposu ya da ay sonu tahmini yazılmaz; özet yöneticiye gider.
- Başlıkta marka × SEM logoları (SummaryLogos.js, base64 PNG; `tools/logo-b64.sh`). PDF dönüştürücüsü CSS arka planlarını düşürdüğü için çubuklar PNG, grafikler satır içi SVG.

### Kampanya Grupları
- "Adında x geçen kampanyalar y grubunda" kuralları: Sıra · Grup · İçerir · Hariç · Mecra (Türkçe karakter ve büyük/küçük harf duyarsız). Config > "Kampanya Grupları" sayfasında durur, sekmede canlı önizlemeyle düzenlenir.
- Aynı grup adı farklı mecralara ayrı kurallarla verildiyse grup adına mecra eklenir ("Reach · Meta", "Reach · TikTok"); mecra boş ya da tek mecralı gruplar olduğu gibi kalır. Sekmedeki önizlemede birden fazla mecrası olan grupların altında mecra bazında harcama / satış / ROAS satırları görünür.
- En az bir grup varsa Rapor'da "Kampanya grubu" seviyesi (Mecra'dan sonra, grup × mecra kırılımıyla) ve kolonu çıkar; filtre ve drill'de kullanılır. Hiçbir kurala uymayanlar "Diğer". Brand.js > CAMPAIGN_GROUP'taki tek kelimelik ikili ayrımdan (E-com / Kurumsal) bağımsızdır; ikisi birlikte de kullanılabilir.

### Rapor (reklam performansı)
- **Seviye:** Toplam › Ülke › Platform › Hesap › Kampanya › Ad group › Ad. İsimlere tıklayınca bir alt seviyeye inilir; üstteki etiketlerden geri çıkılır. Zaman: dönemsiz / günlük / haftalık / aylık.
- Tek ülkede yayındaysa (`SHOW_COUNTRY: false`) ülke seviyesi, filtresi ve kolonu yok.
- **Kartlar:** tablonun üstündeki KPI kartları eklenir, çıkarılır, sürükle-bırakla sıralanır. Kart ekranından formülle **yeni metrik** oluşturulabilir (ör. `spend / tot_purchases`).
- **Kolonlar ve özel metrikler:** "Görünüm" ekranından kolon seç/sırala, formülle özel kolon ekle. Marjin = harcama / gelir.
- **Kayıtlı raporlar:** filtreler, tarih (son N gün olarak da), seviye, kolonlar, kartlar ve karşılaştırma ayarı ad verilerek kaydedilir. Görünürlük: **Özel** (sadece ben + paylaştığım e-postalar) ya da **Herkese açık**. Her rapor `?r=ID` linkiyle açılır.
- **Karşılaştırma:** tarih seçicinin yanındaki "Karşılaştır". Önceki dönem (varsayılan), geçen yıl aynı dönem ya da özel aralık. Değişim yüzdesi kartlarda ve tablodaki her hücrede görünür; maliyet metriklerinde düşüş yeşildir. Tüm sekmelerde geçerli.
- **Hedef kartları:** Hedefler sekmesinde girilen hedefler (satış tutarı, satış adedi, session, harcama) seçili tarih aralığına göre gün oranlı hesaplanıp ilerleme kartı olarak görünür. "Bu ay" seçiliyken beklenen tempo çizgisi ve ay sonu tahmini de var.
- **Kampanya grubu seviyesi:** CAMPAIGN_GROUP tanımlıysa rapor "Kampanya grubu" seviyesiyle açılır (ör. E-com / Kurumsal yan yana). Bir gruba tıklayınca o gruba filtrelenmiş olarak ülke seviyesine iner; üstteki etiketten çıkılır. Varsayılan filtre yoktur.
- **Filtreler:** ülke, mecra, hesap, kampanya grubu (CAMPAIGN_GROUP varsa), kampanya adı, **ad set / ad group adı** ve **ad adı** içerir / içermez (YA DA / VE), metrik filtresi (ör. ROAS > 3), seçili satırlarla sınırla.
- Ad set / ad filtresi her seviyede geçerli (ör. Mecra seviyesinde sadece filtrelenen ad set'lerin toplamı). GA4 bu durumda ad (ya da ad group) seviyesinde eşleştirilip filtrelenir; reklama bağlanamayan GA4 verisi dahil edilmez, uyarı satırı çıkar. Yeni müşteri bu filtrede 0 olur (sadece kampanya seviyesinde var). Ad kırılımı olmayan ek platformlar (TikTok, Yandex, RTB House vb.) bu filtrede görünmez, 186 gün sınırı geçerli.
- **Trend:** birden çok metrik, isteğe bağlı kırılım, metrik başına grafik ya da tek grafik (endeks).
- CSV ve "Google Sheets'e aktar" görünen kolonları ve (varsa) seçili satırları içerir.
- Ad / ad group seviyesinde tarih aralığı en fazla 186 gün (Settings > AD_LEVEL_MAX_DAYS).

### Web (GA4)
- Sitenin tamamı (sadece reklam kaynaklı değil): oturum, kullanıcı, etkileşim oranı, satın alma, gelir, CVR, sepet → satın alma, AOV, oturum başı gelir; reklam harcamasıyla blended ROAS ve marjin.
- Kırılım: kanal, kaynak / araç, cihaz, yeni / geri gelen. Huni: oturum → sepete ekleme → checkout → satın alma. Grafikte metrikler seçilebilir.

### App (Adjust)
- Gelir, satın alma, AOV, CVR, sepet → satın alma, oturum, DAU, ARPDAU, install, organik pay, retention D1/D7/D30.
- **Network tablosunda drill-down:** partner › kampanya › ad group › kreatif (Adjust'taki gibi). OS kırılımında verisi olmayan OS'ler gizlenir.
- Sepete ekleme ve checkout event'leri Adjust event listesinden otomatik bulunur (Settings > ADJUST_APP_EVENTS).
- Adjust'a maliyet aktarılmıyorsa CPI / ROAS, Meta (app objective) ve Google Ads App kampanyalarının **panel harcamasından** hesaplanır.

### Kreatif
- Satış, ciro ve ROAS **GA4'ten** (ad seviyesi eşleştirme; panel dönüşümü değil). Google asset kartları ve metinler GA4'e bağlanamadığı için satışsız görünür; kreatif toplamı bu yüzden kampanya toplamından düşük olabilir.
- Verisi akan tüm mecraların kreatifleri, seçili tarih aralığındaki performansla: Meta (görsel / video / carousel), Google Ads (PMax asset group görsel ve videoları ayrı ayrı, Search görsel uzantıları, Demand Gen / YouTube), RTB House, Yandex.
- Aynı içerik (farklı boyutlar dahil) **birleşik** gösterilir; detayda boyut bazında performans. "Ayrı ayrı" seçeneği de var.
- **Eklenen / Otomatik** etiketi ve filtresi (Google'ın otomatik ürettiği varlıklar ayrılır). Logolar ve görseli olmayan katalog reklamları gizlenir.
- Tıklayınca açılır pencerede tam boy görsel, YouTube videosu ya da HTML banner.
- **Metinler** görünümü: Google başlık, açıklama, sabitlenen öğeler, sitelink, promosyon, açıklama metni, snippet; Meta primary text, headline, description.

### CPAS (isteğe bağlı)
- Brand.js > CPAS_ACCOUNTS doluysa açılır (ör. Trendyol Collaborative Ads). Bu hesaplar ana rapora girmez; sadece Meta panel verisiyle (catalog_segment satışları) özel bir sekme: kartlar, grafik, huni, haftanın günü, en iyi kampanya / reklam / kreatifler, tablo.

### Hedefler
- Aylık hedef girişi: ay + kapsam (Toplam ya da tek mecra) + satış tutarı / satış adedi / session / harcama. Önceki aydan kopyalama, düzenleme, silme. Config > Hedefler sayfasında durur.
- Satış ve session gerçekleşmesi **reklam kaynaklıdır** (kampanyalarla eşleşen GA4 + Adjust).

### Durum (sadece admin)
- Token girişi (Meta, Adjust, TikTok, Yandex, RTB House, Criteo, Yango), kuyruk, loglar, veri dosyaları, Config linki, misafir linki, backfill / önbellek düğmeleri, geri bildirimler.
- **Mecra raporu yükle:** API'si olmayan mecranın Excel / CSV'si; kolonlar otomatik eşleştirilir, kullanıcı onaylar (ayrıntı: kurulum rehberi > 9). Adminler + `UPLOAD_EMAILS`.
- **Sekme görünürlüğü:** her sekme için herkes / sadece ajans / sadece admin / kapalı (Settings > `TAB_VISIBILITY`).

Sağ üstteki "Raporda değişmesini istediğim bir şey var" düğmesi Config > Feedback'e yazar.

## Metrikler

| Grup | Kolonlar |
|---|---|
| PLATFORM | Spend, ROAS, Marjin, CPI, CPS, Clicks, Impressions, CPC, CTR, Installs (platform), Cost / Install |
| GA4 WEB | GA4 Sessions, GA4 Purchase, GA4 Purchase Revenue |
| ADJUST | Adjust Sessions, Purchase, Revenue, Installs (+ 0W cohort) |
| TOTAL | Total Sessions, Total Purchase, Total Revenue, Total Installs |
| SEARCH IS | Search Impr. Share, Search Lost IS (Budget), Search Lost IS (Rank), Search Top IS, Search Abs. Top IS (sadece Google Search kampanyaları) |
| YENİ MÜŞTERİ | New Customer, Cost / New Customer |

- ROAS = Total Revenue / Spend · Marjin = Spend / Total Revenue · CPI = Spend / Total Installs · CPS = Spend / Total Sessions
- Cohort ROAS = (GA4 gelir + Adjust 0W cohort gelir) / Spend
- Clicks: Google'da clicks, Meta'da link clicks.
- Search IS kolonları varsayılan kolonlardadır; sadece verisi olan (Google Search) kampanyalarda dolu görünür, sonuçta hiç verisi yoksa kolon kendiliğinden gizlenir. Google arama ağı (ortak ağlar hariç) payıdır; Search dışı kampanyalarda boş kalır. Hesap / mecra / dönem toplamları uygun gösterim ağırlıklı hesaplanır (uygun gösterim = gösterim / gösterim payı), bu yüzden Google Ads arayüzündeki toplamla küçük farklar olabilir. Kampanya seviyesine kadar var; ad group / ad seviyesinde yok. Google Ads script'i güncellenince geçmiş ay ay yeniden çekilir (State > GADS_SIS_CURSOR).
- New Customer: GA4 key event'i (`SUMMARY_NEWCUST_EVENT`, varsayılan "New Customer") olay sayısı; `ga4_nc` veri setinden kampanya → kaynak/araç (Organik) → kalan "Diğer" sırasıyla eşleşir. Cost / New Customer = Spend / New Customer.
- Gelir ve satış **GA4 / Adjust'tan** gelir, platformların kendi bildirdiği dönüşüm değerinden değil. (Criteo gibi bir mecrada panelde gelir var ama raporda yoksa sebep eşleşmedir; aşağıya bak.)

## GA4 / Adjust eşleştirme

Sırayla denenir:
1. **Kampanya ID / adı:** GA4 `sessionCampaignName` ↔ kampanya adı; Adjust campaign_network içindeki "(ID)" ↔ kampanya ID'si, yoksa ad. Büyük/küçük harf, URL kodlaması, boşluk ve sondaki yıl eki yok sayılır.
2. **Eşleştirme kuralları:** Config > Eşleştirme sayfası. Sütunlar: Kaynak (GA4 / Adjust / boş) · kampanya adı kalıbı (regex olabilir) · mecra · hedef kampanya (boş = mecradaki ilk kampanya). Ör. `GA4 | ^rtbhouse | RTB House |`.
3. **Kaynak / araç (sadece GA4):** kampanya adı tutmazsa ücretli görünen trafik (cpc, display, paid…; criteo, rtbhouse, yango kaynakları) kaynağa göre mecraya yazılır: google → Google Ads, facebook/instagram → Meta, bing → Microsoft Ads, yandex, criteo, rtbhouse, yango, tiktok. Bu trafik o mecranın **"(Eşleşmeyen kampanyalar)"** satırında görünür; mecra toplamına girer. Özel kural: Eşleştirme sayfasında Kaynak = `GA4 kaynak`, kalıp = kaynak / araç regex'i.

- Ad group seviyesi: GA4'te `sessionGoogleAdsAdGroupName`, `utm_term` (Meta ad set), `utm_content` (Meta ad); Adjust'ta adgroup. AG_START_DATE'ten sonrası ve GA4_GLOBAL_PROPERTY doluysa. Bulunamayanlar kampanyanın "(eşleşmeyen ad group)" satırında.
- Eşleşmeyen kampanyalar Rapor sekmesinin altında listelenir. Oran Log'daki `cube` satırında görünür.
- Meta'da reklam URL'lerinde utm_campaign = {{campaign.name}}, utm_term = {{adset.name}}, utm_content = {{ad.name}}, utm_id = {{campaign.id}} olmalı. Diğer mecralarda utm_campaign = kampanya adı.

## Erişim

- İki link (ana ve misafir) aynı şekilde çalışır; hangisi paylaşılırsa paylaşılsın herkes girebilir.
- Ajans alan adındaki (AGENCY_DOMAIN) Google hesabıyla ana linki açan direkt girer.
- Diğer herkes giriş ekranını görür: **"SEM hesabımla gir"** (Google hesap seçici açılır, ajans hesabı seçilince ana link direkt açılır) ya da **e-posta + 6 haneli kod** (30 gün geçerli oturum).
- Kod sadece ajans adreslerine ve Config > Settings > GUEST_EMAILS'teki adreslere gider; liste 5 dk önbellekte. Ajans adresiyle kodla giren kişi ajans kullanıcısı sayılır (admin ise Durum'u da görür).
- Ana link Google hesabı ister (ANYONE); Google hesabı olmayan marka çalışanı misafir linki kullanır.
- Herkes Durum hariç tüm sekmeleri görür. Durum ve yönetim düğmeleri sadece ADMIN_EMAILS + raporu kuran hesap.
