# Phase 2 Slice 6c — Aşama 1 Parser Fix (Impl Brief v1.0)

**Slice:** Phase 2 Slice 6c Aşama 1 — Interface def `end` handler + def-local scoped resolver
**Brief sürümü:** v1.0
**Tarih:** 2026-05-28
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Repo HEAD:** `2a6fd8a` (Slice 6b kapanış)
**Referans:** `phase2_slice6c_adim0_kesif.md` (Adım 0 — kök neden iki coupled parser bug)

---

## 1. Slice Hedefi (✓ Platform Owner onaylı)

**Parser fix.** Bug-IV-DEF-USAGE-01'in kök nedenini düzelt: interface def `end` deklarasyonları node üretsin + `interface connect` çözümlemesi def-local scope kullansın. Spurious cross-context edge'leri **parsed model'den** kaldır.

**Scope (Aşama 1):**
- ✅ Bug-A fix: `end <name> [: <~?Type>]` ve **anonim** `end [: <~?Type>]` parser handler'ı
- ✅ Bug-B fix: `interface connect` için def-local scoped resolver
- ✅ Golden fixture re-gen (po-interfaces, po-flows etkilenir)
- ❌ Aşama 2 (görsel gösterim seçenekleri i/ii) — ERTELENDİ, Platform Owner Aşama 1 sonrası karar
- ❌ Dotted-path leaf resolution (`usbC.a1` → sub-port) — Slice 6b K1 fix kompanse ediyor, ayrı slice
- ❌ Renderer/filter/transformer dokunuşu — sorun parser'da, üst katmanlar dokunulmaz

---

## 2. Architect Kararları (Adım 0 §5'e cevap)

| # | Karar | Sonuç |
|---|---|---|
| 1 | Aşama 1 scope (parser fix) | ✅ ONAY |
| 2 | Anonim end pattern | ✅ EVET destekle (`flows.sysml` kullanıyor) |
| 3 | Golden re-gen iş akışı | ✅ Re-gen + Platform Owner görsel sanity |
| 4 | Aşama 2 erteleme | ✅ ERTELE (iii doğal sonuç, i/ii sonra) |

---

## 3. Devralınan Doğrulanmış Bilgiler (Adım 0'dan, ✓ empirik)

| Bilgi | Kanıt |
|---|---|
| Spurious edge'ler PARSED model'de (renderer değil) | Headless probe po-interfaces: 14 spurious edge ham parser çıktısında |
| Bug-A: `end <name> : <Type>` sıfır node | `usage__TypeA_to_TypeC_usbA/usbC` parsed dump'ta yok |
| Bug-B: `resolveType:514` flat global, scope-blind | Kod okuma — def-local context kullanılmıyor |
| Birleşim: usbC → system-level device.usbC | `usbC.a1 → converter.a1` association source = `usage__device_usbC` |
| Fix paylaşılan parser → IV+GV+AFV+STV otomatik | Tüm view'lar aynı parsed model okur |
| K3.2 çelişkisi yok | ref flow body ≠ structural part |
| Differential oracle korunur (her iki taraf yeni parser) | new === legacy byte-identical eşitlik tutar |

---

## 4. WI Ayrımı

### W0 — Opsiyonel Adım 0' Kod Tarama (AG kararı)

Adım 0 §4 🔍#3: parser kod yapısı keşfi — def-local context nerede biliniyor? `defPositions`/`usagePositions` (`:782`, `:977`) range yapıları var ama scoped resolver kullanmıyor.

**Eğer Bug-A/Bug-B fix'ini implement ederken "def context'i nasıl alırım" net değilse**, kısa kod tarama turu at (~20-30 dk):
- `interface connect` parse edilirken hangi fonksiyon çalışıyor, def context biliniyor mu?
- `defPositions` range yapısı resolver'a nasıl bağlanır?
- Mevcut PortUsage handler (`:282-310` civarı) emsali — end node oluşturma için referans

**Bu bloklayıcı değil** — sezgin netse direkt W1'e geç. Net değilse W0 yap, paslat, ben hızlı bakarım.

### W1 — Bug-A Fix: `end` Deklarasyon Handler'ı

**Dosya:** `packages/diagram-service/src/parser/sysml-text-parser.ts`

**Görev:** Interface def gövdesi parse edilirken `end` deklarasyonlarını yakala, PortUsage node oluştur.

**Pattern (Adım 0 önerisi + anonim destek):**
```
named:    end <name> [: [~]<Type>] ;|{
anonim:   end [: [~]<Type>] ;|{
```

Regex önerisi (AG kendi parser stiline uyarlasın):
```
/^\s*end\s+(\w+)\s*(?::\s*(~)?([\w':]+))?\s*[;{]/   // named
/^\s*end\s*:\s*(~)?([\w':]+)\s*[;{]/                 // anonim (isim yok)
```

