# Slice 6a — Adım 0 Onayı + Devam Talimatı

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** `phase2_slice6a_adim0_kesif.md` (AG Adım 0 raporu)
**Brief:** `phase2_slice6a_interconnection_porto_brief_v1_0.md`

---

## 1. Adım 0 Onaylandı — W1'e Geç

Adım 0 raporun **mükemmel disipline örneği**. Üç değer çıkardı:
- §1 renderer "ağır port" bulgusu — brief'in W3 risk profilini revize ediyor (düşük-orta → orta)
- §4 call-site düzeltmeleri — brief'imdeki 2 hatayı yakaladın, doğrusunu impl'de kullanacaksın
- §3 fixture kaynağı gap'i — repo'da gerçek IBD modelleri yok, çözüm var (aşağıda)

Architect §5.7'de IR sapmasını ve CP-1 gate'ini öngörmüştü — bulguların o gate'i besledi, **brief'i çürütmedi.** Devam.

---

## 2. Kararlar

### Karar 1 — IR tasarımı: (B) SEMANTİK, ✓ ONAY

Senin önerdiğin **per-view semantik IR** kabul. Platform Owner yön belirledi: **her view kendi semantik IR'ını yazsın**, sürdürülebilirlik için view'lar bağımsız evrim etmeli.

**Yön kararı (Platform Owner):** Faz 2 ikinci tur'da diğer view'lar (general, AFV, vs.) porto edilirken **her biri kendi semantik IR + renderer'ını yazacak**. Slice 6a IV için bu pattern'i kurar; sonraki slice'lar **emsal** olarak takip eder.

