# Slice 6 Discovery Brief — Legacy General View Porto

**Slice:** Phase 2 Slice 6 — Legacy general view'ın yeni mimariye porto edilmesi
**Brief sürümü:** Discovery v1.0 (brief v1.0 DEĞİL — discovery turu)
**Tarih:** 2026-05-27
**Author:** Architect Claude (yeni Architect, Faz 2 birinci tur sonrası devralma)
**Devralan:** AG (Claude Code / Antigravity)
**Önceki bağlam:** Brief v1.6 (canonical ops, 1093 satır), Slice 3+4+5 kapalı, prod `49653c7`, suite 1154
**Çağrı zinciri pattern:** Brief v1.6 §8.3 4-adım — bu doc = Adım 1 (Discovery). AG çıktısından sonra ben brief v1.0 yazarım.

---

## 1. Slice Hedefi (Architect varsayımı, AG doğrulayacak)

> ⚠️ **Bu hedef varsayımdır.** Discovery turu sonrası rafine edilecek.

**Yüksek seviyede:** Legacy `bdd-transformer.ts`'in general view branch'ini yeni state-machine-style mimariye porto etmek. Slice 2d ailesinin (2d.1+2d.3+2d.2) state machine view için yaptığı işi, general view için tekrarlamak.

**Strangler-fig hedefi:** Counter'da general view `old-default` → `new` migrasyonu. Sonunda `bdd-transformer.ts`'in general view branch'i kaldırılabilir (Faz 2 ikinci tur sonu, çoklu view porto edildikten sonra).

**Scope dışı (bu slice):**
- Diğer legacy view'lar (sequence, IV, AFV, browser, GRD, GEO) — sonraki slice'lar
- `bdd-transformer.ts` tamamen kaldırma — Faz 2 ikinci tur sonu işi
- View-filter mantığı (general için filter gerekli mi, sub-soru — discovery cevaplayacak)

---

## 2. Discovery'de Yanıt Bekleyen Sorular