**Anonim end adlandırma:** İsim yoksa node id/name nasıl üretilir? Öneri:
- Anonim end için tipten türet veya index kullan (`usage__<DefName>_end<N>` veya `usage__<DefName>_<TypeName>`)
- `flows.sysml` `end : Outlet; end : ~Outlet;` → iki anonim end, biri normal biri conjugate
- **AG kararı** — SysML v2 semantik + mevcut anonim usage handling emsali (varsa). Sebep raporla.

**Her end için:**
- `SysMLNode`: `kind: 'PortUsage'`, `id: usage__<DefName>_<endName>`, `name: <endName>`, `qualifiedName: [~]<Type>`, parent = interface def
- Composition edge: def → endNode
- Typereference edge: endNode → typeDef (mevcut PortUsage handler emsali)
- Conjugate `~`: Slice 6b'deki port usage conjugate handling emsali — `~` prefix preserve

### W2 — Bug-B Fix: Def-Local Scoped Resolver

**Dosya:** Aynı parser dosyası, `resolveType:514` civarı

**Görev:** `interface connect <a> to <b>` çözümlemesinde def-local scope önce, sonra global.

**Yaklaşım (Adım 0 önerisi):**
- Mevcut `resolveType(name)` üstüne `resolveInScope(name, contextDefId)` wrapper
- Def context'inden gelen çağrılar (interface connect, vb.) wrapper kullanır
- Wrapper: önce `contextDefId`'nin çocuklarında ara (yeni end node'ları + part'lar), bulamazsa global `resolveType`'a düş

**Minimal değişiklik prensibi:** Mevcut `resolveType`'ı **bozmadan** wrapper ekle. Global çözümleme yapan diğer çağrı siteleri etkilenmesin (sadece def-context'li çözümlemeler scope-aware olsun).

**Kabul:** `interface connect usbC.a1 to converter.a1` → `usbC` def-local `usage__TypeA_to_TypeC_usbC`'ye çözülür, `usage__device_usbC`'ye DEĞİL.

### W3 — Golden Fixture Re-gen

**Görev:** Parser fix parsed model'i değiştirdiği için etkilenen golden'ları yeniden üret.

**Etkilenen fixture'lar (Adım 0 §3):**
- `tests/fixtures/interconnection/po-interfaces/expected-smodel.json` — 14 spurious edge kalkar, 2 end node eklenir
- `tests/fixtures/interconnection/po-flows/expected-smodel.json` — anonim end'ler node üretir
- Diğer 6 fixture (basic/multi-port/conjugated/inheritance/po-conjuge) — etkilenmez (quick sanity ile doğrula)

**İş akışı:**
1. W1+W2 fix uygulanır
2. Etkilenen golden'ları re-gen (CP-2'de kullandığın gen script, legacy ground truth — **ama legacy de yeni parser kullanıyor**, yani "yeni doğru parsed model" golden olur)
3. **Differential oracle hâlâ geçer** (new === legacy, her ikisi yeni parser) — bu otomatik
4. **Platform Owner görsel sanity:** Yeni golden'ın temsil ettiği render Platform Owner'a gösterilir, "spurious edge gitti mi, def-local end'ler doğru mu" onayı

**Kritik:** Golden re-gen **bilinçli baseline değişikliği**. Commit mesajında net belirt — bu regresyon değil, doğru-yönde düzeltme.

### W4 — Regresyon + Yeni Test

**Görev:** Parser fix mevcut testleri kırmamalı + yeni davranışı test et.

**Mevcut suite:** 1185 yeşil kalmalı. Ama:
- IV differential oracle: golden değişti ama new===legacy korunur → geçer
- View-filters/bdd-transformer testleri: interface def içeren model varsa etkilenebilir → kontrol et, gerekirse güncelle (bilinçli)

**Yeni test:**
- Parser unit test: `end <name> : <Type>` → PortUsage node + composition + typereference
- Parser unit test: anonim `end : <Type>` → node üretimi
- Parser unit test: conjugate `end : ~<Type>` → `~` preserve
- Scoped resolver test: `interface connect` içindeki ref def-local'e çözülür, global'e değil
- Differential: po-interfaces spurious edge sayısı 14 → 0 (yeni assertion)

### W5 — Deploy + Platform Owner Görsel Onay

**Görev:** Aşama 1 fix canlıya, Platform Owner spurious edge gittiğini görsel doğrular.

