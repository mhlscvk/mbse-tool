# Phase 2 Slice 6b — Interconnection View Frontend Kalibrasyon (Brief v1.0)

**Slice:** Phase 2 Slice 6b — IV görsel/layout kalibrasyon fix'leri (Slice 6a porto'sundan sonra)
**Brief sürümü:** v1.0
**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Önkoşul:** **Slice 6a kapanmış olmalı** (CP-3 onayı geçmiş, IV yeni renderer prod'da flag-on)
**Repo HEAD:** Slice 6a kapanış commit'i

---

## 1. Slice Hedefi (✓ Platform Owner onaylı)

**Frontend görsel kalibrasyon.** Tarayıcı Claude'un IV gözlem turunda (`phase2_slice6_browser_observation`) tespit ettiği **iki net davranış sorununu** düzelt:

- **K1 — Edge yol çakışması:** Birden fazla edge aynı `d` attribute'unda render ediliyor (conjuge.sysml: 4 edge'den 3'ü aynı yol; interfaces.sysml: 14 edge / 2 yol). Görsel bilgi kaybı.
- **K2.2 — Port konum bug'ı:** flows.sysml'de bir port parent sınırının 55 px dışında; interfaces.sysml'de 6 port çifti birebir aynı bbox konumunda (çakışan port'lar).

**Scope sınırı (✓ Platform Owner onaylı):**
- ✅ Dahil: K1 + K2.2 fix
- ❌ Hariç:
  - K2.1 — Port sınıra ½ gömülü davranış (tasarım, dokunma)
  - K3 — Definition gövde içeriği (usage scope doğru, dokunma)
  - K3.1 — `ref binding`/`ref flow`/`ref` öğeleri mevcut haliyle (dokunma)
  - SORU-3 mimari değişikliği (interface container yapısı — ileride ayrı slice)
  - MagicGrid'e benzeme (palet ✓ korunuyor, renk/şekil değişmez)

---

## 2. Devralınan Veri (Tarayıcı Browser Observation Turundan)

### K1 — Edge yol çakışması (kanıtlanmış)

| Model | Beklenen edge | DOM edge | Aynı yolu paylaşan |
|---|---|---|---|
| conjuge.sysml | 4 | 4 ✓ | 3 edge tek yolda (`d = "M 192 140 L 182 140 L 182 338 L 172 338"`) |
| interfaces.sysml | 23 | 23 ✓ | 14 edge / 2 yol (4 yolda 1, 10 yolda 1) |
| flows.sysml | 3 (usage) | 2 | Eksik 1 edge — K3.1 dışı, dokunma |