Aşağıdaki sorulara **ampirik veri** ile cevap ver. Her iddia için **path:line referansı** ya da **komut çıktısı** ekle (§8.2.1 çağrı sitesi haritası disipline'i).

> Brief v1.6 §5.7 referansı: Architect-tarafı #21 alt-türleri çok yaygın. Architect'in bu briefte koyduğu **her hipotez** (örn. "Slice 2d ailesini tekrarlayacağız" gibi) ⚠️ assumed; senin canlı kod kanıtınla `✓ verified` veya `✗ refuted` etiketle.

### Q1 — Legacy general view'ın mevcut yapısı

```bash
# bdd-transformer.ts general view branch'i nerede?
grep -n "general" packages/diagram-service/src/transformer/bdd-transformer.ts
grep -n "GeneralView\|generalView\|GENERAL" packages/diagram-service/src/

# view-type-mapper.ts general view'ı nereye yönlendiriyor?
cat packages/diagram-service/src/rendering/view-type-mapper.ts

# view-registry.ts general renderer kayıtlı mı?
cat packages/diagram-service/src/rendering/view-registry.ts
```

**Cevaplaman gerekenler:**
- `bdd-transformer.ts`'te general view için kaç satır kod? Hangi `case` ya da `if` branch'i?
- View-type-mapper'da general view → hangi internal type'a mapping yapılıyor? (varsa)
- View-registry'de general renderer kayıtlı mı? Kayıtlı değilse "old-default" akışına düşüyor demek.

### Q2 — Test bağımlılığı (call site map)

```bash
# General view'ı test eden dosyalar:
grep -rn "general" packages/diagram-service/src/ --include="*.test.ts" | head -50
grep -rn "GeneralView\|generalView" packages/diagram-service/tests/

# Fixture'lar:
ls packages/diagram-service/tests/fixtures/
find packages/diagram-service/tests/fixtures -name "*general*"
```

**Cevaplaman gerekenler:**
- Kaç test general view'a bağımlı? (sayı + path listesi)
- Hangi fixture'lar general view için? Var mı, yoksa ürün modellerinde mi test ediliyor?
- Bu testlerden kaçı snapshot-based, kaçı assertion-based?

**Brief v1.6 §10.4 hatırlatma:** Snapshot mimarisi — paylaşılan fixture varsa split kararı gerekebilir.

### Q3 — Counter baseline (canlı, AG kanalı)

```bash
ssh root@65.109.134.254 'curl -s http://localhost:3002/internal/renderer-stats' | jq .
```

**Cevaplaman gerekenler:**
- Şu anki general view counter dağılımı: `byViewType.general` (veya gerçek view-type adı ne ise) altında `old-default`, `new`, `old-fallback-from-new` sayıları
- Önceki Architect'in "old-default 43" iddiası canlı doğru mu? (⚠️ assumed → ✓ verified veya ✗ refuted)
- Toplam render trafiği içinde general view'ın yüzdesi ne?

### Q4 — Yeni mimari hazırlığı

```bash
# state-machine path örnek olarak nasıl bağlanmış?
cat packages/diagram-service/src/rendering/state-machine/index.ts
# Aynı pattern general view için nasıl başlatılır?

# pipeline.ts wedge integration:
sed -n '90,130p' packages/diagram-service/src/rendering/pipeline.ts
```

**Cevaplaman gerekenler:**
- Yeni `general/` klasörü oluşturulacak mı, yoksa mevcut bir yapı genişletilecek mi?
- `transformer.ts + renderer.ts + types.ts + index.ts` 4-dosya pattern'i general için aynen geçerli mi? (state-machine emsali)
- Pipeline.ts'te wedge mantığı her view için aynı mı, yoksa view-specific dallanma var mı?

### Q5 — General view'ın görsel/semantik karakteri (subjektif, Platform Owner ilgilenecek)

```bash
# General view ne renderlıyor? Bir örnek fixture varsa içeriği:
find packages/diagram-service -path "*general*" -name "*.json" 2>/dev/null
# Veya legacy transformer çıktısı için minimal kavramsal not:
grep -A 20 "general" packages/diagram-service/src/transformer/bdd-transformer.ts | head -60
```

**Cevaplaman gerekenler (kısa, deskriptif):**
- General view tipik olarak ne render ediyor? (Definition + use hierarchy? Compartments? Connections? Nesting?)
- Multi-root mu, single-root mu? (Container labels ilgili mi?)
- State machine'den farkı en belirgin nerede?

> Bu kısım brief v1.0'da **Pre-impl Visual Preview** kararını (§8.4) tetikleyebilir. Görsel davranış riski varsa Platform Owner side-by-side incelemesi gerekli olacak.

### Q6 — Bağımlılıklar / paylaşılan kod / sürprizler

```bash
# bdd-transformer.ts general branch'i diğer view'larla kod paylaşıyor mu?
# Yardımcı fonksiyonlar, ortak işlemler:
grep -n "function\|const\|export" packages/diagram-service/src/transformer/bdd-transformer.ts | head -40

# General view'ın view-filters.ts ile etkileşimi var mı?
grep -n "general" packages/diagram-service/src/transformer/view-filters.ts
```

**Cevaplaman gerekenler:**
- General view branch'i kaldırılırsa hangi yardımcı fonksiyon/helper "yetim" kalır? (Slice 2d.2'de 59 test bağımlı sürprizi vardı — benzer mi?)
- General view view-filter ile bağlı mı? (Slice 5'te D-FILTER-01 geri çekildi — entry-action filter, sadece STV içindi. General için filter konusu ayrı mı?)
- `bdd-transformer.ts`'te diğer view'larla paylaşılan top-level mantık var mı? (Multi-view dispatcher gibi)

### Q7 — Honest gap (🔍 işareti gerektiren her şey)

Statik kod okuma ile cevaplayamadığın **her şey** için 🔍 işareti koy ve hangi domain'in (Tarayıcı runtime, Platform Owner subjektif karar, başka discovery turu) çözeceğini belirt.

Brief v1.6 §10.5 Pattern A: hipotez kurma, gap'i açıkla.

---

## 3. Discovery Çıktısı Formatı

Lütfen çıktıyı şu yapıda ver (Slice 5 discovery emsali, `phase2_slice5_discovery.md`):

```
# Phase 2 Slice 6 Discovery Report

## §1 — Soruların Cevapları
### Q1: ... (path:line referanslarıyla)
### Q2: ... 
### Q3: ... (canlı counter çıktısı, ham JSON)
### Q4: ...
### Q5: ...
### Q6: ...
### Q7: Honest gaps (🔍 listesi)

## §2 — Devralınan İddialar Tablosu
| Architect'in iddiası | Kaynak | Doğrulama sonucu | Kanıt |
|---|---|---|---|
| "Counter old-default 43" | önceki Architect handover | ✓/✗/🔍 | (canlı sayı) |
| "Slice 2d ailesi pattern'i tekrarlanabilir" | bu brief §1 | ✓/✗/🔍 | (analiz) |
| (varsa diğerleri) | | | |

## §3 — Slice 6 Brief v1.0 İçin Öneriler
AG'nin önerileri: WI ayrımı, checkpoint sayısı, riskler, Pre-impl Visual Preview gerekli mi, multi-katman discovery (§8.5) gerekli mi.

## §4 — Açık Sorular Platform Owner'a
Subjektif SysML/görsel karar gerektiren konular varsa.
```

---

## 4. Disipline Hatırlatmaları (Brief v1.6'dan kritik olanlar)

- **§5.7 #21 alt-türleri:** Architect'in bu briefteki her hipotezi (⚠️ assumed) — canlı kanıtla `✓ verified` veya `✗ refuted` etiketle. Sessizce kabul etme.
- **§8.2.1 çağrı sitesi haritası zorunlu:** "X dokunulacak" iddiası için `grep -rn` şart. Slice 2d.1/2d.3/2d.2'de 4 kez "kaldırılacak" yanlış çıktı.
- **§5.5 domain ayrımı:** Browser DOM probe gerekli olursa "Tarayıcı'ya devret" diye işaretle. Sen yapma.
- **§4.1 counter port:** `:3002` (`:3003` typo'yu yakaladın, brief v1.6'da kayıtlı).
- **§5.6 A6 self-caught raporlama:** Discovery sırasında bir tsc/syntax/typo yakalarsan açıkça raporla, gizleme.
- **§10.3 #13 erken brief:** Bu doc brief v1.0 DEĞİL — discovery. Brief v1.0 senin çıktından sonra benim işim.

---

## 5. Tahmini Süre + Kapsam

- **Discovery hedef süresi:** ~30-60 dk AG çalışması (Slice 5 discovery emsali)
- **Çıktı format:** Tek markdown dosyası, `claude_md_files/phase2_slice6_discovery.md`, commit uncommitted iken hazırla, ben okuyup brief v1.0 yazınca tek commit'te inecek (Slice 5 emsali: 45df18f)
- **Repro-script gerekli mi:** Discovery'de değil — brief v1.0'dan sonra impl sırasında, davranış değişikliği riskine göre karar verilir (§5.6 A7)

---

## 6. Geri Dönüş Beklentisi

Discovery raporunu yazınca chat'e şunu paslamanı bekliyorum:
1. Discovery raporu özeti (§1-§4 başlıkları altında)
2. Architect'in açık varsayımlarından hangileri ✓/✗ çıktı
3. Brief v1.0'a girmesi gereken kritik kararlar (ör. snapshot mimarisi, Pre-impl Visual Preview gerekli mi)
4. Senin önerdiğin WI ayrımı (ör. W1 = transformer porto, W2 = view-type-mapper, vs.)

Sonra ben brief v1.0 yazımına geçerim. Eğer çelişen iddialar veya beklenmedik karmaşıklık çıkarsa (Slice 5 emsali), multi-katman kanıt zinciri (§8.5) devreye alırız — Tarayıcı probe + repro-script + ikinci AG turu.

---

**İyi keşifler.** Disipline'in olgun, sana güveniyorum. Sürpriz çıkarsa anında raporla.

— Architect Claude (yeni tur, Slice 6 başlangıç)
