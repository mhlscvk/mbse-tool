# Payanda Lab — Claude Code Devir Brief'i

> **Tarih:** 29 Ağustos 2026
> **Amaç:** Bu dokümanı Claude Code / Antigravity oturumuna vererek, prototip aşamasından **gerçek, canlı siteye** geçişi sıfır bağlam kaybıyla yapmak.
> **Önceki çalışma:** Claude.ai sohbetinde tasarım, içerik ve akış prototiplemesi tamamlandı. Şimdi gerçek kod, gerçek deploy zamanı.

---

## 1. Proje Kimliği

**Payanda Lab** — Ankara'daki savunma sanayii KOBİ'lerine yönelik **organizasyonel dönüşüm** hizmeti sunan bir ekibin tanıtım + talep toplama sitesi.

- **Domain:** payandalab.com (satın alındı, DNS henüz Hetzner'e yönlendirilmedi)
- **Hosting:** Hetzner sunucu (self-hosted)
- **Geliştirme aracı:** Claude Code (Antigravity üzerinden)
- **Kardeş markalar (hiyerarşi değil, eşit):** [Systemodel](https://systemodel.com) (aktif, SysML v2 modelleme platformu), [System2Product](https://system2product.com) (geliştiriliyor, model→üretim köprü platformu)

**Ne satıyoruz:** Şu an hiçbir şey satmıyoruz. Bu bir **talep doğrulama / lead-gen sitesi.** Amaç, karar vericilerin kendi organizasyonel problemlerini tanımasını sağlamak ve onları ücretsiz bir tanışma görüşmesine yönlendirmek. Site bir SaaS ürünü değil — bir **keşif ve randevu arayüzü.**

**⚠️ Önemli — karıştırılmaması gereken şey:** Bu projenin öncesinde, Payanda Lab'ın **tam bir multi-tenant SaaS platformu** (ÜATS aracı, 28 tablo, ödeme sistemi, kullanıcı rolleri vb.) olarak inşa edilmesi planlanmıştı — bu çalışma 165 mimari karar (V-001→V-165) içeren ayrı bir doküman setinde mevcut. **O plan artık geçerli değil.** Şu anki hedef çok daha basit: statik/hafif bir tanıtım + randevu sitesi. Eski mimari dokümanları sadece **gelecekte** (müşteriyle birlikte özel bir araç geliştirilmesi gerekirse) referans olabilir — şimdi inşa edilecek şey bu değil.

---

## 2. Kaynak Dosyalar (bu sohbette üretildi)

Aşağıdaki dosyalar bu projenin **içerik ve tasarım referansı.** Claude Code bunları okuyup gerçek siteye dönüştürmeli:

| Dosya | İçerik |
|---|---|
| `payanda_lab_kesif_akisi.html` | **Ana referans** — çalışan interaktif prototip. Tüm akış mantığı, tasarım sistemi, Cal.com entegrasyonu burada kanıtlanmış durumda. |
| `vaka_1_gelistirilmis.md` → `vaka_6_gelistirilmis.md` | 6 vaka örneğinin tam metni (uzun format) — prototipte kısaltılmış halleri var, bu dosyalarda tam içerik. |
| `payanda_lab_landing.html` | İlk taslak landing page — artık keşif akışı prototipi onun yerini aldı, ama görsel dil referansı olarak faydalı olabilir. |

**Not:** Prototip tek dosyalık HTML + vanilla JS ile yazıldı (hızlı iterasyon için). Gerçek site için Claude Code'un bunu **çok sayfalı, düzgün bir yapıya** (statik site generator, Next.js, veya tercih edilen başka bir yaklaşım) dönüştürmesi gerekiyor — bu teknik karar Claude Code + kullanıcıya bırakılmıştır.

---

## 3. Tasarım Sistemi

Prototipte kanıtlanmış, **aynen korunması gereken** tasarım dili:

### Renkler
```css
--bg: #0d0e0f;          /* Ana koyu zemin */
--bg-alt: #131517;       /* Kart zemin */
--bg-elevated: #1a1d20;  /* Hover/vurgulu zemin */
--line: #2a2e33;         /* İnce çizgiler */
--line-bright: #3d4248;  /* Belirgin çizgiler */
--ink: #e8e6e1;          /* Ana metin */
--ink-dim: #9a958c;      /* İkincil metin */
--ink-faint: #5d5a55;    /* Üçüncül metin */
--accent: #d97706;       /* Amber — marka rengi */
--accent-bright: #f59e0b;/* Amber vurgu */
--green: #65a30d;        /* Aktif/olumlu durum */
--red: #b91c1c;          /* Kritik/uyarı */
```

### Tipografi
- **Serif (başlıklar):** Fraunces — italik varyant vurgu için kullanılıyor (`font-style: italic`)
- **Mono (etiketler, teknik metin):** JetBrains Mono
- **Sans (gövde metni):** Inter Tight

### Görsel karakter
- Koyu zemin, ince grid deseni arka planda (%6-8 opaklık), hafif grain dokusu (mühendislik teknik resim hissi)
- Endüstriyel/teknik ton — AI-slop değil, sade ve kararlı
- "Şeffaflık" kelimesi **hiçbir yerde kullanılmaz** — bunun yerine "kontrol", "görünürlük", "netlik" (sahadan gelen pazarlama dersi — vaka 1/2/3'te patronların şeffaflığa direnç gösterdiği gözlemlendi)

---

## 4. Site Yapısı

Prototipte kanıtlanmış ekran/sayfa akışı:

```
Ana Sayfa (Hero)
  "Bu sizin hikayeniz mi?" — kısa giriş, CTA: vaka kartlarına git

Vaka Kartları (6 kart)
  Her biri tıklanınca → Vaka Detay sayfası
  "Hiçbiri tam uymuyor" → Teşhis Sorularına

Vaka Detay (6 sayfa, vaka_N_gelistirilmis.md içeriği)
  CTA tipi vakaya göre değişir:
    Vaka 1, 3, 5 (Tip A/C/A+ — hedef kitle) → TAM CTA, randevuya yönlendir
    Vaka 2, 4 (Tip B/D — satış hedefi değil) → YUMUŞAK/KOŞULLU CTA
    Vaka 6 (Tip E — sınır dışı) → CTA YOK, dürüstlük notu

Teşhis Soruları (3 soru: 2 çoktan seçmeli + 1 serbest metin, min 15 karakter)
  → Teşekkür ekranı → Randevu

Hakkımızda
  Kim olduğumuz, ne yapıyoruz (3 alan), 5 adımlı süreç, yaklaşımımız,
  Systemodel/System2Product'tan bahis

Randevu (Cal.com inline embed)
  Nav'da her zaman erişilebilir "Randevu Al" sekmesi de var (vaka/teşhis atlanır)
  Alternatif: "Bu saatler uygun değil" → isim/e-posta/görev/tercih edilen zaman formu
  Alternatif: "Şimdi uygun değilim, e-postamı bırakayım" (teşekkür ekranında)
```

---

## 5. Cal.com Entegrasyonu

- **Gerçek event type linki:** `muhlis-cevik-sy1nce/payanda-lab-tanışma-gorusmesi`
- **Süre:** 20 dakika
- **Müsaitlik:** Sadece Cumartesi 11:00-15:00, seanslar arası 10 dk buffer (8 seans/hafta)
- **Konum:** Cal Video (hesapsız katılım)
- **Özel soru:** "Göreviniz / Unvanınız" (serbest metin, zorunlu değil)
- **Embed yöntemi:** Inline embed, koyu tema + amber marka rengiyle uyarlanmış (`cal-brand: #f59e0b` vb. CSS değişkenleri)
- **Otomatik not doldurma:** Kullanıcı hangi vakayı seçtiyse veya teşhis sorularına ne cevap verdiyse, bu bilgi Cal.com'un "notlar" alanına otomatik yazılıyor — ayrı bir veritabanı gerekmiyor, **Cal.com'un kendi randevu kaydı lead bilgisi işlevi görüyor.**

**Teknik not:** Prototipte Cal.com embed script'i (`app.cal.com/embed/embed.js`) Claude.ai'nin önizleme sandbox'ında CSP kısıtlaması yüzünden bazen engellenebiliyor — bu **sadece önizleme ortamına özgü**, gerçek hosting'de (Hetzner) bu sorun olmayacak. Yine de bir **yedek link** (`calFallbackLink`) eklendi — embed her nedenle yüklenmezse kullanıcı doğrudan Cal.com sayfasına gidebiliyor. Bu güvenlik ağı gerçek sitede de korunmalı.

**Küçük not:** Event type slug'ında Türkçe "ı" karakteri var (`tanışma`). Şu an sorun çıkarmıyor ama paylaşılabilirlik için ileride `tanisma-gorusmesi` (Türkçe karaktersiz) olarak değiştirilmesi düşünülebilir.

---

## 6. Lead Toplama Stratejisi

- **Hiçbir kullanıcı hesabı/kayıt sistemi yok** ana akışta — sürtünmeyi minimumda tutmak için bilinçli bir karar.
- E-posta **tek noktada**, doğal bir sebeple toplanıyor: randevu onayı sırasında (Cal.com'un kendi formu).
- Randevu almaya hazır olmayanlar için **iki hafif yedek yol** var: "bu saatler uygun değil" formu (isim/e-posta/görev/tercih), ve "şimdi uygun değilim, e-postamı bırakayım" tek alanlı form.
- **Basit bir üyelik özelliği** ileride eklenecek (opsiyonel, isteyenler için) — ama şu an kapsamda değil, MVP'de yok.

---

## 7. İçerik — Vaka Kataloğu Özeti

| # | Tip | Hedef mi? | CTA |
|---|---|---|---|
| 1 | A — Bilinçsiz arayıcı | Evet | Tam |
| 2 | B — Stratejik kaçınıcı | Hayır (ahlaki sınır) | Koşullu |
| 3 | C — Konforlu kör | Evet | Tam |
| 4 | D — Savunmacı | Kısmen | Yumuşak |
| 5 | A+ — Gelişen | Evet | Tam |
| 6 | E — Olgun ama dar | Hayır (sınır dışı) | Yok — dürüstlük notu |

Tam metinler `vaka_1_gelistirilmis.md` → `vaka_6_gelistirilmis.md` dosyalarında.

---

## 8. Süreç İçeriği (Hakkımızda sayfası için)

Kullanıcının tanımladığı 5 adımlı müşteri yolculuğu:

1. Yöneticilerle ilk görüşme
2. Yetkili ekiple derinleşme (Payanda Lab arayüzü üzerinden problem tanımlama + randevu)
3. Yerinde inceleme
4. Gerekirse tekrar (online görüşme + yerinde inceleme)
5. Rapor ve çözüm önerisi sunumu

Payanda Lab'ın sunduğu 3 alan: **Teknik Destek**, **Eğitim & Danışmanlık**, **Araç & Süreç Geliştirme**. Yaklaşım: **firmaya özel** + **maliyet etkin**.

---

## 9. Yapılacaklar — İlk Sprint

1. Prototipteki (`payanda_lab_kesif_akisi.html`) akışı gerçek, çok sayfalı bir site yapısına dönüştür (teknik yaklaşımı Claude Code ile birlikte kullanıcı seçsin — statik HTML/CSS/JS çoklu sayfa da olabilir, bir framework de olabilir; karmaşık bir backend/veritabanı **gerekmiyor**, Cal.com lead toplama işlevini zaten görüyor)
2. Tasarım sistemini (Bölüm 3) birebir uygula
3. 6 vaka sayfasını `vaka_N_gelistirilmis.md` dosyalarından uyarla
4. Cal.com embed'ini gerçek linkle bağla, yedek linki koru
5. Hetzner sunucusuna deploy et
6. DNS: `payandalab.com` alan adını Hetzner sunucusunun IP'sine yönlendir (A kaydı)
7. Canlıya aldıktan sonra tüm akışı uçtan uca test et (özellikle Cal.com embed'i gerçek ortamda — CSP sorunu olmaması gerekiyor ama doğrulanmalı)

---

## 10. Devam Eden Diğer İşler (bu brief'in kapsamı dışında ama bilgi için)

- **LinkedIn karar verici teması:** 10 kişilik hedef liste çıkarıldı (OSSA/SASAD/TSSK yönetim kurulu üyeleri). İbrahim Yarsan'a bağlantı isteği gönderildi, Taha Küçükpazarlı kabul etti. Sırada Emre Fidan var. Bu site canlıya alınınca, bağlantı kabul edenlere vaka temelli asıl mesaj gönderilecek (site linkine yönlendirecek).

---

**Son söz:** Bu doküman + kaynak dosyalar (Bölüm 2) ile Claude Code, hiçbir ek açıklamaya gerek kalmadan gerçek siteyi inşa etmeye başlayabilir. Tasarım kararları netleşmiş durumda — asıl iş artık mühendislik: doğru dosya yapısı, deploy pipeline'ı, ve Hetzner sunucu kurulumu.
