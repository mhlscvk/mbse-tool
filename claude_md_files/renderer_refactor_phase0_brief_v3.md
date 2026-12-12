# Brief: Renderer Refactor — Phase 0 (Foundation) — v3

## v2'den Farklar

Bu brief, Antigravity Claude'un v2 review'unda yükselttiği 10 maddeye verilen cevaplar üzerine **yeniden revize edilmiştir**:

1. **AST node ID üretimi** önkoşullara eklendi (madde 1)
2. **Wedge dönüş sözleşmesi** explicit yazıldı (madde 2)
3. **FeatureFlagsService + Zod schema** zorunlu hale getirildi (madde 3)
4. **Renderer observability** zorunlu deliverable: response header + admin stats endpoint (madde 4)
5. **Wedge bypass test matrisi** 7 spesifik case ile genişletildi (madde 5)
6. **Endpoint authorization** netleşti: self-mutation, admin-only değil (madde 6)
7. **`empty` fixture amacı** açıkça yazıldı: infrastructure smoke (madde 7)
8. **Section 11 soruları** temizlendi — sadece karar gerektirenler (madde 8)
9. **Bundle ölçü birimi** netleştirildi: gzip delta, ölçüm komutu (madde 9)
10. **Süre tahmini** indikatif olarak işaretlendi (madde 10)

## 1. Bağlam

Bu brief, diagram renderer refactor'ının **birinci sprint'idir**. Önce `renderer_refactor_strategy_v2.md`'yi oku — mimari prensipler ve "Strangler Fig" yaklaşımı orada anlatıldı.

Bu sprint'te kod henüz "yeni bir view rendere etmiyor". Sadece **altyapı** kuruluyor. Faz 1 (State Machine view) bu altyapı üzerinde çalışacak.

## 2. Hedef

Beş yapı taşını oluştur:

1. **Intermediate Representation (IR)** — discriminated union, her view kendi tipleri
2. **View Registry** — lazy-loading destekli, dynamic import ile
3. **Hiyerarşik Feature Flag** — global env var + per-user override + Zod schema validation
4. **Verification altyapısı** — IR snapshot + SVG snapshot + manual reference holder
5. **Renderer observability** — response header + admin stats endpoint

Bu sprint sonunda **hiçbir mevcut view'un davranışı değişmeyecek**. Sadece yeni infrastructure mevcut olacak. Eski transformer hâlâ varsayılan.

## 3. Kapsam

### In scope
- IR tipi tanımlamaları (TypeScript, discriminated union)
- View registry (lazy-loading destekli)
- Hiyerarşik feature flag mekanizması (global env var + per-user DB + Zod schema)
- `FeatureFlagsService` — DB JSON'una single point of access
- Bir "no-op renderer" placeholder
- Mevcut pipeline'a wedge entegrasyonu (explicit return contract ile)
- Test infrastructure: IR fixture loader, SVG snapshot setup, manual reference holder
- Renderer observability: `X-Renderer-Used` header + admin stats endpoint
- User schema migration: `featureFlags` JSON field
- Settings UI'da basit per-user flag toggle (eğer Section 11'de "yapılsın" cevabı verildiyse)

