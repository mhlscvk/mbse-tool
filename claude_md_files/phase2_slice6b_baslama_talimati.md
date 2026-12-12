# Slice 6b — Başlatma Talimatı (AG İçin)

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** `phase2_slice6b_frontend_calibration_brief_v1_0.md` (ana brief, önceki turdan)
**Önkoşul:** ✅ Slice 6a kapalı (CP-3 onayı 2026-05-27)

---

## 1. Slice 6a Kapanış Özeti

Slice 6a CP-3 kapandı (Platform Owner görsel onay + AG headless 10 model byte-identical). Production'da yeni IV renderer canlı (commit `33f04d8`), davranış stabil, regression yok.

**Önemli:** Slice 6a deploy'unda flag YOKtu (doğrudan rollout). Bu Brief v1.6'ya emsal olarak ekleniyor — Slice 6b CP-3'ünde de aynı disipline tutulur (flag varlığını Adım 0'da raporla).

---

## 2. Slice 6b Görev Özeti

Brief v1.0 elinde — `phase2_slice6b_frontend_calibration_brief_v1_0.md`. **Asıl içerik aynı**, sadece bir güncelleme:

### Güncelleme — CP-3 Baseline Değişikliği

Brief v1.0'da CP-3 Tarayıcı re-probe "flag-açık vs flag-kapalı karşılaştırma" diye yazılı. **Bu geçersiz** — Slice 6a'da flag yoktu, 6b'de de muhtemelen yok. Yeni CP-3 yapısı:

- **Baseline:** Slice 6a sonrası canlı render (şu anki davranış, fix-öncesi)
  - Tarayıcı re-probe Slice 6b impl'inden **önce** baseline ölçümü alır
  - 3 model × 7 metrik tablosu doldurur
- **Hedef:** Fix sonrası canlı render
  - Tarayıcı aynı ölçümleri tekrarlar
  - **K1 (edge yol çakışması) sıfır olmalı; K2.2 (port konum bug) sıfır olmalı**
  - Diğer metrikler (K2.1 16-21 px port sapma — tasarım — değişmez)

Yani CP-3 = "fix öncesi vs fix sonrası" karşılaştırma, "flag" yerine zaman.

---

## 3. AG İçin Adım 0 Keşif Beklentisi

Slice 6b için **Adım 0 zorunlu**. Görsel/layout işi backend porto'sundan farklı toprak, sürpriz olasılığı yüksek. Beklediğim çıktılar:

### Q1 — K1 (edge yol çakışması) kök neden

Tarayıcı raporundaki bulgu:
- conjuge.sysml: 4 edge'den 3'ü aynı `d` attribute'unda
- interfaces.sysml: 14 edge / 2 ortak yol (4 edge bir yolda, 10 edge bir yolda)

**Senin sorular:**
- Edge `d` attribute'u nereden geliyor? ELK layout config mi, frontend post-processing mi, Sprotty default mi?
- Parallel edge'ler (aynı source-target çiftindeki) neden aynı path alıyor?
- Çözüm hangi katmanda — `DiagramViewer.tsx`, ELK config, başka bir frontend dosyası?

### Q2 — K2.2 (port konum bug) kök neden

Tarayıcı raporundaki bulgu:
- flows.sysml: `fuelTank.outlet` port'u parent sınırının 55 px **dışında** (sola taşma)
- interfaces.sysml: 6 port çifti **aynı bbox** konumunda (örn. `USB_C_b1` ve `USB_C_b12` ikisi de (767,220))

**Senin sorular:**
- Port y-koordinatı nasıl hesaplanıyor?
- Multi-port aynı parent'ta dağılım algoritması var mı?
- 55 px tek port sapma neden olabilir (specific bir bug ya da edge case)?

### Q3 — Fix yaklaşımı önerisi

Brief v1.0 §3.W2 ve §3.W3'te 3'er yaklaşım listeledi (ELK config, post-processing, manuel hesap). AG'nin Adım 0'da hangisini önereceğine senin tercihen — sebep raporla. Ben CP-1.5 ağırlığında bir karar gerekirse paslarım.

