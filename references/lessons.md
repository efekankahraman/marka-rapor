# Öğrenilenler (kurulumlardan)

Kodu değiştirmeden ya da bir sorunu teşhis etmeden önce oku. Her madde gerçek bir hatadan geliyor.

## Erişim ve misafir girişi

1. **İki deployment, tek davranış.** Anonim (ANYONE_ANONYMOUS) deployment'ta Google kimin girdiğini koda söylemez; DOMAIN deployment'ta ise ajans dışı biri koda hiç ulaşmadan Google'ın "erişim yok" sayfasına düşer. Önceden ajans çalışanları yanlışlıkla misafir linki alınca kod gelmediği için giremedi. Çözüm: `main` ANYONE (Google hesabı olan herkes; ajans hesabı `Session.getActiveUser()` ile tanınır), `guest` ANYONE_ANONYMOUS; ikisinde de aynı giriş ekranı: "SEM hesabımla gir" (accounts.google.com/AccountChooser → ana link) + e-posta kodu (ajans adresleri + GUEST_EMAILS). `tools/deploy.sh` ikisini birlikte günceller.
2. **"Maalesef şu anda dosyayı açamıyoruz" / "Sayfa bulunamadı".** Tarayıcıda birden fazla Google hesabı açıkken Google misafir linkini `/macros/u/N/` adresine yönlendiriyor ve sayfa açılmıyor. Çözüm: linki **gizli pencerede** açmak. Marka ekibine linki gönderirken bunu mutlaka yaz.
3. **Kişiye özel anahtarlı linkler işe yaramadı.** Workspace politikası + çoklu hesap yüzünden açılmıyordu. Ortak misafir linki + e-posta kodu kalıcı çözüm oldu.
4. **Kod maili gitmiyor.** Neredeyse her zaman adres GUEST_EMAILS listesinde değildir (log'da "listesinde değil, kod gönderilmedi" yazar). Liste 5 dk önbellekte; ekledikten sonra 5 dk bekle ya da bir senkron turunu bekle.
5. **Mail izni.** `script.send_mail` kapsamı manifestte baştan var; ilk açılıştaki izin ekranında onaylanır. Kapsam sonradan eklenirse editörde `mailYetkisi` fonksiyonu bir kez çalıştırılıp izin verilmeli.
6. Giriş ekranındaki e-posta örneği markanın alan adını göstermemeli (`ornek@sirket.com`).

## Veri ve Sheets

7. **Sheets tarihleri Date'e çeviriyor.** State'e yazılan "2026-10-14 19:38:05" ya da "2026-10" gibi değerler Date olarak geri okunuyordu; GA4 köprüsünün "bugün yenilendi mi" kontrolü hep "hayır" dönüyordu. `sh_setState_` metin formatıyla yazar, `sh_getState_` Date gelirse geri çevirir. Yeni State/Settings yazımında bu fonksiyonları kullan.
8. **10M hücre sınırı.** Adjust'ı yıllık dosyada tutmak (ülke × partner kırılımıyla ~800 bin satır) sınırı aştı, aylar kayboldu. Büyük kırılımlı veri aylık dosyaya yazılır (`STORE_DATASETS.shard = 'month'`).
9. **Önce yaz, sonra sil.** Sheets servis hatası araya girince "önce temizle sonra yaz" dosyayı boş bırakıyordu. `st_writeSheet_` yeni veriyi üzerine yazar, fazlalığı en sonda siler.
10. **Meta "reduce the amount of data".** Kuyruk işi tarih aralığını ikiye bölüp yeniden kuyruğa ekler; elle müdahale gerekmez.
11. **GA4 metrik kolon kayması.** Boyut sayısı değişince metrik indeksi sabit yazılmamalı (`mi = 2 + dv.length - 1`).

## Eşleştirme

12. Kampanya adı karşılaştırması `r_ckey_` ile yapılır (URL-decode, sondaki "(ID)" atılır, sadece harf+rakam). Sonunda yıl eki olan adlar ("…_2026") için `r_ckLookup_` yılı atıp tekrar dener.
13. Ad group seviyesi GA4 için aday boyutlar sırayla denenir: Google Ads ad group adı, utm_term, utm_content. Meta'da utm_term = ad set, utm_content = ad, utm_id = kampanya ID olmalı.
14. Ad group'u bulunamayan satırlar kampanyanın "(eşleşmeyen ad group)" satırında toplanır; toplamlar kaybolmaz.

## Adjust

15. **Yanlış markanın uygulamaları.** API token'ı birden fazla Adjust hesabını görüyorsa varsayılan hesaba gider. `ADJUST_ACCOUNT_ID` (X-Account-ID başlığı) doldurulmalı. Kod, Settings'teki app token'larıyla eşleşmeyen uygulamaları asla çekmez.
16. Satın alma = `revenue_events` (gelir event'leri). Markada farklı bir satın alma event'i varsa slug'ı (`<event_slug>_events`) Config > Settings > `ADJUST_PURCHASE_METRIC`'e yazılır.

## Kurulum / yayınlama

17. **clasp yerel VM'de ya da bulutta çalışmayabilir** (Google API'lerine çıkış kapalı). Kullanıcının kendi bilgisayarında (Mac: "Control your Mac" osascript ile `do shell script`) çalıştır.
18. `clasp push` "already up to date" deyince hata kodu döner; deploy.sh `|| true` ile devam eder. deploy.sh'ı her zaman `/bin/bash tools/deploy.sh` ile çalıştır (dosya kopyalanınca çalıştırma izni kaybolabiliyor).
19. **Dosya kopyası gecikmesi.** Cowork'te bilgisayara yazılan dosya bazen eski haliyle geliyor. Yayınlamadan önce md5 ile kontrol et; eşleşmezse tekrar yaz.
20. `clasp create-script` mevcut `appsscript.json`'u varsayılanla ezebilir. Oluşturduktan sonra manifesti assets'teki haliyle geri koy.
21. Dosya yükleme sırası alfabetiktir: `Brand.js`'teki `BRAND` nesnesine sadece adı B'den sonra gelen dosyalar dosya seviyesinde (fonksiyon dışında) erişebilir. Yeni bir dosyaya üst seviyede `BRAND` kullanacaksan adını buna göre seç.
22. Meta tokenı, Adjust API tokenı gibi gizli bilgiler Brand.js'e ya da Config'e yazılmaz; web uygulaması > Durum'dan girilir ve Script Properties'te durur.

## İkinci kurulum (tek pazarlı e-ticaret markası, web + app, 9 mecra)

23. **Gelir panelden değil GA4 / Adjust'tan gelir.** "Criteo'da gelir yok" gibi şikayetlerde önce Durum'daki teşhise bak: panelde gelir varsa sorun eşleşmedir. GA4 trafiği kampanya adıyla tutmuyorsa kaynak / araç eşleştirmesi (GA4_DIMENSIONS = `sessionCampaignName,sessionSourceMedium`) mecraya yazar. Bu ayar sonradan açıldıysa State > `GA4X_CURSOR_<property>`'yi bu aya çekip GA4'ü yeniden çektir.
24. **Kampanyasız ama ücretli trafik.** GA4 senkronu `(organic)`, `(direct)`, `(not set)` kampanyalarını atar; kaynak / araç boyutu varsa ücretli görünen araçlar (cpc, display, paid…) yine tutulur.
25. **Küpü yeniden kurdurmak.** Cube.js'te eşleştirme mantığı değişince Sync.js'teki `CUBE_CUR` anahtarının sonekini değiştir (ör. `'|sm1'`); bir sonraki senkron küpü bir kez yeniden kurar.
26. **Collaborative Ads (CPAS).** Satış ve değer standart `actions` alanında değil `catalog_segment_actions` / `catalog_segment_value`'da gelir. CPAS hesapları ana rapordan ve küpten çıkarılır (`cpas_is_`), kendi sekmesinde gösterilir.
27. **GA4 413 "response too large".** Ad group sorgusunda sayfa boyutu 20000'e düşürüldü. Yeni sorgu eklerken büyük LIMIT kullanma.
28. **Yango API'si sık 504 veriyor.** Kod 5xx'te 3 kez dener, sonra güne böler ve başarısız kampanyayı atlayıp uyarı yazar. Tamamen düşerse Manuel Veri sekmesi yedek.
29. **CSS `</style>`'dan sonra eklenirse sayfanın üstünde ham metin olarak görünür.** Styles.html'e eklemeyi her zaman `</style>`'dan önce yap.
30. **Uzun komutlar osascript'te zaman aşımına uğrar.** clasp push + deploy + build'i ayrı çağrılara böl.
31. **Kreatif kartları:** Google'ın düşük çözünürlüklü (≤120 px) YouTube önizlemeleri ve açılmayan görseller kartta gizlenir; logolar (`LOGO` alan tipi) gösterilmez.
32. **Karşılaştırma iki sorgu çalıştırır** (`cmp_run_`): seçili dönem + karşılaştırma dönemi. Ad seviyesinde büyük aralıklar yavaşlayabilir; bu normal.
33. **Google Ads backfill bir ayda takılı kalabiliyordu.** Çok hesaplı MCC'de bir ayı 30 dakikada bitiremeyen script süre sınırında kesiliyor, imleç ilerlemiyor ve her saat aynı ay baştan deneniyordu. Artık her hesap ayrı yazılıyor, ilerleme `<PREFIX>BACKFILL_PROG`'da tutuluyor; bir hesap iki kez yarıda kalırsa o ay atlanır.
34. **Kod güncellemesinde Google Ads / Microsoft Ads script'leri de yenilenmeli.** Apps Script tarafı `deploy.sh` ile güncellense de MCC'deki script eski kalır (Shared.js düzeltmeleri dahil). `build-ads.js` sonrası script'i MCC'de değiştirmeyi unutma; "Son düzenleme" tarihinden kontrol et.
35. **Eski kurulumu yeni sürüme taşırken** Config ve veri klasörü aynen kullanılır (Script Properties: CONFIG_ID, ROOT_FOLDER_ID). Veri dosyaları Registry'den bulunur, dosya adı önemli değil. Brand.js'e markanın MARKETS / CAMPAIGN_GROUP / GUEST_DEPLOYMENT_ID değerlerini yaz; hesaplar zaten Config > Accounts'ta. İlk senkronda küp yeni şemayla yeniden kurulur (~5 dk), o arada rapor eski küpü gösterir.
36. **Adjust para birimi.** Adjust Report API geliri hesabin raporlama para biriminde dondurur (TR hesaplarinda genelde TRY). Config > Settings > ADJUST_CURRENCY bununla ayni olmali; yanlis (USD) kalirsa app geliri kur kadar sisik gorunur. Kontrol: app gelir / satis adedi ~ web ortalama sepeti mi? Degistirince kup yeniden kurulmali.
37. **Dogrulama.** Rapor rakamlarini MCP ile kontrol ederken: harcama/tiklama/gosterim panelle birebir tutmali; GA4 gelir ve satis Web sekmesiyle birebir, oturum ~%1 fazla cikabilir (kanal+cihaz+yeni/geri gelen kirilimlarinda oturum toplanabilir degil).
38. **Apps Script HTML → PDF dönüştürücüsü CSS arka planlarını, harici görselleri ve WebP'yi düşürür.** Çubuk için 1x1 base64 PNG'yi genişletmek, grafik için satır içi SVG, logo için base64 PNG kullan.
39. **GA4 köprü tetikleyicisi deployment'ın sürümüne bağlıdır.** Yalnızca `clasp push` yeni kodu çalıştırmaz; `clasp --user ga4 deploy -i <deployment ID>` ile aynı deployment'ı yeni sürüme taşı.
40. **CONFIG_URL `/edit` ile bitmeli.** `build-ads.js`'e `/edit`siz URL verilirse köprü ve script'ler "Invalid argument: url" verir.
41. **Yerleşik tarayıcıda `confirm()` / `alert()` diyalogları çalışmaz** (ve sayfayı kilitleyebilir). Onay için iki tıklamalı düğme kullan (ilk tık "emin misin?", 6 sn içinde ikinci tık gönderir).
42. **Ad set / ad filtresinde eşleştirme indeksleri filtreden önce kurulur.** Aksi halde kampanyada tek reklam kalmış gibi görünür ve GA4 satışları yanlış reklama bağlanır (byAdCamp / byAdAg yedekleri). Filtre sadece `agg.add` öncesinde uygulanır.
43. **Rapor küpü (cube) sadece kampanya seviyesine kadar filtreleri destekler.** Yeni bir filtre eklersen WebApp'teki `cubeOk` koşuluna da ekle; yoksa küp filtreyi yok sayar.
44. **Yönetici özetine ölçüm uyarısı, hedef temposu / ay sonu tahmini gibi yorumlar koyma.** Yöneticiye gider; sadece gerçekleşen veri ve karşılaştırma.
45. **Aynı kampanya adı birden fazla mecrada olabilir** (ör. Meta ve TikTok'ta birebir aynı `SEM_Traffic_LPV_…`). Sadece ada göre eşleşirse GA4 trafiği ilk bulunan mecraya yazılır, diğer mecra 0 görünür. Cube ve canlı rapor bu durumda GA4 kaynak / aracına bakar (`r_ckPick_`, `tiktok / paid` → TikTok, `facebook / cpc` → Meta). Ad group / ad seviyesindeki `ga4_ag` verisinde kaynak / araç yok, orada hâlâ ilk mecra seçilir.
46. **Kampanya grubu adları mecralar arasında çakışabilir.** Kullanıcı aynı grup adını (ör. "Reach") Meta ve TikTok için ayrı satırlarla verirse iki mecra tek grupta birleşmesin: `cg_label_` grup adına mecra ekler. "Kampanya grubu" seviyesi `['camp_group', 'platform']` ile kırılır; seçili satır filtresi (PICK_FIELDS) de iki alanı kullanır.
47. **Sorgu önbelleği (qcache) kodu tanımaz.** Anahtar küp sürümü + grup sürümünden oluşur; bir seviyenin kolonlarını değiştiren deploy sonrası eski sonuç gelir. Rapor çıktısını etkileyen her kod değişikliğinde Cube.js > `QCACHE_CODE_VER`'i artır.
