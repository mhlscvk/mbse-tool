# Phase 2 Slice 6 — Visual Calibration Discovery

**Slice:** Phase 2 Slice 6 — Interconnection porto + visual calibration
**Yanıtlayan:** AG (Claude Code)
**Tarih:** 2026-05-27
**Brief kaynağı:** `phase2_slice6_visual_calibration_microdiscovery.md`
**Repo HEAD:** `49653c7` (uncommitted)
**Yöntem:** Statik kod okuma + **headless render** (parse → `transformToBDD(model,'interconnection')` → SModel analizi, dist build üstünden tsx). **DOM/pixel render YOK.**

---

## ⚠️ Domain Sınırı — Önce Bunu Oku (§5.5)

Bu görev özünde **görsel karşılaştırma**. İki temel girdi benim domain'imin **dışında**:

1. **MagicGrid referans görselleri** (`CatiaMagic_Interfaces.png`, `package1.jpg`, `flows.sysml` sağ paneli) — **repo'da yok, benim bağlamımda yok.** `find` ile arandı → 0 sonuç. → **🔍 Platform Owner görselleri pasla.**
2. **Legacy'nin gerçek pixel render'ı** (çizgi stilleri, port karesi yerleşimi, layout) — **browser DOM render gerektirir → Tarayıcı Claude domain'i.** Ben sadece SModel + frontend stil **sözleşmesini** (kod) çıkarabilirim, çizilen pixel'i değil.

**Bu yüzden:** Aşağıdaki matriste **"Legacy" sütununu SModel-sözleşme seviyesinde** ampirik doldurdum (cssClass + label text + frontend stil tablosu, hepsi path:line). **"MagicGrid" sütunu görsel olmadan dolduralamaz** (🔍). **"Fark var mı?" çoğu satırda iki girdi de gelmeden kapanamaz.** Varsayım yazmadım (anti-pattern #13).

**Yine de net bir ampirik bulgu çıktı** (aşağıda SORU-1): **legacy `~` conjugated port prefix'ini ZATEN render ediyor.**

---

## §1 — Karşılaştırma Matrisi (ham veri)

**Legacy kaynakları:** headless SModel çıktısı (probe modeli: part/port/conjugated-port/connect/flow/bind) + `bdd-transformer.ts` (transformer) + `web-client/.../DiagramViewer.tsx` (frontend render sözleşmesi).
**Frontend stil tablosu:** `DiagramViewer.tsx:319-339` `EDGE_STYLES` (cssClass → çizgi/ok/renk).

| # | Element / davranış | Legacy (SModel + frontend sözleşmesi) — path:line | MagicGrid | Fark? |
|---|---|---|---|---|
| 1 | Conjugated port etiketi | **`~` ZATEN var.** `port fuelIn : ~FuelPort` → headless SModel label = `«port» \| fuelIn : ~FuelPort`. Parser `~`'i `qualifiedName`'e koyuyor (`sysml-text-parser.ts:282-283`, test `:23` `qn='~FuelPort'`); renderer `name : qualifiedName` basıyor (`bdd-transformer.ts:162-165`). | `~Type` prefix (brief) | **🔍 — legacy zaten yapıyor; "onaylı fix" başka şeyi mi kastediyor?** (SORU-1) |
| 2 | Edge: connection (`connect a to b`) | cssClass **`association`** (`connection`/`interface` diye edge kind YOK). Headless: `connect a.pa to b.pb` → `association`, label `a.pa → b.pb`. Frontend: `#777` düz çizgi + `arrow-assoc` (`DiagramViewer.tsx:326`). | 🔍 görsel yok | 🔍 |
| 3 | Edge: interface | **Distinct interface-edge YOK.** `IV_EDGE_KINDS`'te `interface` yok (`view-filters.ts:18-21`); headless'te `interface ... connect` ayrı edge üretmedi. Interface **def** ise node (cssClass `interfacedefinition`). | 🔍 görsel yok | 🔍 |
| 4 | Edge: flow | cssClass **`flow`**, label `«flow» <name>` ya da `src → tgt` (`bdd-transformer.ts:397-404`). Frontend: `#4ec9b0` + dolu ok `arrow-flow-filled` (`:327`). | 🔍 görsel yok | 🔍 |
| 5 | Edge: bind | cssClass **`bind`**, label text = **`=`** (parser conn.name=`=`). Frontend: `#9090c0` **kesikli** çizgi (`4,3`) + iki uçta daire (`circle-bind-start/end`) (`:337`). | 🔍 görsel yok | 🔍 |
| 6 | Port konumu (part sınırında kare) | Frontend-driven: `effectiveViewMode==='nested' && vcfg.pinCssClasses.has('portusage')` → 16×16 kare, parent sınırına snap (`DiagramViewer.tsx:566-569, 846-888, 2352-2409`). SModel düz node verir; konum frontend layout. | 🔍 görsel yok | 🔍 (pixel = Tarayıcı) |
| 7 | Flow port'unda küçük ok | Frontend: port karesinde yön-oku SVG path (`DiagramViewer.tsx:2376-2381`, `data.direction`'a göre in/out/inout). | 🔍 görsel yok | 🔍 |
| 8 | Bind edge'inde `=` işareti | `=` legacy'de **edge label text** olarak var (parser). Çizgi üstünde label olarak render (frontend label). | 🔍 görsel yok | 🔍 |
| 9 | Nested part içinde alt-port gösterimi | SModel composition edge ile nesting sinyali; frontend `parentOf` map'i (`:541` composition/noncomposite → parent). Port'lar nested mode'da sınır karesi. | 🔍 görsel yok | 🔍 |
| 10 | Part başlık stili (sekme vs tam-bar) | PartUsage cssClass `partusage`, PartDefinition `partdefinition`. Köşe yarıçapı: def→0, usage→10 (`DiagramViewer.tsx:357`). Package sekmeli (`bdd-transformer.ts:168-178`). | 🔍 görsel yok | 🔍 |
| 11 | Renk paleti | `NODE_COLORS`/`EDGE_STYLES` (`DiagramViewer.tsx:186,280,319-339`) Systemodel paleti (mor/mavi/teal). Brief: palet korunacak. | MagicGrid yeşil/gri | **KORU adayı** (bilinçli) |
| 12 | Edge label konumu | Edge label child SLabel; frontend yerleşimi (overlap çözümü `resolveEdgeLabelOverlaps`). | 🔍 görsel yok | 🔍 |
| 13 | Multi-port hedef (`usbC.*`) çizgi birleşmesi | 🔍 — headless SModel düz edge listesi; birleşme/routing frontend ELK layout. Probe'da bu senaryo yok. | 🔍 görsel yok | 🔍 (Tarayıcı) |
| 14 | Interface usage gösterimi (Catia: ayrı container + end port) | Legacy: `interface def` → **node** (`interfacedefinition`), içindeki `end port`'lar PortUsage. Catia'daki "container içinde end port" yapısı vs Systemodel node — **yapısal fark olası.** | 🔍 görsel yok | 🔍 (yüksek olasılıkla fark — SORU-3) |
| 15 | Conjugated: text-only `~` yeterli mi, ek görsel işaret? | Legacy: text `~` (row 1) + ConjugatedPortDefinition **node**'una ayrı renk (`DiagramViewer.tsx:186,280`) + `conjugation` edge stili (kesikli, `:339`). Port **usage** `: ~Type` için ek görsel işaret YOK (sadece text). | 🔍 görsel yok | 🔍 (SORU-1 ile bağlı) |

