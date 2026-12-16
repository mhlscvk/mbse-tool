// Dijital mühendislik altyapısının tanıtım içeriği: üç site, başlangıç adımları, Payanda araçları.
// Systemodel (web-client LandingPage) ve system2product.com ana sayfaları aynı içeriği kendi
// dillerinde taşır; birinde değişen bir bilgi ötekilerde de güncellenmeli.

export const SYSTEMODEL_KAYIT = 'https://systemodel.com/login?mode=register';

// Üç sitenin ortak mottosu (Muhlis, 16 Aralık 2026). Kelimeler onun yazdığı gibidir.
export const MOTTO =
  'Systemodel sistemin doğduğu yer, Payandalab sistemin içinden geçtiği hayat tüneli, System2Product ise bu süreci izlediğiniz ekran.';

export type Durum = 'kullanımda' | 'yakında';

export interface Site {
  ad: string;
  adres: string;
  rol: string;
  motto: string;
  ozet: string;
  durum: Durum;
}

export const siteler: Site[] = [
  {
    ad: 'Systemodel',
    adres: 'https://systemodel.com',
    rol: 'Model',
    motto: 'Sistemin doğduğu yer.',
    ozet:
      "Sistem modelinin sahibi. SysML v2 modelini tarayıcıda yazarsınız, diyagramı anında görürsünüz. Yapay zeka asistanınız MCP ile modeli okur ve yazar.",
    durum: 'kullanımda',
  },
  {
    ad: 'Payanda',
    adres: 'https://payandalab.com',
    rol: 'Araçlar',
    motto: 'Sistemin içinden geçtiği hayat tüneli.',
    ozet:
      'Modeldeki parçaları izleyen mühendislik araçları: plm, cad, elektronik, yazılım, doğrulama ve üretim. Model değişince araçlar kendiliğinden güncellenir.',
    durum: 'kullanımda',
  },
  {
    ad: 'System2Product',
    adres: 'https://system2product.com',
    rol: 'Akış ve koşum',
    motto: 'Bu süreci izlediğiniz ekran.',
    ozet:
      'Modelden ürüne döngüyü akış olarak gösteren arayüz. Test durumlarını seçip doğrulama ve simülasyon koşumunu buradan başlatacaksınız.',
    durum: 'yakında',
  },
];

export interface Adim {
  no: string;
  baslik: string;
  metin: string;
  yer: string;
  durum: Durum;
}

export const adimlar: Adim[] = [
  {
    no: '01',
    baslik: "Systemodel'de hesap açın ve projenizi kurun",
    metin:
      "Kayıt herkes için Systemodel'den başlar. E-posta ya da Google hesabınızla ücretsiz hesap açın, Projeler sayfasından yeni bir proje oluşturun. Aynı hesapla Payanda'nın bütün araçlarına girersiniz.",
    yer: 'systemodel.com',
    durum: 'kullanımda',
  },
  {
    no: '02',
    baslik: 'Yapay zeka asistanınızı MCP ile bağlayın',
    metin:
      'Claude, Gemini ya da MCP destekleyen başka bir asistana https://systemodel.com/mcp adresini özel bağlayıcı olarak ekleyin ve Systemodel hesabınızla izin verin. Asistan modelinizi okur, yazar ve hatalarını denetler. Payanda araçları için ikinci adres https://plm.payandalab.com/mcp.',
    yer: 'Asistanınızın ayarları',
    durum: 'kullanımda',
  },
  {
    no: '03',
    baslik: 'Modelinizi oluşturun',
    metin:
      "Gereksinimleri, fonksiyonları, parçaları ve davranışı SysML v2 ile yazın ya da asistanınıza yazdırın. Üretilecek, satın alınacak parçaları PayandaCore kütüphanesindeki @PayandaItem işaretiyle belirtin; mekanik, elektronik ve yazılım disiplini de modelden gelir.",
    yer: 'systemodel.com',
    durum: 'kullanımda',
  },
  {
    no: '04',
    baslik: "Modeli Payanda'ya bağlayın",
    metin:
      "Systemodel'de projeye sağ tıklayıp \"Payanda'ya bağla\"yı seçin. Birkaç dakika içinde parçalar, ürün ağacı ve ilişkiler plm'de görünür. Projeyi Systemodel'de okuyabilen herkes Payanda'da da görür.",
    yer: 'systemodel.com → plm.payandalab.com',
    durum: 'kullanımda',
  },
  {
    no: '05',
    baslik: "Modeli System2Product'a bağlayın",
    metin:
      'Test durumlarını seçip doğrulama ve simülasyon koşumunu başlatırsınız; model, tasarım dosyaları, kanıt ve üretim tek bir akışta görünür. Bugün doğrulama sonuçlarını Payanda doğrulama uygulamasında görürsünüz.',
    yer: 'system2product.com',
    durum: 'yakında',
  },
];