**Adımlar:**
1. Commit + push + Hetzner deploy (Slice 6a/6b emsali — backend parser değişikliği, `pm2 restart diagram` gerekebilir bu sefer çünkü parser diagram-service'te)
2. **Önemli:** Parser `diagram-service`'te → `pm2 restart diagram` gerekli (Slice 6b frontend'di, restart gerekmemişti; bu backend, gerekli)
3. Platform Owner interfaces.sysml IV + GV açar
4. **Beklenen:** Spurious edge yumağı gitmiş, def-local end'ler (usbC/usbA) doğru gösteriliyor, def-internal 8 edge (a1↔pin4 vb.) korunmuş

---

## 5. Checkpoint Yapısı

### CP-1 — W1+W2 sonrası headless doğrulama (mikro-discovery gate)

**Kapsam:** Parser fix uygulandı, headless probe ile parsed model doğru mu.
**Architect kontrolü:**
- po-interfaces: spurious 14 edge → 0
- Def-local end node'ları (usbC/usbA) oluştu
- Def-internal 8 edge korundu
- System-level interface connect (power_adapter.usbA → device.usbC) değişmedi

**AG headless probe paslar, ben hızlı bakarım.** Bloklayıcı değil ama golden re-gen öncesi doğrulama.

### CP-2 — W3+W4 sonrası suite (BLOKLAYICI)

**Kapsam:** Golden re-gen + test.
**Kabul:**
- Suite yeşil (golden değişti ama differential oracle korundu)
- Yeni parser testleri geçiyor
- po-interfaces spurious edge assertion 14→0 geçiyor

### CP-3 — Deploy + Platform Owner görsel (BLOKLAYICI)

**Kapsam:** W5 deploy + görsel.
**Kabul:**
- Spurious edge yumağı gitmiş (IV + GV)
- Def-local end'ler doğru
- Platform Owner "Aşama 1 temizlendi" onayı

**Aşama 2 kararı:** CP-3 sonrası Platform Owner görsel inceleyip (iii) yeterli mi yoksa (i)/(ii) gösterim ister mi karar verir.

---

## 6. Risk Profili

### Risk: Orta-yüksek (parser değişikliği)

- **Parser değişikliği geniş etki:** Parser tüm view'ların girdisi. Bug-A/Bug-B fix'i interface def içeren TÜM modelleri etkiler. Differential oracle korur ama golden re-gen + regresyon kontrolü kritik.
- **Anonim end edge case:** `flows.sysml` anonim end + conjugate. Pattern dikkatli olmalı.
- **Scoped resolver yan etkisi:** `resolveInScope` wrapper global çözümlemeyi bozmamalı. Diğer `resolveType` çağrı siteleri etkilenmemeli.

### 🔍 Honest-gap'ler (Adım 0'dan)

1. **🔍 Anonim end adlandırma** — node id/name üretimi (AG kararı, sebep raporla)
2. **🔍 Dotted-path leaf** — Aşama 1 dışı (Slice 6b kompanse). Eğer CP-3'te görsel olarak `usbC.a1` sub-port gösterimi istenirse ayrı slice
3. **🔍 Conjugate end** — `~` preserve, Slice 6b emsali
4. **🔍 Parser kod yapısı** — W0 opsiyonel kod tarama

---

## 7. Disipline (Slice 6a + 6b — 8 emsal)

- **§5.6 A6 self-caught:** Parser fix sırasında sürpriz (örn. başka bir deklarasyon türü de etkileniyor) → raporla
- **A12 hipotez çürümesi:** Bug-A/Bug-B birleşik hipotezi empirik kanıtlı, ama impl sırasında çürürse re-discovery
- **§5.7 #22.4 cross-view:** Bu sefer cross-view etki İSTENİR (bug zaten cross-view). Ama yan etki olmayan view'lar (interface def içermeyen modeller) değişmemeli — empirik kontrol
- **§8.2.1:** Parser call-site haritası — `end` ve `interface connect` çözümleme zinciri
- **Golden re-gen bilinçli baseline:** Slice 6a'da expected-ir.json atladık; burada golden re-gen ediyoruz. İkisi de "test mimarisi view/değişiklik amacına göre" emsali

---

## 8. Beklenen Süre

- W0 (opsiyonel kod tarama): ~20-30 dk
- W1 (end handler): ~1-2 saat
- W2 (scoped resolver): ~1-2 saat
- W3 (golden re-gen): ~30 dk
- W4 (test): ~1-1.5 saat
- W5 (deploy + görsel): ~30 dk

Toplam: ~5-7 saat. Parser değişikliği dikkat gerektirir, acele etme.

---

**Slice 6c Aşama 1'e başla.** W0 opsiyonel — sezgin netse direkt W1. CP-1'de headless probe paslat (spurious 14→0 doğrulama), CP-2 suite, CP-3 deploy + görsel. Aşama 2 CP-3 sonrası Platform Owner kararı.

— Architect Claude
