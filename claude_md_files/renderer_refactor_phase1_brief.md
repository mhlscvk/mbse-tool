# Brief: Renderer Refactor — Phase 1 (State Machine View)

## 1. Bağlam

Bu brief, diagram renderer refactor'ının **ikinci sprint'i**. Faz 0 production'da çalışıyor: 5 slice, 1086 test, granüler observability, view registry lazy loading, hiyerarşik feature flag altyapısı. Tüm `byViewType` bucket'ları şu an `old-default` outcome'u ile dolu çünkü hiçbir mapping yok.

Faz 1'de **state-machine view renderer**'ını yazıp registry'ye kaydederek bir bucket'ı `new` outcome'a taşıyoruz. Aynı zamanda audit raporundaki 10 bug'ı çözüyoruz.

Referans dokümanlar:
- `claude_md_files/renderer_refactor_strategy_v2.md`
- `claude_md_files/renderer_refactor_phase0_brief_v3_1.md`
- `claude_md_files/state_machine_conformance_audit.md` ← **10 bug katalogu, regression checklist**
- `docs/diagram-renderer-architecture.md`
- `docs/adr/001-discriminated-union-ir.md`

## 2. Hedef

State-machine view renderer'ını şu sözleşmeye uygun şekilde yaz:

```typescript
ViewRenderer<StateMachineIR> {
  viewType: 'state-machine';
  transformAstToIR(model, viewSpec): StateMachineIR;
  toSModelRoot(ir): SModelRoot;
}
```

Registry'ye lazy-load kaydet, view-type-mapper'da `'state-transition' → 'state-machine'` entry'sini doldur, dogfooding flag ile prod'a deploy et. Platform Owner per-user flag açtığında state-machine view'larda yeni renderer çalışır, audit raporundaki 10 bug'ın tümünde düzelme görmeli.

## 3. Tasarım Kararları (Architect tarafından verildi)

### KARAR-1: IR Dil-Bağımsız
IR raw English'te tutulur, renderer `tr()` çağırarak çevirir.

```typescript
// IR'da:
compartment.kind = 'entry'  // literal, locale-independent

// Renderer'da:
const label = tr('state_machine.compartment_entry')  // 'Giriş' veya 'Entry'
```

**Gerekçe:** IR snapshot test'leri locale-independent kalır, aynı IR farklı dillere render edilir, state/transition isimleri user-defined olduğu için çevrilmez, sadece structural label'lar (entry/do/exit, via, [guard]) çevriliyor.

### KARAR-2: Dogfooding Flag ile Deploy
Flag-gated. Platform Owner kendi hesabında flag açar, real-world model'ler ile test eder, hazır olduğunda global default true.

**Gerekçe:** Strangler fig pattern'in asıl niyeti. Real-world dogfooding. Fallback güvenli — kullanıcılar bozulma görmez.

### KARAR-3: Kapsam — Tüm 10 Bug
P0+P1+P2 hepsi. SM-05 (nested action) zor olabilir; gerçekten zorlu çıkarsa Faz 1.1'e erte, ama default dahil.

## 4. Önkoşullar — Mevcut Sistem Doğrulaması

### 4.1. Mevcut state machine rendering kodu
`transformToBDD` içinde:
- State machine view path'leri (`if (viewType === 'state-transition')` veya benzeri) nerede?
- State node SModelRoot'ta nasıl temsil ediliyor (`type` field değeri)?
- Transition edges hangi type, label nasıl set ediliyor?
- Pseudo-state'ler şu an çiziliyor mu (büyük ihtimalle hayır — SM-04 bulgusu), çiziliyorsa nasıl encode ediliyor?

Bu bilgi, yeni renderer'ın görsel uyumluluğu için kritik.

### 4.2. View dropdown options
Frontend view dropdown tam liste? State machine ile ilişkili olanlar hangileri? (Sadece `state-transition` mı, başka var mı?)

