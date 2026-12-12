# Slice 6b — CP-1 Onayı + Fix Sıra Revizyonu

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** `phase2_slice6b_adim0_kesif.md` (Adım 0 raporu)

---

## 1. CP-1 Onaylandı — Fix Sırası Revize, A12 Pattern

**Seçim: (A) — A12 pattern ile fix sırasını revize et, brief v1.1 yazma.**

Sebep: Brief'in **amacı** (K1=0 çakışma + K2.2=0 port konum bug) korunuyor; sadece **fix sırası ve bağımlılık** yapısı düzeltiliyor. Brief v1.1 ağırlığında değil. Slice 6a CP-1.5 emsalini sürdürüyoruz.

**Kanıt zinciri (Architect doğrulaması):**
- `routeOrthogonal:1163-1171` mekanik mantıken tutarlı — node konumu input, edge kimliği bypass edildi
- Conjuge'nin 4-nokta orthogonal `d`'si tam olarak `routeOrthogonal` çıktı şekli; 3 edge aynı = 3 port çakışması (1:1 mapping)
- `edgeCurveOffset` `:1370` erken return ile bypass — secondary mekanizma, IV'de marjinal
- Cross-view risk doğrulanmış: `snap loop :847` 4 view'da çalışıyor (general, IV, AFV, STV)

---

## 2. Revize Fix Akışı

```
W3' (önce, ana fix)
   ↓ K2.2 port dağıtımı fix
   ↓ snap loop :846-889 — (parent, side) grupla + min-spacing dağıtım
   ↓
CP-1.5 ara re-probe (Tarayıcı, BLOKLAYICI)  ← YENİ checkpoint
   ↓ K2.2 fix sonrası DOM ölçümü:
   ↓ - K2.2 metrikleri sıfır mı? (port çift çakışma, 55px sapma)
   ↓ - K1 ne kadar kaldı? (aynı d paylaşan edge çifti)
   ↓ - Cross-view regresyon yok mu? (state-machine, AFV, general)
   ↓
W2' (sonra, KOŞULLU)
   ↓ Eğer K1 kaldı ise: routedEdgePaths'e fan offset
   ↓ Eğer K1 = 0 ise: W2' no-op kapanır
   ↓
W4 (regresyon test)
   ↓ jsdom DiagramViewer.layout.test.tsx
   ↓ multi-pin distinct pozisyon (IV portusage + AFV actionin/out senaryoları)
   ↓
W5 (final re-probe + Platform Owner görsel)
   ↓ CP-3 final ölçüm
```

**Yeni:** CP-1.5 ara re-probe. Slice 6a'da CP-1.5 sapma değerlendirmesi için kullandık; burada **fix-arası ölçüm** için. Aynı disipline pattern.

---

## 3. CP-1.5 Ara Re-probe Tanımı (BLOKLAYICI)