**Hipotez (Slice 6a sonrası AG Adım 0'da doğrulayacak):** Layout algoritması parallel edge'leri ayırmıyor — aynı source-target çiftindeki edge'ler aynı path'i alıyor. Çözüm muhtemelen:
- (a) ELK config parametresi (edge separation / parallel routing)
- (b) `DiagramViewer.tsx`'in edge routing katmanında bir post-processing
- (c) Her edge için unique offset hesaplama

**Asıl çözüm AG Adım 0'da kanıtla netleşecek.** Bu brief hipotez çerçevesi sunuyor, fix yöntemini empoze etmiyor.

### K2.2 — Port konum bug'ı

| Sorun | Model | Veri |
|---|---|---|
| Port parent sınırından 55 px sola taşma | flows.sysml | `usage__fuelTank_outlet` x=680, `usage__fuelTank` x=735, offset −55 px |
| 6 port çifti aynı bbox konumunda | interfaces.sysml | usbC_b1↔usbC_b12 (767,220), usbC_a4↔usbC_b4 (768,246), vb. |

**Hipotez:** Layout algoritması port konumlarını **deterministik** hesaplıyor ama çakışma çözümü yok. Aynı parent'a bağlı multi-port'ların y-koordinatı yeniden hesaplanmıyor.

**16-21 px sapma DOKUNULMAZ (K2.1):** Bu tasarım — port-on-boundary semantiği. 30/30 port simetrik 16-21 px → kasıtlı.

---

## 3. WI Ayrımı

### W1 — Adım 0 Discovery (kök neden tespiti)

**Görev:** K1 ve K2.2 fix'leri için **gerçek müdahale noktasını** ampirik bul.

**Sorular:**
1. **K1 için:** Edge yol hesaplaması nerede yapılıyor? ELK config mu, frontend post-processing mi? `DiagramViewer.tsx`'te edge `d` attribute'u nasıl set ediliyor?
2. **K2.2 için:** Port y-koordinatı nasıl hesaplanıyor? Multi-port aynı parent'ta nasıl yerleştiriliyor? Çakışma kontrolü var mı?

**Yöntem (browser observation tekrarı):**
- Aynı 3 modeli (`conjuge`, `flows`, `interfaces`) DevTools'ta inceleme
- Edge `d` attribute'unu hesaplayan kod yolunu trace et (Performance tab veya source breakpoint)
- Port konum hesaplamasını sources panelinde adımla

**Brief v1.1 tetiği:** Kök neden farklıysa veya scope büyürse (örn. ELK upgrade gerekli), AG paslar, brief revize edilir.

### W2 — K1 fix: Edge yol ayrıştırma

**Dokunulacak dosyalar (tahmin, Adım 0 sonrası kesinleşir):**
- `web-client/src/components/DiagramViewer.tsx:319-339` (`EDGE_STYLES`) — edge stroke + path post-processing
- `web-client/src/config/view-config.ts` — interconnection özelinde edge separation parametresi
- Muhtemel: ELK layout config dosyası (varsa)

**Yaklaşım önerileri (AG seçecek):**
- (a) Parallel edge'leri otomatik offset'le (5-10 px ayrım)
- (b) Sprotty/ELK config'inde `edgeRouting: 'POLYLINE'` ya da `edgeSpacingBetweenLayers` ayarı
- (c) Edge `d` attribute'unu manuel hesapla (en zahmetli)

**Kabul kriteri:**
- Tarayıcı re-probe'da **aynı `d` attribute'una sahip 0 edge çifti** (3 modelin hepsinde)
- Görsel kontrol (Platform Owner): edge'ler net ayrışıyor mu

### W3 — K2.2 fix: Port çakışma çözümü

**Dokunulacak dosyalar (tahmin):**
- `web-client/src/components/DiagramViewer.tsx:846-888` (port parent sınırına snap mantığı)
- Port layout algoritması — multi-port y-koordinatı dağıtımı

**Yaklaşım önerileri (AG seçecek):**
- (a) Aynı parent'ın port'ları arasında min spacing (örn. port boyutu + 4 px)
- (b) Port y-koordinatı hesaplarken sıralı index'e göre dağıt
- (c) Layout sonrası çakışma tarayıcısı + otomatik repositioning

**Kabul kriteri:**
- Tarayıcı re-probe'da **0 port çifti aynı bbox konumunda**
- flows.sysml fuelTank.outlet port'u parent sınırında (offset 16-21 px tasarım aralığında)

### W4 — Regresyon testleri

**Görev:** K1+K2.2 fix'leri başka view'ları (general, state-machine, AFV, vs.) **kırmamalı**.

**Dokunulacak dosyalar:**
- **Yeni:** `web-client/src/components/__tests__/DiagramViewer.layout.test.ts` (jsdom unit test, edge path + port konum)
- Mevcut suite 1154 test + Slice 6a'da eklenen W5 testleri **yeşil** kalmalı

**Kabul kriteri:**
- Tüm test suite yeşil
- State-machine ve diğer view'lar için Tarayıcı re-probe değişmemiş (DOM count, edge count, port konum) → cross-view regression yok

### W5 — Visual Preview + Platform Owner onayı

**Görev:** Side-by-side flag-açık vs flag-kapalı.

**Tarayıcı re-probe checklist:**
| Metrik | Flag-kapalı (legacy) | Flag-açık (fix) | Geç/Kal |
|---|---|---|---|
| Aynı `d` paylaşan edge çifti (conjuge) | 3 | 0 | Geç |
| Aynı `d` paylaşan edge çifti (interfaces) | 14 | 0 | Geç |
| 0 port çifti aynı bbox (interfaces) | 6 | 0 | Geç |
| flows.sysml port offset | −55 px | 16-21 px aralığı | Geç |
| Edge etiketi çakışma sayısı (interfaces) | 27 | beklenir azalsın 🔍 | Bonus |
| Diğer view'larda DOM count değişikliği | — | 0 | Geç |

**Edge etiketi çakışmaları K1'in yan etkisi:** K1 düzelirse etiketler farklı pozisyonlara dağılır, çakışmalar otomatik azalır. Ama bu **bonus**, kabul kriteri değil.

**Platform Owner görsel onay (K5.c):** Sen Tarayıcı raporundaki "öncesi/sonrası" karşılaştırmasını incelersin, "evet düzeldi" onayı verirsin.

---

## 4. Checkpoint Yapısı

### CP-1 — Adım 0 sonrası kök neden raporu

**Kapsamı:** AG W1'i bitirir, K1+K2.2'nin gerçek müdahale noktasını **path:line + minimal repro** ile gösterir.
**Architect kontrolü:**
- Kök neden tek bir katmanda mı (frontend / ELK / both)?
- Scope brief'e sığıyor mu yoksa brief v1.1 mi gerekli?

**Bloklayıcı:** Geçmeden W2-W3'e geçilmez.

### CP-2 — Fix tamamlandı, regresyon yok

**Kapsamı:** W2+W3+W4 bitti, tüm test suite yeşil.
**Architect kontrolü:**
- W4 cross-view regresyon yok ✓
- AG self-report'ta sürpriz yok

**Bloklayıcı:** Geçmeden W5'e geçilmez.

### CP-3 — Tarayıcı re-probe + Platform Owner onay — **BLOKLAYICI**

**Kapsamı:** W5 tamam.
**Kabul kriteri (K5.a + K5.c):**
- Tarayıcı re-probe tablosu ✓ (yukarıdaki checklist'te tüm "Geç" satırlar)
- Platform Owner görsel onay ✓

**Bloklayıcı:** Geçmediği sürece Slice 6b kapanmaz, flag default-on yapılmaz.

---

## 5. Risk Profili + Honest-Gap'ler

### Risk: Orta

- **Frontend layout işi az tanıdık** (Faz 2'de çoğu iş backend transformer'da, frontend nadiren dokunuldu). Slice 4 emsali var ama küçük scope'tu.
- **ELK layout config'i değişimi cross-view etkili olabilir** — W4 regresyon testleri kritik.
- **Slice 6a kapanmadan başlatılamaz** — yeni renderer'ın cssClass sözleşmesi koruduğu varsayımı 6a'nın CP-3'ünde doğrulanmış olmalı.

### 🔍 Honest-gap'ler

1. **🔍 Edge etiketi 2× render (browser obs P6):** Tarayıcı sebebi bulamadı (text-outline efekti olabilir). Slice 6b kapsamı **dışı** — eğer fix yan etkisiyle düzelirse iyi, düzelmezse ayrı incelenir.
2. **🔍 İlişkiler (60) panel rakamı vs DOM 23 edge:** Tarayıcı raporladı. Muhtemelen "İlişkiler" composition + edge'leri toplam sayıyor. Slice 6b kapsamı **dışı** — UI metrik sorunu, layout değil.

### #21 Architect-tarafı tuzakları (§5.7)

- **Varsayım: "K1 fix ELK config'iyle çözülür"** → Adım 0'da kanıtlanacak. Eğer ELK yetmezse fix yöntemi (a)/(b)/(c) arasından AG seçer.
- **Varsayım: "Fix cross-view'ı kırmaz"** → W4 testleri bu varsayımı kapatacak.

---

## 6. AG İçin Adım 0 Keşif Beklentisi

1. **K1 + K2.2 kök neden:** Browser source debugger ile edge `d` ve port konum hesaplamasını trace et. Hangi dosya/satırın hesabı?
2. **ELK config'inin mevcut hali:** İnterconnection için özel parametre var mı? State-machine'de farklı mı? (Karşılaştırma kaynak olabilir.)
3. **Fix yaklaşım önerisi (W2/W3'te (a)/(b)/(c)):** AG hangisini seçtiğini sebep + minimal repro ile raporlar.

**Brief v1.1 tetiği:** Kök neden brief'te tahmin ettiğimden farklı katmanda çıkarsa (örn. backend transformer'da bir layout hint eksikse), brief revize edilir.

---

## 7. Bağlı Slice'lar

- **Slice 6a önkoşul** — kapandıktan sonra başlatılır.
- **Slice 7+** — Sonraki view porto'larında benzer layout sorunları çıkabilir. Slice 6b fix pattern'i emsal olacak.
- **Faz 2 ikinci tur sonu** — Tüm view'lar porto + kalibre edildikten sonra `bdd-transformer.ts` kaldırılabilir.

---

## 8. Disipline Hatırlatmaları

- **§8.2.1 Çağrı sitesi haritası:** Frontend kodu daha az aşinayız, `grep -rn` ile her dokunuş noktasının call graph'ını netleştir.
- **§5.5 Domain ayrımı:** Adım 0'da browser debugger gerekirse → Tarayıcı Claude'a route et (AG kendi domain'inden ne kadar çıkarabilirse o kadar).
- **§5.6 A6 Self-caught:** Fix sırasında "bu sebep aslında başka yerde gibi" hissi → DURMA, brief v1.1 paslat.

---

**Slice 6b brief v1.0 hazır.** Slice 6a CP-3 onayından sonra AG Adım 0 keşfine başlayabilir.

— Architect Claude
