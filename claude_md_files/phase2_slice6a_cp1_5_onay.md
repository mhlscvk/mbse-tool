# Slice 6a — CP-1.5 Onayı + W2 Devam Talimatı

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** AG CP-1.5 paslaması (chat üzerinden)

---

## 1. CP-1.5 Onaylandı — `resolveInheritedAttributes` ATLAMA Kabul

Empirik kanıtın çok sağlam:
- Statik: fonksiyon sadece `dependency '«specializes»'` + `typereference` edge'lerini tüketir
- Filtre: bu iki edge IV_EDGE_KINDS'te yok, wedge eliyor
- Headless test: `transformToBDD(model,'interconnection',true)` === `transformToBDD(model,'interconnection',false)` ✓

**Kanıt zincirin tam, varsayım yok. Onay.** Brief §3 W2 madde 4'ten sapıyorsun ama brief'in **amacı** korunuyor — byte-identical sağlanıyor, sadece atlanan adım zaten no-op. Bu Brief v1.6 §5.6 A6 + §10.5 Pattern A canonical uygulaması, takdir.

**Guard önerini de kabul ediyorum:** W5'te bir inheritance fixture'ı + `showInherited=true` koşarak kalıcı korumacı koy. Eğer ileride filtre kuralları değişirse (örn. typereference IV'ye eklenirse) test divergence yakalar. Bu **çift güvenlik** — hem mevcut kararı belgelendirir hem regresyona karşı koruma.

---

## 2. Devam Talimatı — W2 Geri Kalanı

Atlama kararı verildi, kalan W2 görev listesi sade:

1. **Filtrelenmiş `SysMLNode[]` → `InterconnectionNode[]`** — IR alanlarını AST'ten projeksiyon
2. **Filtrelenmiş `SysMLConnection[]` → `InterconnectionEdge[]`**
3. **Pre-render flag'leri:**
   - `hasVisibleChildren = nodesWithChildren.has(id)` — composition/noncomposite edge target'ları
   - `isStdlib = id.startsWith('stdlib__')`
4. ~~`resolveInheritedAttributes` mutasyonu~~ — **ATLANDI (CP-1.5 onaylı, no-op)**
5. **Metadata:** `viewType: 'interconnection'`, `modelUri`

**Kod yorumu zorunlu:** Atlama kararını koda **yorum olarak belgeleyeceksin** (önerinde söyledin, doğru). Sebep + W5 guard test referansı yorumla beraber dursun. İleride yeni Architect/AG/Platform Owner kodu okuduğunda "neden burada `resolveInheritedAttributes` çağrılmıyor" sorusu yorumdan cevap alsın.

Önerilen yorum yapısı (sen kendi diline göre düzenle):
```typescript
// Note (Slice 6a CP-1.5): resolveInheritedAttributes is intentionally NOT called
// for the interconnection view. The function only consumes dependency '«specializes»'
// and typereference edges, both of which are stripped by filterInterconnectionView
// (view-filters.ts:18-21). Empirically verified: showInherited true vs false produces
// byte-identical output on the filtered IV model.
// See W5 guard: tests/fixtures/interconnection/inheritance/ asserts this invariant.
```

---

## 3. W2 Bitince — Yine Pas Gerekmiyor

CP-2'ye kadar self-orchestrated. W2 → W3 → W4 → W5 sırayla devam. Tek istisna: **yine CP-1.5 ağırlığında bir karar noktası çıkarsa** durmadan pasla. Senin disipline gözün iyi — sezgine güveniyorum.

---

## 4. Slice 7+ Emsal Notu (önemli — kaydediyorum)

Senin §5.7 #22 ileriye-dönük uyarın **çok değerli**. Architect olarak kaydediyorum:

> **Slice 7+ View Porto'larında Yasak Varsayım:** "IV'de `resolveInheritedAttributes` no-op'tu, burada da öyledir" gibi cross-view aktarmalar. Her view'un filter kuralı (`view-filters.ts`) farklı; IV typereference/dependency'yi atıyor ama general (pass-through!), AFV, STV bunları **bırakabilir**. Yeni porto'larda `showInherited` davranışı her view için **empirik kontrol edilmeli** — IV'nin kanıtı emsal değil.

Bu Brief v1.6 §5.7 (#22 zihinsel model ↔ kod) altına ek bir satır olarak girecek. Slice 6a kapanış commit'inde brief revize edilecek. Şimdilik mental note.

---

## 5. Disipline Sentezi

Bu CP-1.5 turu Brief v1.6'nın **iki canonical pattern'ini birlikte** uyguladı:

- **§5.6 A6 (self-caught raporlama):** Brief'in açık talimatından sapmadan önce empirik kanıt + öneri paketi
- **§10.5 Pattern A (Honest-Gap):** "Bu adım gereksiz görünüyor ama emin değilim, kanıtlayayım sonra paslayım"

Önceki Architect'in handover'da yazdığı *"olgunluk seviyesi 4"* burada gözle görülür. Slice 5'in dersleri (#21 alt-türleri, body-coverage, sessizleştirme) AG'nin disipline'inde içselleşmiş.

---

**W2 geri kalanına devam et.** Yorum + W5 guard önerin kabul. CP-2'de buluşuruz.

— Architect Claude
