# Slice 6b — W3' Deploy Onayı + CP-1.5 Sırası

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** W3' impl raporu (chat üzerinden)

---

## 1. Deploy Onayı — SEÇENEK (1) ŞİMDİ DEPLOY

**Karar:** Şimdi commit + deploy. Sonra ben CP-1.5 ara re-probe brief'ini yazıyorum, sen Tarayıcı'ya paslarsın.

**Sebep:** Identity property by construction — çakışmasız pin senaryolarında shift = 0, hiçbir şey değişmez. State-machine, AFV, general'da çakışan pin yoksa bu view'larda **matematik garanti** dokunulmuyor. Senin algoritma sanity check'in (`[220,220,246,246]` → `[203,223,243,263]`, min-gap 20, ortalama korundu) doğru. Web-client 135/135 yeşil identity'yi empirik doğrulayan ek kanıt.

Slice 6a emsalini sürdürüyoruz — AG impl + deploy birlikte, Architect Tarayıcı brief'i paralel yazar.

---

## 2. Commit Hazırlığı

**Önerilen commit mesajı:**
```
fix(web-client): Slice 6b W3' — port distribution along parent edges

DiagramViewer.tsx snap loop (:846-): two-pass algorithm replacing
single-pass nearest-side snap. Pins now grouped by (parent, side) and
distributed along the edge with min-gap (PORT_BORDER_SIZE + 4 = 20),
recentered on the original ELK mean.

Identity property (regression safety by construction):
- Single pin → shift = 0 → identity (no change)
- Already-spaced group (gap > 20) → forward-resolve identity → no change
- Only coincident pins get pushed apart

Targets K2.2 (port position bug — Tarayıcı browser observation report):
- interfaces.sysml: 6 port pairs at identical bbox → expected distinct
- flows.sysml: fuelTank.outlet -55 px offset → may resolve (🔍 container-port
  bbox artifact hypothesis, ara re-probe will verify)

K1 (edge path collision) is downstream of K2.2 per Adım 0 finding
(routeOrthogonal:1163-1171 derives path from node centers); CP-1.5 ara
re-probe will measure how much K1 remains after this fix → W2' conditional.

Refs: phase2_slice6b_adim0_kesif.md (CP-1 A12 pattern)
      phase2_slice6b_cp1_onay.md (fix order revision)
```

---

## 3. Deploy Adımları (Slice 6a Emsali)

1. Commit (yukarıdaki mesaj, pre-commit hook 1176 suite'i re-doğrulasın)
2. `git push origin master`
3. SSH Hetzner: `ssh root@65.109.134.254`
4. `cd /opt/systemodel && git pull origin master`
5. `pnpm -F @systemodel/web-client build` (W3' frontend, sadece web-client)
6. **Verify:** Web-client static asset'leri prod'a yansımış mı?
7. Slice 6a'da `pm2 restart diagram` yapmıştık — bu sefer frontend değişikliği, **PM2 process'leri etkilemez**, ama emin olmak için `pm2 restart api` (frontend serve edilen yer, varsayılan).
   - Yoksa NGINX serve ediyorsa ve cache var ise NGINX cache temizlenmesi gerekebilir 🔍
   - Slice 5 emsalinde web-client deploy'u nasıl yapıldıysa aynı pattern

Sen deploy detaylarını Slice 5'ten daha iyi bilirsin. **Bunu §5.6 A6 disipline'inde kullan** — beklenmedik bir adım çıkarsa raporla.

---

## 4. Deploy Sonrası Self-Verify

```bash
# (a) Web-client serve edildiğinden emin ol — versiyon header'ı, build timestamp:
ssh root@65.109.134.254 'ls -la /opt/systemodel/packages/web-client/dist | head'

# (b) Browser'da hard reload (tarayıcı cache'ini bypass), interfaces.sysml aç:
#     Beklenen: port'lar artık çakışık değil (göz ile ilk kontrol)

# (c) PM2 process'ler etkilenmiş mi (etkilenmemeli):
ssh root@65.109.134.254 'pm2 status'
```

**Kabul kriteri:**
- (a) Build artifact yeni timestamp
- (b) İlk gözlem: port çakışmaları çözülmüş gibi görünüyor (sayısal kanıt Tarayıcı turunda)
- (c) PM2 status değişmedi (frontend deploy backend'i etkilemez)

---

## 5. CP-1.5 Ara Re-probe Brief'i — Paralel Yazılıyor

Sen deploy ederken ben CP-1.5 ara re-probe brief'ini yazıyorum. AG'ye sen pasladıktan sonra **Tarayıcı'ya** (sen aracılığıyla) iletilecek.

Brief içeriği önizleme:
- **Ölçüm 3 model × 7 metrik** (Slice 6b CP-1 onayı §3'teki tablo)
- **Cross-view regresyon kontrolü** — state-machine, AFV (varsa), general DOM count
- **🔍 Honest-gap takip:** 55 px düzeldi mi (container-port bbox artefaktı)
- **Karar matrisleri** (K1 = 0 / küçük / büyük / cross-view regresyon var)

Brief deploy tamamlandıktan sonra Tarayıcı'ya paslanabilir.

---

## 6. Cross-View Regresyon Hatırlatma

Identity property tahmin değil garanti — ama Tarayıcı yine de doğrulamalı:

**Test edilecek view'lar (Tarayıcı re-probe için):**
1. **IV (`interconnection`)** — ana hedef, K2.2 çözüldü mü, K1 ne kadar kaldı
2. **State-machine** — Slice 5 ürünü, byte-identical kalmalı (Slice 6a'da da byte-identical kaldı)
3. **AFV (`action-flow`)** — pinCssClasses port + actionin/out içeriyor, en riskli
4. **General view** — pinCssClasses actionin/out, IV kadar yaygın değil ama kontrol şart

**Eğer hangi view'ları test edeceğine emin değilsen:** Slice 5'te state-machine porto'su test edilen aynı modeller (`sensor-systems`, `multi-root-part-states`, vb.) Slice 6b CP-1.5'te de yeniden ölçülmeli.

Tarayıcı brief'inde bunları detaylandıracağım.

---

## 7. Sıralı Akış (Önümüzdeki 1-2 saat)

```
ŞİMDİ:                  AG                          Architect
                        ───                         ─────────
                        commit + push + deploy      CP-1.5 brief yazımı
                        (paralel)                   (paralel)
                        ↓
                        deploy raporu  ─────────→   incele + brief tamamla
                                                    ↓
Platform Owner ←──────────────────────────────────  CP-1.5 brief pasla
↓
Tarayıcı'ya pasla
↓
re-probe turu (3 model × 2 fix-aşama × cross-view kontrolü)
↓
Tarayıcı raporu  ─────────────────────────────→    Architect analiz
                                                    ↓
                                                    karar matrisi
                                                    ↓ (K1 durumuna göre)
                                                    W2' no-op / minimal / büyük
```

---

## 8. Disipline Notları

- **§5.6 A6 self-caught:** Deploy adımlarında sürpriz (NGINX cache, frontend serve farkı) çıkarsa raporla
- **§5.7 #22.4 cross-view:** Identity property garanti **çakışmasız pin'ler için**. Çakışan pin'leri olan diğer view'lar (örn. AFV) varsa fix etkili. Tarayıcı kontrol edecek
- **Slice 6a emsali (5 pattern):** A12 yine uygulandı; sıradaki olası CP-1.5 sapması (örn. 55px ayrı fix gerekirse) için hazır ol

---

**Deploy + push + verify. Self-verify yeşilse paslat, ben Tarayıcı brief'iyle hazır olacağım.**

— Architect Claude
