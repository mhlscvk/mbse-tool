# Brief: Renderer Refactor — Phase 0 (Foundation) — v3.1

## Sürüm Notları

**v3'ten farklar:** Antigravity Claude'un önkoşul doğrulama araştırmasında ortaya çıkan üç düzeltme:

1. **WebSocket protokol spesifik:** `RenderResponse = SModelRoot`, gerçek imza `transformToBDD(model: SysMLModel, viewType: ViewType, showInherited: boolean): SModelRoot`
2. **Observability `_meta` field:** WebSocket'te HTTP header yok; `DiagramMessage.model` variant'ına `_meta?: { rendererUsed: ... }` eklenir
3. **`ViewType` isim çakışması:** Mevcut diagram-service `ViewType` enum'u var (`'general' | 'BDD' | 'IBD' | ...`). IR'daki tipimiz `DiagramViewType` olarak yeniden adlandırıldı.

**v3 + v2'den toplam farklar (Antigravity'nin iki review turuna verilen cevaplar):**

v2 → v3 farkları (10 madde):
1. AST node ID üretimi önkoşullara eklendi (önkoşul 6'da `SysMLNode.id` strateji a ile çözüldü)
2. Wedge dönüş sözleşmesi explicit yazıldı
3. `FeatureFlagsService + Zod schema` zorunlu hale getirildi
4. Renderer observability zorunlu deliverable
5. Wedge bypass test matrisi genişletildi (8 case)
6. Endpoint self-mutation, admin-only değil
7. `empty` fixture amacı netleşti
8. Section 11 sadece karar gerektiren sorular
9. Bundle ölçü birimi (gzip delta)
10. Süre tahmini indikatif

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

## 4. Önkoşullar — Mevcut Sistem Doğrulaması (Tamamlandı)

Antigravity Claude'un v3 review'da paralel Explore agent'larıyla bu önkoşulları doğruladı. Özet:

1. **✅ `shared-types` paketi** — IR için doğru ev, build sistemi destekliyor, `workspace:*` referansları çalışıyor. Composite TS gerekmiyor.

2. **✅ `User` Prisma şeması** — `featureFlags JSONB?` eklenebilir. Migration history temiz. Yeni migration adı: `20260515200000_add_user_feature_flags`.

3. **✅ WebSocket protokolü netleşti.** Somut imzalar Section 5 FR-PH0-05'e işlendi:
   - Request: `DiagramRequest = { kind, uri, content, viewType?, showInherited? }`
   - Response: `DiagramMessage = { kind: 'model', model: SModelRoot, diagnostics, viewType? }`
   - Mevcut transform: `transformToBDD(model, viewType, showInherited): SModelRoot`
   - Layout client-side (ELK browser'da), server unpositioned döner

4. **✅ Snapshot framework: Vitest 2.1.9** — three paketin hepsinde, `toMatchSnapshot()` mevcut. SVG için structural diff + normalize.

5. **✅ Vite dynamic import otomatik code-split** — `manualChunks` sadece react için, geri kalan dynamic import default Rollup davranışıyla split olur. Kanıt: mevcut build'de 50+ Monaco language chunk'ı zaten lazy.

6. **✅ AST node identity zaten var.** `SysMLNode.id` zorunlu, `makeId(prefix, name)` ile deterministic üretiliyor (örn. `def__Vehicle`). `SourceRange { start, end }` her node'da. `IRSemanticRef.astNodeId` direkt `SysMLNode.id`'den gelir — parser değişikliği YOK.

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

// İSİM ÇAKIŞMASI NOTU: Mevcut diagram-service'in `ViewType` enum'u var
// (`'general' | 'BDD' | 'IBD' | ...` — view filter sınıflandırması).
// Bizim IR tipimiz farklı domain (SysML v2 graphical notation kategorisi),
// `DiagramViewType` olarak ayrı tutuluyor.
export type DiagramViewType = DiagramIR['viewType'];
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
import type { DiagramIR, DiagramViewType } from '@systemodel/shared-types';

export interface ViewRenderer<IR extends DiagramIR> {
  readonly viewType: IR['viewType'];
  transformAstToIR(ast: SysMLAst, viewSpec: ViewSpec): IR;
  layoutIR(ir: IR): IR;
  renderToSVG(layouted: IR): string;
}

export type RendererLoader = () => Promise<ViewRenderer<DiagramIR>>;

class ViewRegistry {
  private loaders = new Map<DiagramViewType, RendererLoader>();
  private cached = new Map<DiagramViewType, ViewRenderer<DiagramIR>>();

  register(viewType: DiagramViewType, loader: RendererLoader): void {
    this.loaders.set(viewType, loader);
  }

  async get(viewType: DiagramViewType): Promise<ViewRenderer<DiagramIR> | undefined> {
    if (this.cached.has(viewType)) return this.cached.get(viewType);
    const loader = this.loaders.get(viewType);
    if (!loader) return undefined;
    const renderer = await loader();
    this.cached.set(viewType, renderer);
    return renderer;
  }

  has(viewType: DiagramViewType): boolean {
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
// null vs undefined semantik:
//   - true → flag explicit açık (env'i override eder)
//   - false → flag explicit kapalı (env true olsa bile bu user için kapalı)
//   - null → flag silinmiş, undefined olur, env'e düşer
//   - undefined → flag hiç set edilmemiş, env'e düşer
export const FeatureFlagsSchema = z.object(
  Object.fromEntries(
    RENDERER_FLAGS.map(f => [f, z.boolean().nullable().optional()])
  )
).strict();

export type FeatureFlags = z.infer<typeof FeatureFlagsSchema>;

export interface FlagContext {
  userId?: string;
  viewType: DiagramViewType;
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

  async set(userId: string, patch: Partial<FeatureFlags>): Promise<FeatureFlags> {
    // Write sırasında validate
    const validated = FeatureFlagsSchema.parse(patch);

    const current = await this.get(userId);

    // Merge semantic:
    //   - validated[k] === null → o key'i sil
    //   - validated[k] === undefined → değişiklik yok (current'tan al)
    //   - validated[k] true/false → set
    const merged: FeatureFlags = { ...current };
    for (const [key, value] of Object.entries(validated)) {
      if (value === null) {
        delete merged[key as RendererFlag];
      } else if (value !== undefined) {
        merged[key as RendererFlag] = value;
      }
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { featureFlags: merged as Prisma.JsonObject }
    });

    return merged;
  }
}
```

**Endpoint body parser notu:** `null` ve `undefined` ayrımını korumak için body raw JSON olarak parse edilmeli, Zod default'a düşürmemeli. Express body parser default davranışı bunu korur, ama Zod `optional()` kullandığımız için `undefined` "field gönderilmedi" anlamına gelir.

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

### FR-PH0-05: Pipeline Wedge (Gerçek Sözleşme)

**Mevcut sistem doğrulamasından gelen somut bilgi:**

WebSocket protokol gerçek imzaları:
- **Request:** `DiagramRequest = { kind: 'parse'|'model', uri, content, viewType?, showInherited? }`
- **Response:** `DiagramMessage = { kind: 'model', model: SModelRoot, diagnostics, viewType? } | error | clear`
- **Mevcut transform:** `transformToBDD(model: SysMLModel, viewType: ViewType, showInherited: boolean): SModelRoot`
- **Layout:** Client-side yapılıyor (ELK browser'da), server pozisyon `{x:0,y:0}` veriyor

**Wedge'in adapte edilmiş hali:**

```typescript
// packages/diagram-service/src/rendering/pipeline.ts
import type { SysMLModel, SModelRoot, ViewType } from '@systemodel/shared-types';
// NOT: Buradaki ViewType mevcut diagram-service enum'u — IR'daki DiagramViewType DEĞİL

async function renderDiagramWedge(
  model: SysMLModel,
  viewType: ViewType,
  showInherited: boolean,
  context: { userId?: string }
): Promise<{ result: SModelRoot; rendererUsed: RendererOutcome }> {

  // ViewType (legacy enum) → DiagramViewType (IR enum) mapping
  const diagramViewType = mapToDiagramViewType(viewType);
  if (!diagramViewType) {
    // View tipi yeni mimariye henüz mapping yok — direkt eskiye
    const result = transformToBDD(model, viewType, showInherited);
    rendererStats.record('unknown', 'old-default');
    return { result, rendererUsed: 'old-default' };
  }

  const newRendererEnabled = await flagProvider.isEnabled(
    `${diagramViewType}-new-renderer` as RendererFlag,
    { userId: context.userId, viewType: diagramViewType }
  );

  if (newRendererEnabled) {
    const renderer = await viewRegistry.get(diagramViewType);

    if (!renderer) {
      logger.warn('New renderer enabled but not registered', { diagramViewType, userId: context.userId });
      rendererStats.record(diagramViewType, 'old-fallback-not-registered');
      return {
        result: transformToBDD(model, viewType, showInherited),
        rendererUsed: 'old-fallback-not-registered'
      };
    }

    try {
      // Yeni pipeline: AST → IR → SModelRoot (uyumlu format)
      const ir = renderer.transformAstToIR(model, { viewType, showInherited });
      // NOT: Layout client-side yapıldığı için bizim renderer da unpositioned SModelRoot dönmeli
      const sModelRoot = renderer.toSModelRoot(ir);
      rendererStats.record(diagramViewType, 'new');
      return { result: sModelRoot, rendererUsed: 'new' };
    } catch (err) {
      logger.warn('New renderer failed, falling back to old', { diagramViewType, userId: context.userId, err });
      rendererStats.record(diagramViewType, 'old-fallback-from-new');
      return {
        result: transformToBDD(model, viewType, showInherited),
        rendererUsed: 'old-fallback-from-new'
      };
    }
  }

  rendererStats.record(diagramViewType, 'old-default');
  return {
    result: transformToBDD(model, viewType, showInherited),
    rendererUsed: 'old-default'
  };
}

type RendererOutcome = 'new' | 'old-default' | 'old-fallback-from-new' | 'old-fallback-not-registered';
```

**Önemli mimari notları:**

1. **`ViewType` (legacy enum) → `DiagramViewType` (IR enum) mapping fonksiyonu** gerekli. Mevcut `'general' | 'BDD' | 'IBD' | ...` enum'undan yeni `'state-machine' | 'block-definition' | ...`'a çeviri. Eşleşmesi olmayan eski view tipleri (örn. 'general') eskiye düşer.

2. **`ViewRenderer` interface'inde `layoutIR` yerine `toSModelRoot`:** Layout client-side olduğu için bizim renderer'ımız da unpositioned `SModelRoot` dönmeli, SVG değil. Bu Faz 1'i etkiler — bizim renderer pipeline'ı `AST → IR → SModelRoot` (Faz 1 başında SVG yerine SModelRoot). İleride server-side rendering kararı verilirse o zaman SVG opsiyonu eklenir.

3. **`ViewRenderer` interface güncellendi:**
```typescript
export interface ViewRenderer<IR extends DiagramIR> {
  readonly viewType: IR['viewType'];
  transformAstToIR(model: SysMLModel, viewSpec: { viewType: ViewType; showInherited: boolean }): IR;
  toSModelRoot(ir: IR): SModelRoot;
  // Faz 0'da: layoutIR ve renderToSVG yok — onlar future extension
}
```

4. **Mapping fonksiyonu Faz 0'da yazılır ama tablosu boş:** Faz 0 sonunda hiçbir new renderer kayıtlı değil, mapping `null` dönecek, hep eskiye düşülecek — bu zaten beklenen davranış.

**Wedge'in WebSocket handler'a entegrasyonu:**

```typescript
// websocket-server.ts içinde
const { result, rendererUsed } = await renderDiagramWedge(model, viewType, showInherited, { userId });
sendMessage({
  kind: 'model',
  model: result,
  diagnostics,
  viewType,
  _meta: { rendererUsed }  // ← yeni payload field, FR-PH0-06
});
```

### FR-PH0-06: Renderer Observability

**Observability sinyali — `DiagramMessage._meta.rendererUsed` payload field:**

WebSocket protokolünde HTTP header yok (önkoşul 3 doğrulamasından). Onun yerine `DiagramMessage`'ın `model` variant'ına opsiyonel `_meta` field eklenir:

```typescript
// packages/shared-types/src/diagram.ts (mevcut tip güncellenir)
export type DiagramMessage =
  | {
      kind: 'model';
      model: SModelRoot;
      diagnostics: Diagnostic[];
      viewType?: ViewType;
      _meta?: {
        rendererUsed: 'new' | 'old-default' | 'old-fallback-from-new' | 'old-fallback-not-registered';
      };
    }
  | { kind: 'error'; ... }
  | { kind: 'clear'; ... };
```

**`?` ile backward compatible** — mevcut frontend `_meta`'yı ignore eder, çalışmaya devam eder.

Browser DevTools'da WebSocket frame'ine bakarak veya frontend'e basit bir debug overlay ekleyerek görülebilir. Faz 0'da frontend değişikliği YOK; sadece backend gönderir, ileride consume edilir.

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
  },
  unmapped: number  // legacy ViewType'lar (general gibi) mapping yok, sayılır
}
```

In-memory counter yeterli. Server restart'ta sıfırlanır (Faz 0 için kabul edilebilir). Faz 7+ Redis/persistent stats düşünülür.

```typescript
// packages/diagram-service/src/rendering/renderer-stats.ts
class RendererStats {
  private counts = new Map<string, number>();

  record(viewType: DiagramViewType | 'unknown', outcome: RendererOutcome): void {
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
4. `packages/shared-types/src/diagram.ts` — `DiagramMessage.model` variant'ına `_meta?` field ekle
5. `packages/diagram-service/src/rendering/view-registry.ts`
6. `packages/diagram-service/src/rendering/feature-flags.ts` (schema + provider)
7. `packages/diagram-service/src/rendering/view-type-mapper.ts` — legacy `ViewType` ↔ `DiagramViewType` mapping
8. `packages/diagram-service/src/rendering/pipeline.ts` (wedge)
9. `packages/diagram-service/src/rendering/renderer-stats.ts`
10. `packages/diagram-service/src/rendering/no-op-renderer.ts`
11. `packages/diagram-service/src/websocket-server.ts` — wedge'i çağıracak şekilde minimal entegrasyon
12. `packages/api-server/src/services/feature-flags-service.ts`
13. `packages/api-server/src/routes/users.ts` — PATCH `/me/feature-flags`
14. `packages/api-server/src/routes/admin.ts` — GET `/renderer-stats`
15. `packages/api-server/prisma/migrations/20260515200000_add_user_feature_flags/migration.sql`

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

## 11. Kararlar (Cevaplandı)

v3'te 4 karar sorusu vardı. Antigravity Claude'un önkoşul araştırması sırasında verdiği cevaplar:

### S1: UI toggle Faz 0'da mı? → **Hayır, Faz 1'e ertele**
Backend API (`PATCH /me/feature-flags`) Faz 0'da hazır olacak. Platform Owner tek dogfooder, curl ile flag set 30 saniye. Faz 1'in başında gerçek bir flag (state-machine) varken UI eklenir.

### S2: ADR template → **MADR 4.0**
Format:
```markdown
# ADR-NNN: Decision Title
- Status: Accepted | Proposed | Deprecated
- Date: YYYY-MM-DD

## Context and Problem Statement
## Considered Options
## Decision
## Consequences
```

### S3: PATCH semantic → **Partial update + nullable**
- `{ "flag": true }` → flag açık, env'i override eder
- `{ "flag": false }` → flag kapalı, env'i override eder
- `{ "flag": null }` → flag silinir (undefined), env'e düşer
- Gönderilmeyen flag'ler değişmez

### S4: `empty` fixture içeriği → **`package Empty {}`**
Boş paket, hiç state machine içermiyor. IR çıktısı `{ viewType: 'state-machine', nodes: [], edges: [], metadata: {...} }`. Fixture'ın amacı sadece infrastructure smoke test.

## 12. Açık Sorular (Antigravity'ye)

Eğer yeni karar gerektiren şey çıkarsa burada toplayalım. Şu an açık soru yok.

## 12. Süre Tahmini

**İndikatif:** 1-1.5 hafta full focus.

Bu tahmin önkoşul cevaplarından sonra Antigravity Claude tarafından **revize edilebilir**. Brief teslim hedefi sabit, süre flexible.
