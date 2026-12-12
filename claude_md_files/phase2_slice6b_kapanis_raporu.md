# Phase 2 Slice 6b — Kapanış Raporu

**Slice:** Phase 2 Slice 6b — IV frontend görsel/layout kalibrasyon (K1 + K2.2)
**Durum:** ✅ **KAPALI** (K1/K2.2 hedefleri için; Platform Owner onayı 2026-05-28)
**Author:** Architect Claude
**Production:** Commit `2a6fd8a` master, prod'da canlı
**Suite:** 1185/1185 yeşil (1154 + 31: 6 PO fixture + 9 pin-distribution + 16 IV porto)

---

## 1. Hedef ve Sonuç

| Hedef | Sonuç | Kanıt |
|---|---|---|
| K1 (edge yol çakışması) | ✅ ÇÖZÜLDÜ | interfaces 14→0, conjuge 3→0 (Tarayıcı CP-3) |
| K2.2 (port konum bug) | ✅ ÇÖZÜLDÜ | interfaces 6→0 çakışma, flows -55→+24px (Tarayıcı CP-1.5 + CP-3) |
| Cross-view regresyon | ✅ SIFIR | STV/GV/AFV identity korundu (Tarayıcı CP-3) |
| Bonus: GV'de K1 | ✅ azaldı | GV interfaces edge_dup 12→0 (view-bağımsız mekanizma) |

---

## 2. Saga Özeti

| Faz | Sonuç | Anahtar bulgu |
|---|---|---|
| Adım 0 | ✓ | Hipotez: K1 ⊂ K2.2 (downstream) — sonradan çürüdü |
| CP-1 | ✓ | A12: fix sırası revize (K2.2 önce), brief v1.1 yazmadan |
| W3' (K2.2 fix) | ✓ | snap loop iki-pass, (parent,side) grupla + min-gap dağıt |
| CP-1.5 ara re-probe | ✓ | K2.2 ✓ çözüldü, ama K1 büyük artık → hipotez çürüdü |
| Adım 0' mikro-discovery | ✓ | **Gerçek K1 mekanizması: dotted-path collapse** (parser usbC.a1→usbC) |
| W2' (K1 fix) | ✓ | offset===0 gate — unique edge orthogonal, bundled fan-curve |
| W4 | ✓ | pin-distribution.ts pure helper + 9 unit test |
| CP-2 | ✓ | 1185 yeşil |
| CP-3 | ✓ | Tarayıcı sayısal ✓ + Platform Owner görsel onay (kısmi — aşağıda) |

---

## 3. CP-3 Görsel Onayı — Kısmi (Önemli)

Platform Owner CP-3.c görsel onayında:
- **K1/K2.2 düzelmesi: ✓ ONAYLANDI** (edge'ler ayrı fan-curve, port'lar parent içinde, çakışma yok)
- **YENİ SORUN tespit edildi:** Interface def ↔ usage arası kodda-olmayan edge'leri (def iç port'ları system part usage'larına bağlanıyor)

**Karar:** Bu yeni sorun **Slice 6b scope DIŞINDA** — transformer/filter seviyesi semantik sorun, K1/K2.2 layout fix'inden bağımsız. Slice 6b **K1/K2.2 için kapanır**, yeni sorun **Slice 6c**'ye devredilir.

**Kritik gözlem:** Slice 6b bu sorunu **YARATMADI** — baseline'da da vardı (browser observation turunda `usbC.* → converter.*` stack'i görmüştük). K1 fix edge'leri ayırınca **daha görünür** oldu (eskiden 2 bundle'da gizliydi, şimdi 23 ayrı edge → yanlış edge'ler tek tek görülüyor). Yani K1 fix doğru çalıştı, altında yatan semantik sorunu açığa çıkardı. **Regresyon değil.**

---

## 4. Devredilen — Slice 6c

**Bug-IV-DEF-USAGE-01:** Interface definition'ın iç port'ları (converter.a1 vb.) ile system part usage'ları (device.usbC vb.) arasında kodda-olmayan edge üretimi.

- Slice 6c discovery brief'i yazıldı: `phase2_slice6c_discovery_brief.md`
- Platform Owner aşamalı yaklaşım (α) onayladı: önce yanlış edge kaldır, sonra doğru usage gösterimi
- Hem IV hem GV'de görünüyor → paylaşılan katman (transformer/filter veya frontend)