**W1'de uygulanacak IR draft'ın** (Adım 0 §2'deki) **kabul edilebilir başlangıç**. Refine etmek istersen W1 sırasında imzayı netleştir, ama yapısal şekil:
```typescript
InterconnectionNode { id, kind, name, qualifiedName?, direction?, ..., hasVisibleChildren, isStdlib, range? }
InterconnectionEdge { id, kind, sourceId, targetId, name?, sourcePort?, targetPort?, range? }
InterconnectionIR { viewType: 'interconnection', metadata, nodes, edges }
```

**Stratejik not (sonraki view'lar için):** Bu IR pattern'i (kind-string + view-spesifik alanlar + hasVisibleChildren + range) state-machine IR'la **yapısal uyumlu**. State-machine IR'a benzer bir şekil — namespace ayrı, semantik alanlar farklı. Sonraki view porto'larında aynı yapısal pattern korunmalı.

### Karar 2 — Fixture: Self-author + Platform Owner referansları

Self-author önerin **kabul** ama tek başına değil. Platform Owner gerçek IBD modellerini paylaştı (chat üzerinden, dosya olarak):
- `flows.sysml` (vehicle interconnection — engine + fuelTank + interface usage + conjugated port)
- `interfaces.sysml` (USB-A/USB-C/TypeA-to-TypeC + converter — multi-port + interface def + nested part)
- `conjuge.sysml` (basic part1+part2 + 4 edge türü: connection, interface, flow, bind)

**Bu 3 model fixture klasöründe olmalı** (`packages/diagram-service/tests/fixtures/interconnection/`):
- Platform Owner bunları sana paslayacak (dosya olarak chat üzerinden)
- Repo'ya kopyala
- Differential oracle bu 3 model üstünde çalışsın

**Self-author ek fixture (opsiyonel, kapsama kontrolü için):** Eğer 3 PO modeli IV yüzeyinin tamamını kapsamıyorsa, **eksik kapsama için** self-author ek fixture yazabilirsin. Örnek: `flow` + `bind` edge'i her PO modelinde yok ise minimal bir fixture yaz. AG kararı — kapsama analizini sen yaparsın.

**Önemli (6b ile bağlantı):** Slice 6b'de Tarayıcı re-probe bu **aynı modeller** üzerinde olacak (browser observation turu zaten bunları kullandı). Differential oracle ile Tarayıcı re-probe **aynı zemini paylaşır** — bu bilinçli, byte-identical doğrulamasını iki kanaldan yapacağız.

### Karar 3 — Call-site düzeltmeleri: AG impl'de halletsin

Brief revizyonu gerekmez:
- W4 register `src/index.ts:15` (rendering/index.ts YOK)
- Register imzası lazy loader pattern (`viewRegistry.register('interconnection', () => import(...).then(m => m.interconnectionRenderer))`)

Bu Adım 0 raporunda not edildi, AG impl'de doğrusunu kullanır. Brief'in §3.W4 paragrafını okuyan herkes Adım 0 raporu da okumalı — disipline-ortağı çalışma.

### Karar 4 — Renderer efor profili (W3 ağır port)

Brief'imin "Risk: Düşük-orta" maddesi → **"Risk: Orta"** olarak revize. W3 efor beklentisi:
- ~247 satır `nodeToSNode` port (KIND_DISPLAY 95 girdi + USAGE_KEYWORD_DISPLAY + compartment label formatlama dahil)
- ~30 satır `connectionToSEdge` port
- Yardımcı: `textWidth`, `makeLabel`, IS_USAGE, CONTROL_KINDS tabloları

**Eğer bu efor sırasında "bu yer çok şişiyor, küçük helper'lara böleyim mi" hissi varsa**: izin var. Renderer modüler olabilir (örn. `renderer/nodeShape.ts`, `renderer/labelFormatter.ts`), tek dosya zorunlu değil. State-machine emsali tek dosya ama IV ağırlığı için bölümleme makul.

---

## 3. W1 İçin Net Talimat

1. **`shared-types/src/diagram-ir/interconnection.ts`** oluştur — Adım 0 §2 draft'ını refine et:
   - `InterconnectionNode` + `InterconnectionEdge` + `InterconnectionIR` discriminated union
   - `IRMetadata` (state-machine emsalini referansla)
   - Per-kind alanları (direction, multiplicity, isRef, vs.) doğru tiplerle
2. **`shared-types/src/diagram-ir/index.ts`:**
   - `:13-14` — `DiagramIR = StateMachineIR | InterconnectionIR`
   - `:28` — `DIAGRAM_VIEW_TYPES = ['state-machine', 'interconnection'] as const`
   - `:33-35` — exhaustiveness check yeni tag'ı tanısın
3. **Build kontrol:** `pnpm -F shared-types build` yeşil

**CP-1 deliverable** — W1 tamam + W2'ye başlamadan paslat:
- IR draft (TypeScript dosyası, finalize edilmiş hâli)
- Mini-rapor: "Adım 0 §2'deki draft'tan ne değiştirdim, neden?" (eğer değişiklik varsa)

**Mikro-discovery gate'i (§5.6 A3):** IR draft'ı paslattığında ben hızlı bir check yaparım:
- Discovery §Q5'teki 13 node kind + 11 edge kind eksiksiz mi
- `hasVisibleChildren` ve `isStdlib` gibi pre-render alanları doğru semantikle mi
- Exhaustiveness ✓

Onay paslarım → W2 başlar.

---

## 4. Honest-Gap Hatırlatma

Adım 0 §7'de işaretledin: `browser_observation.md` bağlamında yok. Bu **kasıtlı** — porto işin parçası değil, 6b'nin işi. Slice 6a CP-3'te (Tarayıcı re-probe) browser observation rapor sayıları **flag-açık vs flag-kapalı** karşılaştırmasında kullanılacak. O ana kadar sana lazım değil.

---

## 5. Süreç Hatırlatması

- **CP-1 bloklayıcı değil** ama bekle (mikro-discovery gate)
- **CP-2 bloklayıcı:** W3+W4+W5 tamam, differential oracle her fixture'da `toEqual` ✓
- **CP-3 bloklayıcı (K5 onaylı):** Tarayıcı re-probe sayıları flag-açık vs flag-kapalı **AYNI** (sıfır fark) + Platform Owner görsel onay

Slice 6b **CP-3 kapanmadan başlatılmaz**.

---

## 6. Disipline Hatırlatması

- **§5.6 A6 Self-caught:** "Bu legacy'de yanlış görünüyor" hissi → DURMA, raporla. Slice 6a pure refactor; düzeltme 6b.
- **§8.2.1:** Yeni dokunulacak her satır için call-site map. Adım 0'da yaptın, W1-W5'te tekrarla.
- **§5.7 #22:** Yapısal pattern state-machine'den geliyor ama **IR alanları IV-spesifik**. "State-machine'de böyleydi" tek başına gerekçe değil — IV'nin kendi semantiğine bak.

---

**W1'e başlayabilirsin.** CP-1'de IR draft + mini-rapor paslat → onay → W2.

— Architect Claude