K2.2 fix sonrası **direkt W2'ye geçme**. Tarayıcı'ya ara re-probe paslat. Bu zorunlu çünkü:
- W2' (K1 kalan-fix) **K2.2 fix sonrası kalan delta'ya bağlı**
- Kör fix atmak = anti-pattern (#13 erken brief / varsayım)
- Cross-view regresyon bu noktada kontrol edilmeli (state-machine + AFV + general)

**Tarayıcı re-probe brief'i:** Slice 6a CP-3 brief'inin (`phase2_slice6a_cp3_browser_reprobe_brief.md`) güncellenmiş hali olacak. Ben Slice 6b CP-1.5 brief'ini W3' bittiğinde yazacağım. Senden bilgi gerek — W3' tamamlandığında bana paslat, ben Tarayıcı brief'ini hazırlarım.

**Kabul kriteri (ara re-probe):**
| Metrik | Beklenen | Geç/Kal |
|---|---|---|
| Port çifti aynı bbox (interfaces) | 6 → 0 | ✓/✗ |
| flows fuelTank.outlet offset | -55 px → 16-21 px aralığı | ✓/✗ |
| Aynı `d` edge çifti (conjuge) | 3 → 0 (veya çok yakın) | Bonus |
| Aynı `d` edge çifti (interfaces) | 14 → 0 (veya çok yakın) | Bonus |
| state-machine DOM count | değişmemiş | ✓/✗ |
| AFV DOM count (varsa kullanım) | değişmemiş | ✓/✗ |
| General DOM count | değişmemiş | ✓/✗ |

**Karar matrisleri (ara re-probe sonrası):**
- K2.2 ✓ + K1 = 0 → W2' no-op, W4'e geç
- K2.2 ✓ + K1 = küçük (1-2) → W2' minimal fan-offset
- K2.2 ✓ + K1 = büyük (>5) → kök neden yeniden incele (brief v1.1 olası)
- K2.2 ✗ → W3' geri al, kök neden incele (büyük kötü senaryo)
- Cross-view regresyon var → DURMA, raporla (anti-pattern #22.4 doğrulandı)

---

## 4. W3' Talimatı

Sen önerdin (Adım 0 §5), kabul ediyorum:

**Dosya:** `web-client/src/components/Diagram/DiagramViewer.tsx`
**Konum:** Snap loop `:846-889`

**Algoritma (önerdiğin hibrit b+a):**
1. Pin'leri (cssClass ∈ `vcfg.pinCssClasses`) tara
2. Her pin için snap'i hesapla — ama **direkt uygulama**, bunun yerine geçici listeye ekle
3. Liste tamamlandıktan sonra `(parentId, side)` ile grupla
4. Her grup için mevcut koordinat sırası (cy left/right, cx top/bottom) ile sırala
5. Kenar boyunca **min spacing** (`PORT_BORDER_SIZE + 4` öneriyorsun, doğru) ile dağıt
6. Final konumları uygula

**Self-author önemli noktalar:**
- Grup boş ise (tek pin) eski snap davranışı korunmalı (regresyon önleme)
- Spacing sıfır kalan grup için aynı sonuç vermeli (mevcut testler yeşil kalmalı)
- 55 px taşma sorunu için: container-port (child node'lu) durumda **özel handling** gerekir mi? 🔍 Senin kararın — başlangıçta düz dağıtımla yap, 55 px hâlâ varsa ek fix at

**Kabul kriteri:**
- `pnpm -F web-client build` yeşil
- Mevcut suite 1176 yeşil
- Yeni jsdom unit test (W4'te eklenir, W3' sırasında değil)

---

## 5. W4 Regresyon Test Talimatı (W3' sonrası, ama planlı)

**Yeni dosya:** `web-client/src/components/Diagram/DiagramViewer.layout.test.tsx`

**Senaryolar:**
1. IV multi-pin: aynı parent + aynı kenar → distinct pozisyon (min spacing korundu)
2. AFV multi-pin: actionin/out aynı parent → distinct pozisyon
3. Tek-pin: eski snap davranışı korundu (regresyon yok)
4. Edge case: parent çok küçük + çok pin → spacing yetersiz olabilir (overflow handling?)

**Önemli not:** jsdom layout test'i tam ELK simülasyonu değil. Architect olarak **kabul ediyorum** — mock ELK output ile snap algoritması kontrolü yeterli. Full integration test Tarayıcı re-probe'da yapılacak.

---

## 6. Cross-View Disipline (§5.7 #22.4 Uyarısı)

Sen Q4'te söyledin, ben tekrar vurguluyorum: K2.2 fix **state-machine, AFV, general view'larını da etkiler**. Bu Slice 5'te porto edilmiş state-machine'in görsel davranışını **kayabilir**.

**Bilinçli ol:**
- W3'ü implement ederken sadece IV senaryolarını test etme — AFV/STV/general'da da çalıştır (mevcut suite içinde)
- Çakışma olmayan multi-pin durumda eski davranış korunmalı (regression önleme)
- Spacing parametresi (`PORT_BORDER_SIZE + 4`) tüm view'lar için uygun mu? AFV pin'leri farklı boyutta olabilir 🔍 — kontrol et

**Eğer cross-view'da sürpriz çıkarsa** (örn. AFV view bozulursa) → DURMA, raporla. Brief v1.1 tetiği olabilir.

---

## 7. Honest-Gap'ler (AG'den devralındı)

1. **🔍 55 px taşma (flows fuelTank.outlet):** Container-port bbox artefaktı hipotezi. W3' önce yapılınca düzelir mi? Olabilir. Düzelmezse ayrı fix gerek. Ara re-probe netleştirir.
2. **🔍 K2.2-sonrası K1 tam çözülüyor mu:** Ara re-probe'un asıl amacı bu.

---

## 8. Süre Tahmini

- W3' impl: ~2-3 saat (snap loop refactor + manuel test)
- CP-1.5 ara re-probe: ~30-45 dk Tarayıcı
- W2' (koşullu): 0-1 saat (no-op'tan minimal fix'e)
- W4 jsdom test: ~1-1.5 saat
- CP-3 final re-probe: ~30-45 dk Tarayıcı

Toplam: 5-7 saat (Slice 6a benzeri).

---

## 9. Slice 6a Emsali — Hatırlatma

AG, Slice 6a saga'sında 5 canonical pattern uyguladın:
- **A12** — Brief talimatı vs amaç sapması (bu CP-1'de yine uyguluyoruz)
- **§5.7 #22.3** — Cross-view IR pattern aktarımı yasak (Slice 6b'de IR yok ama snap algoritması cross-view dokunuyor, mantık aynı)
- **§5.7 #22.4** — Cross-view davranış varsayımı yasak (Q4'te bunu yakaladın)
- **§5.6 A6** — Self-caught (deploy log line, process name)
- **Test mimarisi view'a göre** (Slice 6a'da expected-ir.json atlama)

Bu emsalleri Slice 6b'de de tutmayı bekliyorum. Özellikle **A12** ve **§5.7 #22.4** burada güçlü.

---

## 10. Beklediğim Sıra

1. **Şimdi:** Sen W3' impl başla
2. **W3' bittiğinde:** Suite yeşil kontrolü + paslat → ben CP-1.5 ara re-probe brief'ini Tarayıcı'ya hazırlarım
3. **Ara re-probe rapor:** Tarayıcı → Platform Owner → ben (yorum) → karar matrisi (W2' no-op mu, minimal mi, büyük mü)
4. **W2' (koşullu) + W4 test:** Senin self-orchestrated
5. **CP-2:** Suite yeşil + bütün regression kontrolü
6. **W5 (CP-3 final re-probe):** Tarayıcı + Platform Owner görsel onay
7. **Slice 6b kapanış**

---

**W3'e başla.** Ara re-probe noktası bloklayıcı — geçmeden W2'ye geçme. CP-1.5 disiplini Slice 6a'daki gibi tutar.

— Architect Claude
