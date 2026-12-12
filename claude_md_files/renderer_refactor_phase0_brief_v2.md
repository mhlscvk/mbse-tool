# Brief: Renderer Refactor — Phase 0 (Foundation) — REVISED v2

## Önceki Versiyondan Farklar

Bu brief, Antigravity Claude'un strateji review'unda yükselttiği 4 kritik soruya verilen kararlar üzerine **revize edilmiştir**:

1. **IR yapısı:** Discriminated union (her view kendi tipleri) — opaque metadata bag değil
2. **Feature flag scope:** Global env var + per-user override (hiyerarşik)
3. **Pilot verification:** Üç katmanlı, sadece manuel layer'da pilot involved
4. **Lazy loading:** View renderer'ları dynamic import ile lazy load — Faz 0'dan itibaren altyapısı kurulur

Ayrıca strateji belgesinde "ELK swap" argümanı geri çekildi; IR'ın justification'ı sadece testability + view sharing + type safety + layout/render decoupling üzerinden.

## 1. Bağlam

Bu brief, diagram renderer refactor'ının **birinci sprint'idir**. Önce `renderer_refactor_strategy.md`'yi oku — mimari prensipler ve "Strangler Fig" yaklaşımı orada anlatıldı.

Bu sprint'te kod henüz "yeni bir view rendere etmiyor". Sadece **altyapı** kuruluyor. Faz 1 (State Machine view) bu altyapı üzerinde çalışacak.

## 2. Hedef

Dört yapı taşını oluştur:

1. **Intermediate Representation (IR)** — discriminated union, her view kendi tipleri
2. **View Registry** — lazy-loading destekli, dynamic import ile
3. **Hiyerarşik Feature Flag** — global env var + per-user override
4. **Verification altyapısı** — IR snapshot + SVG snapshot + manual reference holder

Bu sprint sonunda **hiçbir mevcut view'un davranışı değişmeyecek**. Sadece yeni infrastructure mevcut olacak. Eski transformer hâlâ varsayılan.

## 3. Kapsam

### In scope
- IR tipi tanımlamaları (TypeScript, discriminated union)
- View registry (lazy-loading destekli)
- Hiyerarşik feature flag mekanizması (global env var + per-user DB override)
- Bir "no-op renderer" placeholder
- Mevcut pipeline'a wedge entegrasyonu
- Test infrastructure: IR fixture loader, SVG snapshot setup, manual reference holder
- User schema migration: `featureFlags` JSON field

