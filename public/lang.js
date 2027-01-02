// Uygulamanın dili İngilizcedir. Menü dili Türkçe seçilirse yalnızca menüler, düğmeler, başlıklar, alan adları,
// kategori ve konu adları ile giriş sayfası çevrilir; burada olmayan her yazı iki seçimde de İngilizce görünür.
// Kategori ve konu karşılıklarını değiştirme: eski kayıtlarda bu Türkçe adlar durur (english ile çözülür).
const TR = {
  // Üst çubuk ve ana sayfa
  Back: 'Geri', 'Spokenova home': 'Spokenova ana sayfa', Reading: 'Okuma', Settings: 'Ayarlar', Account: 'Hesap',
  'Text on': 'Yazı açık', 'Text off': 'Yazı kapalı',
  'What shall we talk about today?': 'Bugün ne konuşalım?', 'Add the key': 'Anahtarı ekle',
  'Unfinished conversation': 'Yarım kalan sohbet', 'Unfinished lesson': 'Yarım kalan ders',
  'Today’s reading': 'Bugünün okumaları', 'All lessons': 'Bütün dersler',
  'My reports': 'Raporlarım', 'My pronunciation list': 'Telaffuz defterim', 'My mistakes': 'Hata defterim',
  'day streak': 'gün seri', 'min today': 'dk bugün', 'min total': 'dk toplam', 'lessons done': 'ders bitti',

  // Sohbet ve özet
  'I’m stuck': 'Takıldım', Repeat: 'Tekrarla', Speak: 'Konuş', 'Finish and send': 'Bitir ve gönder', Cancel: 'Vazgeç', Finish: 'Bitir',
  'Can’t speak now? Type here…': 'Konuşamıyorsan yaz…', 'Type a message': 'Mesaj yaz', Send: 'Gönder', 'Try again': 'Tekrar dene',
  'Conversation report': 'Konuşma raporu', 'See the report': 'Raporu gör', 'Show all': 'Hepsini göster', 'Delete this report': 'Bu raporu sil',
  'Back to the lesson': 'Derse dön', 'New conversation': 'Yeni sohbet',

  // Kitaplık ve ders
  Category: 'Kategori', Level: 'Seviye', All: 'Hepsi', 'In progress': 'Devam edenler', 'New lessons': 'Yeni dersler', Completed: 'Tamamladıklarım', 'Show more': 'Daha fazla göster',
  'Can’t find your topic?': 'Aradığın konu yok mu?', 'Write a new lesson': 'Yeni ders yazdır', 'My own topic or text': 'Kendi konum veya metnim',
  'Or type your own topic…': 'Ya da kendi konunu yaz…', 'Your own topic': 'Kendi konun', Start: 'Başla',
  'Or paste an English text you want to read…': 'Ya da okumak istediğin İngilizce metni yapıştır…', 'Your own text': 'Kendi metnin', 'Start with this text': 'Bu metinle başla',
  Parts: 'Bölümler', Listen: 'Dinle', 'Read aloud': 'Sesli oku', 'Read again': 'Tekrar oku', Done: 'Bitti',
  'Listen to the text': 'Metni dinle', 'Read the text': 'Metni oku', 'Read this paragraph': 'Bu paragrafı oku', 'Practice paragraph by paragraph': 'Paragraf paragraf çalış',
  'Answer by speaking': 'Konuşarak cevapla', 'I finished this part': 'Bu bölümü tamamladım', 'Completed, undo': 'Tamamlandı, geri al',

  // Kategoriler
  'Artificial intelligence and software': 'Yapay zekâ ve yazılım', 'Cyber security': 'Siber güvenlik', 'Space and aviation': 'Uzay ve havacılık',
  'Science and engineering': 'Bilim ve mühendislik', 'Work and career': 'İş hayatı ve kariyer', 'Diplomacy and protocol': 'Diplomasi ve protokol',
  'History and culture': 'Tarih ve kültür', 'Psychology and habits': 'Psikoloji ve alışkanlık', 'Environment and energy': 'Çevre ve enerji', 'Education and society': 'Eğitim ve toplum',

  // Seviyeler
  Beginner: 'Başlangıç', Intermediate: 'Orta', 'Upper intermediate': 'Orta üstü', Advanced: 'İleri', Proficient: 'Ustalık',
  'I can describe myself in simple sentences': 'Basit cümlelerle kendimi anlatırım', 'I can talk about everyday topics': 'Günlük konularda konuşurum',
  'I can discuss most topics comfortably': 'Çoğu konuyu rahatça tartışırım', 'I speak fluently and in detail': 'Akıcı ve ayrıntılı konuşurum', 'I speak almost like a native speaker': 'Anadilime yakın konuşurum',

  // Sohbet türleri ve konuları
  'Reading lesson': 'Okuma dersi',
  'Tech talk': 'Teknik sohbet', 'Software, AI, hardware, science': 'Yazılım, yapay zekâ, donanım, bilim',
  'Surprise me': 'Sürpriz konu', 'Artificial intelligence': 'Yapay zekâ', 'Software development': 'Yazılım geliştirme', 'Hardware and robotics': 'Donanım ve robotik', 'Energy and cars': 'Enerji ve otomobil',
  'Everyday chat': 'Günlük sohbet', 'Relaxed talk about daily life': 'Hayattan, rahat muhabbet',
  'How my day went': 'Günüm nasıl geçti', 'Movies and shows': 'Film ve dizi', Food: 'Yemek', Travel: 'Seyahat', Sports: 'Spor', 'Odd what-ifs': 'Tuhaf varsayımlar',
  'Job interview': 'İş mülakatı', 'A realistic practice interview': 'Gerçekçi mülakat provası',
  'General HR interview': 'Genel İK mülakatı', 'Technical interview': 'Teknik mülakat', 'Behavioral questions (STAR)': 'Davranışsal sorular (STAR)', 'Salary negotiation': 'Maaş pazarlığı', 'Introducing yourself': 'Kendini tanıtma',
  'Hosting a delegation': 'Heyet mihmandarlığı', 'Welcome and look after foreign guests': 'Yabancı heyeti karşıla ve ağırla',
  'Airport welcome': 'Havalimanında karşılama', 'Explaining the program': 'Programı anlatma', 'Facility tour': 'Tesis / kurum gezdirme', 'Official dinner': 'Resmî yemek',
  'City and culture tour': 'Şehir ve kültür turu', 'An unexpected problem': 'Beklenmedik sorun çıktı', Farewell: 'Uğurlama',
  'Parts 1, 2, 3 and an estimated band': 'Part 1, 2, 3 ve tahmini band', 'Full test': 'Tam sınav',

  // Ayarlar
  'Sign out': 'Çıkış yap', Owner: 'Yönetici', 'My English level': 'İngilizce seviyem', 'Menu language': 'Menü dili',
  'Shared Gemini key': 'Ortak Gemini anahtarı', 'Create an invite link': 'Davet bağlantısı oluştur', 'Invite link': 'Davet bağlantısı', Share: 'Paylaş', Copy: 'Kopyala', Copied: 'Kopyalandı', Joined: 'Katılma', Remove: 'Çıkar',
  'My Claude key (optional)': 'Claude anahtarım (isteğe bağlı)',
  'Conversation voice': 'Sohbet sesi', 'Kore · woman, clear': 'Kore · kadın, net', 'Aoede · woman, relaxed': 'Aoede · kadın, rahat', 'Zephyr · woman, bright': 'Zephyr · kadın, parlak',
  'Puck · man, cheerful': 'Puck · erkek, neşeli', 'Charon · man, narrator': 'Charon · erkek, anlatıcı', 'Orus · man, clear': 'Orus · erkek, net',
  'Reading voice': 'Okuma sesi', 'Speaking speed': 'Konuşma hızı', 'Listen to the reading voice': 'Okuma sesini dinle',
  'Conversation replies': 'Sohbet cevabı', 'Live, fastest': 'Canlı, en hızlı', 'Smarter, slower': 'Daha akıllı, daha yavaş',
  'Hands-free: open the microphone when the bot stops, send when I stop': 'Eller serbest: bot susunca mikrofon açılsın, ben susunca göndersin',
  Save: 'Kaydet',

  // Giriş sayfası, gizlilik ve girişte görülebilen hatalar
  'Welcome to Spokenova': 'Spokenova’ya hoş geldin', Welcome: 'Hoş geldin',
  'Sign in with your Google account. Your records stay with you on your phone and your computer, and nobody else sees them in the app.': 'Google hesabınla gir; kayıtların telefonda da bilgisayarda da seninle gelsin. Uygulamada senden başkası göremez.',
  'You are signed in. Choose your level to begin.': 'Giriş yaptın. Başlamak için seviyeni seç.',
  'This account is not a member yet. Enter an invite code or choose another account.': 'Bu hesap henüz üye değil. Davet kodunu yaz ya da başka bir hesap seç.',
  'Your English level': 'İngilizce seviyen', 'Invite code': 'Davet kodu', 'One moment…': 'Bir saniye…', 'Continue with Google': 'Google ile devam et', 'Choose another Google account': 'Başka bir Google hesabı seç',
  'Spokenova never saves your voice. It goes to Google only to answer you or to check your pronunciation. On the free plan Google may use what it receives to improve its products, so do not share private or official information. Google’s rules say you must be 18 or older.':
    'Spokenova sesini hiçbir yere kaydetmez. Ses, yalnızca sana cevap vermek ya da telaffuzuna bakmak için Google’a gider. Ücretsiz planda Google aldıklarını ürünlerini geliştirmek için kullanabilir; gizli veya resmî bilgi paylaşma. Google’ın kuralı gereği 18 yaşından büyük olmalısın.',
  'Your lessons, lists, reports and settings are kept in your account and look the same on your phone and computer. They do not contain your name or e-mail. Texts you paste stay on this device.':
    'Derslerin, defterlerin, raporların ve tercihlerin hesabında tutulur, telefonunda ve bilgisayarında aynı görünür. Kayıtlarında adın ve e-postan yazmaz. Yapıştırdığın metinler bu cihazda kalır.',
  'Choose your level.': 'Seviyeni seç.', 'Enter the invite code. The person who invited you has it.': 'Davet kodunu yaz. Kodu seni davet eden kişi verir.',
  'This invite was already used or has expired. If you joined before, you can still sign in. If not, ask for a new invite.': 'Bu davet kullanılmış ya da süresi dolmuş. Daha önce katıldıysan yine girebilirsin, katılmadıysan yeni bir davet iste.',
  'This link is for opening a new account. You are signed in now. Sign out?': 'Bu bağlantı yeni bir hesap açmak için. Şu an giriş yapılı. Çıkış yapılsın mı?',
  'No connection. Check your internet.': 'Bağlantı kurulamadı. İnternetini kontrol et.',
  'The Google sign-in was not completed. Try again.': 'Google girişi tamamlanmadı, yeniden dene.', 'Too many tries. Try again in a few minutes.': 'Çok fazla deneme oldu. Birkaç dakika sonra yeniden dene.',
  'This account is closed.': 'Bu hesap kapatılmış.', 'The invite is not valid, was already used or has expired. Ask for a new one.': 'Davet geçersiz, kullanılmış ya da süresi dolmuş. Yeni bir davet iste.',
  'Your session has ended. Sign in again.': 'Oturumun kapandı, yeniden giriş yap.', 'Sign in': 'Giriş yap',
  'Google did not accept a sign-in from this address. Open Spokenova at its own address; if you use a privacy extension, turn it off for this site and try again.': 'Google bu adresten girişi kabul etmedi. Spokenova’yı kendi adresinden aç; gizlilik eklentin varsa bu site için kapatıp yeniden dene.',
  'This account no longer has access. Ask the person who invited you.': 'Bu hesabın erişimi kapatılmış. Seni davet eden kişiye sor.',
  'There are older records on this device': 'Bu cihazda eski kayıtlar var', 'Choose the ones that are yours. The lessons, lists and speaking time will be added to your account.': 'Sana ait olanı seç; derslerin, defterlerin ve konuşma sürelerin hesabına eklenir.',
  'Unnamed records': 'Adsız kayıtlar', 'These are not mine': 'Bunlar benim değil', 'Password of this profile': 'Bu profilin şifresi', 'Wrong password.': 'Şifre yanlış.',
};
const EN = new Map(Object.entries(TR).map(([en, tr]) => [tr, en]));

let menu = 'en';
export const setMenu = (x) => { menu = x === 'tr' ? 'tr' : 'en'; };
export const menuLang = () => menu;
export const ui = (en) => (menu === 'tr' && Object.hasOwn(TR, en) ? TR[en] : en);
export const inTurkish = (en) => TR[en];
export const english = (x) => EN.get(x) ?? x; // eski kayıtlardaki Türkçe kategori ya da konu adı
export const locale = () => (menu === 'tr' ? 'tr-TR' : 'en-US');
