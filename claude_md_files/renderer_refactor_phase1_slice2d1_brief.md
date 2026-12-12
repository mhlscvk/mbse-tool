# Faz 1 Slice 2d.1 — Transformer Root-Finding Hotfix Brief

**Brief versiyonu:** v1.1 (AG discovery raporu sonrası güncellendi)
**Tarih:** 2026-05-24
**Author:** Architect Claude (yeni sohbet, devir sonrası)
**Önkoşul:** `claude_md_files/phase1_slice2d_status.md` okundu, root cause sindirildi
**Tahmini süre:** 3-5 saat implementasyon + 1-1.5 saat re-deploy/dogfood (discovery + design simplification ile azaldı)
**Slice tipi:** Hotfix (env var false → safe at-rest; flag açıldığında crash'i çözer)

---

## Değişiklik Geçmişi

- **v1.0** — İlk taslak. Multi-root için 3 design seçeneği (A/B/C), AG'ye design proposal yetkisi
- **v1.1 (bu versiyon)** — AG'nin discovery raporu sonrası: **renderer zaten multi-root** olduğu kanıtlandı (`renderer.ts:284-292` `containedSet` ile çoğul top-level türetiyor). IR şeması değişmiyor, renderer dokunulmuyor. Multi-root sorunu tamamen transformer-side: seed'i "tüm top-level state node'ları" yap. v1.0'daki design seçenekleri (§4) silindi, yerine net tasarım yazıldı. Pipeline path netleşti: `rendering/pipeline.ts:95-109`.

---

## 1. Context & Rationale

Slice 2d code deploy başarılı (master HEAD `74247fa`, 5 commit production'da), env var default `false` ile davranış nötr. Self-dogfood sırasında `FF_STATE_MACHINE_NEW_RENDERER=true` flip'i ile gerçek SensorSystem.sysml'de **yeni transformer crash etti**:

```
TypeError: Cannot set properties of undefined (setting 'compartments')
    at transformAstToStateMachineIR (transformer.ts:206:12)
```

Strangler-fig wedge (`rendering/pipeline.ts:107`) legacy'ye düşürdü, kullanıcı zarar görmedi, counter `old-fallback-from-new:2` ile bug'ı yakaladı. Flag kapatıldı, production stable.

**Root cause** (status doc §5'te kanıtlanmış, AG discovery raporu ile teyit edildi):

`transformer.ts:162-166`:
```typescript
const stateDef = model.nodes.find(isStateDef);  // isStateDef = kind==='StateDefinition'
if (stateDef) { emitContainer(stateDef.id); }    // StateDefinition=0 → çağrılmıyor
```

Gerçek SysML v2 modelleri state machine'i **`part { state X { ... } }` pattern'i** ile kullanıyor (StateDefinition=0, StateUsage=12), izole `state def` değil. `emitContainer` çağrılmayınca `irNodes` boş kalıyor, compartment loop (`:181`) `irNodes.find(...)!` undefined döndürüyor, `:206` `irNode.compartments=` crash ediyor. Aynı varsayım `:308` containment pass'inde tekrar — üç ayrı satır aynı kök varsayıma bağlı.

**Discovery raporundan kritik tasarım bulgusu (v1.1'in özü):**

`renderer.ts:284-292` zaten multi-root tüketim yapıyor:
```typescript
const containedSet = new Set<string>();
for (const n of ir.nodes) for (const c of n.containedNodes ?? []) containedSet.add(c);
for (const n of ir.nodes) {
  if (containedSet.has(n.id)) continue;  // top-level = başka bir state'in çocuğu değil
  if (n.kind !== 'state') continue;
  emitFor(n);
}
```

**Sonuç:** IR şemasına `roots: IRNode[]` eklemeye, `IR[]` döndürmeye veya renderer'a dokunmaya GEREK YOK. Multi-root sorunu **tamamen transformer-side**: transformer iki makinenin de node'larını `ir.nodes`'a doğru emit ederse, renderer pluralite'yi kendi halleder.

**Bu brief'in amacı:** Transformer'ın seed'ini "tek StateDefinition arama"dan "tüm top-level state node'ları emit etme"ye dönüştür, üç `find()!` non-null assertion'ı guard'la, view-filter ile entegrasyon kur (Package altına reparent edilmiş state'leri root olarak tanı), anonim ama gerçekçi bir fixture ekle, re-deploy ve global flip için temiz bir path aç.

---

## 2. Scope (Slice 2d.1'in 4 Bileşeni)

1. **Transformer root-finding refactor** — Seed `find(isStateDef)` yerine "tüm top-level state node'ları" (filtered AST'te Package'ın doğrudan state child'ları). Her top-level state için `emitContainer` çağrılır, böylece `stateIrIdByAstId` her sub-state için doludur. View-filter çıktısı doğal olarak Package altına reparent edilmiş state'leri içerir; transformer bunu kullanır.

2. **Defense-in-depth** — Üç `find()!` (`:181`, `:308`, ve potansiyel diğerleri) guard'lı `find()` + null check + log'a dönüştürülür. Boş model (top-level state yok) durumu **no-op** — boş valid IR döndür, crash etme. Anlamlı log mesajları.

3. **Anonim fixture (yeni)** — Real SensorSystem'in **minimal anonimize subset'i**. SysML v2 idiomatic pattern (part içinde state usage), multi-state-machine. **AG yazar, Architect review eder** — §5'te şartlar.

4. **Tests** — Mevcut `sensor-systems/` fixture geçmeye devam etmeli (regression yok), yeni fixture geçmeli, edge case'ler kapsanmalı. Test matrix §7'de.

**Re-deploy + re-dogfood** scope'a dahil (§9 checklist'i). Slice 2d.1 "implementasyon + deploy + dogfood + global flip kararı"yı kapsıyor.

---

## 3. Files to Touch

**Kesin değiştirilecek:**

- `packages/diagram-service/src/rendering/state-machine/transformer.ts` — root-finding refactor, multi-seed, defense guards
- `packages/diagram-service/src/rendering/state-machine/transformer.test.ts` — yeni unit testler

**Muhtemelen değişecek (implementasyon sırasında karar):**

- `packages/diagram-service/src/rendering/state-machine/end-to-end.test.ts` — multi-root e2e
- `packages/diagram-service/src/rendering/state-machine/renderer.test.ts` — sadece yeni fixture için (renderer kodu değişmiyor, sadece test ekleniyor)

**Yeni dosyalar:**

- `packages/diagram-service/tests/fixtures/state-machine/multi-root-part-states/model.sysml`
- `packages/diagram-service/tests/fixtures/state-machine/multi-root-part-states/expected-ir.json`
- `packages/diagram-service/tests/fixtures/state-machine/multi-root-part-states/expected-smodel.json`

**Referans (dokunulmayacak ama anlaşılmalı):**

- `packages/diagram-service/src/transformer/view-filters.ts` — `filterStateTransitionView` (kind subset + reparent veriyor; multi-root tanımı YAPMIYOR — transformer'ın işi). Bu brief'te **modify edilmemeli**, çıktısı olduğu gibi tüketilir.
- `packages/diagram-service/src/rendering/state-machine/renderer.ts` — `:284-292` çoğul top-level türetimi zaten var. **Dokunulmuyor.**
- `packages/diagram-service/src/rendering/pipeline.ts:95-109` — wedge try/catch, counter record. Davranış aynı kalıyor.
- `packages/diagram-service/src/rendering/renderer-stats.ts` — counter implementation, referans.

**Dokunulmayacak (önemli):**

- Mevcut `sensor-systems/` fixture — regression için olduğu gibi kalır
- `packages/diagram-service/src/transformer/bdd-transformer.ts` — legacy, scope dışı
- `packages/diagram-service/src/rendering/feature-flags.ts` — flag mantığı çalışıyor
- `packages/web-client/*` — frontend hiç değişmiyor

---

## 4. Design: Multi-Root Strategy (Discovery Sonrası Net)

**v1.0'daki 3 seçenek (A/B/C) SİLİNDİ.** AG'nin discovery raporu (`renderer.ts:284-292`) renderer'ın zaten multi-root tükettiğini kanıtladı.

**Tasarım:**

- **IR şeması:** Mevcut düz `{ nodes: StateMachineNode[], edges: TransitionEdge[] }` korunur. `roots: IRNode[]` eklenmiyor.
- **Transformer seed:** `model.nodes.find(isStateDef)` (tek root) **kaldırılır**. Yerine:
  - Filtered AST'ten (view-filter çıktısı) **Package'ın doğrudan state child'larını** topla (top-level state node'ları)
  - Her birinin için `emitContainer(stateNode.id)` çağır
  - `emitContainer` recursive olarak nested state'leri zaten emit ediyor — değişmesin, sadece dış loop multi-seed olsun
- **Top-level tanımı:** "Filtered AST'te (Package altında) `containedNodes` ilişkisinde **child** olarak görünmeyen state node'ları". Bu, renderer'ın `containedSet` mantığının transformer-side eşdeğeri.
- **Tek-root case backward-compat:** Mevcut fixture (`sensor-systems/`, `state def SensorSystemStates`) için: view-filter çıktısında o `state def` Package altında top-level olarak görünür, transformer onu tek root olarak emit eder. Davranış aynı kalır.
- **Multi-root case:** Yeni fixture (`multi-root-part-states/`) için: filter çıktısında Package altında 2 top-level state, transformer her ikisini de emit eder, IR'da `nodes` 2 top-level + nested'lar içerir, renderer 2 ayrı top-level container çizer.

**Neden view-filter integration faydalı (sadece "iyi olur" değil, zorunlu):**

Gerçek modelde state machine `part { state X { ... } }` içinde. Filter olmadan transformer ham AST görür, `part` node'larını state hiyerarşisi sanır veya hiç görmez. Filter:
1. `part` node'larını **eler** (kind STV_NODE_KINDS'te yok)
2. İçindeki `state` node'larını Package altına **reparent** eder (composition edge)

Sonuç: Filter sonrası state node'ları **doğal olarak Package'ın doğrudan child'ları**. Transformer "Package'ın state child'larını al" diyerek doğru root'ları bulur.

**Filter çıktısı tek başına yeterli mi?** Evet — kind subset + reparent yeterli bilgi sağlıyor; transformer ek "scope" mantığı yazmıyor. Filter çağrı sitesi pipeline'da olabilir (transformer filtered model alır) veya transformer içinde olabilir (transformer ham model alıp filter'ı kendi çağırır). **Tercih: pipeline-level çağrı, transformer filtered model alır.** Sebep: View-First mimari prensibi, transformer view-spesifik scope mantığı taşımamalı.

**AG'nin yapacağı kontrol:** Pipeline'da `transformAstToStateMachineIR` çağrısı hangi model'i veriyor? Ham mı, filtered mı? Eğer ham ise, pipeline'da `applyViewFilter(model, 'state-transition')` çağrısı eklenip filtered model verilmeli. AG bu çağrı sitesini bulup minimal değişiklikle düzeltir (eğer gerekirse).

---

## 5. Anonim Fixture — Şartlar (AG Yazar, Architect Review)

**Lokasyon:** `packages/diagram-service/tests/fixtures/state-machine/multi-root-part-states/model.sysml`

**İçerik şartları (zorunlu):**

1. **SysML v2 syntax verbatim** — ADR-005 D1 translation policy: SysML v2 keyword'leri olduğu gibi (state, transition, part, package, etc.)
2. **Idiomatic part-state pattern** — state machine bir `part`'ın içinde `state` USAGE olarak; izole `state def` KULLANMA (bug'a yol açan pattern budur)
3. **Multi-root** — en az 2 bağımsız state machine (örn. `state Machine1Stuff` ve `state Machine2Stuff`), aynı part içinde veya iki ayrı part'ta — gerçek SensorSystem pattern'ini yansıtmak için tercihen tek `part`'ın içinde iki state usage
4. **Nested states** — en az 1 state machine'de nested state hiyerarşisi (`state A { state A1; state A2; }`), çünkü transformer compartment loop'u bunu test ediyor
5. **Transition'lar** — en az 2 transition (state'ler arası), parser'ın transition logic'ini doğrulamak için
6. **Anonim** — domain bağımsız isimler. **YASAK:** Sensor, Deliver, Normal, Degraded, HealthOK, BatteryPower gibi SensorSystem'e özgü isimler. **TERCİH:** `PartA`, `StatesAlpha`, `s1`, `s2`, `Active`, `Idle`, `On`, `Off` (jenerik) gibi isimler
7. **Minimal** — 20-40 satır arası, business logic yok, sadece SysML v2 yapısal pattern
8. **Parser-clean** — `pnpm test` ile parse edildiğinde 0 diagnostic (sentaktik temiz)