### Out of scope
- Hiçbir view için gerçek renderer (Faz 1'den itibaren)
- Eski transformer'da değişiklik
- Pilot implementation entegrasyonu (sadece manuel referans çerçevesi hazırlanır)

## 4. Önkoşullar — Mevcut Sistem Doğrulaması

Bunları doğrulayıp cevapları bana yaz, gerekirse implementasyon başlamadan brief'i revize edeceğim:

1. **`shared-types` paketi** — IR tipleri için doğru ev mi? Web-client ve diagram-service ortak kullanacak. Build sistemi bunu destekliyor mu?

2. **`User` Prisma şeması** — `featureFlags JSONB?` field eklemek için migration uygun mu? Migration history temiz mi?

3. **Mevcut WebSocket protokolü** — diagram-service ↔ web-client arasında payload tipi nedir? `runOldPipeline` şu an ne dönüyor (SVG string mi, SModelRoot mi, başka bir DTO mu)? Bu sözleşme **wedge tasarımını doğrudan belirliyor** — Section 5 FR-PH0-05'te değişikliğe yol açabilir.

4. **Snapshot test library** — Vitest snapshot mı, jest-image-snapshot benzeri görsel snapshot library'si var mı? SVG snapshot için byte-level compare mi yoksa structural diff mi?

5. **Dynamic import + code splitting** — Vite config dynamic import'ları otomatik code-split ediyor mu? Yoksa rollup config'i değişmesi gerekir mi?

6. **AST node identity** — Mevcut SysML parser'ı her AST node'a stabil, unique bir ID üretiyor mu? Eğer üretmiyorsa, `IRSemanticRef.astNodeId` field'ı için bir strateji gerek (örn. parser'a ID injection, ya da computed qualified name kullanımı). Bu önkoşulun cevabı `semantic-ref` tasarımını şekillendirecek.

## 5. Fonksiyonel Gereksinimler

### FR-PH0-01: IR Type Definitions (Discriminated Union)

`packages/shared-types/src/diagram-ir/` dizini altında:

```typescript
// packages/shared-types/src/diagram-ir/common.ts
export interface IRMetadata {
  generatedAt: string;
  rendererVersion: string;
  modelChecksum?: string;
}

export interface IRPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IRSemanticRef {
  astNodeId: string;            // önkoşul madde 6'nın cevabına göre kaynağı belirlenir
  sourceFile?: string;
  sourceLine?: number;
  qualifiedName?: string;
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
  name?: string;
  semanticRef: IRSemanticRef;
  compartments?: StateCompartment[];
  containedNodes?: string[];
  containedEdges?: string[];
  position?: IRPosition;
}

export interface StateCompartment {
  kind: 'entry' | 'do' | 'exit' | 'internal';
  actions: StateAction[];
}

export interface StateAction {
  name: string;
  semanticRef: IRSemanticRef;
}

export interface TransitionEdge {
  id: string;
  kind: 'transition';
  sourceId: string;
  targetId: string;
  semanticRef: IRSemanticRef;
  label: TransitionLabel;
  position?: { points: IRPosition[] };
}

export interface TransitionLabel {
  trigger?: string;
  guard?: string;
  effect?: string;
  modifier?: string;
}

export interface StateMachineIR {
  viewType: 'state-machine';
  metadata: IRMetadata;
  nodes: StateMachineNode[];
  edges: TransitionEdge[];
}

// packages/shared-types/src/diagram-ir/index.ts
export type DiagramIR = StateMachineIR;  // Faz 1+ ile genişler
export type ViewType = DiagramIR['viewType'];
```

**Önemli tasarım kararları:**
- Discriminated union — her view kendi node/edge tipleri
- `TransitionLabel` yapılandırılmış — Bug-SM-01 tip seviyesinde önleniyor
- `semanticRef` her node/edge'de zorunlu
- `position` layout sonrası set edilir
- Faz 0'da sadece `StateMachineIR` export edilir

### FR-PH0-02: View Registry (Lazy Loading)

```typescript
// packages/diagram-service/src/rendering/view-registry.ts
import type { DiagramIR, ViewType } from '@systemodel/shared-types';

export interface ViewRenderer<IR extends DiagramIR> {
  readonly viewType: IR['viewType'];
  transformAstToIR(ast: SysMLAst, viewSpec: ViewSpec): IR;
  layoutIR(ir: IR): IR;
  renderToSVG(layouted: IR): string;
}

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

Faz 0'da kayıtlı renderer **yok**. Faz 1'de state machine renderer şöyle kaydolacak:

```typescript
viewRegistry.register('state-machine', () =>
  import('./state-machine/index.js').then(m => m.stateMachineRenderer)
);
```

### FR-PH0-03: Hiyerarşik Feature Flag (Zod Validated)

```typescript
// packages/diagram-service/src/rendering/feature-flags.ts
import { z } from 'zod';

