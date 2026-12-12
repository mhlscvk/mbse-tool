# Diagram Renderer Refactor — Strategy Document v2

## Niye Bu Belge Var

Systemodel'in diyagram render sistemi yeniden tasarlanıyor. Bu refactor küçük bir bug fix değil — platformun core value proposition'ı olan "doğru SysML v2 görselleştirmesi" yeteneğini sağlam zemine oturtmak için. Birkaç sprint, birden fazla brief, birden fazla PR sürecek.

Her brief'e başlarken bu belgeyi referans olarak oku.

## Operating Model — Üç Rol

Bu refactor'ın orkestrasyonunda üç rol var:

**Platform Owner (Muhlis):**
- Stratejik kararlar (kapsam, sıralama, kabul)
- Manuel görsel review (Faz 1+ kritik)
- PR merge yetkisi
- Antigravity Claude'a brief'leri yapıştırır
- Architect & analyst Claude'a (bu sohbet) feedback / yeni input getirir

**Architect & Analyst (bu Claude, sohbet kanalı):**
- Brief yazımı, audit raporları, strateji
- Antigravity'nin sorularına stratejik cevaplar
- Conformance audit (her view fazından önce)
- Kod yazmaz

**Implementation (Antigravity Claude):**
- Brief'i alıp kod yazar
- Önkoşul cevaplarını verir, sorular sorar
- PR açar, test'leri çalıştırır
- Implementation kararlarını ADR'lere yazar

**Loop:**
```
Sen → Bana    : "Şu sorun" / "Şunu yapmalıyız"
Ben → Sana    : Brief + audit (.md dosyaları)
Sen → AG      : Brief yapıştırma
AG → Sen      : Sorular, kod, PR
Sen → Bana    : Review, "şunu sordu", "PR geldi"
Ben → Sana    : Cevap, yorum, sıradaki adım
```

Asenkronluk: Antigravity uzun task'larda tek başına çalışır. Bu Claude sen burada olmadan çalışmaz, sen geldiğinde devam ederiz.

## Mevcut Mimarinin Sorunu

Mevcut pipeline tek bir generic transformer kullanıyor:

```
SysML text → Parser → AST → BDD Transformer → ELK Layout → SVG
                              ↑
                     Her view tipini bu yapmaya
                     çalışıyor — state machine,
                     IBD, BDD, hepsi
```

