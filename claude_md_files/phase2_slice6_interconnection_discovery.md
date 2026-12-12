# Phase 2 Slice 6 Discovery Report — Interconnection View Porto

**Slice:** Phase 2 Slice 6 — Interconnection view porto (general'dan PIVOT)
**Yanıtlayan:** AG (Claude Code)
**Tarih:** 2026-05-27
**Brief kaynağı:** `phase2_slice6_interconnection_discovery_brief.md`
**Önceki tur:** `phase2_slice6_discovery.md` (general — bağlam olarak kullanıldı, IV için yeniden ampirik doğrulandı)
**Repo HEAD:** `49653c7` (uncommitted)

> **TL;DR (Architect için):** "Daha dar yüzey" hipotezi **🔍 kısmen** — IV'nin node *sayısı* general'dan dar (gerçek bir filtre actions/states/successions'ı atıyor), ama node *türleri* sadece biraz dar (~13 vs ~15) ve **edge semantiği daha zengin** (11 IV edge: bind/subsetting/redefinition/association/crossing). IV'nin **imza özelliği** (port'ların part sınırında küçük kareler olması) **frontend-driven** (`DiagramViewer.tsx`), general'da olmayan yeni bir coupling — ama kontrat net (cssClass `portusage` + composition edge + `viewType` alanı). **En önemli kazanım:** wedge yeni-path'te `filterInterconnectionView`'ı önce uyguluyor, yani yeni transformer **zaten filtrelenmiş** IV alt-kümesini alır → general'dan gerçekten daha basit transformer.

---

## §1 — Soruların Cevapları

### Q1 — Interconnection view'ın legacy yapısı

**`transformToBDD` içinde IV-spesifik inline koşul TEK satır:**
- `bdd-transformer.ts:665` — `if (viewType === 'interconnection' || viewType === 'action-flow')`: `BEHAVIOR_ACTION_KINDS` (entry/do/exit) node'larını gizle. **AFV ile paylaşılan** koşul.
- `bdd-transformer.ts:699` — `if (viewType !== 'general' …)` typereference edge'lerini eler → IV de eler (negatif koşul, IV-spesifik değil).
- **IV-spesifik inline mantık ≈1-2 satır.** General'ın `:670-679` action-flow-cleanup'ı gibi bir IV-özel blok **yok**.

**🔑 IV'nin asıl mantığı `transformToBDD`'de değil, FİLTREDE:**
- `view-filters.ts:23-44` — `filterInterconnectionView`: `IV_NODE_KINDS` (parts/ports/connections/interfaces/items/attributes + def'leri + Package, `:12-16`) ve `IV_EDGE_KINDS` (`:18-21`) dışını atar; edge sonrası bağlantısız standalone def'leri temizler (`:33-41`). **General'ın pass-through'unun aksine gerçek içerik filtresi.**
- **Not (`:665` IV için fiilen ölü):** filtre IV_NODE_KINDS dışını zaten attığı için `EntryActionUsage` vs. transformer'a hiç ulaşmaz; `:665`'in IV-etkisi moot. Yeni path'te wedge de önce filtreliyor → yeni transformer entry/do/exit'i hiç görmez.

**View-type-mapper:** `view-type-mapper.ts:14-19` — `'interconnection'` için case **yok**, `default: return null` → **old-default**'a düşer (general'la aynı, ✓). Map eklenmesi gerekecek.

**Diğer view'larla paylaşım oranı:** IV de `transformToBDD`'nin paylaşılan gövdesini + `nodeToSNode`/`connectionToSEdge` helper'larını kullanıyor (IV-özel node şekli yok; port `portusage` cssClass'ı `nodeToSNode:218-230`'da üretiliyor, tüm view'larca ortak kod).

### Q2 — Interconnection'ın görsel/semantik yüzeyi (KRİTİK — test stratejisini belirler)

**IV ne render ediyor:**
- **Node türleri (~13):** PartUsage, PortUsage, ConnectionUsage, InterfaceUsage, ItemUsage, AttributeUsage + Part/Port/ConjugatedPort/Connection/Interface/Item/Attribute **Definition**'ları + Package (`view-filters.ts:12-16`).
- **Edge türleri (11):** composition, noncomposite, flow, successionflow, message, bind, association, subsetting, redefinition, referencesubsetting, crossing (`:18-21`).
- **İmza özelliği — port boundary kareleri:** `PortUsage` → `portusage` cssClass (`bdd-transformer.ts:218-230`), frontend bunu part sınırında 16×16 kareye çeviriyor (aşağıda Q6 coupling).

**General'a kıyasla yüzey:**
- Node *sayısı* (gerçek modellerde): **belirgin dar** — filtre actions/states/successions/control-node'ları atıyor.
- Node *türleri*: **az dar** (~13 vs general ~15+).
- Edge *semantiği*: **daha zengin/eşit** — bind/subsetting/redefinition/association/crossing IV'ye özgü; general bunları tipik render etmiyor.
- **Kaba oran: yüzey ≈ general'ın %60-70'i** (sayı bazında daha az, tür/edge bazında benzer). "Yarı yarıya"dan büyük.

**View-filter aktif mi:** **EVET, gerçek filtre** (general pass-through'tu — burası en büyük fark). Wedge yeni-path'te `applyViewFilter(model,'interconnection')` uyguluyor (`pipeline.ts:102`) → **yeni transformer filtrelenmiş alt-kümeyi alır** (general'da hepsini alacaktı). Bu IV porto'sunu gerçekten basitleştirir.

**State-machine'in `pseudo-initial` türü özel davranışı var mı:** IV'de pseudo-state yok. IV'nin "özel" davranışı **port-pin boundary kareleri** — ama bu transformer'da değil, frontend'de (Q6).

### Q3 — Test bağımlılığı (call site map)

- **IV-spesifik fixture:** `find … -name "*interconnection*"` → **0 sonuç**. Fixture yok (general'la aynı). Snapshot da yok (`toMatchSnapshot` repo'da hiç yok — ✓ doğrulandı).
- **IV testleri (`'interconnection'` literal = 19 toplam):**
  - `view-filters.test.ts` — "Interconnection View" describe bloğu **7 test** (`:78,:93,:108,:121,:134,:144,:157`) + graph-ID testi (`:361` — `interconnection__` prefix) = **8 test**. Filtre davranışını test eder.
  - `bdd-transformer.new-features.test.ts` — 2 ref (pipeline helper ikinci argümanı).
  - `websocket-server.test.ts` — 4 ref (default-viewType validasyonu, `:76`).
- **Explicit mi implicit mi:** Hepsi **explicit** — `pipeline(code, 'interconnection')` / `transformToBDD(model, 'interconnection')`. General'ın aksine IV asla "default" olmadığından implicit test yükü **yok** → IV test yüzeyi general'dan **temiz ve sayılabilir** (≈8 anlamlı test).
- **Porto etkisi:** Bu testler `transformToBDD`'yi (legacy) doğrudan çağırıyor; porto legacy'yi **değiştirmiyor**, yeni renderer ekliyor → mevcut 8 test dokunulmadan yeşil kalır (state-machine emsali). Yeni renderer'a yeni testler eklenir.

### Q4 — Counter baseline (CANLI, `:3002`)

```json
{"totalRenders":10,"byViewType":{"state-machine":{"new":7},"general":{"old-default":3}},"unmapped":3}
```

- **Interconnection bucket'ı YOK** → mevcut counter penceresinde **IV render'ı = 0**. (Counter restart'ta sıfırlanıyor, `renderer-stats.ts:4-5` — bu pencere genel:3 + STV:7 yansıtıyor.)
- **IV trafiği = %0** (bu pencerede). Anlam: IV düşük-risk ısınma için iyi (canlı kullanıcıyı kırma riski minimum), ama **canlı dogfood sinyali de yok** → flag rollout sonrası gözlem gerekecek (🔍).

### Q5 — Diğer view'larla ortaklık ve sınır

- **AFV ile paylaşım:** `bdd-transformer.ts:665` entry/do/exit gizleme IV+AFV ortak. Ama (Q1) filtre IV için bunu zaten yaptığından, IV porto'su bu satıra **dokunmaz** — legacy satır AFV için yerinde kalır. **AFV etkilenmez.**
- **IV vs AFV filtreleri ayrı:** `filterActionFlowView` (`view-filters.ts:66`) farklı NODE/EDGE set'leri (`AFV_NODE_KINDS:50-60`). İç içe geçme yok; iki bağımsız filtre fonksiyonu.
- **Scope sınırı net çizilebilir:** Brief v1.0 **sadece `'interconnection'`** olarak sınırlanabilir. "IV ailesi" diye bir kümeye gerek yok — AFV/STV ayrı view'lar, ayrı slice'lar.

### Q6 — Honest gaps (🔍)

1. **🔍 IV → hangi `DiagramViewType` adı?** Legacy enum `'interconnection'`. IR-tarafı seçenekleri: `'interconnection'`, `'internal-block'`, `'ibd'`. `view-type-mapper.ts:3` yorumu sadece `'block-definition'`'ı anıyor, IV adı rezerve değil. → **Platform Owner / Architect kararı** (§4).
2. **🟡 Frontend coupling — general'dan FARKLI ve daha belirgin, ama kontrat NET (statik çözüldü, browser probe gerekmez):** IV'nin imza özelliği port-pin'ler tamamen frontend-driven:
   - `DiagramViewer.tsx:411` — `getViewConfig(viewType)`, **legacy `viewType` string'ine** keyli (SModel id'ye değil).
   - `:566-569` pin boyutu, `:846-888` parent sınırına snap, `:2352-2409` kare render — hepsi `vcfg.pinCssClasses.has(cssClass)` (= `'portusage'`) koşullu.
   - **Kontrat:** yeni renderer `portusage` cssClass + composition edge (nesting) + dönen `viewType='interconnection'` alanını korursa, frontend pin mantığı **değişmeden** çalışır. Wedge `viewType`'ı renderer'dan bağımsız geri döndürüyor (`websocket-server.ts:121`). → **Browser probe ŞART DEĞİL** (general'da 🔍'di; IV'de statik çözüldü ✓). Yine de görsel doğrulama önerilir (aşağı).
3. **🔍 İKİ AYRI view-config.ts (latent kafa karışıklığı):** `shared-types/src/view-config.ts` (server, transformer'ı sürer) ve `web-client/src/config/view-config.ts` (frontend, render'ı sürer) **ayrışıyor** — örn. server `GENERAL.pinCssClasses = ∅`, frontend `GENERAL.pinCssClasses = {actionin,...}`; `behavioralNodeSpacing` server=24 frontend=50. **Kasıtlı ayrım** (farklı concern'ler, aynı tip) ama porto sırasında "hangi config?" tuzağı. Server INTERCONNECTION config (`shared-types/.../view-config.ts:57-69`) `cloneDefParamsAsUsagePins=false` → IV transformer'da `resolveActionUsageParams` **çağrılmaz** (`bdd-transformer.ts:624`); yani server IV config transformer'da neredeyse inert, asıl iş filtrede.
4. **🟡 Görsel davranış riski — MEDIUM:** General "her şey" = high'dı. IV daha dar ama port-pin yerleşimi (sınır snap, yön-okları, label dışarı) hassas. **Pre-impl Visual Preview önerilir** ama port-pin senaryolarına scope'lu (general'ınki gibi geniş değil).
5. **🔍 Canlı dogfood sinyali yok** (Q4: IV = %0 trafik). Doğruluk flag rollout sonrası gözlem gerektirir → Tarayıcı/runtime kanalı.

---

## §2 — Devralınan İddialar Tablosu

| Architect'in iddiası | Kaynak | Doğrulama | Kanıt |
|---|---|---|---|
| "Interconnection **daha dar yüzey**, düşük risk" | brief §1 | **🔍 kısmen** | Node *sayısı* dar (filtre), ama türler ~13 vs ~15; edge semantiği daha zengin (11 IV edge); +port-pin frontend coupling (Q2/Q6) |
| "General pattern'i uygulanabilir" | brief §1 | **✓ verified** | Aynı IR+transformer+renderer+wedge pattern; üstelik filtre wedge'te önden çalıştığı için IV transformer **daha basit** (Q1/Q2) |
| "transformToBDD paylaşılan dispatcher" | önceki tur | **✓ verified** (re-confirmed) | `bdd-transformer.ts:665,699` IV inline ≈1-2 satır |
| "View-filter general pass-through'tu" → IV de öyle mi | brief §5 anti-pattern uyarısı | **✗ refuted** | `filterInterconnectionView` **gerçek filtre** (`view-filters.ts:23-44`), pass-through DEĞİL |
| "Frontend coupling general'la aynı 🔍 mı" | brief §6 | **✗ farklı** | IV coupling daha belirgin (port-pin) AMA kontrat statik çözüldü (cssClass+viewType), browser probe gerekmez (Q6.2) |
| "Snapshot yok, fixture yok" | önceki tur | **✓ verified** | `find *interconnection*`=∅, `toMatchSnapshot`=∅ |
| "view-type-mapper'da null'a düşüyor" | — | **✓ verified** | `view-type-mapper.ts:17` default null |

**Self-caught (§5.6 A6):** Bu turda benden tsc/syntax/typo üretilmedi (okuma + 1 SSH). İki view-config ayrışması mevcut kod gerçeği, benim hatam değil — porto disiplini için işaretledim.

---

## §3 — Brief v1.0 İçin Öneriler

**A. Test stratejisi — HİBRİT (golden + differential).** Q2 yüzeyi orta (node sayısı dar ama edge zengin + port-pin imza). Öneri:
- **Golden fixture (2-3 IV modeli):** state-machine emsali (`tests/fixtures/state-machine/<case>/{model.sysml,expected-ir.json,expected-smodel.json}` + `fixture-loader.ts`). İmza özelliği (port boundary kareleri → `portusage` cssClass + composition edge) ve bind/subsetting gibi zengin edge'leri **bire-bir kilitler**. En az: (1) part+port+connection temel, (2) nested part hiyerarşisi, (3) bind/interface edge'li model.
- **Differential oracle (genişlik):** `transformToBDD(model, 'interconnection')` çıktısı = yeni pipeline çıktısı, N ürün modelinde `toEqual` (state-machine `end-to-end.test.ts:159-161` legacy-oracle pattern'i).
- Mevcut 8 IV filtre testi (`view-filters.test.ts`) regresyon ağı olarak dokunulmaz kalır.

**B. Pre-impl Visual Preview: GEREKLİ ama scope'lu.** Port-pin yerleşimi (sınır snap + yön okları) frontend-coupled ve hassas → Platform Owner 1-2 port-ağırlıklı modelde legacy vs yeni side-by-side görmeli. General kadar geniş değil.

**C. WI ayrımı (önceki tur şablonu, IV'ye uyarlı):**
- **W1** — `shared-types/diagram-ir/<iv>.ts` IR şeması + `index.ts:13-35` union/DIAGRAM_VIEW_TYPES/exhaustiveness. *(Tip katmanı, davranış sıfır.)*
- **W2** — `rendering/<iv>/transformer.ts`: **filtrelenmiş** IV modeli → IV IR. (Filtre wedge'te; transformer parts/ports/connections/edge'leri map'ler.)
- **W3** — `rendering/<iv>/renderer.ts`: IR → SModelRoot, `portusage`/`partusage` cssClass + composition edge **kontratını** koruyarak (frontend pin mantığı için).
- **W4** — Wiring: `index.ts` register + `view-type-mapper.ts` case + barrel.
- **W5** — Hibrit test (golden fixture'lar + differential oracle + end-to-end wiring testi).
- **W6** — Pre-impl Visual Preview (port-pin) → flag rollout.

**D. Checkpoint sayısı: ≥2.** CP-1 W1+W2 sonrası (IR şekli onayı). CP-2 W3 + Visual Preview sonrası (port-pin byte-identical kanıtı, **bloklayıcı** — coupling burada).

**E. General'a göre kolaylaştıran tek büyük fark:** Wedge filtreyi önden uyguladığından (`pipeline.ts:102`) yeni IV transformer **zaten daraltılmış** girdi alır — general porto'sunun "transformer her şeyi görür" yükü IV'de yok.

---

## §4 — Açık Sorular Platform Owner'a

1. **Adlandırma:** IV'nin `DiagramViewType` adı ne olsun? `'interconnection'` (legacy ile bire-bir), `'internal-block'` / `'ibd'` (klasik SysML/UML IBD terimi), başka? → SModel id prefix'i (`<tag>__<uri>`) ve flag adını (`<tag>-new-renderer`) belirler.
2. **Port-pin görsel sözleşmesi:** Yeni renderer port boundary kareleri için legacy davranışı **bire-bir** mi koruyacak, yoksa porto bir görsel iyileştirme fırsatı mı? (Byte-identical hedefiyle çelişebilir.)
3. **Visual Preview modelleri:** Port/connection-ağırlıklı hangi 1-2 model side-by-side için? (OMG vehicle IBD? Bir startup IV örneği?)
4. **İki view-config ayrışması:** Server vs frontend `view-config.ts` farkı (Q6.3) porto kapsamında konsolide edilsin mi, yoksa dokunulmadan mı bırakılsın? (Önerim: **dokunma** — scope creep; ayrı bir temizlik slice'ı.)

---

**Discovery tamam.** Brief'in "daha dar yüzey" hipotezi **🔍 kısmen** çıktı (node sayısı dar, edge/coupling değil); en kritik bulgu IV'nin gerçek bir **filtreye** sahip olması (general pass-through'tu) — bu wedge sayesinde yeni transformer'ı general'dan **basitleştiriyor**. Frontend port-pin coupling general'dan belirgin ama kontrat statik çözüldü (browser probe gerekmez). Test stratejisi: **hibrit** (golden imza + differential genişlik). Görsel risk **medium**, scope'lu Visual Preview önerildi.

— AG (Claude Code), Slice 6 Interconnection Discovery
