# Faz 1 Slice 2d.2 — View-Filter Integration — Brief v1.1

**Brief versiyonu:** v1.1 (AG discovery + POC + Platform Owner görsel ön-kabul sonrası)
**Tarih:** 2026-05-24
**Author:** Architect Claude
**Önceki sürüm:** `renderer_refactor_phase1_slice2d2_brief.md` (v1.0, commit `7df6cc6`)
**Discovery raporu:** AG raporu (`Slice 2d.2 — Discovery + Pre-impl POC Raporu`, Architect-tarafında bu brief'e entegre edildi)
**DP2 görsel ön-kabul:** Platform Owner (Muhlis) lokal POST vs prod PRE karşılaştırması — **KABUL**
**Tahmini kalan süre:** ~15 dk brief v1.1 (bu doc) + ~1.5 saat impl + ~30 dk deploy/dogfood = ~2.5 saat

---

## 1. v1.0 → v1.1 Değişiklikleri

AG discovery + POC + Platform Owner görsel ön-kabul üç önemli netleştirme getirdi:

### Değişiklik 1: "Pure double-filter cleanup" hipotezi yanlış (DP1)

v1.0 §2: "Legacy filter cleanup: `bdd-transformer.ts:616` `applyViewFilter` çağrısı kaldırılır." → AG kanıtladı: **kaldırılamaz.** 59 test (`view-filters.test.ts` pipeline helper + `bdd-transformer.{test,state,robustness,new-features,audit}.test.ts` + `end-to-end.test.ts`) bu filter call'ına bağlı.

**Architect hatası tekrarı:** Slice 2d.3 v1.0'da Sprotty varsayımı = kod okumadan iddia. v1.0 §2'de double-filter cleanup iddiası = test bağımlılıkları kontrol etmeden iddia. Lesson #1 aynı, üçüncü kez tekrarlandı.

→ Karar: **DP1 = (b) New-path-only filter.** `pipeline.ts:95` öncesi filter ekle, `bdd-transformer.ts:616` dokunulmaz. Asimetri **output seviyesinde** çözülür (her iki path filtered model verir), call-site seviyesinde kalır (Faz 2'de legacy kaldırılınca doğal olarak çözülür).

### Değişiklik 2: DP2 görsel ön-kabul — KABUL

AG POC ampirik kanıtı: filter sensor-systems'te `pseudo-initial__on` + `comp__on_to_pseudo_initial` + `edge__on_initial_to_normal` siliyor. **AG hipotezi:** "POST'ta `Normal'in On'un initial sub-state'i` bilgisi görsel olarak kayboluyor."

**Platform Owner görsel karşılaştırması (sensor-systems STV, side-by-side PRE production vs POST localhost:5173):** **İki render birebir aynı görünüyor.**

**Kritik keşif:** Mevcut yeni renderer `pseudo-initial__on`'u (sub-state için initial daire) **zaten çizmiyor**. Sadece `pseudo-initial__top` üst seviye için çiziliyor. Filter onu IR'dan siliyor ama silinen şey zaten görünmüyordu → **görsel etki sıfır**.

**Anlamı:**
- AG'nin DP2 yorumu IR seviyesinde doğruydu, görsel seviyede no-op
- Mimari iyileşme (View-First output seviyesinde tamamlanma) net
- Sensor-systems görsel davranışı **DEĞİŞMİYOR**
- Slice 2d.2 "iyi cinsten" slice: scope cleanly bounded, görsel nötr, mimari iyileşme

**Operating model nüansı (brief v1.4'e gidecek):** Yeni operating model'de Tarayıcı Claude görsel otorite — **ama IR seviyesinde tutarlı görünen değişiklik görsel seviyede no-op olabilir.** Bu nedenle subjektif görsel kararlar **gerçek render üzerinde** yapılmalı, IR diff'ten extrapolation yapılmamalı.

### Değişiklik 3: DP3 görsel preview yöntemi

DP3=(a) — Lokal stack + geçici patch + Platform Owner direkt görsel inceleme **çalıştı**. Üç dakikalık geçici patch + lokal stack run, side-by-side karşılaştırma, kesin karar. Bu pattern brief v1.4'e canonical:
> **Pre-impl visual preview pattern:** Görsel davranış değişikliği riski olan slice'larda AG geçici patch ile lokal stack çalıştırır, Platform Owner direkt görsel inceleme yapar. Push edilmez, production etkilenmez, rollback maliyeti sıfır.

---

## 2. Tasarım Kararı (Final)

### 2.1 Tek değişiklik noktası: `pipeline.ts:95` öncesi filter

**Mevcut (post-Slice 2d.1):**
```typescript
// pipeline.ts:95
try {
  const ir = renderer.transformAstToIR(model, { viewType, showInherited } satisfies ViewSpec);
  const sModelRoot = renderer.toSModelRoot(ir);
  deps.stats.record(diagramViewType, 'new');
  return { result: sModelRoot, rendererUsed: 'new' };
} catch (...) { ... fallback to legacy ... }
```

**Slice 2d.2 (DP1=b):**
```typescript
import { applyViewFilter } from '../transformer/view-filters.js';
// ...
try {
  // [SLICE-2d.2] Apply view filter on new-renderer path only.
  // Legacy paths keep filtering internally via transformToBDD.
  // applyViewFilter is non-mutating and drops `uri`, so reconstruct.
  const filtered = applyViewFilter(model, viewType);
  const filteredModel = { uri: model.uri, nodes: filtered.nodes, connections: filtered.connections };
  const ir = renderer.transformAstToIR(filteredModel, { viewType, showInherited } satisfies ViewSpec);
  const sModelRoot = renderer.toSModelRoot(ir);
  deps.stats.record(diagramViewType, 'new');
  return { result: sModelRoot, rendererUsed: 'new' };
} catch (...) { ... fallback to legacy ... }
```

### 2.2 Dokunulmayan kod (önemli — Slice 2d.1 + 2d.3 disipline'i devam)

- `bdd-transformer.ts:616` — legacy filter call **dokunulmaz**. 59 test bağımlı.
- `view-filters.ts:applyViewFilter` — algoritma **dokunulmaz**. Sadece çağrı sitesi ekleniyor.
- `transformer.ts` — multi-seed + container emit (Slice 2d.1 + 2d.3) **dokunulmaz**.
- `renderer.ts` — **dokunulmaz**.
- `shared-types/state-machine.ts` — IR şeması **dokunulmaz**.
- `web-client/*` — frontend **dokunulmaz**.
- `ecosystem.config.cjs` — FF değişmez, mevcut yeterli.

### 2.3 DP1/DP2/DP3 Kararları — Final

| DP | Karar | Gerekçe |
|----|-------|---------|
| **DP1** | (b) New-path-only filter | transformToBDD dokunulmaz (59 test bağımlı), output seviyesinde asimetri çözümü, zero blast radius |
| **DP2** | KABUL (görsel no-op) | Mevcut yeni renderer `pseudo-initial__on`'u zaten çizmiyor, filter silmesi görsel etkisiz |
| **DP3** | (a) Lokal patch + Platform Owner görsel | DP2 ile birlikte çözüldü, pattern brief v1.4'e canonical |

---

## 3. Snapshot Stratejisi

### 3.1 Sensor-systems regen (kesin)

AG POC ampirik veri:
```
sensor-systems  RAW      : nodes=24 conns=36
sensor-systems  FILTERED : nodes=18 conns=29
SModel distinct: nodes 16 → 15   edges 22 → 20
```

**Silineceğler:**
- 1 node: `pseudo-initial__on` (On'un local initial dairesi)
- 2 edges: `comp__on_to_pseudo_initial` (containment) + `edge__on_initial_to_normal` (initial → Normal)

**Frozen snapshot değişiklikleri:**
- `expected-ir.json` — pseudo-initial__on node yok, 2 edge yok
- `expected-smodel.json` — 1 child node yok, 2 edge yok

### 3.2 Multi-root-part-states (kontrol, regen değil)

AG POC ampirik veri:
```
multi-root-part-states: SModel distinct: nodes 11 = 11   edges 15 = 15   ← IDENTICAL
```

Filter bu fixture'da **provably no-op** (entry action yok). Snapshot **byte-identical** kalır. Test ile teyit edilecek.

### 3.3 Regen yöntemi (deterministic, ADR-005 §7)

AG geçici script ile (Slice 2d.3 pattern):
1. Sensor-systems fixture'ı oku
2. `applyViewFilter('state-transition', model)` uygula
3. Filtered model'i `transformAstToStateMachineIR` ve `stateMachineToSModelRoot`'a ver
4. Çıktıyı `expected-ir.json` ve `expected-smodel.json` olarak yaz
5. Script silinir (push edilmez)

---

## 4. Files to Touch

### Değişecek (kesin)

- `packages/diagram-service/src/rendering/pipeline.ts` — `applyViewFilter` import + new-path try içine ekle (~7 satır)
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-ir.json` — regen
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-smodel.json` — regen
- `docs/adr/005-state-machine-renderer.md` — D-FILTER-01 ekle

### Değişme ihtimali (AG implementation belirleyecek)

- `packages/diagram-service/src/rendering/state-machine/end-to-end.test.ts` — filter integration teyit testi eklenebilir
- `packages/diagram-service/src/rendering/state-machine/transformer.test.ts` — filtered model'le çalıştığını teyit eden test
- Mevcut testlerden bir kısmı raw vs filtered fark için update gerekebilir (AG keşif belirleyecek)

### Dokunulmayacak (önemli)

- Bkz §2.2

---

## 5. Implementation Plan (3 Atomic Commit)

### Paket 1: Filter integration + sensor-systems regen

**Commit 1:** `Phase 1 Slice 2d.2: integrate view-filter into new-renderer path (pipeline.ts) + regenerate sensor-systems`

- `pipeline.ts` import + try içine filter call ekle (POC patch'in temizlenmiş hali)
- Sensor-systems `expected-ir.json` + `expected-smodel.json` regen (deterministic script ile)
- Mevcut sensor-systems testleri yeşile geçer

**Atomic disipline (Slice 2d.3 lesson learned):** Pre-commit hook her commit'te tüm suite çalıştırıyor → kırmızı ara-commit imkânsız. Fix + regen tek commit'te birleşir. Yeni testler ayrı commit'lerde.

### Paket 2: Multi-root no-op + filter integration testleri

**Commit 2:** `Phase 1 Slice 2d.2: add view-filter integration tests`

Yeni testler:
1. **Multi-root no-op kanıtı:** `multi-root-part-states` fixture'ında filter no-op (snapshot byte-identical, +0/-0)
2. **Filter integration teyit:** Wedge'in filtered model'i transformer'a verdiği teyit (örn. `pseudo-initial__on` yok, `pseudo-initial__top` var)
3. **Sensor-systems edge-case:** Filter'ın `On state has entry action` koşulunda doğru remap yaptığı (IR seviyesinde)
4. **End-to-end smoke:** WS'den filtered render dönüyor, `rendererUsed: 'new'`

Beklenen yeni test sayısı: +3-5.

### Paket 3: ADR-005 D-FILTER-01

**Commit 3:** `Phase 1 Slice 2d.2: ADR-005 D-FILTER-01 (view-filter integration scope)`

ADR-005'e D-FILTER-01 ekle:

```markdown
## D-FILTER-01: View-filter integration scope (Slice 2d.2)

**Status:** Accepted, 2026-05-24

**Context:** Pre-Slice 2d.2'de wedge ham model'i yeni renderer'a verirken,
legacy `transformToBDD` kendi içinde `applyViewFilter` çağırıyordu. Bu asimetri
View-First prensibinden tavizdi: filter tek bir yerden uygulanmıyordu.

**Decision:** New-renderer path'ında (pipeline.ts:95 öncesi) `applyViewFilter`
çağrısı eklendi. Legacy path'ı (`bdd-transformer.ts:616`) dokunulmadı — 59 test
bağımlı, "transformToBDD kodu değişmemeli" prensibi korundu.

**Consequences:**
- Asimetri output seviyesinde çözüldü (her iki path filtered model verir)
- Asimetri call-site seviyesinde kalır (teknik borç)
- Faz 2'de legacy kaldırılınca asimetri doğal olarak çözülecek

**Görsel etki:** Sensor-systems fixture'ında filter `pseudo-initial__on` ve
2 edge'i siliyor (IR seviyesinde). Mevcut yeni renderer `pseudo-initial__on`'u
zaten çizmiyordu (sub-state için initial daire desteği henüz implement edilmemiş)
→ görsel etki sıfır. Platform Owner görsel ön-kabul ile teyit edildi.

**Multi-root etki:** `multi-root-part-states` fixture'ında filter no-op
(entry action yok, snapshot byte-identical).

**Trade-off:** Pure single call-site refactor (option a) için 59 test refactor
gerekirdi → kabul edilemez. Idempotent guard (option c) için filter mantığı
duplikasyonu gerekirdi → karmaşıklık fayda oranı düşük. New-path-only filter
(option b) seçildi: zero blast radius, View-First output seviyesinde tamam.
```

---

## 6. Test Matrix

| # | Senaryo | Test dosyası | Beklenen |
|---|---------|--------------|----------|
| 1 | **Regression: sensor-systems regen sonrası match** | `transformer.test.ts` veya `end-to-end.test.ts` | Yeni frozen snapshot ile match |
| 2 | **Multi-root no-op** | yeni test | snapshot byte-identical |
| 3 | **Filter integration teyit** | yeni test | wedge filtered model veriyor |
| 4 | **Sensor-systems edge-case** | yeni test | IR'da `pseudo-initial__on` yok, `pseudo-initial__top` var |
| 5 | **E2E smoke** | yeni test | `rendererUsed: 'new'`, fallback 0 |
| 6 | **Legacy path** | mevcut testler | Hâlâ yeşil (transformToBDD dokunulmadı) |
| 7 | **Edge case: filter no-op fixture** | yeni veya mevcut | Filter idempotent (boş model, state-machine olmayan view, etc.) |

**Beklenen toplam:** 1138 → 1141-1143 test (+3-5 yeni, sıfır regression).

---

## 7. Acceptance Criteria

- [ ] `pnpm test` tüm monorepo yeşil (1141+ test)
- [ ] Sensor-systems frozen snapshot **regen edilmiş**, deterministic (script ile üretilmiş)
- [ ] Multi-root frozen snapshot **byte-identical** (filter no-op kanıtı)
- [ ] `pipeline.ts:95` öncesi `applyViewFilter` çağrısı var, sadece new-renderer path'ında
- [ ] `bdd-transformer.ts:616` dokunulmadı (legacy filter call hâlâ var)
- [ ] `view-filters.ts:applyViewFilter` algoritması dokunulmadı
- [ ] IR şeması değişmedi
- [ ] Renderer + frontend + transformer dokunulmadı (Slice 2d.1 + 2d.3 disipline'i devam)
- [ ] ADR-005 D-FILTER-01 yazıldı
- [ ] 3 atomic commit, history aydınlık
- [ ] Self-dogfood kanıt üçgeni hizalı: Tarayıcı (sensor-systems görsel = PRE) + Counter (`new` arttı, fallback 0) + Log (sessiz)

---

## 8. Deploy + Dogfood + Flip Akışı

### 8.1 Yeni FF gerekmez

Slice 2d.2 mevcut `FF_STATE_MACHINE_NEW_RENDERER='true'` (Slice 2d.1'den permanent) kapsamında çalışıyor. Sadece transformer'ın input'u zenginleşiyor (filtered model). Yeni FF yok.

### 8.2 Deploy (brief v1.3 §3.1 canonical)

Karar noktası tabanlı 3 paket (brief v1.3 §7):

**Karar 1: Push** (Paket 1-3 commit + push)
- Pre-commit hook 1141+ yeşil
- Remote HEAD teyit

**Karar 2: Production deploy**
- `ssh root@65.109.134.254 'cd /opt/systemodel && git pull origin master'`
- Per-package build (diagram-service kritik)
- PM2 restart: `pm2 delete diagram && pm2 start ecosystem.config.cjs --only diagram`
- Smoke + `/proc` env doğrulama
- `pm2 flush diagram` (dogfood log clean)

**Karar 3: Self-dogfood + flip**
Tarayıcı Claude + AG backend polling + counter. Kanıt üçgeni hizalı ise permanent (yeni FF yok, sadece kod güncellemesi production'a alınıyor).

### 8.3 Self-dogfood beklentileri

**Tarayıcı Claude görsel kabul (Slice 2d.3 pattern):**
- Sensor-systems STV view **PRE production ile birebir aynı** görünmeli (Platform Owner ön-kabulü ile uyumlu)
- SensorSystemStates + DeliverSSStates container'ları hâlâ doğru (Slice 2d.3 regression yok)
- Console error yok
- WS rendererUsed: 'new'

**AG backend polling:**
- Log sessiz, `[Wedge] threw` yok
- Counter `state-machine.new` artar, `old-fallback-from-new` SIFIR
- pid sabit, ↺=0

**Architect kanıt üçgeni:**
- Üçü hizalı → permanent (no-op flip, yeni FF yok)
- Bir tanesi negatif → rollback

### 8.4 Rollback (gerek olursa)

3 commit revert + push + prod pull + restart. Counter izle.

---

## 9. Anti-Patterns (Slice 2d.3 + bu slice'a özel)

Brief v1.3 §10 + Slice 2d.1, 2d.3 anti-pattern'leri aynen geçerli. Bu slice'a özel **yeni anti-pattern** (brief v1.4'e eklenecek):

### Anti-pattern: IR diff'ten görsel sonuç çıkarma

Brief v1.0'da AG'nin POC IR diff'inden DP2 problemi çıkarttık (`pseudo-initial__on` silinmesi = "On'un initial sub-state'i kayıp"). **Görsel kontrol bunu çürüttü** — mevcut renderer o node'u zaten çizmiyordu. **IR seviyesinde tutarlı görünen değişiklik görsel seviyede no-op olabilir.** Subjektif görsel kararlar gerçek render üzerinde yapılır, IR'dan extrapolation değil.

### Anti-pattern pekiştirmesi: Test bağımlılıkları kontrol etmeden refactor iddiası

v1.0 §2 "Legacy filter cleanup" iddiası = 59 test bağımlılığını sayma olmadan. Slice 2d.3 Sprotty iddiası + Slice 2d.1 filter zorunlu iddiası + Slice 2d.2 double-filter cleanup iddiası = **üçüncü kez aynı pattern.** AG ampirik test yine yakaladı. Brief yazımında "X kaldırılır/değiştirilir" iddiası → "kim çağırıyor, kaç test bağımlı" verification yap.

### Pre-impl visual preview pattern (canonical)

Slice 2d.2'de doğdu: AG geçici patch + lokal stack + Platform Owner direkt görsel inceleme. Görsel davranış değişikliği riski olan slice'larda **deploy öncesi görsel onay**, rollback maliyeti sıfır. Brief v1.4'e canonical pattern.

---

## 10. Out of Scope

- Slice 2d.1 (multi-seed) — KAPALI, dokunulmaz
- Slice 2d.3 (container labels) — KAPALI, dokunulmaz
- Legacy `bdd-transformer.ts:616` cleanup — Faz 2'ye ertelendi (DP1=b kararı gereği)
- Yeni view type'ları (BDD, IBD, Use Case, Requirement) — Faz 2+
- Filter algoritması değişikliği (`view-filters.ts:applyViewFilter` dokunulmaz)
- Sub-state pseudo-initial daire çizimi (yeni renderer'da implement edilmemiş, ayrı slice candidate — `pseudo-initial__on` görsel desteği)
- Frontend dokunma
- Yeni feature flag
- Faz 1 Final Report — Slice 2d.2 sonrası
- Bug-RENDER-01 (frontend state cleanup on model switch)
- Slice 2e (Faz 1.1: WS auth + HierarchicalFlagProvider)

---

## 11. Workflow Disipline

### 11.1 Karar noktası sayısı: 3 (v1.3 §7 hedef)

DP1/DP2/DP3 zaten Architect tarafından kararlı. Geriye kalan:

- **Karar 1:** Implementation (Paket 1-3 commit + push) — AG tek paket olarak çalıştırır
- **Karar 2:** Production deploy — AG tek paket olarak (pull + build + restart + smoke)
- **Karar 3:** Dogfood + kanıt üçgeni → permanent (no-op flip)

### 11.2 AG'nin yapacağı

1. Bu brief v1.1'i oku
2. Paket 1-3 implementasyonu (atomic commit'ler)
3. Push (Karar 1) → AG durur, raporlar
4. Production deploy (Karar 2) → AG durur, raporlar
5. Dogfood koordinasyonu için Architect'e döner (Karar 3 öncesi)

### 11.3 Tarayıcı Claude'un rolü

Slice 2d.3 dogfood pattern'i tekrar uygulanır. Architect Tarayıcı Claude brief'ini Karar 3 öncesi hazırlayacak (önceki Slice 2d.3 template + sensor-systems görsel parite kontrolü).

---

## 12. Sources & References

- `renderer_refactor_phase1_slice2d2_brief.md` (v1.0, repo `7df6cc6`)
- AG Discovery + POC Report (Adım 0, bu brief'e entegre)
- Platform Owner DP2 görsel ön-kabul (lokal POST vs prod PRE, side-by-side, KABUL)
- `phase1_slice2d1_closeout.md` — filter integration ertelenmesinin ampirik kanıtı (Slice 2d.1)
- `phase1_slice2d3_closeout.md` — A′ yaklaşımı + üçlü orchestration olgunluğu
- `renderer_refactor_phase1_brief_v1_3.md` — canonical ops, anti-pattern'ler, checkpoint pattern
- `renderer_refactor_strategy_v2.md` — View-First prensibi
- `docs/adr/005-state-machine-renderer.md` — D-FILTER-01 eklenecek

**Kod referansları:**
- `packages/diagram-service/src/rendering/pipeline.ts:95-109` — wedge, dokunulacak (filter ekle)
- `packages/diagram-service/src/transformer/bdd-transformer.ts:616` — legacy filter, **dokunulmaz**
- `packages/diagram-service/src/transformer/view-filters.ts` — algoritma, **dokunulmaz**
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-*.json` — regen
- `packages/diagram-service/tests/fixtures/state-machine/multi-root-part-states/expected-*.json` — byte-identical (test ile teyit)

---

**Brief v1.1 sonu. AG: Patch temizliği sonrası Paket 1-3 implementasyonuna başla, atomic commit'ler. Push (Karar 1) sonrası Architect deploy koordinasyonu için bekler.**