export interface Arac {
  slug: string;
  ad: string;
  adres: string;
  giris: string;
  ozet: string;
  neYapar: string[];
  modelIle: string;
}

export const araclar: Arac[] = [
  {
    slug: 'plm',
    ad: 'plm',
    adres: 'https://plm.payandalab.com',
    giris: 'Parçalar, ürün ağacı ve konfigürasyon yönetimi',
    ozet:
      "Modeldeki @PayandaItem parçaları plm'de birer parça olur. Revizyon, yaşam döngüsü ve değişiklik emirleri burada yönetilir.",
    neYapar: [
      'Parça listesi ve ürün ağacı (E-BOM); mekanik, elektronik ve yazılım disiplinine göre süzme.',
      'Model değişince etkilenen ilişkileri "şüpheli bağ" olarak işaretler ve hangi alanın değiştiğini gösterir.',
      'Mühendislik değişiklik emri (MDE): taslak, kurul onayı ve uygulama. Onay ve uygulama yalnızca insanın işidir.',
      'Temel konfigürasyon (baseline): parçaların o anki sürümlerini dondurur.',
      'Gizlilik derecesine ve Systemodel proje erişimine göre okuma yetkisi.',
      'Eğitim sayfaları: ekrandaki her terimin Türkçe ve İngilizce karşılığı.',
    ],
    modelIle:
      'Yapı (gereksinim, fonksiyon, parça, ürün ağacı) modelden plm\'e akar. Revizyon ve yaşam döngüsü plm\'den modele geri yazılır.',
  },
  {
    slug: 'cad',
    ad: 'cad',
    adres: 'https://cad.payandalab.com',
    giris: 'Mekanik tasarım dosyaları ve montaj',
    ozet:
      'Tasarım dosyalarını parçalara bağlar, modeldeki ölçülerle karşılaştırır. Dosyanın kendisi sizin sisteminizde kalır.',
    neYapar: [
      'Tasarım ajanı (Windows) klasörünüzü izler; FreeCAD dosyasından kütle, boyut ve parametreleri okur.',
      'Modeldeki parametreleri, mühendisin isteğiyle, FreeCAD dosyasına aktarır.',
      'Parçanın dış ölçüsünü modeldeki zarfla karşılaştırır; aşarsa zarf değişikliği önerir.',
      'Zarfı tanımlı parçaya başlangıç parçası, alt parçası olana montaj dosyası üretir.',
      'Her dosya sürümü için tarayıcıda 3B görünüm ve STEP çıktısı.',
      'Tarayıcıda montaj yerleşimi, alt parça ekleme önerisi ve basit katı modelleme (uzatma, cep).',
    ],
    modelIle:
      'Ölçü, zarf ve malzemenin kaynağı modeldir. Kütle dosyadan okunan sonuçtur ve modeldeki bütçeyle karşılaştırılır.',
  },
  {
    slug: 'elektronik',
    ad: 'elektronik',
    adres: 'https://elektronik.payandalab.com',
    giris: 'Elektronik kartlar ve KiCad çıktıları',
    ozet:
      'KiCad projenizin bulunduğu Git deposunu karta bağlarsınız; her yeni commit yeni bir taslak sürüm olur.',
    neYapar: [
      'Şema ve kart görüntüsü, STEP, Gerber, delik ve dizgi dosyaları, KiCad 8 ve sonrasında IPC-2581.',
      'ERC ve DRC hata ve uyarı sayıları.',
      'Kart dış hattını ve kalınlığını modeldeki zarfla, bileşenleri ürün ağacıyla (PN alanı) karşılaştırır.',
      'Modelde olmayan bileşen için modele ekleme önerisi açar.',
      'Henüz tasarımı olmayan kart için modelden KiCad proje iskeleti indirir.',
      'Kartın 3B görünümü montajda yerine oturur.',
    ],
    modelIle:
      'Kartın yeri ve zarfı modelden gelir; tasarım Git deposunda kalır, Payanda yalnızca okur.',
  },
  {
    slug: 'yazilim',
    ad: 'yazılım',
    adres: 'https://yazilim.payandalab.com',
    giris: 'Yazılım bileşenleri ve derleme sonuçları',
    ozet:
      'Gömülü yazılım deposunu bileşene bağlar; derleme ve test sonuçlarını, bellek kullanımını modelle birlikte gösterir.',
    neYapar: [
      'Depo, commit, dil ve satır özeti, sürüm geçmişi.',
      'GitHub Actions derleme ve test sonucu.',
      'Flash ve RAM ölçümünü modeldeki bütçeyle karşılaştırır.',
      'Revizyonun Git etiketiyle eşleşip eşleşmediğini gösterir.',
      'Yazılımın çalıştığı işlemciyi ve işlemcinin kartta bulunup bulunmadığını gösterir.',
      'Modelden proje iskeleti: CMake, birim testi ve GitHub Actions iş akışı.',
    ],
    modelIle:
      'Bütçe ve hedef işlemci modelden gelir. Kod sizin deponuzda ve CI\'ınızda kalır; Payanda kodu derlemez, çalıştırmaz.',
  },
  {
    slug: 'dogrulama',
    ad: 'doğrulama',
    adres: 'https://dogrulama.payandalab.com',
    giris: 'Doğrulama sonuçları ve modele kanıt',
    ozet:
      'CI\'ınızda koşan doğrulama adaptörlerinin hükümlerini okur ve modeldeki doğrulama durumlarına kanıt olarak yazar.',
    neYapar: [
      'Her doğrulama durumu için geçti, kaldı, belirsiz hükümleri ve adımları.',
      'Modeldeki @Evidence alanına sonucu, koşuyu ve zamanı yazar.',
      'CI\'da hesaplanan değerleri modeldeki ilgili özniteliğe yazar.',
      'Parça ya da gereksinim değişince kanıtı "eskimiş olabilir" diye işaretler.',
      'Değişikliği içeren yeni bir koşu gelince eskimiş kanıtı kendiliğinden yeniler.',
      'Modelden doğrulama CI iskeleti: iş akışı, vaka listesi ve koşucu.',
    ],
    modelIle:
      'Doğrulama durumları modelde tanımlanır; hüküm CI\'daki adaptörden gelir, modeldeki kanıt onun aynasıdır.',
  },
  {
    slug: 'uretim',
    ad: 'üretim',
    adres: 'https://uretim.payandalab.com',
    giris: 'İş emirleri ve seri birimler',
    ozet:
      'Serbest bırakılmış parça için iş emri açar, ürettiğiniz her birimi "üretildiği gibi" ürün ağacıyla kaydeder.',
    neYapar: [
      'İş emri: parçanın revizyonunu, sürümünü ve bağlı temel konfigürasyonu kaydeder.',
      'Seri birim: o anki ürün ağacını değişmez olarak saklar.',
      'Üretildiği gibi temel konfigürasyon; tasarımdan farklar onaylı sapmayla kapanır.',
      'Üretilen birim, açık iş emri ve son revizyon özetini modele yazar.',
      'Üretim paketini ve STEP dosyalarını iş emrinden indirir.',
    ],
    modelIle:
      'Üretim kayıtlarının kaynağı üretim uygulamasıdır; modeldeki üretim özeti onun aynasıdır.',
  },
];