export const RENDERER_FLAGS = [
  'state-machine-new-renderer',
  'block-definition-new-renderer',
  'internal-block-new-renderer',
  'requirement-new-renderer',
  'action-new-renderer',
  'use-case-new-renderer',
] as const;

export type RendererFlag = typeof RENDERER_FLAGS[number];

// Zod schema — DB read/write'ta validate
export const FeatureFlagsSchema = z.object(
  Object.fromEntries(RENDERER_FLAGS.map(f => [f, z.boolean().optional()]))
).strict();

export type FeatureFlags = z.infer<typeof FeatureFlagsSchema>;

export interface FlagContext {
  userId?: string;
  viewType: ViewType;
}

export interface FlagProvider {
  isEnabled(flag: RendererFlag, context: FlagContext): Promise<boolean>;
}
```

**FeatureFlagsService — DB JSON'ına tek erişim noktası:**

```typescript
// packages/api-server/src/services/feature-flags-service.ts
export class FeatureFlagsService {
  constructor(private prisma: PrismaClient) {}

  async get(userId: string): Promise<FeatureFlags> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { featureFlags: true }
    });
    if (!user?.featureFlags) return {};

    // Read sırasında validate — bilinmeyen key veya yanlış tip → throw
    return FeatureFlagsSchema.parse(user.featureFlags);
  }

  async set(userId: string, flags: Partial<FeatureFlags>): Promise<FeatureFlags> {
    // Write sırasında validate
    const validated = FeatureFlagsSchema.parse(flags);

    const current = await this.get(userId);
    const merged = { ...current, ...validated };

    await this.prisma.user.update({
      where: { id: userId },
      data: { featureFlags: merged as Prisma.JsonObject }
    });

    return merged;
  }
}
```

**HierarchicalFlagProvider:**

```typescript
export class HierarchicalFlagProvider implements FlagProvider {
  constructor(private featureFlagsService: FeatureFlagsService) {}

