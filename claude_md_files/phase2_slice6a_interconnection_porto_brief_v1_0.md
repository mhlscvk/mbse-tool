# Phase 2 Slice 6a — Interconnection View Porto (Brief v1.0)

**Slice:** Phase 2 Slice 6a — Legacy interconnection rendering'in yeni state-machine-style mimariye porto edilmesi
**Brief sürümü:** v1.0
**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Repo HEAD:** `49653c7`
**Önceki turlar:**
- `phase2_slice6_interconnection_discovery.md` (mimari haritası — AG)
- `phase2_slice6_visual_calibration.md` (kod-sözleşme analizi — AG)
- `phase2_slice6_browser_observation.md` (DOM ölçümleri — Tarayıcı Claude, chat üzerinden paslandı)

---

## 1. Slice Hedefi (✓ Platform Owner onaylı)

**Pure refactor.** Mevcut interconnection view rendering davranışını **byte-identical** olarak yeni state-machine-style mimariye taşımak. Davranış değişikliği SIFIR. Görsel kalibrasyon/layout fix **Slice 6b'nin işi**, bu slice'ta DOKUNULMAZ.

**Strangler-fig pozisyonu:** Faz 2 ikinci tur'un ikinci porto'su (state-machine birinci). Sonraki view'lar (general, AFV, state-transition, vs.) için **pattern olgunlaştırma**.

**Scope sınırı (✓ Platform Owner onaylı):**
- ✅ Dahil: `viewType === 'interconnection'` için yeni renderer kayıt zinciri
- ❌ Hariç: Frontend `EDGE_STYLES` değişikliği, port layout fix, edge yol çakışması — hepsi 6b
- ❌ Hariç: `bdd-transformer.ts` legacy interconnection mantığını **silme** (genel view'lar hâlâ legacy'yi sürüyor — Faz 2 ikinci tur sonu işi)
- ❌ Hariç: K3.1/K3.2 davranış değişiklikleri — mevcut filter ve render mantığı korunur

---

## 2. Devralınan Doğrulanmış Bilgiler (✓ Empirik)

Discovery turlarında AG'nin kanıtladığı, brief v1.0'da varsayım sayılmayan zemin:

| Bilgi | Kaynak | Kanıt |
|---|---|---|
| `transformToBDD` (`bdd-transformer.ts:612`) 8 view'ın paylaşılan dispatcher'ı, izole branch yok | Discovery §Q1 | `:665`, `:699` IV inline ≈1-2 satır |
| IV mantığının asıl ağırlığı `filterInterconnectionView` (`view-filters.ts:23-44`) — gerçek içerik filtresi (general pass-through'tu) | Discovery §Q1, §Q5 | `view-filters.ts:18-21` `IV_EDGE_KINDS` |
| Wedge view-agnostic, filtreyi önden uygular (`pipeline.ts:102`) → yeni renderer **zaten filtrelenmiş** girdi alır | Discovery §Q4 | — |
| `view-type-mapper.ts:14-19` default null → IV old-default'a düşer (eklenecek) | Discovery §Q1 | — |
| State-machine pattern: shared-types/diagram-ir/`<view>`.ts + rendering/`<view>`/{transformer,renderer,index}.ts (3 dosya + ayrı shared-types) | State-machine emsali | `rendering/state-machine/`, `shared-types/src/diagram-ir/state-machine.ts:1-57` |
| `bdd-transformer.ts` ancak tüm view'lar porto edildikten sonra silinir — orphan helper riski yok | Discovery §Q6 | Paylaşılan helper'lar tüm view'larca kullanılıyor |
| IV testleri: ~8 explicit test (`view-filters.test.ts`'te IV describe bloğu :78-157 + graph-ID :361 = 8 anlamlı) — IV `transformToBDD`'nin default'u DEĞİL, implicit test yükü YOK | Discovery §Q3 | `grep -rn "'interconnection'" --include="*.test.ts"` |
| Legacy `~` conjugated prefix'i zaten doğru basıyor — fix gereksiz | Visual calibration §1 (SORU-1) | Headless render: `port fuelIn : ~FuelPort` → label `«port» \| fuelIn : ~FuelPort` |
| **Frontend cssClass sözleşmesi** korundukça `DiagramViewer.tsx:319-339` `EDGE_STYLES` + port-kare mantığı **otomatik aynı kalır** — porto frontend'i değiştirmez | Visual calibration §4 | `EDGE_STYLES` cssClass'a keyli |

---

## 3. WI Ayrımı (state-machine emsali + IV'ye uyarlı)

State-machine porto'su şu pattern'i kullandı (`rendering/state-machine/{transformer,renderer,index}.ts` + `shared-types/diagram-ir/state-machine.ts` + wiring). IV için aynı pattern, sadece içerik IV-spesifik.

### W1 — Shared-types: IV IR şeması

**Dokunulacak dosyalar (path:line):**
- **Yeni:** `shared-types/src/diagram-ir/interconnection.ts` — `InterconnectionIR`, `InterconnectionNode` (discriminated union: PartUsage / PortUsage / PartDef / PortDef / Package / vs.), `InterconnectionEdge` (composition / association / flow / bind / vs.)
- `shared-types/src/diagram-ir/index.ts:13-14` — `DiagramIR` union'a `InterconnectionIR` ekle
- `shared-types/src/diagram-ir/index.ts:28` — `DIAGRAM_VIEW_TYPES = ['state-machine', 'interconnection'] as const`
- `shared-types/src/diagram-ir/index.ts:33-35` — Exhaustiveness check güncelle (yeni tag eklenmezse tsc patlar — güvenlik ağı)

**Adlandırma kararı (✓ Platform Owner: AG'ye bıraktı, kod-stilistik):**
- DiagramViewType tag → `'interconnection'` (legacy enum ile simetri, daha az değişiklik)
- IR adı: `InterconnectionIR`
- Klasör: `rendering/interconnection/`

**Davranış:** Tip-katmanı, sıfır behavior. tsc geçerse W1 tamam.

**Kabul kriteri:**
- `pnpm -F shared-types build` yeşil
- `DIAGRAM_VIEW_TYPES.includes('interconnection')` true
- Exhaustiveness check'in yeni tag'ı tanıdığını test eden mevcut tests (varsa) yeşil

### W2 — Rendering/interconnection/transformer.ts

**Görev:** Wedge'in **filtrelenmiş** IV modelini → `InterconnectionIR`'a çevir.

**Dokunulacak dosyalar:**
- **Yeni:** `packages/diagram-service/src/rendering/interconnection/transformer.ts`

**Önemli (call site map — §8.2.1):**
- `bdd-transformer.ts:146-393` `nodeToSNode`'un IV-ilgili kısmı (PartUsage `:152-157`, PortUsage `:218-230`, PortDef, vs.) → IR node tipine çevril
- `bdd-transformer.ts:394-423` `connectionToSEdge`'in IV-ilgili kısmı (composition / association / flow / bind cssClass'ları `:414`) → IR edge tipine çevril
- `bdd-transformer.ts:665` `interconnection || action-flow` entry/do/exit gizleme: **filter'da zaten halledildi**, transformer'a ulaşmaz → transformer'da gerek yok

**Davranış zorunluluğu:** Çıktı **byte-identical** kalmalı. SModel'e dönüşmüş hâli legacy ile `toEqual` geçmeli (W5 test stratejisi).

**Self-caught (§5.6 A6):** Eğer transformer yazımında "bu legacy'de yanlış görünüyor ama düzeltmek istiyorum" diye bir an gelirse — **DURMA, raporla**. Slice 6a pure refactor; düzeltme Slice 6b. Görsel/davranış kalibrasyonu burada YAPMA.

**Kabul kriteri:** W5 testleri geçince (paralel iş).

### W3 — Rendering/interconnection/renderer.ts

**Görev:** `InterconnectionIR` → `SModelRoot`. Frontend cssClass sözleşmesini **bire-bir** koru.

**Dokunulacak dosyalar:**
- **Yeni:** `packages/diagram-service/src/rendering/interconnection/renderer.ts`

**Frontend cssClass sözleşmesi (Visual calibration §4'ten):**
- PartUsage → cssClass `partusage`
- PartDefinition → cssClass `partdefinition`
- PortUsage → cssClass `portusage` (port-kare frontend mantığı bu cssClass'a keyli, `DiagramViewer.tsx:566-569`)
- PortDefinition → cssClass `portdefinition`
- InterfaceDefinition → cssClass `interfacedefinition`
- ItemUsage/Definition → cssClass `itemusage`/`itemdefinition`
- Edge: composition, association, flow, bind cssClass'ları (sırasıyla `:325-339` EDGE_STYLES'a keyli)
- Container nesting: composition edge ile sinyalle (frontend `parentOf` map'i `:541`)
- WS frame: `viewType: 'interconnection'` alanı korunmalı (frontend bu alana göre IV mantığı uyguluyor `:411`)

**Davranış zorunluluğu:** Çıktı SModel JSON'ı legacy ile `toEqual`.

### W4 — Wiring: register + mapper + barrel

**Dokunulacak dosyalar (path:line):**
- **Yeni:** `packages/diagram-service/src/rendering/interconnection/index.ts` — barrel (export transformer/renderer)
- `packages/diagram-service/src/rendering/index.ts:15-17` — `viewRegistry.register('interconnection', { transform, render })` ekle (state-machine emsali)
- `packages/diagram-service/src/rendering/view-type-mapper.ts:14-19` — `case 'interconnection': return 'interconnection';` ekle (önceden default null'a düşüyordu — Discovery §Q1)

**Kabul kriteri:** Wedge yeni-path'i IV için aktive olur (`pipeline.ts:51-120` view-agnostic, zaten hazır)

### W5 — Differential oracle test suite (HİBRİT)

AG önerisi (Discovery §3.A): **golden fixture + differential oracle hibrit.**

**Dokunulacak dosyalar:**
- **Yeni:** `packages/diagram-service/tests/fixtures/interconnection/<case>/{model.sysml, expected-ir.json, expected-smodel.json}` — 2-3 IV temsili modeli (state-machine emsali: `fixture-loader.ts:11`)
- **Yeni:** `packages/diagram-service/src/rendering/interconnection/end-to-end.test.ts` — differential oracle (legacy `transformToBDD(model, 'interconnection')` çıktısı = yeni pipeline çıktısı, `toEqual`)

**Önerilen fixture modelleri (Platform Owner'ın paylaştıkları kullanılabilir):**
1. **Basic IV** — minimal part + port + connect (örn. simplified `flows.sysml`)
2. **Multi-port IV** — interfaces.sysml gibi multi-port hedef (port-kare + connection routing kontratı)
3. **Conjugated port IV** — `~Type` prefix doğrulaması (`flows.sysml`'deki engine.outlet)

**Repo'ya kopya:** Platform Owner `InterconnectionView` paketi altındaki `flows.sysml`, `interfaces.sysml`, `conjuge.sysml` modelleri systemodel.com'da var. AG repo'ya `tests/fixtures/interconnection/<case>/`'e kopyalasın (mevcut Standard Libraries örnekleri başlangıç noktası — `packages/api-server/prisma/examples/Standard Libraries/Systems Library/`).

**Differential oracle pattern (state-machine `end-to-end.test.ts:159-161` emsali):**
```typescript
const legacySModel = transformToBDD(model, 'interconnection');
const newSModel = wedge(model, { viewType: 'interconnection' });
expect(newSModel).toEqual(legacySModel);
```

**N model üstünde toplu çalıştırma:** Repo'daki tüm interconnection-uyumlu fixture'ları döngüde geç, **hepsi byte-identical** geçmeli.

**Mevcut suite regresyon ağı:** IV için 8 explicit test (`view-filters.test.ts:78-157, :361`) **dokunulmaz**, yeşil kalmalı. Hepsi `transformToBDD`'yi (legacy) doğrudan çağırıyor — porto legacy'yi değiştirmediği için doğal regresyon ağı.

### W6 — Scope'lu Visual Preview + Platform Owner onayı + flag rollout

**Görev:** Slice 6a pure refactor, görsel **byte-identical** olmalı. Ama "byte-identical SModel" pixel-identical garanti etmez — frontend layout'u küçük SModel farklarına duyarlı.

**Adımlar:**
1. AG W5'i bitirir, prod'a deploy eder (flag kapalı, suite yeşil)
2. **Tarayıcı re-probe** turu (Slice 6 browser observation brief'in tekrarı):
   - Flag açıkken + flag kapalıyken aynı modelin DOM çakışma sayısı, edge count, port konum karşılaştırması
   - **Kabul kriteri (K5.a):** Tarayıcı sayıları **AYNI** (flag açık vs kapalı arasında sıfır fark)
3. **Platform Owner Visual Preview (K5.c):** Sen flag açık-kapalı side-by-side görsel kontrol → "evet aynı görünüyor" onayı
4. Flag default-on, ardından kaldırma (Slice 7+ işi)

**Self-caught (§5.6 A6):** W6'da Tarayıcı re-probe çakışma sayısı **farklı çıkarsa** → DURMA, Architect'e raporla. Slice 6a'nın "byte-identical" hedefi sarsılmış demektir, kök neden anlaşılmadan W7'ye geçilmez. Muhtemelen W2 veya W3'te bir kontrat ihlali var.

---

## 4. Checkpoint Yapısı (≥2, K5 onaylı)

### CP-1 — IR şekli onayı (W1+W2 sonrası)

**Kapsamı:** Type-katmanı + transformer iş başında, henüz render katmanı yok.
**Architect kontrolü:**
- IR şeması SysML v2 IV node/edge'lerini kapsıyor mu (15+ node şekli/edge türü Discovery §Q5'ten)
- Discriminated union exhaustiveness ✓
- Transformer headless test edilebilir (IR çıktısı manuel inceleme)

**Mikro-discovery gate (§5.6 A3) — opsiyonel:** IR şeması v1 yazıldıktan sonra AG bir test modelinde headless transform çalıştırıp IR JSON'ı paslar, ben "Q5'teki tüm node/edge türleri eksiksiz mi" hızlı check yaparım.

**Bloklayıcı değil:** W3'e geçişe ben karar veririm. CP-1 hızlı, asıl iş W2'de.

### CP-2 — Differential oracle + frontend regresyon (W3+W4+W5 sonrası)

**Kapsamı:** Renderer + wiring + test suite tamam. Yeni path tüm fixture'larda byte-identical.
**Architect kontrolü:**
- Suite 1154 + yeni W5 testleri = **yeşil**
- Differential oracle her fixture'da `toEqual` ✓
- AG self-report'unda kontrat ihlali yok

**Bloklayıcı:** Geçmeden W6'ya geçilmez.

### CP-3 — Visual Preview + Platform Owner onay (W6 sonrası) — **BLOKLAYICI**

**Kapsamı:** Tarayıcı re-probe + Platform Owner görsel.
**Kabul kriteri (K5 onaylı):**
- **(a)** Tarayıcı sayıları flag-açık vs flag-kapalı **AYNI** (DOM count, edge count, çakışma sayısı, port sapma — sıfır fark)
- **(c)** Platform Owner side-by-side görsel onay

**Bloklayıcı:** Geçmediği sürece Slice 6a kapanmaz, Slice 6b başlatılmaz.

---

## 5. Risk Profili + Honest-Gap'ler (🔍)

### Risk: Düşük-orta

- **Pattern olgun (state-machine emsali iki kez geçti — porto + 2d ailesi).** Yapısal sürpriz beklenmez.
- **AG §4 bulgusu kritik koruma:** cssClass sözleşmesi koruma → frontend otomatik aynı. Bu garantili değil ama yüksek olasılıkla geçer.
- **IV transformer state-machine'dan basit** (Discovery §3.E): wedge filtre önden uyguladığı için yeni transformer **zaten daraltılmış** girdi alır.

### 🔍 Honest-gap'ler (Discovery'lerden devralınan)

1. **🔍 Edge etiketi 2× render (browser obs P6):** Sebebi belirsiz. Slice 6a porto kapsamında **gözardı** — eğer porto'dan sonra sayı değişmezse zaten kontrat aynı kalmış. 6b'de incelenebilir.
2. **🔍 Counter volatilitesi (Discovery §Q3/Q4):** IV %0 trafik bu pencerede. Flag rollout sonrası gözlem gerekli — Slice 6a kapsamı dışı, Slice 6b veya genel monitoring.
3. **🔍 Iki ayrı view-config.ts ayrışması (interconnection discovery §Q6.3):** Server vs frontend `view-config.ts` ayrı. **Porto kapsamında DOKUNMA** (scope creep). Ayrı bir temizlik slice'ı.

### #21 Architect-tarafı tuzakları (§5.7) — bilinçli olduğum

- **Varsayım: "state-machine porto'su pattern olarak tam tekrarlanabilir"** → AG kanıtladı kısmen. Yine de IV bazı yerlerde sapabilir (özellikle IR şeması — IV node türleri state-machine'den çeşitli). CP-1 mikro-discovery gate bu yüzden var.
- **Varsayım: "cssClass sözleşmesi korunursa frontend otomatik aynı"** → AG'nin kod analiziyle doğrulandı ama **canlı test edilmedi**. CP-3 Tarayıcı re-probe bu varsayımı kapatacak.

---

## 6. AG İçin Adım 0 Keşif Beklentisi (§8.3 4-adım)

Bu brief v1.0, AG **impl'e başlamadan önce Adım 0 keşif yapmalı** ve aşağıdakileri doğrulamalı:

1. **State-machine emsali yapısal okuma:** `rendering/state-machine/transformer.ts` + `renderer.ts` + `shared-types/src/diagram-ir/state-machine.ts` — IV'ye **birebir tekrar edilebilir mi**? Sapma noktası varsa raporla.
2. **IV node/edge envanteri:** Discovery §Q5'teki 13-15 node türü + 11 edge türü için **IR şemasının union'ında** her birinin yeri olmalı. AG IR draft'ını CP-1'de paslarsın.
3. **Fixture seçimi:** Platform Owner'ın InterconnectionView paketinde 3+ model var (`flows`, `interfaces`, `conjuge`). AG hangilerinin fixture'a uygun olduğunu belirler (kapsama dengesi: basic + multi-port + conjugated). Karar AG'de, sebep raporla.

**Brief v1.1 tetiği:** Adım 0'da **kontrat ihlali ya da varsayım çürütmesi** bulursa → AG chat'e paslar, ben brief v1.1 yazarım (örn. IR şeması union'ı yetersiz çıkarsa).

---

## 7. Bağlı Slice'lar

- **Slice 6b (Frontend Kalibrasyon)** — Slice 6a kapandıktan **sonra** başlar. K1+K2.2 fix'leri burada. Brief 6b ayrı yazılacak (Slice 6a CP-3 onayından sonra).
- **Slice 7+** — Sonraki view porto'ları (general, AFV, state-transition kalanı). IV pattern'i emsal olarak kullanılacak — özellikle "hibrit fixture + differential oracle" + "frontend cssClass sözleşmesi korunarak frontend'e dokunmama" disiplinleri.

---

## 8. Disipline Hatırlatmaları (AG için, §5.7 + §10.3)

- **#13 Erken brief / varsayım:** Bu brief Adım 0'a kadar varsayım kabul ediyor. Adım 0 sonrası `⚠️ assumed` yok, `✓ verified` veya `✗ refuted` olmalı.
- **#22 Zihinsel model ↔ kod sapması:** State-machine porto'su tanıdık ama IV farklı — her "state-machine'de böyleydi, IV'de de öyledir" düşüncesi tuzak. Yeniden ampirik kontrol.
- **§5.6 A6 Self-caught raporlama:** "Bu legacy'de yanlış görünüyor" hissi varsa **DURMA, raporla**. Slice 6a pure refactor, kalibrasyon değil.
- **§8.2.1 Çağrı sitesi haritası:** Yeni dokunulacak her satır için `grep -rn` ile çağrı sitesi map'i. Bu brief'te listeledim ama AG kendi kontrolü için tekrarlamalı.

---

**Slice 6a brief v1.0 hazır.** AG Adım 0 keşfine geçebilir.

— Architect Claude
