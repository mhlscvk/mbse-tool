# Slice 6b CP-3 — Final Re-Probe Brief

**Slice:** Phase 2 Slice 6b — IV görsel/layout kalibrasyon kapanış doğrulaması
**Brief türü:** Browser final re-probe (Brief v1.6 §5.1, §5.2.1)
**Tarih:** 2026-05-27
**Devralan:** Tarayıcı Claude
**Önkoşul:** ✅ W2' + W4 deploy edilmiş (commit `2a6fd8a`), production'da canlı
**CP-3 durumu:** Bloklayıcı — bu rapor + Platform Owner görsel onay Slice 6b'yi kapatır
**Önceki ölçümler:** browser_observation (baseline), CP-1.5 ara re-probe (W3' sonrası, W2' öncesi)

---

## 1. Görev Özeti

W2' (K1 — edge fan) ve W3' (K2.2 — port dağıtım) **ikisi de** canlıda. Bu üç-aşama testin son turu:

| Aşama | Ne ölçüldü |
|---|---|
| **Baseline** (browser_observation) | Slice 6b öncesi — K1/K2.2 sorunları kayıt altında |
| **CP-1.5** (W3' sonrası) | K2.2 ✓ çözüldü, K1 büyük artık (bağımsız) |
| **CP-3 (BU TUR)** | K1 + K2.2 ✓ çözüldü mü tam doğrulama + cross-view regresyon kontrolü |

**Beklenen sonuç:** Hem K1 hem K2.2 sıfır delta (baseline'a göre tam çözüm), cross-view regresyon sıfır.

---

## 2. Test Edilecek View'lar ve Modeller

CP-1.5 turunda kullandığın aynı setup. Pre-flight DOM selektör adaptasyonun (`data-node-id`, `usage__X_Y` şeması) zaten geçerli.

| View | Risk Profili | Model(ler) |
|---|---|---|
| **IV** | Ana hedef | `conjuge.sysml`, `flows.sysml`, `interfaces.sysml` |
| **State-machine (STV)** | W2' offset===0 identity garantisi | `SensorSystem.sysml`, `Paralel_Durumlar` |
| **General (GV)** | Identity by construction | `interfaces.sysml` GV, `Baglantilar_ve_Arayuzler` GV |
| **AFV** | Eğer erişebilirsen — CP-1.5'te eksikti | İmkân varsa Slice 5 AFV fixture'ından bir model |

---

## 3. Ölçüm Probe'ları

CP-1.5'te kullandığın aynı 5 probe — DOM şemasına adapte edilmiş hali. Tekrar yazmama gerek yok, hazır script'lerini kullan.

1. DOM count (node + edge)
2. Edge `d` çakışma sayısı + listesi
3. Port konum sapma (parent bbox referansla)
4. Çakışan port çifti (aynı cx,cy)
5. Edge label çakışma sayısı

---

## 4. Karşılaştırma Tablosu (Per Model — Üç Aşamalı)

### IV: conjuge.sysml

| Metrik | Baseline | CP-1.5 (W3') | **CP-3 (W2'+W3')** | Hedef | Durum |
|---|---|---|---|---|---|
| Node count | 12 | 12 | ? | = 12 | — |
| Edge count | 4 | 4 | ? | = 4 | — |
| Duplicate `d` çifti | 3 | 2 | ? | **0 (K1 → 0)** | — |
| Çakışan port çifti | 0 | 0 | ? | = 0 | — |
| Port konum | homojen değil | 7-44 px (içeride) | ? | = (CP-1.5 ile aynı) | — |
| Edge label çakışma | 2 | 0 | ? | ≤ 0 | — |

### IV: flows.sysml

| Metrik | Baseline | CP-1.5 (W3') | **CP-3 (W2'+W3')** | Hedef | Durum |
|---|---|---|---|---|---|
| Node count | 13 | 13 | ? | = 13 | — |
| Edge count | 2 | 2 | ? | = 2 | — |
| fuelTank.outlet offset | -55 px | +24 px (içeride) | ? | = (CP-1.5 ile aynı) | — |
| Duplicate `d` | (yok, sadece 2 edge) | — | ? | 0 | — |
| Edge label çakışma | 5 | 0 | ? | ≤ 0 | — |

### IV: interfaces.sysml (KRİTİK — en büyük K1 sorunu)

| Metrik | Baseline | CP-1.5 (W3') | **CP-3 (W2'+W3')** | Hedef | Durum |
|---|---|---|---|---|---|
| Node count | 38 | 38 | ? | = 38 | — |
| Edge count | 23 | 23 | ? | = 23 | — |
| Duplicate `d` çifti | 14 (2 yolda) | 12 (2 yolda: 10× + 4×) | ? | **0 (K1 → 0)** | — |
| Çakışan port çifti | 6 | 0 | ? | = 0 | — |
| Port konum (30 port) | -16 ila -21 px (dışarıda) | 5-8 px (içeride) | ? | = (CP-1.5 ile aynı) | — |
| Edge label çakışma | 27 | 6 | ? | **belirgin azalmalı** (K1 yan etkisi) | — |

**🔴 Kritik kabul kriteri:** interfaces.sysml `Duplicate d çifti = 0`. Bu W2' fix'in **ana hedefi**. Eğer hâlâ artık varsa W2' tutmamış demektir, kök neden yeniden incele.

---

## 5. Cross-View Regresyon Kontrolü (W2' Identity Garantisi)

W3' identity by construction CP-1.5'te kanıtlandı. **W2' aynı garanti vermeli:** `offset === 0` (unique edge) için orthogonal route korunur, sadece `offset !== 0` (bundled edge) için fan-curve.

| View / Model | Metrik | Baseline / CP-1.5 | **CP-3** | Hedef |
|---|---|---|---|---|
| **STV: SensorSystem** | Node + edge count | 18, 9 | ? | = (W2'+W3' identity ✓) |
| **STV: SensorSystem** | Duplicate `d` çifti | 0 | ? | = 0 (regresyon yok) |
| **STV: SensorSystem** | Çakışan port çifti | 0 | ? | = 0 |
| **STV: Paralel_Durumlar** | Node + edge count | 8, 5 | ? | = |
| **STV: Paralel_Durumlar** | Duplicate `d` çifti | 0 | ? | = 0 |
| **GV: interfaces.sysml** | Node + edge count | 38, 23 | ? | = (identity model) |
| **GV: interfaces.sysml** | Duplicate `d` çifti | 12 (IV ile aynı baseline) | ? | **azalmış mı yoksa = mi?** |
| **GV: Baglantilar_ve_Arayuzler** | Node + edge count | 23, 16 | ? | = |
| **GV: Baglantilar_ve_Arayuzler** | Duplicate `d` çifti | 1 | ? | ≤ 1 (azalabilir) |
| **AFV** (varsa) | Node + edge count | (Slice 5 baseline) | ? | = |
| **AFV** (varsa) | Çakışan port çifti | 0 | ? | = 0 |

**Önemli not:** GV'de `interfaces.sysml` modeli CP-1.5'te de 12 duplicate gösteriyordu (IV ile aynı). W2' fix **GV'de de etkili olmalı** (mekanizma view-bağımsız, edge çakışmaları parser collapse'inden geliyor). Bu **fix yan etkisi** ama **olumlu** — GV'de de iyileşme bonus.

---

## 6. Karar Matrisleri (Architect İçin)

Tablo bana paslanacak rapor için. Tarayıcı sadece **ölç + verdict ata**, karar verme.

| Senaryo | Tarayıcı verdict | Architect aksiyonu |
|---|---|---|
| **K1 = 0** + K2.2 = 0 + cross-view sıfır delta | **✓ İdeal — CP-3.a GEÇTİ** | Slice 6b kapanış zinciri başlar |
| K1 küçük artık (1-2 duplicate) + K2.2 = 0 + regresyon yok | **🟡 Kısmi başarı** | Architect: kapanış kabul edilebilir mi karar verir; veya küçük ek fix |
| K1 büyük artık (>3 duplicate) | **🔴 W2' tutmadı** | Kök neden yeniden incele, brief v1.2 olası |
| Cross-view regresyon var (STV/GV count değişti) | **🚨 Identity ihlali** | DURMA, AG'ye hemen ilet — W2' offset===0 gate'i tutmamış |
| K2.2 geriledi (CP-1.5'te ✓ idi, şimdi sorun) | **🚨 W2' W3'ü kırmış** | DURMA, AG'ye hemen ilet |
| GV/AFV beklenmedik iyileşme | **✓ Bonus** | Olumlu, rapor edilsin (Slice 6b yan etki) |

---

## 7. Çıktı Formatı

```
# Slice 6b CP-3 — Final Re-Probe Raporu

## §1 — IV Ölçümleri (Üç Aşamalı Karşılaştırma)
### conjuge.sysml [baseline → CP-1.5 → CP-3]
### flows.sysml
### interfaces.sysml (kritik — duplicate d hedef 0)

## §2 — Cross-View Regresyon (Identity Garantisi)
### State-machine modelleri
### General view modelleri
### AFV (varsa)

## §3 — Verdict (Karar Matrisi tablosundan satır seç)

## §4 — Honest Gaps (🔍)
- Beklenmedik bonus iyileşmeler (GV'de K1 azaldı mı?)
- AFV fixture hâlâ eksik mi?
- Diğer gözlemler

## §5 — Screenshot'lar
[3 IV + cross-view bir-iki örnek + console output]
```

---

## 8. Disipline

- **§5.1, §5.2.1:** Ölçülebilir kriter — DOM count, bbox, querySelector. Yorum yok
- **§10.5 Pattern A:** Belirsizlik 🔍, hipotez yok
- **§5.5:** Tarayıcı sadece **eşitlik / değişim** ölçer; "güzel/kötü" Platform Owner görsel onayında

**Yapma:**
- W2' fix'in "doğru" olduğunu varsay — empirik sonuçtan emin ol
- Cross-view'da "muhtemelen değişmemiştir" geç — empirik ölç
- Görsel yorum

**Yap:**
- Üç-aşamalı tablo (baseline → CP-1.5 → CP-3), her satır net sayı
- Cross-view DOM count empirik kontrol
- 🔴 / 🟡 / ✓ verdict ata, karar matrisine göre

---

## 9. Beklenen Süre + Süreç

- **Süre:** ~45-60 dk (CP-1.5'te yaptığın iş + final tur, %20 daha az çünkü pre-flight script'leri hazır)
- **Çıktı:** Markdown rapor + 5-7 screenshot

**Rapor sonrası akış:**
1. Sen Architect'e (bana) ilet
2. Karar matrisi analiz (Architect)
3. **İdeal verdict ise:** Platform Owner görsel onay turuna geç (CP-3.c)
4. Platform Owner side-by-side fix-öncesi vs fix-sonrası inceleyip "evet düzeldi" derse → Slice 6b kapanış commit
5. Brief v1.6 revizyonu (5+ canonical pattern entegrasyonu)
6. Slice 7 hazırlığı (genel view porto adayı)

---

**Final ölçüm.** Beklenen K1 + K2.2 sıfır delta. Cross-view identity korunmuş. Bonus iyileşmeler (GV'de K1) varsa olumlu raporla.

— Architect Claude