  async isEnabled(flag: RendererFlag, context: FlagContext): Promise<boolean> {
    if (context.userId) {
      try {
        const userFlags = await this.featureFlagsService.get(context.userId);
        if (flag in userFlags && userFlags[flag] !== undefined) {
          return userFlags[flag]!;
        }
      } catch (err) {
        logger.warn('Per-user flag validation failed, falling back to global', { userId: context.userId, err });
        // continue to env var
      }
    }

    const envName = `FF_${flag.toUpperCase().replace(/-/g, '_')}`;
    return process.env[envName] === 'true';
  }
}
```

**Başlangıç stratejisi:** Tüm flag'ler `false`. Per-user override mekanizması Faz 0'da hazır ama kimsenin override'ı yok.

### FR-PH0-04: User Schema Migration

```prisma
model User {
  // ... mevcut field'lar ...
  featureFlags  Json?
}
```

API endpoint:
```
PATCH /api/users/me/feature-flags
Body: { "state-machine-new-renderer": true }
Auth: JWT required (self-mutation, admin-only DEĞİL)
Validation: FeatureFlagsSchema (bilinmeyen key → 400)
Response: full merged feature flags object
```

Açıklama: Bu refactor sürecinde birden fazla dogfooder olabilir (Platform Owner + ekip + erken beta). Admin restrict gereksiz friction. Production user'ları default `null` ile eski davranışı görür, merak ederse Settings'ten açabilir.

### FR-PH0-05: Pipeline Wedge (Explicit Return Contract)

**Dönüş sözleşmesi:** Önkoşul madde 3'ün cevabına göre `RenderResponse` tipi netleşecek. Bu brief'te şu kabulü yapıyoruz:

```typescript
// Mevcut pipeline'ın dönüş tipi — Önkoşul 3'ten gelecek somut tip
type RenderResponse = unknown;  // PLACEHOLDER — önkoşul cevabıyla doldurulacak
```

Wedge'in iki dalı **identical** `RenderResponse` dönmek zorunda. Frontend bilmeden çalışmalı.

```typescript
async function renderDiagram(ast, viewSpec, context): Promise<RenderResponse> {
  const viewType = detectViewType(viewSpec);

  const newRendererEnabled = await flagProvider.isEnabled(
    `${viewType}-new-renderer` as RendererFlag,
    { userId: context.userId, viewType }
  );

  if (newRendererEnabled) {
    const renderer = await viewRegistry.get(viewType);

    if (!renderer) {
      logger.warn('New renderer enabled but not registered', { viewType, userId: context.userId });
      rendererStats.record(viewType, 'old-fallback-not-registered');
      return runOldPipeline(ast, viewSpec);
    }

    try {
      const result = await runNewPipeline(renderer, ast, viewSpec);
      rendererStats.record(viewType, 'new');
      context.responseHeaders['X-Renderer-Used'] = 'new';
      return result;
    } catch (err) {
      logger.warn('New renderer failed, falling back to old', { viewType, userId: context.userId, err });
      rendererStats.record(viewType, 'old-fallback-from-new');
      context.responseHeaders['X-Renderer-Used'] = 'old-fallback-from-new';
      return runOldPipeline(ast, viewSpec);
    }
  }

  rendererStats.record(viewType, 'old-default');
  context.responseHeaders['X-Renderer-Used'] = 'old-default';
  return runOldPipeline(ast, viewSpec);
}
```

**Kritik:** Yeni renderer fail ederse veya yoksa, **sessizce eskiye düşer** ama log + stats + response header üzerinden **görünür** olmalı.

### FR-PH0-06: Renderer Observability

**Response header:** Her render response'unda `X-Renderer-Used` header. Değerleri:
- `new` — yeni renderer çalıştı
- `old-default` — flag false, eski davranış
- `old-fallback-from-new` — flag true ama yeni renderer throw etti
- `old-fallback-not-registered` — flag true ama registry'de renderer yok

WebSocket protokolünde header yoksa, payload'a `_meta.rendererUsed` field eklenir (önkoşul madde 3'ün cevabına göre netleşir).

**Admin stats endpoint:**
```
GET /api/admin/renderer-stats
Auth: JWT required + admin role
Query params: ?since=<ISO-datetime> (opsiyonel, default son 24h)
Response: {
  totalRenders: number,
  byViewType: {
    'state-machine': {
      new: number,
      'old-default': number,
      'old-fallback-from-new': number,
      'old-fallback-not-registered': number
    },
    ...
  }
}
```

In-memory counter yeterli. Server restart'ta sıfırlanır (Faz 0 için kabul edilebilir). Faz 7+ Redis/persistent stats düşünülür.

```typescript
// packages/diagram-service/src/rendering/renderer-stats.ts
class RendererStats {
  private counts = new Map<string, number>();

  record(viewType: ViewType, outcome: string): void {
    const key = `${viewType}:${outcome}`;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  snapshot(): RendererStatsSnapshot { /* ... */ }
}

export const rendererStats = new RendererStats();
```

### FR-PH0-07: Verification Infrastructure (Üç Katmanlı)

**Katman 1 — IR Snapshot Tests (otomatik, CI):**
```typescript
expect(ir).toMatchSnapshot('fixtures/state-machine/sensor-systems/expected-ir.json');
```

**Katman 2 — SVG Snapshot Tests (otomatik, CI):**
```typescript
expect(normalizeSVG(svg)).toMatchSnapshot('fixtures/.../expected.svg');
```

`normalizeSVG` helper: round numeric attributes to 2 decimals, sort attributes alphabetically.

**Katman 3 — Manual Reference Holder (CI'da değil):**
Her fixture'ın `reference/` klasörü altında:
- `pilot-screenshot.png` — Pilot Implementation'dan (manuel)
- `notes.md` — Manuel inceleme notları + audit checklist

### FR-PH0-08: Fixture Format

```
packages/diagram-service/tests/fixtures/state-machine/
  empty/
    model.sysml                    # Infrastructure smoke fixture
    expected-ir.json               # { viewType: 'state-machine', nodes: [], edges: [], metadata: {...} }
    expected.svg                   # Boş veya minimal SVG
    README.md                      # Bu fixture'ın AMACI: fixture loader + snapshot + registry-load döngüsünü test eder.
                                   # Pipeline correctness test ETMEZ — o Faz 1'de sensor-systems ile yapılacak.