**Architect 15-satır listesine düzeltmeler (§5.7):**
- Satır 2-3: "connection" ve "interface" **edge olarak yok** — `connect` → `association`. Liste bunu varsayıyordu; düzelttim.
- Satır 8: bind `=` bir çizgi-dekorasyonu değil, **label text**; çizgi ayrıca kesikli+daireli.
- Yeni gözlem yok ama satır 1'in "EVET zaten onaylı" varsayımı ampirik olarak **sarsıldı** (legacy zaten `~` basıyor).

---

## §2 — Platform Owner Kararı Bekleyen Sorular

```
SORU-1: Conjugated port `~` prefix
Legacy: `port p : ~PortDef` ZATEN `p : ~PortDef` olarak render ediliyor (headless ile doğrulandı, HEAD 49653c7).
MagicGrid: `~Type` prefix.
Kalibrasyon adayı: 🔍 net değil
Sebep önerisi: "Onaylı fix" ya (a) zaten karşılanmış (no-op), ya (b) farklı bir formu kastediyor:
  `port def X conjugates Y` (ConjugatedPortDefinition) formunda `~` görünmüyor olabilir, ya da
  Platform Owner eski bir sürüm gördü. → Platform Owner hangi modelde `~` eksik gördü, doğrulamalı.
```
```
SORU-2: `connect` edge'inin görsel kimliği
Legacy: cssClass `association`, gri (#777) düz çizgi + assoc ok; ayrı "connection" stili yok.
MagicGrid: 🔍 görsel yok.
Kalibrasyon adayı: 🔍 net değil
Sebep önerisi: MagicGrid connection'ı düz çizgi (oksuz) gösteriyorsa, association-ok'u kaldırmak gerekebilir. Görsel gerek.
```
```
SORU-3: Interface usage'ın yapısal gösterimi
Legacy: interface def = node; end port'lar ayrı PortUsage node. Catia Magic: interface ayrı container + içinde end port.
MagicGrid: 🔍 (CatiaMagic_Interfaces.png gerekiyor).
Kalibrasyon adayı: 🔍 net değil (muhtemel DÜZELT, ama yapısal — büyük scope)
Sebep önerisi: Eğer fark yapısalsa (container vs flat node), bu kalibrasyondan çok mimari karar; brief v1.0'da ayrı tartışılmalı.
```
```
SORU-4: Renk paleti
Legacy: Systemodel mor/teal paleti (EDGE_STYLES, NODE_COLORS).
MagicGrid: yeşil/gri Catia paleti.
Kalibrasyon adayı: KORU
Sebep önerisi: Brief §2 "Systemodel paletini koruyacağız" diyor — bilinçli karar, fix değil.
```

