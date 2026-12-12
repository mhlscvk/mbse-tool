# Phase 2 Slice 6 Discovery Report — Legacy General View Porto

**Slice:** Phase 2 Slice 6 — Discovery turu
**Yanıtlayan:** AG (Claude Code)
**Tarih:** 2026-05-27
**Brief kaynağı:** `claude_md_files/phase2_slice6_general_view_discovery_brief.md` (Discovery v1.0)
**Repo HEAD:** `49653c7` (master, uncommitted çalışma)
**Yöntem:** Statik kod okuma + canlı counter (SSH `:3002`). Her iddia path:line ya da ham komut çıktısıyla.

> **TL;DR (Architect için 3 cümle):** (1) Porto edilecek izole bir "general branch" **yok** — `transformToBDD` 8 view'ın tamamını sürükleyen tek paylaşılan dispatcher; general'a özgü mantık inline `viewType === 'general'` koşulları. (2) General view, state-machine'den **bir kat büyük** görsel yüzey (≈15 node şekli, 7+ edge türü) ve dedicated fixture/snapshot'ı **yok** — testler `transformToBDD`'nin **default** view'i olarak implicit geçiyor. (3) Canlı counter "old-default 43"ü **çürüttü** (gerçek = **3**), ama bu counter restart'ta sıfırlandığı için volatilite kaynaklı.

---

## §1 — Soruların Cevapları

### Q1 — Legacy general view'ın mevcut yapısı

**"General view branch" diye ayrı bir kod bloğu YOK.** `transformToBDD` 8 view'ın hepsini işleyen **tek paylaşılan multi-view fonksiyonu**, ve general onun **default** view-type'ı:

- `bdd-transformer.ts:612` — `export function transformToBDD(model, viewType: ViewType = 'general', showInherited = false)`. Default `'general'`.
- General'a özgü mantık `case`/`if-branch` değil, fonksiyon içine serpiştirilmiş **inline koşullar**:
  - `bdd-transformer.ts:670-679` — `if (viewType === 'general' && hasSuccession)`: succession edge'leri varsa, davranışsal edge'e katılmayan ve attribute'u olmayan definition node'larını gizle (action-flow temizliği, "General View only" yorumu :628-633).
  - `bdd-transformer.ts:699` — `if (viewType !== 'general' && conn.kind === 'typereference') return false;`: typereference edge'leri **yalnız** general view'da render edilir.
  - `bdd-transformer.ts:665-669` — IV/AFV behavior-action gizleme (general'ı *etkilemeyen* negatif koşul; general'da entry/do/exit görünür).
- **General view için kaç satır?** İzole edilemez — general mantığı yukarıdaki ~3 koşul (toplam ~15 satır) ama bunlar `transformToBDD`'nin 612-709 (≈98 satır) gövdesi ve `nodeToSNode` (146-393, ≈247 satır) + `connectionToSEdge` (394-423) + diğer paylaşılan helper'lara gömülü. **General = "paylaşılan gövde eksi diğer view'ların özel koşulları".**

**View-type-mapper → general null'a düşüyor (✓ doğrulandı):**
- `view-type-mapper.ts:13-20` — `mapToDiagramViewType` `switch`'inde sadece `'state-transition' → 'state-machine'`; `default: return null`. `'general'` → **null** → wedge `old-default`'a düşer (`pipeline.ts:66-70`).

**View-registry'de general renderer YOK (✓ doğrulandı):**
- `index.ts:15-17` — tek kayıt: `viewRegistry.register('state-machine', …)`. General için loader yok.

