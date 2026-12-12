# Slice 6b — CP-1.5 Sonuç Analizi + W2' Devam Talimatı

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** Tarayıcı CP-1.5 ara re-probe raporu (chat üzerinden)

---

## 1. CP-1.5 Verdict — Net Sonuç

| Aşama | Sonuç |
|---|---|
| K2.2 (port konum + 55px taşma) | ✅ **TAM ÇÖZÜLDÜ** (6→0 çakışma, -55→+24px, homojen dağıtım) |
| Cross-view regresyon | ✅ **SIFIR** (state-machine + GV identity korundu, port_overlap=0) |
| K1 (edge çakışma) | 🔴 **BÜYÜK ARTIK** (interfaces 14→12, conjuge 3→2) |

**Karar matrisinde konum:** "K1 büyük artık + cross-view regresyon yok"

**Adım 0 hipotezi çürüdü:** K1 K2.2'nin downstream'i değil, **bağımsız kök neden**. Tarayıcı kanıtı net — *"10 edge tek d string'i paylaşıyor, sadece label farklı"* → edge router port-konumundan değil **container-pair**'dan routing yapıyor (büyük olasılıkla `crossEdgePairs` collapse mekanizması — Adım 0 §Q1'de gördüğümüz `:804-807`).

---

## 2. Brief v1.1 Gerek YOK — A12 Güncellenmiş Kullanım

Karar matrisi "brief v1.1 olası" diyor, ama düşününce: **gereksiz**. Sebep:

- Brief v1.0 orijinal yapısı **K1 ayrı fix olarak** çerçeveliyordu (W2 = K1, W3 = K2.2)
- Adım 0'da AG "K1 K2.2 downstream'i, W2 koşullu" diye **hipotez** kurdu (A12 ilk uygulaması)
- CP-1.5 empirik çürütülmedi → **brief'in orijinal planına geri dön**
- A12 pattern güncellenmiş kullanımı: hipotez kurdun, empirik test ettin, çürüdü, **brief amacına geri dön**. Brief v1.1 ancak brief'in **amacı** değişirse gerekli (örn. K1 fix imkansızsa veya scope dışına çıkarsa).

**Bu Brief v1.6'ya eklenecek emsal:** *"A12 pattern hipotez çürümesi: AG bir bağımlılık/sapma hipotezi kurup empirik test ederse ve çürürse, brief'in orijinal planı geri devreye girer. Brief v1.1 ancak amaç değişirse gerek."*

---

## 3. W2' Talimatı — K1 Bağımsız Fix

Brief v1.0 §3.W2'ye geri dön. AG Adım 0'da üç yaklaşım listeledi:

**(a) `routedEdgePaths`'e fan offset ekle:** Aynı source-target node çiftindeki edge'leri perpendicular kaydır (`edgeCurveOffset` mantığını routed path'e uygula). En basit, en cerrahi.

**(b) ELK config:** Parallel edge routing parametresi (`elk.edgeRouting`, `elk.spacing.edgeEdgeBetweenLayers`). ELK seviyesinde çözüm.

**(c) Manuel hesap:** Edge `d` attribute'unu manuel offset'le, ELK çıktısını override.

**Karar AG'ye bırakıyorum** — Adım 0'da kod analizini sen yaptın, hangi yöntem en az invaziv olduğunu sen biliyorsun. Ama bir gözlem:

**Tarayıcı bulgusu yön gösteriyor:** *"10 edge tek d string'i paylaşıyor (`usbC.* → converter.*`)"* — bu **container-pair collapse** semptomu. Yani routedEdgePaths source-target node ID'lerini değil, **container pair**'a routing yapıyor. Eğer mekanizma `:804-807` `cross_${pairKey}` collapse ile aynıysa, **çözüm muhtemelen şuralarda:**

1. `crossEdgePairs.has(pairKey) continue` (`:804-807`) — ELK'ya cross-container edge'leri pair başına 1 kez veriyor, ama render zamanında her edge için **ayrı path** ister
2. `routedEdgePaths` map'i — `edge.id` keyli mi yoksa `pairKey` keyli mi? Eğer `pairKey` keyli ise tüm 10 edge aynı path'i alır
3. `edgeCurveOffset` (`:1015-1035`) zaten "aynı source-target çifti" için fan-offset yapıyor; routedEdgePaths'in erken return'ünden (`:1370`) sonra **uygulanmıyor** → fix: routed path için de fan-offset apply et

**Önerim (a) yaklaşımı:** `edgePath:1370` erken return sonrası **routed path'e de fan-offset** ekle. Mevcut `edgeCurveOffset` mantığını yeniden kullan. Minimal invaziv, mekanizma zaten kod tabanında var.

**Ama karar senin** — Adım 0'da kodu okudun, sen hangi mekanizmanın doğru çıkış noktası olduğunu daha iyi biliyorsun.

### Adım 0' (Yeniden Keşif) — Opsiyonel

Eğer W2' kararı için **K1 mekanizmasını derinleştirmek** gerekiyorsa, kısa bir mikro-discovery turu at:
- `routedEdgePaths` map'inin key'i ne?
- `routeOrthogonal(srcId, tgtId)` çağrılırken srcId/tgtId **port** mu **container** mı?
- `crossEdgePairs.has(pairKey) continue` mekanizması render'ı nasıl etkiliyor?

Bu **CP-1.5 sapması ağırlığında**: A12 yine, brief amacına bağlı. Çıktı: kök neden netleşir + fix yaklaşımı seçimi gerekçeli. Süre: ~30 dk.

**Eğer sezgin direkt yaklaşım (a)'ya yatkınsa**, mikro-discovery'ye gerek yok, doğrudan impl başla.

---

## 4. Diğer Honest-Gap'ler — Aksiyon

### 4.1 Port konum işaret değişimi (Tarayıcı §4 sonu)

**Durum:** Baseline -16/-21 px (parent dışında), fix sonrası +5/+8 px (parent içinde). Tarayıcı *"Architect karar noktası"* diye işaretledi.

**Architect kararı:** K2.1 tasarım "port-on-boundary" semantiği korunuyor (port yine sınıra yakın, sadece dış yerine iç tarafa straddle). Görsel olarak benzer. **Bu fix yan etkisi, kabul ediyorum, scope dışı sayıyorum.**

**Eğer Platform Owner görsel olarak sapma görürse** (CP-3'te), o zaman ek fix planlanır (snap straddle direction'ını koruyacak küçük revize). Ama önceden değil.

### 4.2 AFV fixture eksikliği

**Durum:** Tarayıcı AFV-zengin model bulamadı. SensorSystem AFV'sini denememiş.

**Architect kararı:** State-machine + GV regresyon kontrolü ✓ → AFV'de farklı davranış beklemek için sebep yok (identity property genel). **Slice 6b CP-3'te bu eksiği tekrar değerlendiririm** — Platform Owner AFV-zengin bir test modeli paslarsa kontrol ederiz. Şu an bloklayıcı değil.

### 4.3 Probe heuristic platform-spesifik

**Durum:** Brief'imdeki DOM selektörleri systemodel.com gerçek DOM'una uymadı.

**Architect mea culpa:** Bu **benim brief'imdeki eksiklikti**. Gelecek browser brief'lerde **pre-flight pas** ekleyeceğim: "İlk önce DOM yapısını kontrol et, selektörleri canlıya uyarla, sonra probe'ları çalıştır."

**Brief v1.6 emsali kayda alındı:** *"Tarayıcı brief'lerinde DOM selektörleri varsayım — pre-flight kontrolü zorunlu, AG/Architect gerçek DOM örneğini paslamadan brief'e gömmesin."*

---

## 5. Beklenen Sıralı Akış

```
ŞİMDİ:                       AG                          Architect
                             ───                         ─────────
                             W2' kararı:                 hazır
                             (a) direkt impl mi          beklemede
                             yoksa Adım 0' mikro-disc mi
                             ↓
                             [eğer Adım 0'] kök neden    [eğer onay] devam
                             ↓
                             W2' impl
                             ↓
                             W4 jsdom test
                             ↓
                             commit + push + deploy
                             ↓
                             paslat ──────────────────→  CP-3 final brief
                                                          ↓
Tarayıcı ←──────────────────────────────────────────────  pasla
re-probe (K1=0 hedef + cross-view sıfır delta)
↓
rapor ──────────────────────────────────────────────────→ analiz
                                                          ↓
                                                          (sonuç ideal)
                                                          ↓
Platform Owner görsel onay (CP-3.c)
↓
Slice 6b kapanış → Brief v1.6 revizyonu → Slice 7?
```

---

## 6. Disipline Notları

- **§5.6 A6 self-caught:** W2' impl sırasında "bu fix başka view'ı kırıyor gibi" hissi olursa DURMA, raporla. K1 fix'i AFV/STV'yi de etkileyebilir (routed edge tüm view'larda)
- **§5.7 #22.4 cross-view:** K2.2 fix identity by construction garantilemişti. K1 fix de aynı disiplin — çakışmasız edge'ler için identity korunmalı (zaten-ayrık `d`'ler için no-op)
- **A12:** Hipotez çürüdü, brief amacına geri dön. Bu canonical pattern artık güçlendi (Slice 6a'da resolveInheritedAttributes, Slice 6b'de K1-K2.2 bağımlılık)

---

## 7. Sıra

1. **Şimdi:** Sen karar ver — Adım 0' mikro-discovery mi (önerim: opsiyonel, sezgin (a) yaklaşımına yatkınsa direkt) yoksa direkt W2' impl mi
2. **W2' impl + W4 test:** Self-orchestrated
3. **Commit + push + deploy:** Slice 6a/6b deploy pattern'i (Nginx static SPA, PM2 dokunulmaz)
4. **Paslat → ben CP-3 final brief'i yazarım:** Tarayıcı'ya final re-probe (3 model + cross-view)
5. **Slice 6b kapanış:** K1=0 + Platform Owner görsel onay

---

**W2' başla.** Adım 0' yapacak mısın direkt impl mi paslat, ben oradan devam.

— Architect Claude
