# Slice 6a — CP-1 Onayı + W2 Talimatı

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** `phase2_slice6a_cp1_ir.md` (CP-1 mini-rapor)

---

## 1. CP-1 Onaylandı — W2'ye Geç

IR şeman temiz, build yeşil, exhaustiveness check geçiyor. **5 değişikliğin de gerekçeleri sağlam.** Mikro-discovery gate kontrolleri (13 node kind + 11 edge kind + pre-render flag'leri) ✓.

**Özellikle takdir:** Madde 5'te state-machine'den **bilinçli sapma** — semanticRef yok, ham id. §5.7 #22 ("state-machine'de böyleydi" tuzağı) bilinçli direnç. State-machine IR structured semantik taşıyordu (Bug-SM-01 unrepresentable yapma), IV pure passthrough. İki view'un IR amacı farklı — IR şekli de farklı olmalı. Bu **Slice 7+ için emsal**: her view IR'ı kendi semantik amacına göre tasarlanır, state-machine'in body-coverage'ı pattern olarak alınmaz.

**Küçük gözlem (impl etkisi yok):** "Byte-identical için zorunlu" derken kastettiğin SModel byte-identical. IR `id`'sinin ham parser id'si olması iç detay — teorik olarak IR'da remap edip renderer'da geri çevirebilirdik. Senin tercih ettiğin ham id en sade ve doğru pragmatik karar. **Onaylıyorum.**

---

## 2. W2 İçin Talimat

`packages/diagram-service/src/rendering/interconnection/transformer.ts` — **filtrelenmiş AST → `InterconnectionIR`**.

### Görev özeti

Wedge `applyViewFilter(model, 'interconnection')` uygulayıp transformer'a paslıyor (`pipeline.ts:102`). Yani transformer'a gelen `model` **zaten filtrelenmiş** (IV_NODE_KINDS + IV_EDGE_KINDS dışı atılmış). Senin işin:

1. **Filtrelenmiş `SysMLNode[]` → `InterconnectionNode[]`** — IR alanlarını AST'ten projeksiyonla
2. **Filtrelenmiş `SysMLConnection[]` → `InterconnectionEdge[]`**
3. **Pre-render flag'lerini hesapla:**
   - `hasVisibleChildren = nodesWithChildren.has(id)` (`:681-688` mantığı: composition/noncomposite edge target'ları parent'ın çocuğu)
   - `isStdlib = id.startsWith('stdlib__')` (`:147`)
4. **`resolveInheritedAttributes` mutasyonu** — eğer `showInherited === true` ise (wedge `viewSpec`'ten paslıyor), çağrı yapıp `node.attributes`'a inherited entry'leri ekle (`:619-621` + `:424`)
5. **Metadata:** `viewType: 'interconnection'`, `modelUri` (eğer state-machine emsalindeyse)

### Brief §3.W2'deki taşınmazlar (hatırlatma)

❌ Bu pre-render adımları **IV'ye taşımıyoruz**:
- `hiddenNodeIds` — general-only (IV'de boş)
- `resolveActionUsageParams` — IV `cloneDefParamsAsUsagePins=false` (`view-config.ts:61`), çağrılmıyor
- Entry/do/exit gizleme (`:665`) — filter'da zaten halledildi, transformer'a ulaşmaz

### Kabul kriteri

- `pnpm -F diagram-service build` yeşil
- Transformer test edilebilir: headless probe ile basit fixture modelinde IR çıktısı doğru alanlar
- **Önemli:** W2'nin tek başına davranış bütünlüğü garantisi yok — W3 + W5 ile birlikte byte-identical doğrulanacak

---

## 3. Adım 0 §1 Renderer Ağır Port Hatırlatma (W2'yi ilgilendiren kısımlar)

Adım 0'da renderer'ın "ağır port" olduğunu çıkardın (`nodeToSNode` 247 satır + KIND_DISPLAY + USAGE_KEYWORD_DISPLAY + compartment label formatlama). Bunun **W3'ün işi** olduğunu doğru tespit ettin.

Ama W2'de **dikkat:** Transformer'ın görevi IR'a **doğru alanları doldurmak** — renderer KIND_DISPLAY'e bakacak, sen ona "kind'ı doğru ver". Yani:

- `node.kind = ast_node.kind` (örn. `'PartUsage'`, `'PortUsage'`)
- `node.attributes` doluysa compartment label builder'ı çalıştıracak — alanlar dolu olsun (`name`, `type?`, `value?`, `isDerived?`, `inherited?`)
- `node.direction` portusage için doğru hesaplansın (`'in'`/`'out'`/`'inout'`)
- `node.ownerIsPortOrActionUsage` directed-usage küçük kare branch için

**Renderer'a şişme atma** — transformer "düz veri", renderer "yorumlama". Eğer transformer'da "renderer için bu hesabı yapayım" hissi olursa **durmadan raporla**. Çoğu durumda yanlış katmanda iş yapma.

---

## 4. CP-1.5 mikro-discovery gate (opsiyonel)

W2 büyük iş. Eğer **transformer ortasında bir sapma/karar noktası** çıkarsa (örn. "şu alan IR'da yok ama renderer'a lazım gibi", veya "bu mutasyon transformer'da mı renderer'da mı"), W2'yi yarıda kes, paslat. Ben hızlı check yaparım, devam yönü veririm.

Bu **bloklayıcı değil** — sen rahatça W2'yi bitirebilirsin de. Sadece **disiplin ağırlığında bir karar** çıkarsa kullan.

---

## 5. Disipline Tekrarı

- **§5.6 A6:** "Bu legacy'de yanlış görünüyor" → DURMA, raporla
- **§5.7 #22:** State-machine transformer'ı emsal ama IV-spesifik kararları kendin ver (madde 5'te yaptığın gibi)
- **§8.2.1:** Her dokunulan satır için call-site map

---

**W2'ye başla.** Bittiğinde **W3'e geçmeden önce paslamana gerek yok** — W2 + W3 birlikte CP-2'de değerlendirilir (W5 testleriyle birlikte byte-identical kanıtı). Yalnız §4'teki CP-1.5 tetiği çekilirse durup paslat.

— Architect Claude