**General view IR tipi henüz mevcut DEĞİL:**
- `shared-types/src/diagram-ir/index.ts:13-14` — `DiagramIR = StateMachineIR` (union'da tek üye).
- `:15` — yorum satırı `// | BlockDefinitionIR   // Phase 2` rezerve etmiş.
- `:28` — `DIAGRAM_VIEW_TYPES = ['state-machine'] as const` + `:33-35` derleme-zamanı exhaustiveness check. Yeni IR eklenince buraya tag eklenmezse tsc patlar (güvenlik ağı).

---

### Q2 — Test bağımlılığı (call site map)

**Dedicated general fixture YOK, snapshot YOK:**
- `find … -name "*general*"` → **0 sonuç**. General'a ait `.sysml`/`expected-*.json` fixture yok.
- `grep -rln "toMatchSnapshot\|toMatchInlineSnapshot\|__snapshots__" src --include="*.test.ts"` → **0 sonuç**. Diagram-service'te hiç vitest snapshot kullanılmıyor; **tüm testler assertion-based.**
- State-machine'in golden mimarisi (`tests/fixtures/state-machine/{empty,multi-root-part-states,sensor-systems}/expected-ir.json + expected-smodel.json`, `fixture-loader.ts:11`) **general'da yok.**

**General, `transformToBDD`'nin DEFAULT view'i olduğu için transformer suite'inin büyük kısmı onu implicit test ediyor.** `transformToBDD`'yi import eden test dosyaları (`grep -rln "import.*transformToBDD"`):

| Dosya | it/test sayısı | General'la ilişki |
|---|---|---|
| `bdd-transformer.test.ts` | 32 | BDD core; çoğu default `general` |
| `bdd-transformer.new-features.test.ts` | 36 | `pipeline()` helper default `'general'` (`:6`); 19 explicit `'general'` |
| `bdd-transformer.robustness.test.ts` | (transformToBDD ×3) | default general |
| `bdd-transformer.state.test.ts` | (transformToBDD ×2) | state ama transformToBDD üstünden |
| `bdd-transformer.audit.test.ts` | (transformToBDD ×2) | default general |
| `view-filters.test.ts` | 59 | `filterGeneralView` pass-through + 14 `'general'` ref |
| `state-machine/end-to-end.test.ts` | (transformToBDD ×5) | legacy **oracle** olarak (`:159-161`) |

Wedge/stats tarafı: `pipeline.test.ts` (1 `general`), `renderer-stats.test.ts` (3 — legacy bucket adlandırması), `websocket-server.test.ts` (6 — default viewType validasyonu `:76-78`).

- **Snapshot mı assertion mı?** Hepsi **assertion-based**. Brief §10.4'ün "paylaşılan fixture varsa split" endişesi general için **konu dışı** — paylaşılacak fixture yok; sorun fixture *yokluğu*.
- **Kaç test general'a bağımlı (kesin sayı)?** Temiz ayrılamaz (🔍): general default olduğu için BDD core + new-features (≈68 test) ağırlıkla general path'i sürüyor, ama bazıları `'state-transition'`/`'action-flow'` ikinci argümanıyla sapıyor. **Kesin "general-bound" sayısı statik olarak izole edilemez** — porto kabul kriteri "bu suite'ler yeşil kalsın" olmalı, sayı değil.

---

### Q3 — Counter baseline (CANLI, `:3002`)

SSH erişimi **çalıştı** (`ssh root@65.109.134.254 'curl -s http://localhost:3002/internal/renderer-stats'`). Ham JSON:

```json
{"totalRenders":10,"byViewType":{"state-machine":{"new":7},"general":{"old-default":3}},"unmapped":3}
```

- `general.old-default = **3**` (43 değil).
- `state-machine.new = 7`, `totalRenders = 10`, `unmapped = 3` (general bucket'ı).
- **General view canlı trafiğin %30'u** (3/10).

> **Architect'in "old-default 43" iddiası ✗ ÇÜRÜTÜLDÜ** — ama suçlama değil: `renderer-stats.ts:4-5` açıkça "Resets on process restart" diyor. Counter in-memory ve volatil; 43→3 düşüşü büyük olasılıkla bir process restart'ı (deploy/PM2) yansıtıyor. Önceki Architect yazdığında 43 doğru olabilirdi; **statik olarak çözülemez, gözlem penceresi gerekir** (🔍, Tarayıcı/runtime kanalı).

---

### Q4 — Yeni mimari hazırlığı

**"4-dosya pattern (transformer.ts + renderer.ts + types.ts + index.ts)" ✗ kısmen yanlış.** Gerçekte state-machine view klasörü **3 dosya** içeriyor; types ayrı pakette:
- `rendering/state-machine/`: `transformer.ts`, `renderer.ts`, `index.ts` (barrel, `:14-18`). **Lokal `types.ts` YOK.**
- IR tipleri shared-types'ta: `shared-types/src/diagram-ir/state-machine.ts` (57 satır — `StateMachineIR`, `StateMachineNode`, `TransitionEdge` vs.).

**General için yeni yapı oluşturmak gerekecek (mevcut genişletme değil).** Gerekli dokunuşlar (call-site haritası):
1. **Yeni IR dosyası** `shared-types/src/diagram-ir/<general>.ts` — IR şekli (node/edge discriminated union).
2. `shared-types/src/diagram-ir/index.ts:13-14` — `DiagramIR` union'a ekle; `:28` `DIAGRAM_VIEW_TYPES`'a tag ekle (exhaustiveness `:33-35` aksi halde tsc'de patlar).
3. **Yeni renderer klasörü** `rendering/<general>/` — `transformer.ts` + `renderer.ts` + `index.ts` (state-machine emsali).
4. `index.ts:15-17` — `viewRegistry.register('<general-tag>', …)`.
5. `view-type-mapper.ts:14-19` — `case 'general': return '<general-tag>'`.

**Pipeline wedge view-agnostic — her view için aynı (✓ doğrulandı).** `pipeline.ts:51-120`'de view-specific dallanma **yok**; tek akış. Wedge yeni-path'te `applyViewFilter(model, viewType)` uyguluyor (`:102`) — general için bu `filterGeneralView` pass-through (`view-filters.ts:281-283`), yani **no-op, güvenli**. State-machine'deki filtre remap riski (D-FILTER-01) general'da yok.

**🔍 BÜYÜK AÇIK KARAR — general hangi `DiagramViewType` adına map'lenecek?** Kod `'block-definition'` adını rezerve etmiş (`view-type-mapper.ts:3-4` yorumu + `diagram-ir/index.ts:15`). Ama legacy `'general'` view-type'ı kavramsal olarak "BDD" mı, ayrı bir "general" mı? Bu **semantik/Platform Owner kararı** (§4'e taşındı).

---

### Q5 — General view'ın görsel/semantik karakteri

**General view = tüm view'ların EN ZENGİNİ; her şeyi render eder.** `nodeToSNode` (`bdd-transformer.ts:146-393`, ≈247 satır) şu şekilleri üretiyor:
- **Package** — sekmeli dikdörtgen container (`:168-178`)
- **Comment/doc** — katlanmış köşe not şekli (`:181-197`)
- **Control nodes** — fork/join (ince bar), merge/decide (eşkenar dörtgen), start (dolu daire), done (boğa gözü), terminate (X) (`:201-214`)
- **PortUsage** — sınır kareleri, yön prefix'i (`:218-230`)
- **Directed usage** — `actionin/actionout/actioninout` küçük kareler veya nested node (`:235-262`)
- **Definition + usage** — `name[mult] : Type` etiketli kutular, compartment'lar, attribute'lar
- **Modifier'lar** — abstract/ref/individual/snapshot/timeslice/parallel guillemet'leri (`:152-157`)
- **Stdlib** node'ları (`:147-149`)

Edge türleri (`connectionToSEdge` üstünden): composition, noncomposite, typereference (general-only), succession, flow, transition, message — **7+ tür**.

- **Multi-root + keyfi nesting** — package'lar her şeyi içerebilir; container label'ları **ilgili**.
- **State-machine'den farkı:** State-machine 5 node kind + 1 edge kind (transition). General **≈15 node şekli + 7+ edge türü** → **bir kat büyük yüzey.**
- **ViewConfig açısından paradoks:** `GENERAL` config (`view-config.ts:43-55`) tüm-kapalı baseline (pin yok, compartment gizleme yok). Yani **config en basit, render en zengin.**

> Bu Q5, brief §8.4 **Pre-impl Visual Preview** kararını tetikliyor: görsel regresyon riski **YÜKSEK** (en zengin view, golden yok). Side-by-side inceleme gerekecek (§4).

---

### Q6 — Bağımlılıklar / paylaşılan kod / sürprizler

**🔥 EN BÜYÜK SÜRPRİZ: İzole "general branch" yok — `transformToBDD` 8 view'ın TAMAMI için paylaşılan dispatcher.** General mantığı interconnection/action-flow/state-transition mantığıyla aynı gövdede inline koşullarla iç içe (`:665-679`, `:699`). Paylaşılan helper'lar (`grep "^function" bdd-transformer.ts`): `makeLabel` (`:13`), `textWidth` (`:142`), `nodeToSNode` (`:146`), `connectionToSEdge` (`:394`), `resolveInheritedAttributes` (`:424`), `resolveActionUsageParams` (`:526`) — **hepsi tüm view'larca ortak.**

**Orphan helper riski — Slice 2d.2'nin TERSİ.** 2d.2'de "59 test bağımlı" sürprizi *beklenmedik silinememe* idi. General'da: general porto edilse bile interconnection/action-flow/state-transition hâlâ `transformToBDD`'yi çağırdığı için **hiçbir helper yetim kalmaz / silinemez**. Yani `bdd-transformer.ts` ancak **tüm** view'lar porto edildikten sonra (Faz 2 ikinci tur sonu) kaldırılabilir. *(Not: 2d.2'deki "59" sayısı tam olarak `view-filters.test.ts`'in 59 testine denk geliyor — muhtemel kaynak.)*

**General view view-filter ile bağlı DEĞİL (✓ doğrulandı — brief'in D-FILTER alt-sorusu cevaplandı):** `filterGeneralView` saf pass-through (`view-filters.ts:281-283`: `return { nodes: model.nodes, connections: model.connections }`). `applyViewFilter`'ın default fallback'i de bu (`:298`). General **hiç view-filtering yapmıyor** → Slice 5'teki D-FILTER-01 türü filtre kararı general için **konu dışı.**

**Top-level multi-view dispatcher mantığı:** `transformToBDD` kendisi dispatcher; üstünde wedge (`pipeline.ts`) var. WebSocket server `renderDiagramWedge`'i çağırıyor (`websocket-server.ts:5, :111`), `transformToBDD`'yi doğrudan değil — yani yeni renderer'ı devreye almak için tek nokta wedge.

---

### Q7 — Honest gaps (🔍 listesi)

1. **🔍 General → hangi DiagramViewType adı?** `block-definition` mi, `general` mi, `bdd` mi? Statik kod karar vermiyor; rezerve edilen ad `block-definition` ama legacy enum `general`. → **Platform Owner / Architect semantik kararı.**
2. **🔍 Golden tanımlanabilir mi / görsel byte-identical mi?** General için fixture yok. State-machine end-to-end testi bile ham `transformToBDD` yerine **el-küratörlü golden**'a (`expected-smodel.json`) karşı assert ediyor ve 2d.2 filtre entegrasyonu golden'ı değiştirdi (`end-to-end.test.ts:169-171`). General'ın zenginliği el-yazımı golden'ı pahalı kılıyor → **differential oracle (legacy `transformToBDD('general')` çıktısı = yeni çıktı) çoklu ürün modeli üstünde** daha pratik. → İmpl kararı, brief v1.0.
3. **🔍 Görsel regresyon riski (YÜKSEK).** En zengin view; küçük SModel farkı bile gözle fark edilir layout değişimi demek. → **Pre-impl Visual Preview + Platform Owner/Tarayıcı side-by-side.**
4. **🔍 Counter volatilitesi.** "43 vs 3" statik çözülemez (restart sıfırlaması). General'ın gerçekten düşük-trafik olup olmadığı uzun gözlem penceresi ister. → **Tarayıcı/runtime kanalı.**
5. **🔍 Frontend `DiagramViewer.tsx` coupling.** State-machine nesting'i composition-edge üstünden frontend'e sinyalliyor (`renderer.ts:5-8`, `DiagramViewer.tsx:527-535` referansı). General'ın package/nesting/compartment render'ının frontend layout'una byte-uyumu **browser probe** ister. → **Tarayıcı domain (§5.5).**

---

## §2 — Devralınan İddialar Tablosu

| Architect'in iddiası | Kaynak | Doğrulama | Kanıt |
|---|---|---|---|
| "Counter old-default **43**" | önceki Architect handover | **✗ refuted** | Canlı `general.old-default = 3` (Q3 JSON). Volatilite: `renderer-stats.ts:4-5` |
| "Slice 2d ailesi pattern'i tekrarlanabilir" | brief §1 | **🔍 kısmen** | Pattern (IR+transformer+renderer+wedge) geçerli, AMA general 10× geniş yüzey + paylaşılan dispatcher (Q4/Q5/Q6) |
| "general view **branch**'i porto edilecek" | brief §1, §2-Q1 | **✗ refuted** | Ayrı branch yok; paylaşılan `transformToBDD` + inline koşullar (`bdd-transformer.ts:612, 670, 699`) |
| "4-dosya pattern (transformer+renderer+**types.ts**+index)" | brief §Q4 | **✗ kısmen** | Klasörde 3 dosya; types shared-types'ta (`diagram-ir/state-machine.ts`) |
| "View-filter general için gerekli mi (sub-soru)" | brief §1 scope | **✗ refuted** | `filterGeneralView` pass-through (`view-filters.ts:281-283`); filtre yok |
| "old-default akışı = renderer kayıtlı değil" | brief §Q1 | **✓ verified** | `view-type-mapper.ts:17` default null → `pipeline.ts:66-70` old-default |

**Self-caught (§5.6 A6):** Discovery sırasında benim tarafımdan tsc/syntax/typo üretilmedi (sadece okuma + 1 SSH). Yukarıdaki ✗'ler brief varsayımlarının düzeltmesi, benim hatam değil.

---

## §3 — Slice 6 Brief v1.0 İçin Öneriler

**A. Önce stratejik soru (Platform Owner'a, §4): General gerçekten doğru "ikinci porto" mu?** General en zengin + en paylaşılan view. Strangler-fig disiplini açısından **daha dar bir view (örn. interconnection)** ilk porto için daha düşük riskli olabilir — ama brief açıkça general'ı scope'ladı, bu yüzden **sessizce override etmiyorum**, §4'te soru olarak sunuyorum.

**B. Pre-impl Visual Preview: GEREKLİ (§8.4).** Q5 zenginliği + golden yokluğu = yüksek görsel risk. Brief v1.0'a koşul: impl'den **önce** Platform Owner'ın 2-3 temsili modelde legacy vs yeni side-by-side görmesi.

**C. Multi-katman discovery (§8.5): ÖNERİLİR.** Tek statik tur general'ın frontend coupling'ini (🔍 #5) ve gerçek trafik profilini (🔍 #4) çözmüyor. Bir Tarayıcı runtime probe turu + differential-oracle repro-script önerilir.

**D. Test stratejisi:** Golden el-yazımı yerine **differential oracle** — `transformToBDD(model, 'general')` çıktısını N ürün modeli üstünde yeni pipeline'a `toEqual` ile karşılaştır (state-machine `end-to-end.test.ts:159-161` legacy-oracle pattern'inin genişletilmiş hali). Kabul kriteri: mevcut transformer suite'leri (BDD core 32 + new-features 36 + robustness/state/audit + view-filters 59) **byte-identical yeşil**.

**E. Önerilen WI ayrımı:**
- **W1** — `shared-types`: general IR şeması (`diagram-ir/<general>.ts`) + union/exhaustiveness güncellemesi (`index.ts:13-35`). *(Tip-katmanı, davranış sıfır.)*
- **W2** — `rendering/<general>/transformer.ts`: AST → general IR. En büyük WI (nodeToSNode zenginliğinin IR karşılığı).
- **W3** — `rendering/<general>/renderer.ts`: IR → SModelRoot, legacy ile byte-identical hedefli.
- **W4** — Wiring: `index.ts` register + `view-type-mapper.ts` case + barrel `index.ts`.
- **W5** — Differential-oracle test suite + (varsa) golden fixture'lar.
- **W6** — Pre-impl Visual Preview (Platform Owner) → ardından flag rollout.

**F. Checkpoint sayısı:** En az 2 — CP-1 W1+W2 sonrası (IR şekli onayı, görsel risk yok), CP-2 W3 sonrası + Visual Preview (byte-identical kanıtı). Görsel risk nedeniyle CP-2 bloklayıcı olmalı.

---

## §4 — Açık Sorular Platform Owner'a

1. **Adlandırma:** Legacy `general` view, yeni IR'da hangi `DiagramViewType`? Seçenekler: `'block-definition'` (kodun rezerve ettiği ad, BDD anlamı), `'general'` (legacy ile bire-bir), veya başka. Bu SModel `id` prefix'ini (`<tag>__<uri>`) ve flag adını (`<tag>-new-renderer`) belirliyor.
2. **Sıralama (stratejik):** General en zengin + en paylaşılan view. Strangler-fig ikinci adımı olarak general yerine daha dar bir view (interconnection / action-flow) tercih edilsin mi? Yoksa "en zoru erken çöz" gerekçesiyle general'da kalınsın mı?
3. **Visual Preview modelleri:** Side-by-side için hangi 2-3 temsili model? (OMG vehicle model? Bir startup/system örneği?) — golden/differential-oracle bunlardan türetilecek.
4. **Görsel davranış toleransı:** Legacy general view'da bilinen bir görsel kusur varsa (örn. action-flow definition-hiding heuristic'i `:670-679`), porto bunu **bire-bir koruyacak** mı yoksa **düzeltme fırsatı** mı? (Byte-identical hedefi ile çelişebilir.)

---

**Discovery tamam.** Sürpriz çıktı ve raporladım: porto edilecek izole branch yok (paylaşılan dispatcher), counter "43" çürüdü (canlı 3), 4-dosya pattern'i 3-dosya+shared-types. Brief v1.0 için kritik kararlar §3-§4'te. Çelişen/yüksek-risk konular (görsel regresyon, frontend coupling) multi-katman kanıt zinciri (§8.5) tetikleyebilir — Tarayıcı probe + differential-oracle önerdim.

— AG (Claude Code), Slice 6 Discovery
