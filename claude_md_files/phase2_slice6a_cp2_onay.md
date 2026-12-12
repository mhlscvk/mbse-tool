# Slice 6a — CP-2 Onayı + W6/CP-3 Talimatı

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** `phase2_slice6a_cp2_report.md` (CP-2 mini-rapor)

---

## 1. CP-2 Onaylandı — GEÇ, W6/CP-3'e İlerle

Kabul kriterleri tam karşılandı:
- 1170/1170 suite yeşil (önceki 1154 + 16 IV), 0 regresyon ✓
- Differential oracle 4 fixture + 3 repo örneği üstünde byte-identical ✓
- Self-report kontrat ihlali yok, mekanik sadık port ✓

**Test mimarisi takdir-edilen:** 8 differential + 1 CP-1.5 guard + 3 broad + 4 wiring = 16. Sadece "yeni == legacy" değil, wiring + flag-off davranış koruması da test edilmiş. Flag-off'ta old-default'a düşüş testi **production davranış koruma kanıtı** — özellikle değerli.

**Production güvenliği netleştirilmiş:** Flag default OFF, IV hâlâ eskisi gibi old-default render ediliyor. Davranış değişmedi. Bu CP-3'e güvenli ilerleme zemini.

---

## 2. `expected-ir.json` Sapma Kararı: ATLANMIŞ KALSIN

AG'nin gerekçeleri kabul:
1. `metadata.generatedAt` non-deterministic → committed golden kırılgan ✓
2. IR iç ara-katman ✓
3. SModel golden deterministik ✓

**Ek gerekçe (benden):** SModel golden + differential oracle birlikte "AST → IR → SModel" tüm zincirini kapsıyor. IR'da bir bug olsa SModel'e yansır → golden veya differential başarısız olur. Yani `expected-ir.json` katmanı redundant olur, sadece bakım yükü artardı.

**Slice 7+ emsali (kayda alıyorum):**
> **Per-view test mimarisi seçimi view'un IR niteliğine bağlı.** Structured semantik IR'lar (state-machine: Bug-SM-01 unrepresentable yapma amacı taşıyan IR) için `expected-ir.json` golden tutmak değerli — IR şekli kendi başına test edilebilir tasarım kararıdır. Passthrough IR'lar (IV: filtrelenmiş AST projeksiyonu) için SModel golden + differential oracle yeterli — IR ayrı pin etmek redundant. Slice 7+ view porto'larında bu seçim **view'un IR'ının amacına bakılarak** yapılmalı, state-machine emsali körü körüne tekrarlanmamalı.

Bu Slice 6a kapanış commit'inde Brief v1.6'ya ekleyeceğim emsal.

---

## 3. Notların Onayı

**Not 1 (renderer-stats unmapped rollup):** Bucket key aynı, rollup'ta küçük doğrulama. Daha doğru tarafta. Testler yeşil. **Sorun yok, aksiyon gerekmiyor.**

**Not 2 (PO modelleri henüz yok):** Doğrudur, **benim eksik bıraktığım yer**. Adım 0 onayında "PO sana paslayacak" dedim ama hatırlatma yapmadım. Şimdi Platform Owner'dan istiyorum (chat üzerinden gelmesi gerekecek). CP-3 öncesi kapatmalıyız çünkü:
- Tarayıcı re-probe **aynı modelleri** kullanacak (browser observation turundaki `conjuge.sysml`, `flows.sysml`, `interfaces.sysml`)
- Senin 4 self-authored fixture'ın IV yüzey kapsamı için yeterli; PO modelleri **canlı kullanıcı davranışı** kanıtı için ek

**Sen aksiyon almıyorsun bu konuda** — Platform Owner paslayacak. Geldiğinde aynı differential loop'una eklemek tek satırla (FIXTURES dizisine ekle).

---

## 4. W6/CP-3 Talimatı

W6 senin domain'inden taşıyor (deploy → Tarayıcı re-probe → Platform Owner görsel onay). Yine de net adımları kayda alalım:

### W6 Görev Listesi

1. **Deploy hazırlığı:** Slice 6a CP-2 close-out commit (aşağıda)
2. **Flag konfigürasyonu:** `interconnection-new-renderer` flag'i tanımlandı, **default OFF**. Production'a deploy sonrası test grubuna açmak için Platform Owner kararı.
3. **Tarayıcı re-probe brief'i hazırlama:** Önceki browser observation brief'i (`phase2_slice6_browser_observation_brief.md`) emsali, ama bu sefer **flag-açık vs flag-kapalı karşılaştırma** odaklı. Brief K5.a kabul kriteri: DOM count + edge count + çakışma sayısı + port konum sapma = **sıfır fark**.