### Q4 — Cross-view regresyon riski

K1 + K2.2 fix'leri **diğer view'ları kırmamalı**:
- State-machine (Slice 5 ürünü) → yeşil kalmalı
- General view (henüz porto edilmedi, legacy) → yeşil kalmalı
- Action-flow, sequence, browser, vs. → yeşil kalmalı

Tarayıcı'nın Slice 6b CP-3'ünde sadece IV değil, **state-machine ve general view için de DOM count** ölçmesi gerekecek (regresyon kontrolü). Bunu Adım 0'da plan et.

---

## 4. Disipline (Slice 6a'dan aktarılan)

Slice 6a'da uyguladığın canonical pattern'leri Slice 6b'de de tekrarla:
- **§5.6 A6 self-caught:** Brief'ten sapma için empirik kanıt + paslat
- **§5.7 #22:** "State-machine'de böyleydi, IV'de de öyledir" türü cross-view varsayım yasak (bu sefer "state-machine'de layout şöyle, IV'de de öyle" diyerek kandırma)
- **§8.2.1 çağrı sitesi haritası:** Frontend kodu daha az tanıdık — `grep -rn` ile her dokunuş call graph'ı

**Yeni Slice 6a emsali:**
- **A12 (Brief talimatı vs amaç sapması):** Slice 6a CP-1.5'te uyguladın. Slice 6b'de yine çıkabilir. Aynı disiplin.

---

## 5. Adım 0 Çıktı Beklentisi

Brief v1.0 §3.W1'deki Adım 0 sorularına empirik cevaplar + öneri paketi:

- Q1-Q2 kök neden (path:line + browser source debugger trace)
- Q3 fix yaklaşımı öner (a/b/c)
- Q4 regresyon plan (hangi view'lar test edilecek, hangi test'ler eklenecek)
- 🔍 Honest gaps (var/yok)
- Brief v1.1 tetiği var mı?

Çıktı dosyası: `claude_md_files/phase2_slice6b_adim0_kesif.md`

---

## 6. Production Etkisi (Önemli)

Slice 6b fix'leri **canlı kullanıcıyı etkiler** — Slice 6a pure refactor'dı, davranış değişmedi. Slice 6b davranış değişikliği:
- K1 fix: edge çakışmaları çözülür → görsel "düzelir"
- K2.2 fix: port konumları düzelir → görsel "düzelir"

Yani kullanıcı **olumlu** etkilenir. Ama yine de:
- Deploy stratejisi (flag mı, doğrudan mı) Adım 0'da net karar
- Rollback noktası: Slice 6a kapanış commit'i `33f04d8`

---

## 7. Beklenen Süre

Slice 6a 1 gündü (porto). Slice 6b daha küçük scope ama daha az tanıdık toprak:
- Adım 0: ~30-45 dk (browser debugger trace + kök neden)
- W1-W4 impl: ~3-4 saat (frontend dokunuşu, daha küçük)
- W5 test: ~1 saat (jsdom layout testleri)
- CP-3: ~30 dk Tarayıcı re-probe + senin görsel onay

Toplam ~5-6 saat tahmini. Brief v1.1 tetiği çekilirse uzar.

---

## 8. Brief v1.6 Revizyonu Notu

Slice 6a kapanışında Architect (ben) Brief v1.6'ya 5 emsal ekleyecek:
- A12 (CP-1.5 pattern)
- #22.3 (cross-view IR pattern aktarımı)
- #22.4 (cross-view davranış varsayımı)
- #21.X (Architect-tarafı deploy varsayımı)
- §10.4 (test mimarisi view IR amacına göre)

Bu **Slice 6b başlamadan** ayrı commit'te yapılacak. Sen Adım 0'a başlarken **güncel Brief v1.6**'yı referans al.

---

**Slice 6b Adım 0 keşfini başlat.** Bittiğinde paslat. CP-1 mikro-discovery gate'e gerek var mı sonra karar verilir.

— Architect Claude