  sensor-systems/                  # Faz 1'de doldurulacak iskelet
    model.sysml                    # commit edilir (SensorSystems.sysml)
    expected-ir.json               # PLACEHOLDER — Faz 1'de generate edilecek
    expected.svg                   # PLACEHOLDER — Faz 1'de generate edilecek
    reference/
      pilot-screenshot.png         # PLACEHOLDER — Faz 1'de eklenecek
      notes.md                     # PLACEHOLDER
```

**`empty` fixture'ın net amacı:** Faz 0 deliverable'larının (fixture loader, snapshot framework, registry lazy load, no-op renderer) end-to-end çalıştığını doğrulamak. Yapılandırılmış state machine'i test etmiyor.

## 6. Non-Functional Gereksinimler

### NFR-PH0-01: Bundle Size (Net Ölçü)

**Baseline:** Faz 0 öncesi `dist/assets/index-*.js` (production build, gzip)
- Ölçüm: `pnpm build && ls -la dist/assets/index-*.js | gzip -c | wc -c`
- Bu değer Faz 0 başlangıcında `docs/bundle-baseline.txt` dosyasına yazılır

**Faz 0 delta:**
- Initial bundle gzip artışı: **<2KB**
- (Minified eşdeğer: ~5KB)
- View renderer'lar lazy chunk'larda olmalı, baseline'a girmemeli

**Doğrulama:** Production build sonrası iki ölçüm karşılaştırılır, kabul kriterinde rapor yazılır.

### NFR-PH0-02: Performance
- Wedge mekanizması: hot-path'te <2ms (flag check + routing)
- Async flag lookup için per-request cache (DB roundtrip her render'da olmamalı)
- Wedge'in old pipeline tarafına perf overhead'ı sıfır olmalı

### NFR-PH0-03: Type Safety
- IR tipleri **tam typed**, `any` yasak, `unknown` minimum
- Discriminated union: `viewType` field switch ile tip narrowing çalışmalı
- Yeni view tipi eklendiğinde TypeScript exhaustiveness check otomatik
- `FeatureFlagsSchema` ile DB JSON'ı tip-güvenli

### NFR-PH0-04: Backward Compatibility
- Mevcut WebSocket protokolü değişmemeli
- Mevcut frontend hiçbir değişiklik gerektirmeden çalışmalı
- Per-user feature flag'i set edilmemiş kullanıcılar **eski davranışı** görmeli

### NFR-PH0-05: Observability
- Wedge her render'da log atsın (debug level): hangi pipeline kullanıldı
- Yeni renderer fail edip eskiye düşerse warn level + error stack
- `X-Renderer-Used` header her render response'unda
- Admin stats endpoint operasyonel

## 7. Kabul Kriterleri

### Mimari & Tipler
- [ ] IR tipleri `shared-types`'a eklendi, discriminated union çalışıyor
- [ ] TypeScript exhaustiveness check `viewType` switch'inde otomatik
- [ ] View registry kuruldu, lazy loading mekanizması test edildi (mock renderer ile)
- [ ] `FeatureFlagsSchema` Zod validation çalışıyor, strict mode aktif (bilinmeyen key → ZodError)

### Database & API
- [ ] User schema'da `featureFlags` field eklendi, migration uygulandı
- [ ] `FeatureFlagsService` tek erişim noktası olarak çalışıyor
- [ ] `PATCH /api/users/me/feature-flags` endpoint self-mutation, admin gerektirmiyor
- [ ] Endpoint geçersiz flag key reddediyor (400 + ZodError detayı)
- [ ] `GET /api/admin/renderer-stats` admin-only, son 24h özet veriyor

### Wedge Davranışı (Bypass Test Matrisi)
- [ ] Test: flag=false → eski pipeline, registry'ye dokunulmaz, X-Renderer-Used: `old-default`
- [ ] Test: flag=true + registry'de renderer yok → eskiye düşer, log warn, X-Renderer-Used: `old-fallback-not-registered`
- [ ] Test: flag=true + renderer transformAstToIR throw eder → eskiye düşer, X-Renderer-Used: `old-fallback-from-new`
- [ ] Test: flag=true + renderer layoutIR throw eder → eskiye düşer
- [ ] Test: flag=true + renderer renderToSVG throw eder → eskiye düşer
- [ ] Test: per-user flag set true + global env false → user için new çalışır
- [ ] Test: per-user flag yok + global env true → new çalışır
- [ ] Test: per-user flag JSON corrupted → flag service hata loglar, global env'e düşer

### Observability
- [ ] `X-Renderer-Used` header tüm response'larda mevcut (4 değerden biri)
- [ ] `RendererStats` in-memory counter doğru sayıyor
- [ ] Admin stats endpoint response şeması doğru
- [ ] Wedge log'ları debug+warn+error seviyelerinde düzgün

### Mevcut Davranış Korunumu
- [ ] Mevcut 1006 testin tamamı geçiyor
- [ ] Mevcut WebSocket protokolü değişmedi (manuel WebSocket testi)
- [ ] Frontend'de hiçbir kod değişikliği yok

### Bundle
- [ ] `docs/bundle-baseline.txt` Faz 0 öncesi baseline kaydedildi
- [ ] Faz 0 sonrası bundle <2KB gzip artmış (rapor yazıldı)
- [ ] Vite dynamic import otomatik code-split ediyor (test: mock renderer initial bundle'a girmiyor)

### Test Infrastructure
- [ ] IR snapshot test framework çalışıyor (`empty` fixture ile)
- [ ] SVG snapshot test framework çalışıyor (`empty` fixture ile)
- [ ] `normalizeSVG` helper deterministic
- [ ] `empty` fixture'ın amacı `README.md`'de açıkça yazılı

### Dokümantasyon
- [ ] `docs/diagram-renderer-architecture.md` yazıldı
- [ ] `docs/adr/` klasörü oluşturuldu, 4 ADR yazıldı:
  - ADR-001: Discriminated union IR
  - ADR-002: Lazy loading renderers
  - ADR-003: Hierarchical feature flags + Zod validation
  - ADR-004: Three-layer verification
- [ ] Her ADR Section 11'de seçilen template'e göre

## 8. Kısıtlar

- **Mevcut eski transformer kodu değişmemeli** — sadece wedge entry point'inde çağrı sarmalanır
- **Yeni runtime bağımlılık eklenmemeli** — Zod muhtemelen zaten var (api-server kullanıyor), kontrol et
- **API contract değişmemeli** — sadece yeni endpoint'ler eklenir
- **Prisma migration backward-compatible** — eski kullanıcılar `featureFlags = null` ile devam eder

## 9. Deliverable Listesi

### Kod
1. `packages/shared-types/src/diagram-ir/common.ts`
2. `packages/shared-types/src/diagram-ir/state-machine.ts`
3. `packages/shared-types/src/diagram-ir/index.ts`
4. `packages/diagram-service/src/rendering/view-registry.ts`
5. `packages/diagram-service/src/rendering/feature-flags.ts` (schema + provider)
6. `packages/diagram-service/src/rendering/pipeline.ts` (wedge)
7. `packages/diagram-service/src/rendering/renderer-stats.ts`
8. `packages/diagram-service/src/rendering/no-op-renderer.ts`
9. `packages/api-server/src/services/feature-flags-service.ts`
10. `packages/api-server/src/routes/users.ts` — PATCH `/me/feature-flags`
11. `packages/api-server/src/routes/admin.ts` — GET `/renderer-stats`
12. `packages/api-server/prisma/migrations/.../migration.sql`

### Test
13. `packages/diagram-service/tests/fixtures/state-machine/empty/` (model + IR + SVG + README)
14. `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/` (iskelet, Faz 1'de doldurulacak)
15. `packages/diagram-service/tests/rendering/view-registry.test.ts`
16. `packages/diagram-service/tests/rendering/feature-flags.test.ts`
17. `packages/diagram-service/tests/rendering/pipeline.test.ts` (wedge bypass test matrisi)
18. `packages/diagram-service/tests/rendering/renderer-stats.test.ts`
19. `packages/api-server/tests/services/feature-flags-service.test.ts`
20. `packages/api-server/tests/routes/users-feature-flags.test.ts`
21. `packages/api-server/tests/routes/admin-renderer-stats.test.ts`

### Dokümantasyon
22. `docs/diagram-renderer-architecture.md`
23. `docs/adr/001-discriminated-union-ir.md`
24. `docs/adr/002-lazy-loading-renderers.md`
25. `docs/adr/003-hierarchical-feature-flags.md`
26. `docs/adr/004-three-layer-verification.md`
27. `docs/bundle-baseline.txt`

## 10. Sıra Önerisi

1. Önkoşulları doğrula (6 madde) — gerekirse bana sor
2. Bundle baseline ölç ve kaydet
3. ADR'leri yaz (kararlar önce, kod sonra)
4. IR tiplerini tanımla (shared-types), TypeScript build
5. View registry (lazy loading)
6. Zod schema + FeatureFlagsService + HierarchicalFlagProvider
7. User schema migration + endpoints (PATCH + admin GET)
8. RendererStats
9. Wedge'i mevcut pipeline'a entegre et (explicit return contract ile)
10. No-op renderer placeholder
11. Test infrastructure (fixture loader, snapshot helpers, normalizeSVG)
12. Wedge bypass test matrisi (8 test case)
13. Bundle size doğrulaması ve rapor
14. Docs finalize

## 11. Sorular (Antigravity Claude'a — Karar Gerektiren)

Bu sorular **karar** gerektiriyor. Codebase'den çıkarılabilenler önkoşul listesinde (Section 4).

1. **UI toggle Faz 0'da yapılsın mı?** Settings'te basit per-user flag toggle. Backend API zaten hazır olacak, UI 2-3 saatlik ek iş. Veya Faz 1'in başına ertelenip dogfooding'le birlikte mi gelsin?

2. **ADR template tercihi:** MADR (Markdown Architecture Decision Records, kısa) mı, Nygard formatı (daha geleneksel, başlık + status + context + decision + consequences) mi?

3. **`PATCH /me/feature-flags` semantik:** Partial update mi (sadece gönderilen flag'ler değişir, diğerleri korunur) yoksa full replace mi (gönderilen objenin tamamıyla değişir)? Önerim: partial update, daha kullanıcı dostu — `{ "state-machine-new-renderer": null }` ile bir flag'i silebilirsin.

4. **`empty` fixture'ın `model.sysml` içeriği:** Tamamen boş bir state machine syntactically valid mi (örn. `package Empty { state def Empty;}`)? Yoksa minimum 1 state ve 0 transition mı? Parser'ın "geçerli ama içerik yok" kabul ettiğini doğrulayalım.

## 12. Süre Tahmini

**İndikatif:** 1-1.5 hafta full focus.

Bu tahmin önkoşul cevaplarından sonra Antigravity Claude tarafından **revize edilebilir**. Brief teslim hedefi sabit, süre flexible.