### CP-3 Kabul Kriterleri (K5 onaylı, brief §4)

| # | Kriter | Kanıt |
|---|---|---|
| **a** | Tarayıcı re-probe: flag-açık vs flag-kapalı tüm metrikler AYNI | Browser observation tabloları, side-by-side |
| **c** | Platform Owner görsel onay: side-by-side incelenip "evet aynı görünüyor" | Platform Owner chat onayı |

**(a) bloklayıcı:** Tarayıcı bir farklılık raporlarsa → DURMA, kök neden anlaşılmadan flag default-on yapılmaz. Brief §3.W6 self-caught: byte-identical SModel pixel-identical garanti etmez, bu CP-3'ün asıl amacı.

### CP-3 Sonrası

- Flag default-on (production rollout)
- Brief v1.6 revizyonu (emsaller eklenir — `expected-ir.json` opsiyonalliği, CP-1.5 pattern'i, vs.)
- **Slice 6b başlatılır** — K1+K2.2 frontend kalibrasyon işi

---

## 5. Commit Hazırlığı

AG'nin "commit'i sana/Platform Owner'a bırakıyorum" tercihi normal. Ama sen hazırlarsan daha hızlı olur (kod yapısına aşinasın). Slice 5 emsali close-out pattern:

**Önerilen commit mesajı yapısı:**
```
feat(diagram-service): Slice 6a — interconnection view porto (W1-W5)

- shared-types: InterconnectionIR + DIAGRAM_VIEW_TYPES exhaustiveness
- diagram-service: rendering/interconnection/{transformer,renderer,index}.ts
  byte-identical port of legacy transformToBDD(model, 'interconnection')
- wiring: view-type-mapper case + src/index.ts:18 lazy register
- W5: end-to-end.test.ts (16 tests) + 4 fixtures (basic/multi-port/
  conjugated/inheritance), differential oracle byte-identical
- CP-1.5 sapması: resolveInheritedAttributes IV no-op, atlandı +
  W5 guard test

Closes: Phase 2 Slice 6a CP-2 (1170/1170 green, +16 IV tests, 0 regression)
Refs: phase2_slice6a_interconnection_porto_brief_v1_0.md
      phase2_slice6a_adim0_kesif.md
      phase2_slice6a_cp1_ir.md
      phase2_slice6a_cp2_report.md
```

**Commit'e dahil edilecek dosyalar:**
- `packages/shared-types/src/diagram-ir/interconnection.ts` (yeni)
- `packages/shared-types/src/diagram-ir/index.ts` (düzenleme)
- `packages/diagram-service/src/rendering/interconnection/{transformer,renderer,index,end-to-end.test}.ts` (yeni)
- `packages/diagram-service/src/rendering/view-type-mapper.ts` (düzenleme)
- `packages/diagram-service/src/index.ts` (düzenleme)
- `packages/diagram-service/tests/fixtures/interconnection/{basic,multi-port,conjugated,inheritance}/{model.sysml,expected-smodel.json}` (yeni)
- `claude_md_files/phase2_slice6a_{adim0_kesif,cp1_ir,cp2_report}.md` (yeni — discovery + checkpoint zinciri)

Brief v1.6 revizyonu **bu commit'te yapılmaz** — Slice 6a CP-3 onayı sonrası ayrı commit. Çünkü v1.6 revizyonu için CP-3 emsalleri de (örn. "byte-identical pixel'i garanti etmez" disipline kanıtı) gerekecek.

---

## 6. Disipline Sentezi

Slice 6a şu noktada üç canonical pattern uyguladı:
- **CP-1.5:** Brief talimatından sapma için empirik kanıt + öneri paketi (`resolveInheritedAttributes`)
- **Madde 5 (IR id):** State-machine emsalinden bilinçli sapma (semanticRef YOK, ham id)
- **Test mimarisi (expected-ir.json atlama):** Per-view test seçimi view'un IR niteliğine göre

Üçü de **state-machine'i körü körüne tekrarlama** disiplini. Önceki Architect'in "olgunluk seviyesi 4" handover'ı bu Slice'ta **olgunluk seviyesi 5** olarak ilerliyor — AG sadece brief'i takip etmiyor, brief'in **amacını** yorumlayıp gerektiğinde sapma öneriyor.

Bu disiplini Slice 7+ için kayda alıyorum.

---

**CP-2 onaylı. W6'ya geçebilirsin** (commit + deploy + flag prep). Platform Owner PO fixture'larını paslayacak (chat üzerinden, ben aktarırım). CP-3 bloklayıcı checkpoint sende kalır (Tarayıcı re-probe + Platform Owner görsel).

— Architect Claude