### 4.3. SysML v2 state machine AST node tipleri
Parser çıktısında state machine için `kind` değerleri:
- `state-def`?
- `state-usage`?
- `transition-usage`?
- `accept-action-usage`?
- Pseudo-state'ler parser-level nasıl?

Bu, transformer'ın AST'i nasıl gezeceğini belirler.

### 4.4. Frontend i18n entegrasyonu kontrolü
Mevcut diagram label'larında i18n kullanılıyor mu, hardcode mu? Slice 5'te `tr()` zaten projeye girmişti — diagram-service tarafında nasıl?

## 5. Fonksiyonel Gereksinimler

### FR-PH1-01: State Machine Transformer (AST → IR)

`packages/diagram-service/src/rendering/state-machine/transformer.ts`

**Davranışsal gereksinimler:**

**1. Trigger label parsing (SM-01 + SM-02 düzeltmesi):**
`accept ItemDefs::PowerOn via sensor2Platform` → `TransitionLabel`:
- `trigger: 'PowerOn'` (qualified name son segmenti, paket adı yok)
- `modifier: 'via sensor2Platform'`
- `guard: undefined` (yoksa)
- `effect: undefined` (yoksa)

**2. Bodyless state handling (SM-03):**
`state Error;` → IR node:
```typescript
{
  kind: 'state',
  name: 'Error',
  compartments: [],     // boş, undefined değil
  containedNodes: [],
  containedEdges: []
}
```

**3. Pseudo-state recognition (SM-04):**
- `States::StateAction::start` → `{ kind: 'pseudo-initial', name: undefined }`
- `States::StateAction::done` → `{ kind: 'pseudo-final', name: undefined }`
- Her container (üst seviye + her composite state) için ayrı pseudo-state instance

**4. Nested state machine handling (SM-04 + SM-06 + SM-07):**
- Composite state'ler (`On` içinde `Normal`, `Degraded`) → `containedNodes` ve `containedEdges` doldurulur
- Sub-state'lerin kendi compartment'ları görünür
- Her composite state kendi initial pseudo-state'ine sahip olabilir