Sonuçlar (gerçek örneklerden, SensorSystems modeli conformance audit'i):
- State machine view'unda transition label'larında trigger event ismi yerine paket adı çıkıyor
- `accept X via port` clause'unda `via port` clause'u kayboluyor
- `Error` gibi gövdesiz state'ler render dışı kalabiliyor
- Pseudo-state'ler (`start`, `done`) render edilmiyor
- Nested action'lar yanlış nesting seviyesinde gösteriliyor

**Kök sebep:** Tek bir transformer her view tipinin tüm edge case'lerini ele alamıyor. View'a özel kurallar generic transformer'a sığdırılmaya çalışıldığında her view eksik kalıyor.

## Yeni Mimari — İki Prensip

### Prensip 1: View-First Architecture
Her SysML v2 view tipi kendi pipeline'ına sahip olacak:

- `state-machine` — state, transition, pseudo-state, entry/do/exit action
- `block-definition` — part def, attribute def, generalization
- `internal-block` — usage, port, connection, item flow
- `requirement` — requirement def, satisfy, derive, refine
- `action` — action, control flow, object flow
- `use-case` — use case def, actor, include, extend

Her view kendi **transformer + renderer** çiftine sahip. Ortak altyapı (parser, AST, IR, layout engine) paylaşılır.

### Prensip 2: Intermediate Representation (IR) — Discriminated Union

AST ve render arasına bir ara katman koyuyoruz:

```
SysML text → Parser → AST → [View-Specific Transformer] → IR → Renderer → SVG
                                                           ↑
                                              Her view kendi IR tipi
                                              (discriminated union)
```

**IR'ın gerçek faydaları (revize):**
1. **Test edilebilirlik** — AST→IR ve IR→SVG ayrı ayrı test edilebilir. Renderer'lar IR fixture'larıyla regression test edilir.
2. **Type safety** — Discriminated union ile her view kendi node/edge tipleri. Bug-SM-01 (paket adı görünmesi) tip seviyesinde önleniyor: `TransitionLabel` yapılandırılmış object, generic string değil.
3. **View paylaşımı** — Ortak tipler (semantic ref, position, metadata) view'lar arası kod paylaşımı sağlar.
4. **Layout/render decoupling** — ELK config view'a göre değişir, IR aynı kalır. Renderer SVG dışına farklı çıktı tipleri (PDF, Canvas) verebilir.

ELK'yi değiştirmek bu refactor'ın hedefi **değil**. Bu sadece olası bir gelecek esnekliği.

## Referans Kaynaklar

**Birincil:** OMG SysML v2 1.0 Specification (Eylül 2025 final)
- Semantic ve graphical notation kuralları
- GBNF grammar dosyası

**İkincil:** SysML v2 Pilot Implementation (Eclipse plugin, 2026-02 release)
- https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation
- Reference rendering davranışı (PlantUML üzerinden)

**Yardımcı:** Eclipse SysON (web-based)
- https://mbse-syson.org
- Pratik referans için (kurulum yok, browser'da)

**Şüpheli durumlarda:** Pilot implementation > spec > intuition

## Geçiş Stratejisi — Strangler Fig

Eski pipeline'ı bir defada söküp atmıyoruz:

1. Yeni view-specific renderer'lar **bir bir** eklenir
2. Hiyerarşik feature flag (global env var + per-user override)
3. Yeni renderer hazır olunca:
   - Dogfooding (Platform Owner per-user override ile aktive eder)
   - Beta flag (opt-in)
   - Stable (global default true)
   - Eski transformer için bu view artık çağrılmaz
4. Her view fazında o view'a ait eski test'ler `tests/legacy/` altına taşınır (Faz 7'de silinir)
5. Tüm view'lar yeni mimaride bittiğinde Faz 7'de eski transformer kodu + legacy test'ler silinir

**Önemli:** Hiçbir aşamada platform "bozuk" hâlde kalmamalı. Eski renderer çalışmaya devam ederken yeni renderer üzerinde çalışılır.

## Verification Stratejisi — Üç Katmanlı

**Katman 1 — IR Snapshot (CI, otomatik):**
AST → IR transformer çıktısı kayıtlı `expected-ir.json` ile match olmalı.

**Katman 2 — SVG Snapshot (CI, otomatik):**
IR → SVG renderer çıktısı kayıtlı `expected.svg` ile match olmalı. Floating point normalize edilmiş.

**Katman 3 — Manual Reference Conformance (CI değil):**
Her fixture'ın `reference/` klasöründe `pilot-screenshot.png` + `notes.md` var. Code reviewer fixture commit ederken bunlara karşı manuel inceleme yapar. Conformance audit raporu (bkz. `state_machine_conformance_audit.md`) checklist olarak kullanılır.

**Pilot implementation'la otomatik IR diff alınmaz** — pilot IR vermiyor, sadece PNG/SVG. Manuel layer'da pilot kullanılır, otomatik layer'da kendi snapshot'larımız ground truth.

## Roadmap (Audit-Driven)

| Faz | Kapsam | Süre |
|---|---|---|
| 0 | Foundation: IR (discriminated union), lazy registry, hierarchical flag, verification infra | 1 hafta |
| 1 | State Machine view renderer | 2.5 hafta (test migration +0.5) |
| CHECKPOINT | BDD audit — Platform Owner bir BDD modeli + render paylaşır, ben audit yaparım | (1-2 gün) |
| 2 | View renderer (audit sonucuna göre BDD veya IBD) | 3.5 hafta |
| 3-6 | Kalan view'lar (audit-driven sırada) | 2-3 hafta her biri |
| 7 | Cleanup: eski transformer + legacy testler silinir | 1 hafta |

Toplam: ~17 hafta (4 ay), audit checkpoint'leri dahil. Tam zamanlı değil — Antigravity Claude ile asenkron çalışma.

**Sıralama dondurulmuyor** — her view fazı öncesi audit ile karar verilir. Acil olan (en bozuk olan) sıraya alınır.

## Başarı Kriterleri

Bu refactor "başarılı" sayılır eğer, refactor sonunda:

1. Conformance audit raporlarındaki tüm P0 bug'lar çözülmüş
2. Platform Owner artık ekran görüntüsü üzerinde manual düzeltme yapma ihtiyacı duymuyor
3. Her view tipi için en az 10 fixture testten geçiyor
4. Yeni bir view tipi eklemek için "burayı kopyala buraya yapıştır" pattern'ı net
5. Bundle size makul (initial bundle <10KB artmış, view'lar lazy)
6. Eski transformer kodu Faz 7'de tamamen silinmiş

## Sprint Brief Yapısı

Her sprint için:
- `briefs/phase-X-brief.md` (kapsam, gereksinim, kabul kriteri)
- `briefs/phase-X-requirements.sysml` (dogfooding için MBSE gereksinim modeli)
- Conformance audit (her view fazı öncesi): `audits/phase-X-audit.md`
- Sprint sonunda: `as-built/phase-X-as-built.md` (gerçekten ne yapıldı)
- ADR'ler: `docs/adr/NNN-decision.md`

## Karar Geçmişi (DR — Decision Record)

| Tarih | Karar | Sebep |
|---|---|---|
| 2026-05-12 | View-First architecture | Bug pattern view-specific edge case'lerden kaynaklanıyor |
| 2026-05-12 | Strangler Fig pattern | Platform sürekli çalışır kalmalı, dogfooding kesilmemeli |
| 2026-05-12 | OMG pilot implementation referans | Spec final, açık erişimli, otoriter |
| 2026-05-12 | İlk sprint Faz 0 + Faz 1 | State machine en acil sorun (audit kanıtlı) |
| 2026-05-15 | IR discriminated union | Antigravity review: opaque bag bug'ları engellemez, type safety kritik |
| 2026-05-15 | Hierarchical feature flag (global env + per-user DB) | Antigravity review: dogfooding + rollback ikisi de gerekli |
| 2026-05-15 | Üç katmanlı verification (IR snapshot + SVG snapshot + manual reference) | Antigravity review: pilot IR vermez, otomatik diff imkansız |
| 2026-05-15 | Lazy loading view renderers | Antigravity review: strangler fig boyunca bundle bloat'ı engelle |
| 2026-05-15 | Audit-driven roadmap | Antigravity review: BDD/IBD önceliği audit'siz keyfi |
| 2026-05-15 | Test migration view-fazlarında (Faz 7 sadece silme) | Antigravity review: Faz 7 = 1 hafta tahminini tutturmak için |
| 2026-05-15 | ELK swap argümanı geri çekildi | Antigravity review: hipotetik justification yanıltıcı |