**Şart dışı / serbest:**
- İsim seçimi (yukarıdaki kısıtlara uyduğu sürece)
- State sayısı (multi-root + nested + transition pattern'leri kapsadığı sürece)
- Yorum satırları (isteğe bağlı, kod açıklayıcı olabilir)

**AG'nin yapacağı:**

1. Şartlara uyan bir `model.sysml` taslağı yaz
2. Parse et, AST'in StateUsage/transition sayılarını rapor et (sentetik kanıt)
3. **Architect'e iletip review iste — implementasyondan ÖNCE** (DURUR)
4. Onay sonra `expected-ir.json` ve `expected-smodel.json`'ı **transformer + renderer çalıştırılarak üret** (manuel yazma, output'tan al; ADR-005 §7 layout determinism garantisi var)

**Architect'in review kriterleri:**
- IP sızdırmıyor (anonim isimler, business logic yok)
- Pattern doğru (part içinde state usage, multi-root)
- Parse-clean (AG'nin AST raporundan teyit)
- Minimal (20-40 satır)

---

## 6. Implementation Steps

### Adım 0: Discovery — TAMAMLANDI

AG raporu mevcut, brief v1.1'e entegre. Architect tasarımı onayladı (§4). Adım 1'e geçilir.

### Adım 1: Defense guards (~30 dk)

- `transformer.ts:181` ve `:308` `find()!` → `find()` + null check + `continue` veya `return`
- Boş IR durumu: eğer top-level state yoksa, **boş ama valid IR döndür** (crash etme). Pipeline wedge bunu boş diagram olarak çizer veya legacy davranışına göre handle eder; transformer kontrolü kendi yapar.
- Anlamlı log: `[Transformer] No top-level state nodes found in filtered model — returning empty IR` veya `[Transformer] Skipping unresolvable container ${id}`
- **Henüz multi-root değil** — mevcut tek-root logic'ini güvenli hale getir, mevcut testler hâlâ geçer (regression yok)

**Commit checkpoint:** "Phase 1 Slice 2d.1: defense guards in transformer (no behavior change)"

### Adım 2: Anonim fixture (~45 dk)

- §5 şartlarına uyan `model.sysml` yaz
- Parse et, AST stats raporla (StateUsage sayısı, transition sayısı, package/part struct)
- **Architect'e ilet, onay bekle** (DURUR)
- Onay sonrası fixture'ı `transformer.test.ts` ve `end-to-end.test.ts`'ye **failing test** olarak ekle (multi-root implement edilene kadar kırmızı)
- `expected-ir.json` / `expected-smodel.json` üretimi Adım 3 sonrası (multi-root çalışınca)

**Commit checkpoint:** "Phase 1 Slice 2d.1: add anonymized multi-root fixture (tests red until impl)"

### Adım 3: View-filter integration + multi-seed root-finding (~1.5-2 saat)

- Pipeline'da (eğer henüz değilse) transformer'a filtered model verilsin: `applyViewFilter(model, 'state-transition')` sonra `transformAstToStateMachineIR(filteredModel, viewSpec)`. AG çağrı sitesini bulup minimal değişiklikle düzelt.
- `transformer.ts:162-166` `find(isStateDef)` seed kaldır
- Yerine: "Filtered model'in nodes'ları arasında top-level state'leri (containedNodes ilişkisinde child olarak görünmeyen state node'ları) topla, her biri için `emitContainer`" mantığı
  - Pratik: containedSet ile her node'un `containedNodes` array'ini topla, sonra filtered model'in `kind ∈ {StateUsage, StateDefinition, ExhibitStateUsage}` olan node'larından `containedSet`'te olmayanları seç
- Bu mantık zaten renderer'da var (`renderer.ts:284-292`); transformer-side aynı pattern. **Code duplication kaçınılır mı?** Helper fonksiyon olabilir (örn. `findTopLevelStates(nodes)`) — AG karar verir, atomic. **Tercih: helper fonksiyon, hem transformer hem renderer kullanır.**
- Mevcut fixture (`sensor-systems/`) test'leri hâlâ geçmeli — filter çıktısında `state def SensorSystemStates` Package altında top-level olarak görünür, transformer onu tek root olarak emit eder
- Yeni fixture testi yeşile geçer

**Commit checkpoint:** "Phase 1 Slice 2d.1: multi-root state-machine transformer via view-filter integration"

### Adım 4: Test matrix doldur (~45 dk)

§7'deki tüm test senaryolarını ekle/güncelle, tümü yeşil.

- Boş model edge case
- Helper fonksiyon unit testleri (eğer ayrı dosyaya çıkarıldıysa)
- View-filter integration explicit test
- End-to-end multi-root (counter `new` artar)

**Commit checkpoint:** "Phase 1 Slice 2d.1: complete test matrix for transformer hotfix"

### Adım 5: Tam test suite + lint (~15 dk)

- `pnpm test` (tüm monorepo, ~1100+ test)
- `pnpm lint` (varsa)
- TypeScript clean (`pnpm tsc --noEmit` veya equivalent)

### Adım 6: Final commit + push

Squash etme — her checkpoint ayrı commit, history aydınlık. Master'a direkt push (`git push origin master`).

**Adım 7 (Re-deploy + dogfood) §9'da ayrı.**

---

## 7. Test Matrix

| # | Senaryo | Test dosyası | Beklenen |
|---|---------|--------------|----------|
| 1 | **Regression: izole state def fixture** | `transformer.test.ts` (mevcut) | Mevcut `sensor-systems/` fixture testleri geçer, expected-IR/SModel değişmemiş (filter sonrası `state def` Package altında top-level, transformer onu tek root emit eder) |
| 2 | **Yeni: part içinde state usage, multi-root** | `transformer.test.ts` (yeni) | Yeni `multi-root-part-states/` fixture testi yeşil, IR `nodes`'ta 2 top-level state + nested'lar |
| 3 | **Edge: boş model (top-level state yok)** | `transformer.test.ts` (yeni) | Exception yok, boş valid IR (`nodes: [], edges: []`), log'da "no top-level states found" |
| 4 | **Edge: tek root (eski-style izole def, ayrı fixture)** | `transformer.test.ts` (yeni veya mevcut) | Tek root render edilir, mevcut fixture davranışı korunur — Test #1 bunu zaten kapsayabilir |
| 5 | **View-filter integration** | `transformer.test.ts` veya yeni `view-filter-integration.test.ts` | Pipeline `applyViewFilter` çağırıyor, transformer filtered model alıyor; filter'sız ham model verilmesi durumu engellenmiş veya açıkça dökümante edilmiş |
| 6 | **End-to-end: yeni fixture → SModel** | `end-to-end.test.ts` | Pipeline (parse → filter → transform → render → SModel) yeşil, expected-smodel.json eşleşir, 2 top-level container görünür |
| 7 | **Counter outcome** (e2e, opsiyonel) | `end-to-end.test.ts` veya pipeline test | Yeni fixture render'ı `new` bucket'ında sayılır, `old-fallback-from-new` ARTMAZ |
| 8 | **Helper fonksiyon `findTopLevelStates`** (eğer ayrılırsa) | `transformer.test.ts` veya yeni unit | containedSet mantığı: child olan state'ler atlanır, top-level state'ler döner |
| 9 | **Real-model proxy** (gizli, manuel) | `scripts/reproduce-sensor-bug.ts` | Anonim fixture ile çalıştırıldığında crash yok (real model bilgisi YOK, sadece struct pattern) |

**Test #7 sadece e2e ortamında counter erişilebilirse yapılır** — AG kontrol etsin, yoksa manuel re-deploy dogfood'da doğrulanır.

---

## 8. Acceptance Criteria

- [ ] `pnpm test` tüm monorepo yeşil (1100+ test)
- [ ] Mevcut `sensor-systems/` fixture testleri davranış olarak değişmemiş (expected JSON'larda diff yoksa veya determinist diff varsa açıklamalı)
- [ ] Yeni `multi-root-part-states/` fixture eklendi, testleri yeşil
- [ ] `transformer.ts`'te tüm `find()!` non-null assertion'lar guard'lı `find()`'e dönüştürüldü
- [ ] Boş IR durumu crash etmiyor, log'lu no-op davranıyor
- [ ] Transformer seed multi-root destekliyor (top-level state'lerin hepsi emit ediliyor)
- [ ] View-filter integration tamamlandı: pipeline filtered model veriyor, transformer ham model varsayımı yapmıyor
- [ ] IR şeması değişmedi (`roots: IRNode[]` veya `IR[]` EKLENMEDİ — renderer dokunulmadı)
- [ ] Anonim fixture IP sızdırmıyor (Architect review onayı)
- [ ] `reproduce-sensor-bug.ts` script anonim fixture ile çalışıyor (real model dependency'si yok)
- [ ] Pre-commit hook geçti (tüm test'ler)
- [ ] Commit history aydınlık (her step ayrı commit, atomic)

---

## 9. Re-deploy + Re-self-dogfood Checklist (Slice 2d.1 scope'una dahil)

Implementasyon tamamlandıktan SONRA:

### 9.1 Pre-deploy

- [ ] HEAD master'da, push edildi
- [ ] Production `git status` clean, `git log` master HEAD'i ile aynı
- [ ] Lokalde son test çalıştırması yeşil

### 9.2 Deploy (AG, prod SSH)

- [ ] `cd /opt/systemodel && git pull origin master` (fast-forward beklenir)
- [ ] Per-package build (turbo değil):
  - `cd packages/shared-types && pnpm build`
  - `cd packages/api-server && npx tsc || true`
  - `cd packages/diagram-service && pnpm build`
  - `cd packages/web-client && pnpm build`
- [ ] Migration yok (kod-only), DB dokunulmuyor
- [ ] PM2 reset (cache'i temizle):
  - `pm2 delete diagram`
  - `FF_STATE_MACHINE_NEW_RENDERER=true pm2 start ecosystem.config.cjs --only diagram --update-env`
- [ ] `/proc/$(pm2 pid diagram)/environ | tr "\0" "\n" | grep FF_` → `FF_STATE_MACHINE_NEW_RENDERER=true` görmeli
- [ ] Smoke: `curl /api/health`, `curl /api/ready`, diagram `/health` + `/ready` yeşil
- [ ] api ve lsp aynı kalıyor (sadece diagram restart)

### 9.3 Self-dogfood (Tarayıcı Claude veya Muhlis)

- [ ] SensorSystem.sysml projesi aç (Muhlis'in `Deneme` projesi, DB ID `cmolrsqrq002oglb7a41d5fz5`)
- [ ] STV diagram aç → render başarılı, exception YOK
- [ ] **WS tab'da Network panel'i izle** (XHR/Fetch DEĞİL) — `ws://systemodel.com/diagram` mesajları
- [ ] WS response'unda `rendererUsed: "new"` (counter'a `new` yazılıyor mu — `pipeline.ts:98`)
- [ ] PM2 log'da `[Wedge] New renderer threw` YOK
- [ ] Counter sorgu (eğer endpoint varsa): `byViewType.state-machine.new` arttı, `old-fallback-from-new` ARTMADI
- [ ] Görsel: **iki state machine de görünüyor** (SensorSystemStates + DeliverSSStates), her ikisi de top-level container olarak çizilmiş
- [ ] Pattern parite: nested state'ler, transition'lar, entry/do/exit action'ları doğru render edilmiş (legacy ile karşılaştırma yapılabilir, görsel farklar layout determinism kapsamında — ADR-005 §7)

### 9.4 Global flip kararı

- [ ] Self-dogfood tamamen temiz → `ecosystem.config.cjs`'e `FF_STATE_MACHINE_NEW_RENDERER=true` kalıcı yaz, commit, push, prod pull, pm2 restart (kalıcı flip)
- [ ] Self-dogfood'da herhangi bir issue → flag kapat (`pm2 delete + start ecosystem`), bug rapor et, Slice 2d.2 brief'ine geç

### 9.5 Rollback

Herhangi bir aşamada problem:
- `FF_STATE_MACHINE_NEW_RENDERER` env var'ı kaldır: `pm2 delete diagram && pm2 start ecosystem.config.cjs --only diagram` (env'de FF_ yok artık)
- `/proc/$(pm2 pid diagram)/environ` doğrula
- Production at-rest = Slice 2d öncesi davranış (legacy STV render)

---

## 10. Anti-Patterns (Bugünkü ve Geçmiş Brief Hatalarını Tekrar Etme)

Slice 2d brief v1.2'de yapılan hatalar AG tarafından runtime'da yakalandı. Bu brief'te tekrar etmesin:

1. **Env var format `RENDERER_FLAG_*` DEĞİL `FF_*`** — `feature-flags.ts:30` template literal: `FF_${flag.toUpperCase().replace(/-/g,'_')}`. State-machine flag: `FF_STATE_MACHINE_NEW_RENDERER`.

2. **`pnpm build` (turbo) production'da kullanma** — api-server pre-existing TS hatalarında turbo HALT. Per-package + api-server için `npx tsc || true`. `deploy.sh:182-187` pattern'i.

3. **`deploy.sh` kullanma** — stale `REMOTE_BRANCH=claude/onedrive-local-integration-GtEz8` + `git add -A` (untracked brief'leri süpürür). Düz `git push origin master` + prod `git pull origin master`.

4. **`pm2 restart diagram` flag rollback için yetersiz** — cache'lenen `--update-env` korunuyor. Gerçek reset: `pm2 delete + start ecosystem`. Env doğrulama `pm2 env` ile DEĞİL `/proc/<pid>/environ` ile.

5. **`find()!` non-null assertion yalan söyler** — Bugün öğrendiğimiz ders. Bu brief'te her `find()!` guard'a dönüştürülmeli. Yeni kod yazarken de `find()!` yasak; `find()` + null check + log.

6. **Fixture izole pattern varsayımı** — Slice 2d kavram hatası. Yeni fixture **idiomatic part-state pattern** ile, real-world emsali ile. Sentetik izole örnek YASAK.

7. **Renderer'a dokunma, IR şemasına `roots` ekleme** — AG discovery raporu kanıtladı: renderer `renderer.ts:284-292` zaten multi-root tüketiyor (`containedSet`). Multi-root sorunu transformer-side. IR şemasını genişletmek scope creep, gereksiz API surface change. **Mevcut IR `{nodes, edges}` korunur.**

8. **Transformer'a "view scope" mantığı yazma** — Transformer scope'u bilmemeli, filtered AST tüketmeli. View-First mimari prensibi. Scope sorusu `view-filters.ts:filterStateTransitionView`'nın işi, pipeline tarafından çağrılır, transformer'a filtered model gelir.

---

## 11. Out of Scope

Bu slice'a dahil DEĞİL, ayrı brief gerekecek:

- **Slice 2e (Faz 1.1):** WS auth + HierarchicalFlagProvider, per-user dogfooding
- **Security B1/B2/B3:** PII leak, JWT migration, password 401 logout
- **Bug-RENDER-01:** Frontend state cleanup on model switch
- **Brief v1.3:** Slice 2d.1 sonrası yazılır, operasyonel detaylar canonical
- **Faz 1 Final Report:** Slice 2d.1 + global flip sonrası, Faz 2 hazırlığı
- **Legacy BDD transformer:** Faz 2'ye kalır, dokunulmaz
- **Performance optimization:** Multi-root render perf measurement Faz 1 sonu
- **View-filter genişletme:** Bu brief'te view-filter **modify edilmiyor**; çıktısı olduğu gibi tüketiliyor. Eğer ileride view-filter API'sinin değişmesi gerekirse ayrı slice.
- **Helper fonksiyon `findTopLevelStates` refactoring (renderer + transformer paylaşımı):** Eğer code duplication kaçınmak için helper çıkarılırsa, yeri (`rendering/state-machine/utils.ts` veya equivalent) AG'nin kararı, atomic değişiklik bu slice'a dahil.

---

## 12. Risk Analizi & Mitigations

| Risk | Olasılık | Etki | Mitigation |
|------|----------|------|------------|
| Yeni fixture parser sorunu | Düşük | Orta | Adım 2'de parse-clean şart, AST stats raporu |
| Filtered model'in `containedNodes` semantiği transformer'ın beklediği gibi değil | Orta | Orta | Adım 3'te transformer'da explicit `containedSet` mantığı, view-filter'a bağlı varsayım minimal; mevcut renderer pattern'i emsal |
| Pipeline'da filter çağrı sitesi yok veya farklı yerde | Orta | Düşük | AG Adım 3'te çağrı sitesini bulur, minimal düzeltme; bulunmuyorsa yeni minimal değişiklik |
| Mevcut fixture testleri kırılır (regression) | Düşük | Yüksek | Adım 1 davranış-değişmez (sadece guard), Adım 3'te `state def` Package altında top-level olarak görünür → davranış aynı; tüm monorepo testleri yeşil şart |
| Re-deploy flip'inde başka real model crash | Düşük | Düşük | Strangler-fig zaten var, wedge legacy'ye düşer, counter yakalar; rollback prosedürü §9.5 |
| Anonim fixture yeterince real-world değil | Orta | Düşük | Architect review aşaması var; eksikse şart eklenir |
| Helper fonksiyon refactor zaman aşar | Düşük | Düşük | Out of scope §11; gerekiyorsa AG karar verir, gerekmiyorsa direkt transformer içinde inline |

---

## 13. Workflow Notu

- AG bu brief v1.1'i okur
- **Adım 0 (Discovery) TAMAMLANDI** — AG raporu brief'e entegre, atlamayacak
- §5 anonim fixture taslağı AG → Architect → onay döngüsünde (Adım 2'de DURUR)
- Adım 1, 3-6 sırayla, her checkpoint'te commit
- Adım 3'te pipeline çağrı sitesi bulgusu (filter ham mı verilmiş?) hızlıca Architect'e raporlanır, gerekiyorsa minimal düzeltme onayı alınır
- Implementasyon bitince Adım 8: Architect final review (brief check-off), Platform Owner (Muhlis) production deploy onayı
- §9 re-deploy + dogfood akışı

**AG yarı-otonom çalışıyor ama bu brief'te 1 explicit Architect onay noktası var (anonim fixture, Adım 2). Multi-root tasarımı v1.1'de net olduğu için ek onay noktası yok — ama Adım 3'te pipeline çağrı sitesinde sürpriz olursa AG durur ve sorar.**

---

## 14. Sources & References

- `claude_md_files/phase1_slice2d_status.md` — root cause, reproduce, hotfix scope (status doc)
- AG Discovery Raporu (2026-05-24, bu brief'e entegre) — view-filters signature, transformer satırlar, renderer multi-root kanıtı, pipeline path, counter mekaniği
- `claude_md_files/renderer_refactor_phase1_slice2d_brief.md` — Slice 2d brief (env var/build hataları status doc'ta düzeltildi)
- `claude_md_files/renderer_refactor_phase1_brief_v1_2.md` — Faz 1 canonical
- `claude_md_files/renderer_refactor_strategy_v2.md` — Strangler-fig + View-First mimari
- `docs/adr/005-state-machine-renderer.md` — D1 translation policy, §6 AST stability, §7 layout determinism
- `claude_md_files/state_machine_conformance_audit.md` — 10 bug audit
- `claude_md_files/diagram_render_backlog.md` — Bug-RENDER-01

**Kod referansları (AG raporundan, doğrulanmış):**
- `packages/diagram-service/src/rendering/state-machine/transformer.ts:162-207` (root-finding + compartment loop crash)
- `packages/diagram-service/src/rendering/state-machine/transformer.ts:306-308` (containment pass ikinci `find()!`)
- `packages/diagram-service/src/rendering/state-machine/renderer.ts:284-292` (renderer multi-root, **dokunulmuyor**)
- `packages/diagram-service/src/rendering/pipeline.ts:95-109` (wedge try/catch + counter)
- `packages/diagram-service/src/rendering/renderer-stats.ts` (counter implementation)
- `packages/diagram-service/src/transformer/view-filters.ts` (`filterStateTransitionView`, `applyViewFilter`)

---

**Brief sonu. AG: Discovery tamamlandı, Adım 1'den başla. Adım 2'de anonim fixture review'i için DUR.**