**5. Compartment yapısı (SM-06 + SM-07):**
```typescript
{
  kind: 'entry' | 'do' | 'exit',
  actions: [{ name: '<action name>', semanticRef: {...} }]
}
```
- `entry action X` → `{ kind: 'entry', actions: [{ name: 'X', ... }] }`
- Birden fazla action varsa `actions: [...]`
- **`exit action ;` (boş action) handling**: Compartment hiç eklenmez. (Architect varsayılan, soru S1'de)

**6. Transition collection (SM-08):**
- Modeldeki **her** transition declaration IR'a girer
- Source veya target eksikse önce pseudo-state node'u eklenir
- Hiçbir transition silently atılmaz

**7. Nested action handling (SM-05 — P2):**
**Seçenek A (Architect varsayılan, soru S3):**
`entry action activation { action powerControl; ... }` → `actions: [{ name: 'activation' }]` — sub-action'lar gizli.

Eğer implementasyon sırasında Seçenek B daha doğru görünürse, brief'e not düş ve Architect'e sor.

### FR-PH1-02: State Machine Renderer (IR → SModelRoot)

`packages/diagram-service/src/rendering/state-machine/renderer.ts`

**Davranışsal gereksinimler:**

**1. Output şema uyumluluğu:**
Mevcut `transformToBDD`'nin state machine view'unda ürettiği SModelRoot şeması ile birebir aynı node/edge tipleri (sadece içerik doğru). Önkoşul 4.1'in cevabı bu şemayı verir.

**2. Label rendering (KARAR-1 uygulaması):**
```typescript
// Transition label:
const parts: string[] = [];
if (label.trigger) parts.push(label.trigger);  // user-defined name, raw
if (label.modifier) parts.push(label.modifier);  // 'via X' — model'in kendisi, çevrilmez
if (label.guard) parts.push(`[${label.guard}]`);
if (label.effect) parts.push(`/ ${label.effect}`);
const labelText = parts.join(' ');

// Compartment label:
const compartmentLabel = `${tr(`state_machine.compartment_${comp.kind}`)} /`;
```

**3. Pseudo-state geometrisi:**
- `pseudo-initial`: dolu siyah daire (UML standard)
- `pseudo-final`: çift daire (içerde dolu)
- SModelRoot encoding önkoşul 4.1'in cevabına göre

**4. Nested state container:**
Composite state'lerin sub-state'leri SModelRoot'ta nasıl temsil ediliyor (`children` array, ayrı container node, vb.) — önkoşul 4.1.

**5. Orphan edge önleme (SM-09):**
Edge'in source veya target node'u SModelRoot'ta yoksa edge eklenmez.

### FR-PH1-03: View Type Mapper Update

`packages/diagram-service/src/rendering/view-type-mapper.ts`:

```typescript
export function mapToDiagramViewType(legacy: ViewType): DiagramViewType | null {
  switch (legacy) {
    case 'state-transition': return 'state-machine';
    default: return null;
  }
}
```

### FR-PH1-04: Registry Registration

`packages/diagram-service/src/index.ts` veya bootstrap:

```typescript
viewRegistry.register('state-machine', () =>
  import('./rendering/state-machine/index.js').then(m => m.stateMachineRenderer)
);
```

`packages/diagram-service/src/rendering/state-machine/index.ts`:

```typescript
export const stateMachineRenderer: ViewRenderer<StateMachineIR> = {
  viewType: 'state-machine',
  transformAstToIR: transformAstToStateMachineIR,
  toSModelRoot: stateMachineToSModelRoot,
};
```

### FR-PH1-05: Settings UI Feature Flag Toggle

`packages/web-client/src/pages/SettingsPage.tsx` içine bölüm:

```
┌─────────────────────────────────────┐
│ Renderer Beta                       │
├─────────────────────────────────────┤
│ [ ] State Machine (new renderer)    │
│     Audit raporunda tanımlanmış 10  │
│     bug için yeni implementasyon.   │
└─────────────────────────────────────┘
```

Toggle:
- 2-state (on/off) — Architect varsayılan, soru S4
- On → `PATCH /api/users/me/feature-flags` : `{ 'state-machine-new-renderer': true }`
- Off → `PATCH /api/users/me/feature-flags` : `{ 'state-machine-new-renderer': null }` (delete, global default'a düşer)

i18n key'leri (en + tr parity):
- `settings.renderer_beta.title`
- `settings.renderer_beta.state_machine_label`
- `settings.renderer_beta.state_machine_description`

### FR-PH1-06: Sensor-Systems Fixture'ını Doldur

```
packages/diagram-service/tests/fixtures/state-machine/sensor-systems/
  model.sysml                  # SensorSystem modeli tam içerik
  expected-ir.json             # Hand-written IR (audit "Doğru Render" temel alınarak)
  expected-smodel.json         # Hand-written SModelRoot
  reference/
    notes.md                   # 10 bug checklist, her birinin status'u
    pilot-screenshot.png       # Manuel — Platform Owner SysON/Pilot Impl'den çekecek
```

**Test:**
```typescript
it('should render SensorSystem correctly per audit document', async () => {
  const fixture = await loadFixture('sensor-systems');
  const renderer = await viewRegistry.get('state-machine');
  const ir = renderer.transformAstToIR(fixture.model, viewSpec);
  expect(ir).toEqual(fixture.expectedIR);
  
  const sModelRoot = renderer.toSModelRoot(ir);
  expect(sModelRoot).toEqual(fixture.expectedSModelRoot);
});
```

### FR-PH1-07: i18n Keys

Yeni key'ler (`en.json` + `tr.json` parity zorunlu):

```
state_machine.compartment_entry          → "entry" / "Giriş"
state_machine.compartment_do             → "do" / "Yap"
state_machine.compartment_exit           → "exit" / "Çıkış"
state_machine.compartment_internal       → "internal" / "İçsel"
settings.renderer_beta.title             → "Renderer Beta" / "Render Beta"
settings.renderer_beta.state_machine_label → "State Machine (new)" / "Durum Makinesi (yeni)"
settings.renderer_beta.state_machine_description → "..." / "..."
```

Translation review için `docs/translation-review.md`'ye ekle.

## 6. Non-Functional Gereksinimler

### NFR-PH1-01: Bundle Size
- State machine renderer **lazy chunk** olmalı
- Lazy chunk size: <50KB minified, <15KB gzip
- Initial bundle delta: ≤ 0.5KB gzip (Faz 0 baseline'ından)

### NFR-PH1-02: Performance
- Transform + toSModelRoot süresi: SensorSystem benzeri model için <50ms
- Mevcut transformToBDD'ye göre ≤2x yavaşlama kabul edilir

### NFR-PH1-03: Type Safety
- `any` yasak
- IR discriminated union exhaustiveness korunur
- Tüm fonksiyonlar tip-tam

### NFR-PH1-04: Test Coverage
- Sensor-systems fixture testi
- Her transformer fonksiyonu unit testi (label parsing, pseudo-state, nested)
- Her bug için regression test (10 madde)
- Minimum 30 yeni test

### NFR-PH1-05: Observability
- Yeni renderer çağrıldığında `byViewType['state-machine'].new` artar
- Fallback olursa `byViewType['state-machine'].old-fallback-from-new` artar
- Hata durumunda structured log

## 7. Kabul Kriterleri

### Audit Bug Regression (10 — kritik)
- [ ] **SM-01**: Transition label sadece trigger event ismini gösterir
- [ ] **SM-02**: `via <port>` modifier render edilir
- [ ] **SM-03**: Gövdesiz state görselde mevcut
- [ ] **SM-04**: Pseudo-state'ler (initial/final) UML standard geometride
- [ ] **SM-05** (P2): Seçenek A uygulanmış (veya 1.1'e ertelenmiş, dökümante)
- [ ] **SM-06**: On state compartment'larının tümü çizilir
- [ ] **SM-07**: Sub-state action'ları çizilir
- [ ] **SM-08**: Modeldeki tüm transition'lar görselde
- [ ] **SM-09**: Orphan edge yok, viewport doğru
- [ ] **SM-10**: İki state arası iki ok'un yönü net

### Functional
- [ ] Sensor-systems fixture testi geçer
- [ ] Registry'ye state-machine kayıtlı, lazy load çalışıyor
- [ ] View-type-mapper `'state-transition' → 'state-machine'` döner
- [ ] Wedge: flag açıkken sayaç `new` kaydediyor

### UI
- [ ] Settings'te Renderer Beta bölümü görünür
- [ ] State Machine toggle PATCH endpoint'ine doğru payload gönderir
- [ ] Flag açıkken yeni renderer'ın çıktısı, kapalıyken davranış değişmez

### Documentation
- [ ] ADR-005: state machine renderer design
- [ ] sensor-systems/reference/notes.md: audit checklist
- [ ] state_machine_conformance_audit.md güncellendi (her bug "Çözüldü" + commit hash)
- [ ] i18n key'leri translation-review'a eklendi

### Behavior Preservation
- [ ] Mevcut 1086+ test geçer (yeni testler dahil 1116+)
- [ ] Flag kapalı kullanıcı için davranış birebir aynı
- [ ] Bundle delta NFR-PH1-01 sınırlarını karşılar

## 8. Kısıtlar

- Mevcut `transformToBDD` kodu değişmemeli
- SModelRoot şeması frontend'i kırmamalı (yeni node type'lar varsa frontend render desteği eklenir)
- i18n parity (en + tr) korunmalı
- Lazy load şart — initial bundle'a state machine kodu girmez

## 9. Deliverable Listesi

### Code
1. `packages/diagram-service/src/rendering/state-machine/transformer.ts`
2. `packages/diagram-service/src/rendering/state-machine/renderer.ts`
3. `packages/diagram-service/src/rendering/state-machine/index.ts`
4. `packages/diagram-service/src/rendering/view-type-mapper.ts` (update)
5. `packages/diagram-service/src/index.ts` (registry registration)
6. `packages/web-client/src/pages/SettingsPage.tsx` (UI bölümü)
7. `packages/web-client/src/i18n/en.json` + `tr.json` — yeni key'ler
8. `packages/web-client/src/components/Diagram/...` (yeni pseudo-state node komponenti, gerekirse)

### Fixtures
9. `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/model.sysml`
10. `expected-ir.json`
11. `expected-smodel.json`
12. `reference/notes.md`
13. (Manuel — Platform Owner) `reference/pilot-screenshot.png`

### Tests
14. `transformer.test.ts` — unit testler
15. `renderer.test.ts` — unit testler
16. `integration.test.ts` — fixture-based end-to-end

### Docs
17. `docs/adr/005-state-machine-renderer.md`
18. `claude_md_files/state_machine_conformance_audit.md` (update)
19. `docs/translation-review.md` (i18n key'ler)

## 10. Sıra Önerisi

1. Önkoşulları doğrula (4.1, 4.2, 4.3, 4.4)
2. ADR-005 taslağı (kararları yaz)
3. Manuel `expected-ir.json` yaz (audit "Doğru Render" temel alınarak)
4. Transformer TDD: expected-ir'a yaklaşan testler + transformer
5. Manuel `expected-smodel.json` yaz
6. Renderer TDD: expected-smodel'a yaklaşan testler + renderer
7. View-type-mapper update + registry registration
8. Settings UI toggle + i18n key'ler
9. Integration test fixture
10. Local smoke: flag aç, sensor-systems render et, audit checklist
11. Deploy: runbook + dogfooding adımı
12. Production smoke: Platform Owner flag aç, audit checklist tekrar
13. Final report

## 11. Açık Sorular (Architect varsayılan cevaplarıyla)

Implementasyon sırasında daha iyi bir karar görürsen Architect'e sor:

**S1: `exit action ;` (boş action) gösterilir mi?**
Varsayılan: Hayır, compartment hiç eklenmez. Audit raporu netleştirmemiş.

**S2: Pseudo-state SModelRoot encoding**
Önkoşul 4.1'in cevabına bağlı. Frontend desteği yoksa yeni node type + frontend renderer komponenti Faz 1 scope'unda.

**S3: SM-05 (nested action) Seçenek A mı B mi?**
Varsayılan: A (sade). Sub-action'lar gizli, sadece parent action adı gösterilir.

**S4: Settings toggle 2-state mi 3-state mi?**
Varsayılan: 2-state (on/off). Off → null payload → global default'a düşer.

Bu varsayılanlar ilerleme için yeterli. Bir tanesinin gerçekten yanlış olduğunu görürsen Architect'e sor, dur.

## 12. Süre Tahmini

**İndikatif:** 2-3 hafta. Faz 0 1-1.5 haftada bittiği için doğal genişleme — transformer + renderer + fixture + UI + 30 test. AG kendi tahminini önkoşullardan sonra revize edebilir.

## 13. Bağlantılı İçerik Fırsatı

Faz 1 bitince LinkedIn post'ları:
- "State machine view'un 10 bug'ı, audit-driven düzeltme"
- "View-First architecture in practice — Phase 1 results"
- "Dogfooding feature flags — how I rolled out a renderer to myself first"
- "Tip seviyesinde bug önleme: discriminated union IR'ın getirisi"