---

## 5. Brief v1.6'ya Eklenecek Emsaller (Slice 6b — 3 yeni)

### Emsal #6 — A12 Hipotez Çürümesi (kanıt-yönelimli re-discovery)

**Durum:** AG Adım 0'da "K1 ⊂ K2.2" hipotezi kurdu (mekanik kanıt sağlamdı). A12 ile fix sırası revize edildi. CP-1.5 empirik testi hipotezi **çürüttü**. AG kör yeni hipotez kurmadı — **Adım 0' mikro-discovery** yaptı, gerçek mekanizmayı (dotted-path collapse) buldu, brief'in orijinal planına döndü.

**Canonical pattern:**
> A12 hipotez çürümesi: AG bir hipotez kurup A12 ile saparsa ve empirik test çürütürse, **kör yeni hipotez kurma — re-discovery yap**. Brief'in orijinal planına dönüş **kanıt-yönelimli** olmalı (yeni empirik keşif + gerekçe). Hipotez kurmak başarısızlık değil; kanıtla düzeltmek olgunluk.

### Emsal #7 — Browser Brief DOM Selektör Pre-flight

**Durum:** Architect'in CP-1.5 browser brief'indeki DOM selektörleri (`g.sprotty-edge`, `[class*="portusage"]`) systemodel.com gerçek DOM'una (`data-node-id="usage__X_Y"`, `def__X`, `pkg__X` şeması) uymadı. Tarayıcı adapte etti, raporladı.

**Canonical pattern:**
> Browser brief'lerinde DOM selektörleri **varsayım** — Architect gerçek DOM örneğini görmeden brief'e gömmesin. Pre-flight: Tarayıcı önce DOM yapısını kontrol eder, selektörleri canlıya uyarlar, sonra probe çalıştırır. İdeal: AG/Tarayıcı gerçek DOM şemasını bir kez paslar, probe library sabitlenir.

### Emsal #8 — Identity-by-Construction (cross-view safety matematik garantisi)

**Durum:** W3' (port distribution) ve W2' (edge fan) fix'leri **çakışmasız durumda no-op** olacak şekilde tasarlandı:
- W3': tek pin / zaten-aralıklı grup → shift=0 → identity
- W2': offset===0 (unique edge) → orthogonal route korunur → identity

Bu sayede cross-view regresyon **tahmin değil matematik garanti** oldu (Tarayıcı CP-3 empirik doğruladı).

**Canonical pattern:**
> Cross-view etkili fix'ler **identity-by-construction** tasarlanmalı: değişiklik sadece "sorunlu" durumda tetiklenir, "sağlıklı" durumda no-op. Bu, cross-view safety'yi tahminden matematik garantiye çevirir. Pure helper'a çıkar (test edilebilir) + identity case'leri unit test et.

---

## 6. Production Durumu

- **Commit:** `2a6fd8a` master, prod'da
- **Davranış:** K1/K2.2 düzeldi (olumlu kullanıcı etkisi), interface def/usage sorunu kaldı (Slice 6c)
- **Rollback noktası:** `33f04d8` (Slice 6a kapanış) — ihtiyaç olmaz
- **Frontend deploy:** NGINX static SPA, PM2 dokunulmadı

---

## 7. Disipline Sentezi

Slice 6b, Slice 6a'nın 5 pattern'ine 3 yeni ekledi (toplam 8):
- A12 hipotez çürümesi (kanıt-yönelimli re-discovery)
- Browser brief DOM selektör pre-flight
- Identity-by-construction

AG olgunluk seviyesi 5 sürdürüldü:
- Adım 0' mikro-discovery (hipotez çürümesini dürüstçe kabul + re-discovery)
- Deploy inisiyatifini almama (flag yok = canlı, Platform Owner kararı)
- §5.6 A6 self-caught (pm2 restart gereksizliği)
- Pure helper extraction (pin-distribution.ts test edilebilirlik)

**Slice 6c'ye aynı disiplinle devam.**

---

**Slice 6b kapalı (K1/K2.2). Slice 6c (interface def/usage) discovery başladı.**

— Architect Claude, Slice 6b kapanış
