# Spokenova
Sesli İngilizce pratik PWA'sı. Derleme ve bağımlılık yok.

- Çalıştır: `baslat.bat` (http://localhost:5177). Test: `node --test`
- `public/logic.js`: senaryolar, promptlar, kategoriler, seviyeler (`LEVELS`), model listesi, saf fonksiyonlar
- `public/account.js`: Google ile giriş, davetle üyelik, eski profillerin hesaba taşınması. Biri giriş yapana kadar `app.js` çalışmaz
- `public/cloud.js`: Firebase'e SDK'sız erişim (giriş, üyelik, davet, ortak anahtar, kayıtlar). `public/sync.js`: iki cihazın kayıtlarını kayıpsız birleştirir
- `public/ai.js`: yapay zekâ istekleri (Gemini, isteğe bağlı Claude), dolan modeli atlama, zaman aşımı
- `public/app.js`: mikrofon, seslendirme, raporlar, ekranlar. `public/lang.js`: menülerin Türkçesi. `public/dom.js`: ortak DOM yardımcıları
- `public/live.js`: canlı sohbet bağlantısı (Google Live API, WebSocket) ve gelen sesin çalınması. `public/mic.js`: mikrofonu 16 kHz parçalara çevirir
- Canlı sohbet (varsayılan): ses konuşurken akar → bot sesle cevap verir → düzeltmeler arkadan ayrı istekle gelir
- Normal sohbet (ayarlardan ya da canlı bağlantı kurulamayınca kendiliğinden): kayıt → sıkıştırılmış ses (Opus ya da AAC; Google açamazsa WAV) → Gemini (yazıya döküm + yanıt + düzeltme tek istekte) → tarayıcı sesi
- “Eller serbest” (bot susunca mikrofon açılır) yeni üyede açık başlar (`account.js`, `create`); hesabın tercihidir, cihazlar arasında eşitlenir. Mikrofon her sözden sonra kapanır: bot konuşurken açık kalırsa telefon arama moduna geçer, botun sesi kısılabilir. Ayarlar açılınca bot susmaz; sıra kullanıcıdaysa Ayarlar kapanınca mikrofon açılır
- Okuma dersi: Article → Vocabulary → Comprehension → Discussion → Further Discussion. Hazır dersten açılır ya da yapay zekâ yazar. Metindeki altı çizili kelimenin üstüne gelince (telefonda dokununca) bir cümlelik İngilizce anlamı çıkar (`meaning`).

## Kurallar
- **Dil:** arayüz ve içerik hep İngilizce. Türkçe seçilirse (ayar `lang`, giriş sayfasında da düğmesi var) yalnız menüler, kategori ve konu adları değişir. Yeni menü yazısı: HTML'de `data-t`, kodda `ui('…')`, karşılığı `lang.js` içindeki `TR`; eksik ya da fazla kalanı `test/lang.test.mjs` bulur.
- **Ses hiçbir yere kaydedilmez.** Yalnız bellekte durur, isteği bitince ya da ders kapanınca atılır; Google'a yalnız cevap ve telaffuz için gider, Claude'a hiç gitmez. Ücretsiz planda Google gelen içeriği ürünlerini geliştirmekte kullanabilir; ayarlarda ve üyelikte yazar, bu yazıyı kaldırma.
- **Telaffuz kontrolü** beklettirmez: ses sıkıştırılmış gider (2,5 dakika ≈ 0,6 MB, WAV olsa 6 MB), önce hızlı model denenir, günlük hakkı dolan model açılana kadar atlanır, bulgular geldikçe yazılır, kontrol sürerken dersten çıkılabilir. Son kontrollerin ortalama süresi Ayarlar'da görünür.
- **Raporlar arkada hazırlanır:** “Finish” hemen çıkarır; konuşmanın yazısı `waiting` kaydında bekler, uygulama kapansa da sonraki açılışta tamamlanır. Hazır rapor derste ve ana sayfada durur, hesapla eşitlenir (son 20). Yapıştırılan metinle açılan dersin raporu cihazda kalır.
- **Claude anahtarı isteğe bağlıdır**, herkes kendi hesabına girer (ayar `claude`): raporu ve yeni dersi Claude yazar, aksarsa Gemini yazar. Anahtarı koda ya da ortak kayda yazma.

## Hazır dersler
720 ders, 10 kategori: 45 konu × 7 metin (4–10), 45 konu × 8 metin (5, 6, 7, 8, 9, 9b, 10, 10b), 5 konu × 9 metin (4–10, 9b, 10b). Sıra numarası `levelOf` ile seviyeye çevrilir: 4 → A1–A2, 5–6 → B1, 7–8 → B2, 9 → C1, 10 → C2. Hepsi bu proje için sıfırdan yazıldı; başka siteden metin veya görsel ekleme. Son eklenen 50 konunun dayandığı kaynaklar: [content/kaynaklar.md](content/kaynaklar.md).

- Kaynak: `content/<konu>.txt` (biçim `tools/build-lessons.mjs` başında). Değişince `node tools/build-lessons.mjs` çalıştır; `public/lessons/` buradan üretilir, elle düzenleme.
- Yeni konu: `content/x.txt`, `public/img/x.webp` (1200×800), `x-s.webp` (600×400), `sw.js` içindeki `PICS`. Yeni kategori ayrıca `CATS` (`logic.js`), Türkçe adı (`lang.js`), `CAT_ICON` (`app.js`) ve `sw.js` ders listesine yazılır. `@` satırındaki sırası 1–5 olan konular listede önce gelir.
- Ders kimliği (`r-<konu>-<sıra>`, ör. `r-moon-9b`) kullanıcının ilerlemesine bağlıdır, değiştirme.
- Görseller yapay zekâ ile üretildi (Google modeli, Higgsfield üzerinden); derste altyazıyla belirtilir.

## Hesaplar ve veri
- Firebase Auth (yalnızca Google ile giriş) + Firestore, ücretsiz Spark planı. `cloud.js` içindeki `CLOUD` değerleri (proje, web anahtarı, Google istemci kimliği) gizli değildir; güvenliği `firestore.rules` sağlar.
- Web anahtarı kilitlidir (Google Cloud > Credentials > Browser key): yalnızca `https://paem2donem.github.io/*` ve `http://localhost:5177/*` adreslerinden, yalnızca Identity Toolkit ve Token Service için çalışır. Kilit Referer'a, o yoksa Origin'e bakar; giriş istekleri bu yüzden `referrerPolicy: 'strict-origin'` ile gider (`cloud.js`, `keyed`).
- Giriş: Google'ın sayfasına gidilir, `#id_token=…` ile dönülür, kimlik Firebase'e verilir. Şifre siteye hiç gelmez. Sitenin adresi değişirse Google Cloud > Credentials içinde iki yere eklenir: Web client'ın dönüş adreslerine (sondaki `/` dahil) ve Browser key'in izinli sitelerine; `http://localhost:5177/` de orada kayıtlıdır.
- Firestore'da ad, e-posta ya da Firebase kimliği hiçbir belgeye yazılmaz. Kişinin belgeleri `SHA-256(Firebase kimliği)` ile adlanır; aynı özeti `cloud.js` (`hash`) ve kurallar (`me()`) hesaplar. Ad ve e-posta yalnızca Firebase Authentication listesinde ve kişinin kendi cihazında durur.
- Belgeler: `app/shared` (ortak Gemini anahtarı, yalnızca üyeler okur), `invites/<kod>` (7 gün, tek kullanım), `members/<özet>` (yalnızca katıldığı kod; yönetici, kurulum koduyla katılandır), `users/<özet>` (kayıtlar, gzip; yalnızca sahibi okur).
- Kurallar: `firestore.rules` içindeki `KURULUM_KODU` yerine gerçek kod konup konsola yapıştırılır. Kodlu hâli `firebase-kurallar.txt` dosyasında, depoya girmez. Yönetici kaydolduğu için kurulum koduyla üyelik 25 Aralık 2026'da kapatıldı. Yönetici hesabı değişecekse `invited()` koşulunun başına geçici olarak `code == '<kurulum kodu>' ||` eklenip yayınlanır, `…/spokenova/#davet=<kurulum kodu>` ile girilir, sonra o parça silinip yeniden yayınlanır.
- Authentication listesinden silinen kişi yeniden girince yeni kimlik alır, eski kayıtlarına ulaşamaz. Birini çıkarmak için uygulamadaki “Remove” (Türkçe menüde “Çıkar”) kullanılır; yeni davetle dönerse kayıtları durur.
- `talk2me-93701` ve `t2m.` uygulamanın eski adından kaldı: proje kimliği değiştirilemez, önek değişirse eski kayıtlar bulunamaz. Kullanıcı ikisini de görmez.
- Kayıt biçiminin sürümü `sync.js` içindeki `EMPTY.v` (şimdi 2). Alan eklenince artır; eski sürümde açık kalan sekme yazmaz, “kapatıp aç” der.
- Bu cihazda: oturum `t2m.session`, menü dili `t2m.lang`, kayıtlar `t2m.u-<özet>.<kayıt>`. Bir hesabın verisini başka hesaba gösterme. Gemini anahtarını koda yazma. Yapıştırılan metinler buluta gitmez.
- `img/google.png` Google'ın resmî düğme paketindendir; logoyu ve düğme renklerini değiştirme.
- Kural ve bulut testleri Firestore emülatörü ister (Java): emülatörü aç, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 node --test`. Emülatör yoksa atlanır.

## Groq denemesi (geçici)

`public/deneme.html`, `.js`, `.css`: uygulamadan ayrı, bağlantısı verilmeyen sayfa. Konuşma sesi Google yerine Groq'a giderse cevap yavaşlıyor mu, konuşurken yapılan hatalar yazıda kalıyor mu, onu ölçer. Groq anahtarını kullanıcı kendisi girer; anahtar yalnız sekmede, ses yalnız bellekte durur.

- **Karar ölçüsü:** cevap, uygulamadaki canlı cevaplardan en çok 0,3 sn geç başlamalı (o cihazda ölçüm yoksa en çok 2 sn) ve 20 hatanın en az 15'i yazıda kalmalı. Tutmazsa uygulamaya alınmaz.
- **Ücretsiz sınır:** her model için dakikada 10, günde 100 istek; hesap başına sayılır. Groq, sınırı aşmak için ikinci hesap açmayı yasaklar.
- **VPN:** 1 Ocak 2027'de Mullvad açıkken Groq bütün istekleri geri çevirdi (403 “check your network settings”; tarayıcıda yalnız “ulaşılamadı” görünür). Uygulamaya alınırsa VPN açıkken Google yolu yedek kalmalı.
- Karardan sonra bu üç dosya ve `test/deneme.test.mjs` silinir.

## Yayın
https://paem2donem.github.io/spokenova/ (`gh-pages` dalı = `public/` klasörü). Güncelleme: commit, `git push`, sonra `git subtree push --prefix public origin gh-pages`. Bir görsel veya önbellek listesi değişirse `sw.js` içindeki `CACHE` sürümünü artır.