---

## §3 — Honest Gaps (🔍)

1. **🔍 MagicGrid görselleri yok (BLOKLAYICI).** Matrisin "MagicGrid" sütunu ve "fark" verdict'i bunlar gelmeden kapanamaz. `CatiaMagic_Interfaces.png`, `package1.jpg`, `flows.sysml` sağ paneli — **Platform Owner paslamalı.**
2. **🔍 Legacy pixel render = Tarayıcı domain.** Port karesi snap'i, ok yönleri, ELK layout, multi-port birleşmesi (satır 6,7,9,12,13) kod sözleşmesinden okunabiliyor ama **çizilen sonuç** browser gerektiriyor. Side-by-side için **Tarayıcı Claude** bir IV modelini render edip screenshot almalı.
3. **🔍 SORU-1 kök-neden.** Legacy `~` basıyorsa, onaylı kalibrasyonun gerçek kapsamı belirsiz — Platform Owner hangi modelde/formda `~` eksik gördüğünü göstermeli (muhtemelen `conjugates` def formu ya da bir regresyon).
4. **🔍 Interface yapısal farkı (SORU-3)** kalibrasyondan çok mimari olabilir — scope kararı Architect/Platform Owner.

---

## §4 — Kod Etkisi Ön-Analiz (kaba; çağrı sitesi haritası brief v1.0'da zorunlu)

Sapma türüne göre **hangi katman** dokunulur:

| Sapma türü | Katman / dosya | Not |
|---|---|---|
| Label text (`~`, `: Type`, `=`) | **transformer** — legacy `bdd-transformer.ts:162-165` (nodeToSNode), yeni porto'da `rendering/<iv>/renderer.ts` | Text düzeltmesi server-side; yeni renderer kontratı korumalı |
| Edge çizgi stili / ok / renk | **frontend** — `DiagramViewer.tsx:319-339` `EDGE_STYLES` | cssClass'a keyli; porto cssClass'ı (`association`/`flow`/`bind`) korursa frontend değişmez |
| Port karesi / snap / yön oku | **frontend** — `DiagramViewer.tsx:566-569, 846-888, 2352-2409` + `view-config.ts` (frontend kopyası) | `viewType='interconnection'` + cssClass `portusage` sözleşmesine bağlı |
| Node şekli / renk | **frontend** — `NODE_COLORS` (`:186,280`), `nodeRadius` (`:357`) | cssClass'a keyli |
| Interface container (SORU-3) | **transformer + frontend** (yapısal) | Büyük scope; kalibrasyon değil mimari olabilir |
| Conjugated `~` (eğer fix gerekirse) | **transformer/parser** — `sysml-text-parser.ts:282-283` zaten `~` yakalıyor | Muhtemelen no-op (row 1) |

**Porto açısından kritik:** Görsel sapmaların **çoğu frontend'de** (`EDGE_STYLES`, port-kare mantığı), transformer/renderer'da değil. Yeni IV renderer **cssClass sözleşmesini** (`portusage`/`partusage`/`association`/`flow`/`bind` + composition edge + `viewType` alanı) korudukça frontend görseli **otomatik aynı kalır.** Kalibrasyon fix'leri ise çoğunlukla **frontend EDGE_STYLES/CSS** dokunuşu — porto'dan ayrışabilir.

---

**Mikro-discovery tamam — ama dürüst sınırla:** Bu görsel karşılaştırma görevinin yarısı (MagicGrid görselleri + pixel render) benim domain'imin dışında; o yarıyı varsayımla doldurmadım, 🔍 işaretledim ve doğru kanala (Platform Owner görselleri + Tarayıcı render) yönlendirdim. Domain'imden çıkan somut katkı: (1) **legacy `~`'i zaten basıyor** (SORU-1, onaylı fix'i sorgulatır), (2) tam SModel+frontend render sözleşmesi (15 satır Legacy sütunu), (3) sapma→katman kod-etki haritası (§4) — görsel sapmaların çoğu frontend `EDGE_STYLES`'ta, porto'dan ayrışabilir.

— AG (Claude Code), Slice 6 Visual Calibration Micro-Discovery