### Out of scope
- Hiçbir view için gerçek renderer (Faz 1'den itibaren)
- Eski transformer'da değişiklik
- Pilot implementation entegrasyonu (sadece manuel referans çerçevesi hazırlanır)
- UI değişiklikleri (Settings'te flag toggle Faz 0 sonunda yapılır, isteğe bağlı)

## 4. Önkoşullar — Mevcut Sistem Doğrulaması

Bunları doğrulayıp cevapları bana yaz, gerekirse implementasyon başlamadan brief'i revize edeceğim:

1. **`shared-types` paketi** — IR tipleri için doğru ev mi? Web-client ve diagram-service ortak kullanacak. Build sistemi bunu destekliyor mu (örn. monorepo + composite TypeScript projects)?

2. **`User` Prisma şeması** — `featureFlags` JSON field eklemek için migration uygun mu? Var olan migration history'i temiz mi?

3. **Mevcut WebSocket protokolü** — diagram-service ↔ web-client arasında payload formatı nedir? IR'a doğrudan paslayabilecek miyiz, yoksa adapter layer mı?

4. **Snapshot test library** — Vitest snapshot mı, jest-image-snapshot benzeri görsel snapshot library'si var mı? SVG snapshot için byte-level compare mi yoksa structural diff mi tercih?

5. **Dynamic import desteği** — Vite config dynamic import'ları code-split ediyor mu? Yoksa rollup config'i değişmesi gerekir mi?

## 5. Fonksiyonel Gereksinimler

### FR-PH0-01: IR Type Definitions (Discriminated Union)

`packages/shared-types/src/diagram-ir/` dizini altında:

```typescript
// packages/shared-types/src/diagram-ir/common.ts
export interface IRMetadata {
  generatedAt: string;          // ISO datetime
  rendererVersion: string;
  modelChecksum?: string;       // SHA of source SysML, for cache invalidation
}

export interface IRPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IRSemanticRef {
  astNodeId: string;
  sourceFile?: string;
  sourceLine?: number;
  qualifiedName?: string;       // e.g. "SensorSystem::On::Normal"
}

// packages/shared-types/src/diagram-ir/state-machine.ts
export type StateMachineNodeKind =
  | 'state'
  | 'pseudo-initial'
  | 'pseudo-final'
  | 'pseudo-choice'
  | 'pseudo-junction';

export interface StateMachineNode {
  id: string;
  kind: StateMachineNodeKind;
  name?: string;                        // pseudo-state'ler için undefined
  semanticRef: IRSemanticRef;
  compartments?: StateCompartment[];    // sadece kind === 'state'
  containedNodes?: string[];            // nested state ID'leri
  containedEdges?: string[];            // bu state'in içindeki transition ID'leri
  position?: IRPosition;                // layout sonrası set edilir
}

export interface StateCompartment {
  kind: 'entry' | 'do' | 'exit' | 'internal';
  actions: StateAction[];
}

export interface StateAction {
  name: string;
  semanticRef: IRSemanticRef;
  // Faz 1'de basit: ad. İleride nested action support eklenecek.
}

export interface TransitionEdge {
  id: string;
  kind: 'transition';
  sourceId: string;
  targetId: string;
  semanticRef: IRSemanticRef;
  label: TransitionLabel;
  position?: { points: IRPosition[] }; // layout sonrası
}

export interface TransitionLabel {
  trigger?: string;        // ItemDefs::PowerOn → "PowerOn"
  guard?: string;          // [batteryLow]
  effect?: string;         // / doSomething
  modifier?: string;       // via sensor2Platform
}

export interface StateMachineIR {
  viewType: 'state-machine';
  metadata: IRMetadata;
  nodes: StateMachineNode[];
  edges: TransitionEdge[];
}

// packages/shared-types/src/diagram-ir/index.ts
export type DiagramIR =
  | StateMachineIR
  // | BlockDefinitionIR    // Faz 2
  // | InternalBlockIR      // Faz 3
  // | RequirementIR        // Faz 4
  // | ActionIR             // Faz 5
  // | UseCaseIR            // Faz 6
  ;

export type ViewType = DiagramIR['viewType'];
```

**Önemli tasarım kararları:**
- Her view kendi node/edge tipleri (discriminated union)
- View tipi `viewType` field'ı ile ayırt edilir
- `TransitionLabel` artık yapılandırılmış — Bug-SM-01 (paket adı görünmesi) tip seviyesinde önleniyor
- `semanticRef` her node/edge'de zorunlu — debug ve traceability için
- `position` layout sonrası set edilir; transformer'dan çıkışta undefined
- Faz 0'da sadece `StateMachineIR` export edilir, diğerleri yorum satırında bekler

### FR-PH0-02: View Registry (Lazy Loading)

`packages/diagram-service/src/rendering/view-registry.ts`:

```typescript
import type { DiagramIR, ViewType } from '@systemodel/shared-types';

export interface ViewRenderer<IR extends DiagramIR> {
  readonly viewType: IR['viewType'];
  transformAstToIR(ast: SysMLAst, viewSpec: ViewSpec): IR;
  layoutIR(ir: IR): IR;                       // position'lar set edilmiş halde döner
  renderToSVG(layouted: IR): string;
}

// Lazy loader function — async, dynamic import yapar
export type RendererLoader = () => Promise<ViewRenderer<DiagramIR>>;

class ViewRegistry {
  private loaders = new Map<ViewType, RendererLoader>();
  private cached = new Map<ViewType, ViewRenderer<DiagramIR>>();

  register(viewType: ViewType, loader: RendererLoader): void {
    this.loaders.set(viewType, loader);
  }

  async get(viewType: ViewType): Promise<ViewRenderer<DiagramIR> | undefined> {
    if (this.cached.has(viewType)) return this.cached.get(viewType);
    const loader = this.loaders.get(viewType);
    if (!loader) return undefined;
    const renderer = await loader();
    this.cached.set(viewType, renderer);
    return renderer;
  }

  has(viewType: ViewType): boolean {
    return this.loaders.has(viewType);
  }
}

export const viewRegistry = new ViewRegistry();
```

Faz 0'da kayıtlı renderer **yok**. Faz 1'de state machine renderer'ı şöyle kaydolacak:

```typescript
viewRegistry.register('state-machine', () =>
  import('./state-machine/index.js').then(m => m.stateMachineRenderer)
);
```

Vite/Rollup bu dynamic import'u code-split eder, state machine renderer initial bundle'a girmez.

### FR-PH0-03: Hiyerarşik Feature Flag

```typescript
// packages/diagram-service/src/rendering/feature-flags.ts
export type RendererFlag =
  | 'state-machine-new-renderer'
  | 'block-definition-new-renderer'
  | 'internal-block-new-renderer'
  | 'requirement-new-renderer'
  | 'action-new-renderer'
  | 'use-case-new-renderer';

export interface FlagContext {
  userId?: string;
  viewType: ViewType;
}

export interface FlagProvider {
  isEnabled(flag: RendererFlag, context: FlagContext): Promise<boolean>;
}

export class HierarchicalFlagProvider implements FlagProvider {
  constructor(
    private userFeatureFlagsProvider: (userId: string) => Promise<Record<string, boolean> | null>
  ) {}

  async isEnabled(flag: RendererFlag, context: FlagContext): Promise<boolean> {
    // 1. Per-user override varsa o öncelikli
    if (context.userId) {
      const userFlags = await this.userFeatureFlagsProvider(context.userId);
      if (userFlags && flag in userFlags) {
        return userFlags[flag];
      }
    }

    // 2. Global env var
    const envName = `FF_${flag.toUpperCase().replace(/-/g, '_')}`;
    return process.env[envName] === 'true';
  }
}
```

Per-user override için `User.featureFlags JSON?` field gerekli (Prisma migration).

**Başlangıç stratejisi:** Tüm flag'ler `false` (env var set edilmemiş). Per-user override mekanizması Faz 0'da hazır ama kimsenin override'ı yok.

### FR-PH0-04: User Schema Migration

```prisma
model User {
  // ... mevcut field'lar ...
  featureFlags  Json?     // örn: { "state-machine-new-renderer": true }
}
```

Migration:
```sql
ALTER TABLE "User" ADD COLUMN "featureFlags" JSONB;
```

API endpoint (sadece dogfounders için, admin-only):
```
PATCH /api/users/me/feature-flags
Body: { "state-machine-new-renderer": true }
Auth: JWT required
```

Faz 0'da bu endpoint admin-only (sadece sen kullanırsın). Faz 1+ dogfooding sırasında kullanılacak.

### FR-PH0-05: Pipeline Wedge

Mevcut diagram-service WebSocket handler'ı:

```typescript
async function renderDiagram(ast, viewSpec, context) {
  const viewType = detectViewType(viewSpec);

  const newRendererEnabled = await flagProvider.isEnabled(
    `${viewType}-new-renderer` as RendererFlag,
    { userId: context.userId, viewType }
  );

  if (newRendererEnabled) {
    const renderer = await viewRegistry.get(viewType);
    if (renderer) {
      try {
        return await runNewPipeline(renderer, ast, viewSpec);
      } catch (err) {
        logger.warn('New renderer failed, falling back', { viewType, err });
        // fall through to old pipeline
      }
    } else {
      logger.warn('New renderer enabled but not registered', { viewType });
    }
  }

  return runOldPipeline(ast, viewSpec);
}
```

**Kritik:** Yeni renderer fail ederse veya yoksa, **sessizce eskiye düşmeli**. Kullanıcı bozuk diyagram görmemeli. Hata log'a yazılmalı.

### FR-PH0-06: Verification Infrastructure (Üç Katmanlı)

**Katman 1 — IR Snapshot Tests (otomatik, CI'da)**

```typescript
// packages/diagram-service/tests/rendering/ir-snapshot.test.ts
describe('IR Snapshot Tests', () => {
  it('should produce expected IR for SensorSystems state machine', async () => {
    const sysmlSource = await readFile('fixtures/state-machine/sensor-systems/model.sysml');
    const ast = parseSysML(sysmlSource);
    const renderer = await viewRegistry.get('state-machine');
    const ir = renderer!.transformAstToIR(ast, viewSpec);

    expect(ir).toMatchSnapshot('fixtures/state-machine/sensor-systems/expected-ir.json');
  });
});
```

Faz 0'da: bu test infrastructure kurulur, ama henüz fixture yok (no-op).

**Katman 2 — SVG Snapshot Tests (otomatik, CI'da)**

```typescript
describe('SVG Snapshot Tests', () => {
  it('should render expected SVG from sample IR', async () => {
    const ir = await loadFixture('fixtures/state-machine/sensor-systems/expected-ir.json');
    const renderer = await viewRegistry.get('state-machine');
    const layoutedIR = renderer!.layoutIR(ir);
    const svg = renderer!.renderToSVG(layoutedIR);

    expect(normalizeSVG(svg)).toMatchSnapshot('fixtures/.../expected.svg');
  });
});
```

SVG normalization gerekli — ELK layout'u deterministic olsa bile floating-point precision farklarını absorbe etmek için. `normalizeSVG` helper: round numeric attributes to 2 decimals, sort attributes alphabetically.

**Katman 3 — Manual Reference Holder (CI'da değil, dokümantasyon)**

Her fixture'ın `reference/` klasörü altında:
- `pilot-screenshot.png` — Pilot Implementation'dan alınmış (manuel)
- `notes.md` — Manuel inceleme notları, "Bug-SM-01 düzeltildi mi?" checklist'i

Bu klasör **CI'da test edilmez**, code reviewer veya Platform Owner manuel inceler. Fixture commit edilirken `notes.md`'de "manual review by [name] on [date]" entry'si olmalı.

### FR-PH0-07: Fixture Format

```
packages/diagram-service/tests/fixtures/state-machine/
  sensor-systems/
    model.sysml                    # source
    expected-ir.json               # IR snapshot
    expected.svg                   # SVG snapshot
    reference/
      pilot-screenshot.png         # manuel referans (commit edilir)
      syson-screenshot.png         # opsiyonel ikinci referans
      notes.md                     # manuel review notları
  empty/
    model.sysml                    # smoke test fixture
    expected-ir.json
    expected.svg
```

Faz 0'da en az 2 fixture: `empty` (smoke test) ve bir tanesi `sensor-systems` (preview olarak commit edilir, Faz 1'de doldurulur).

## 6. Non-Functional Gereksinimler

### NFR-PH0-01: Bundle Size (Revize)
- Faz 0 yeni infrastructure (`shared-types` IR + registry + flags + wedge): **max +5KB minified** initial bundle
- View renderer'lar lazy-loaded — initial bundle'a girmez
- Vite/Rollup config: dynamic import'ların **otomatik code split** ediliyor olduğunu doğrula

### NFR-PH0-02: Performance
- Wedge mekanizması (flag check + routing): hot-path'te <2ms
- Async flag lookup için cache (per-request) — DB roundtrip her render'da olmamalı
- Wedge'in old pipeline tarafına perf overhead'ı sıfır olmalı (mevcut davranış değişmesin)

### NFR-PH0-03: Type Safety
- IR tipleri **tam typed**. `any` kullanılmamalı, `unknown` minimum
- Discriminated union: `viewType` field switch ile tip narrowing çalışmalı
- Yeni view tipi eklendiğinde TypeScript exhaustiveness check otomatik

### NFR-PH0-04: Backward Compatibility
- Mevcut WebSocket protokolü değişmemeli
- Mevcut frontend hiçbir değişiklik gerektirmeden çalışmalı
- Per-user feature flag'i set edilmemiş kullanıcılar **eski davranışı** görmeli (no surprise)

### NFR-PH0-05: Observability
- Wedge'in hangi pipeline'ı kullandığını her render'da log'a yazsın (debug level)
- Yeni renderer fail edip eskiye düşerse warn level + error stack
- Bu log'lar Faz 1+ dogfooding sırasında hangi view'ların yeni renderer'a düştüğünü görmek için kritik

## 7. Kabul Kriterleri

- [ ] IR tipleri `shared-types`'a eklendi, discriminated union çalışıyor (TypeScript exhaustiveness check test edilmiş)
- [ ] View registry kuruldu, lazy loading mekanizması test edildi (mock renderer ile)
- [ ] Hiyerarşik feature flag çalışıyor: env var ile global, DB ile per-user — ikisi de test edildi
- [ ] User schema'da `featureFlags` field eklendi, migration uygulandı
- [ ] Pipeline wedge mevcut transformer'ı kırmadı (mevcut tüm testler geçiyor)
- [ ] Wedge log atıyor — hangi pipeline kullanıldı
- [ ] Yeni renderer fail ederse eskiye düşüyor (chaos test ile doğrulandı)
- [ ] Test infrastructure kurulu: IR snapshot, SVG snapshot, fixture loader
- [ ] En az 2 fixture iskeleti hazır (`empty` smoke + `sensor-systems` Faz 1'de doldurulacak)
- [ ] Bundle size kriterleri karşılanıyor (Vite build çıktısı doğrulandı)
- [ ] Vite dynamic import otomatik code-split ediyor (test: kayıtlı renderer initial bundle'a girmiyor)
- [ ] `docs/diagram-renderer-architecture.md` yazıldı, mimari ve loop closure açıklanıyor
- [ ] `docs/adr/` (Architecture Decision Records) klasörü oluşturuldu, 4 ADR yazıldı (discriminated union, lazy loading, hierarchical flag, three-layer verification)

## 8. Kısıtlar

- **Mevcut eski transformer kodu değişmemeli** — sadece wedge entry point'inde çağrı sarmalanır
- **Yeni runtime bağımlılık eklenmemeli** — TypeScript ve mevcut araçlarla halledilebilir
- **API contract değişmemeli** — frontend bilmeden çalışmalı (sadece yeni endpoint eklenir: `/api/users/me/feature-flags`)
- **Prisma migration backward-compatible** — eski kullanıcılar `featureFlags = null` ile devam eder

## 9. Deliverable Listesi

1. `packages/shared-types/src/diagram-ir/common.ts` — ortak tipler
2. `packages/shared-types/src/diagram-ir/state-machine.ts` — state machine IR tipleri
3. `packages/shared-types/src/diagram-ir/index.ts` — discriminated union export
4. `packages/diagram-service/src/rendering/view-registry.ts` — lazy loading registry
5. `packages/diagram-service/src/rendering/feature-flags.ts` — hierarchical flag provider
6. `packages/diagram-service/src/rendering/pipeline.ts` — wedge
7. `packages/diagram-service/src/rendering/no-op-renderer.ts` — placeholder (test için)
8. `packages/api-server/prisma/migrations/.../migration.sql` — featureFlags field
9. `packages/api-server/src/routes/users.ts` — `/users/me/feature-flags` endpoint
10. `packages/diagram-service/tests/fixtures/state-machine/empty/` — smoke fixture
11. `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/` — Faz 1 için iskelet
12. `packages/diagram-service/tests/rendering/*.test.ts` — wedge, registry, flag, snapshot test'leri
13. `docs/diagram-renderer-architecture.md` — mimari dokümantasyon
14. `docs/adr/001-discriminated-union-ir.md`
15. `docs/adr/002-lazy-loading-renderers.md`
16. `docs/adr/003-hierarchical-feature-flags.md`
17. `docs/adr/004-three-layer-verification.md`

## 10. Sıra Önerisi

1. Önkoşulları doğrula (5 madde) — gerekirse bana sor
2. ADR'leri yaz (architectural decisions önce, kod sonra)
3. IR tiplerini tanımla (shared-types), TypeScript compile
4. View registry (lazy loading patterns ile)
5. Feature flag provider (her iki layer)
6. User schema migration + endpoint
7. Wedge'i mevcut pipeline'a entegre et
8. No-op renderer placeholder
9. Test infrastructure (fixture loader, snapshot helpers)
10. Manuel smoke test: env var aç → no-op pipeline çalışıyor mu? Kapalı → eski davranış aynen?
11. Bundle size doğrulaması
12. Docs

## 11. Sorular (Antigravity Claude'a)

- Mevcut WebSocket payload'ında AST mi yoksa pre-rendered SVG mi geçiyor? Yeni IR'a uyum için adapter gerekir mi?
- Vite config'de manuel chunk splitting var mı yoksa default mu? Dynamic import code-split otomatik mi?
- Mevcut snapshot test framework'ü hangisi (Vitest, jest-snapshot, custom)?
- Per-user feature flag UI'ı Faz 0'da yapılsın mı (Settings'te basit toggle), yoksa sadece API ile şimdilik?
- ADR formatı için bir template tercih edilir mi (MADR, Nygard)?