export interface YzMadde {
  baslik: string;
  metin: string;
}

export const yapayZeka: YzMadde[] = [
  {
    baslik: 'Modeli yazar ve denetler',
    metin:
      "Systemodel MCP ile asistan dosyaları okur, düzenler ve SysML v2 Pilot'un hükmüyle hataları görür.",
  },
  {
    baslik: 'Araçları okur',
    metin:
      'Payanda MCP ile parçaları, şüpheli bağları, tasarım dosyalarını ve doğrulama sonuçlarını okur.',
  },
  {
    baslik: 'Hazırlar, karar sizindir',
    metin:
      'Asistan değişiklik emri taslağı ve şüpheli bağ için öneri hazırlar. Onay, uygulama ve şüphe kararı yalnızca plm ekranında insanın işidir.',
  },
];

// Ana sayfadaki tünel: sistem modelden girer, her durakta daralarak ürüne çıkar.
// Etiketler kısa tutulur; her biri depodaki gerçek bir özelliği anar (payanda-platform CLAUDE.md).
export interface TunelDuragi {
  ad: string;
  site?: string;
  etiketler: [string, string];
  aciklama: string;
}

export const tunel: TunelDuragi[] = [
  {
    ad: 'Model',
    etiketler: ['@PayandaItem · SysML v2 API', 'gereksinim · fonksiyon · ağaç'],
    aciklama: "Senkron her birkaç dakikada Systemodel'deki bağlı projeyi okur: @PayandaItem parçaları, gereksinimler, fonksiyonlar, ürün ağacı ve ilişkiler.",
  },
  {
    ad: 'plm',
    site: 'plm',
    etiketler: ['parça no · revizyon', 'MDE · şüpheli bağ'],
    aciklama: 'Her parça numara, revizyon ve yaşam döngüsü alır. Model değişince bağlar şüpheli olur; revizyon yalnızca değişiklik emriyle (MDE) değişir ve modele geri yazılır.',
  },
  {
    ad: 'cad',
    site: 'cad',
    etiketler: ['FreeCAD · zarf X/Y/Z', 'montaj · GLB/STEP'],
    aciklama: 'Tasarım dosyası parçaya bağlanır. Dosyadaki ölçüler modeldeki zarfla eksen eksen karşılaştırılır; aşılırsa zarf MDE’si açılır. Montaj model ağacından kurulur.',
  },
  {
    ad: 'elektronik',
    site: 'elektronik',
    etiketler: ['KiCad · Git', 'Gerber · ERC/DRC'],
    aciklama: 'Kartın deposu bağlanır; her commit’te şema, kart, STEP ve üretim paketi çıkar. Kart dış hattı zarfla, bileşenler PN alanıyla modelle karşılaştırılır.',
  },
  {
    ad: 'yazılım',
    site: 'yazilim',
    etiketler: ['CI derleme · test', 'flash/RAM bütçesi'],
    aciklama: 'Yazılım bileşeninin deposu bağlanır; CI sonucu ve bellek ölçümü okunur, modeldeki bütçeyle karşılaştırılır. Hedef işlemci modeldeki allocate’ten gelir.',
  },
  {
    ad: 'doğrulama',
    site: 'dogrulama',
    etiketler: ['hüküm → @Evidence', 'eskiyen kanıt'],
    aciklama: 'CI’daki doğrulama koşularının hükmü modeldeki kanıta yazılır. Konu parça değişince kanıt eskir; değişikliği içeren yeni koşu bağı kapatır.',
  },
  {
    ad: 'üretim',
    site: 'uretim',
    etiketler: ['iş emri · seri birim', 'üretildiği gibi'],
    aciklama: 'İş emri yalnızca serbest parça için açılır. Her seri birim o anki ürün ağacını kaydeder; farklar onaylı sapmayla üretildiği gibi konfigürasyona girer.',
  },
];
