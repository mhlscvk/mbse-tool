# Diagram Renderer Refactor — Strategy Document

## Niye Bu Belge Var

Systemodel'in diyagram render sistemi yeniden tasarlanıyor. Bu refactor küçük bir bug fix değil — platformun core value proposition'ı olan "doğru SysML v2 görselleştirmesi" yeteneğini sağlam zemine oturtmak için. Birkaç sprint, birden fazla brief, birden fazla PR sürecek.

Her brief'e başlarken bu belgeyi referans olarak oku. Sprint'ler bağımsız ama mimari kararlar burada toplandı.

## Mevcut Mimarinin Sorunu

Mevcut pipeline tek bir generic transformer kullanıyor:

```
SysML text → Parser → AST → BDD Transformer → ELK Layout → SVG
                              ↑
                     Her view tipini bu yapmaya
                     çalışıyor — state machine,
                     IBD, BDD, hepsi
```

Sonuçlar (gerçek örneklerden):
- State machine view'unda transition label'larında trigger event ismi yerine paket adı çıkıyor
- `accept X via port` clause'unda `via port` clause'u kayboluyor
- `Error` gibi gövdesiz state'ler render dışı kalabiliyor
- Pseudo-state'ler (`start`, `done`) render edilmiyor
- Nested action'lar yanlış nesting seviyesinde gösteriliyor

**Kök sebep:** Tek bir transformer her view tipinin tüm edge case'lerini ele alamıyor. View'a özel kurallar generic transformer'a sığdırılmaya çalışıldığında her view eksik kalıyor.

## Yeni Mimari — İki Prensip

### Prensip 1: View-First Architecture
Her SysML v2 view tipi kendi pipeline'ına sahip olacak:

- `state-machine-view` — state, transition, pseudo-state, entry/do/exit action
- `block-definition-view` — part def, attribute def, generalization
- `internal-block-view` — usage, port, connection, item flow
- `requirement-view` — requirement def, satisfy, derive, refine
- `action-view` — action, control flow, object flow
- `use-case-view` — use case def, actor, include, extend

Her view kendi **transformer + renderer** çiftine sahip. Ortak altyapı (parser, AST, IR, layout engine) paylaşılır.

### Prensip 2: Intermediate Representation (IR)
AST ve render arasına bir ara katman koyuyoruz:

```
SysML text → Parser → AST → [View-Specific Transformer] → IR → Renderer → SVG
                                                           ↑
                                              View-agnostic node/edge graph
                                              + view-specific semantic hints
```

**Niye IR?**
- Renderer'lar test edilebilir hale gelir (IR fixture'larıyla)
- View'lar arası kod paylaşımı kolaylaşır
- Layout engine değiştirilebilir (ELK yerine başka bir şey, gerekirse)
- Pilot implementation karşılaştırma testleri için IR seviyesinde snapshot alınabilir

## Referans Kaynaklar

**Birincil:** OMG SysML v2 1.0 Specification (Eylül 2025 final)
- Tüm semantic ve graphical notation kuralları
- GBNF grammar dosyası (`graphical notation grammar`)

**İkincil:** SysML v2 Pilot Implementation (Eclipse plugin, 2026-01 release)
- https://github.com/Systems-Modeling/SysML-v2-Pilot-Implementation
- Reference rendering davranışı için
- View filter mantığı için (visualization commands)

**Yardımcı:** SysML v2 Release Repo
- https://github.com/Systems-Modeling/SysML-v2-Release
- Example models — bunlar regression test fixture'ı olur

**Şüpheli durumlarda:** Pilot implementation > spec > intuition

## Geçiş Stratejisi — Strangler Fig

Eski pipeline'ı bir defada söküp atmıyoruz. Bunun yerine:

1. Yeni view-specific renderer'lar **bir bir** eklenir
2. Her view için `useNewRenderer` feature flag'i (per-user veya global)
3. Yeni renderer hazır olunca:
   - Internal test → senin manuel testin (dogfooding)
   - Beta flag → opt-in
   - Stable → varsayılan
   - Eski transformer için bu view artık çağrılmaz
4. Tüm view'lar yeni mimaride bittiğinde eski transformer kodu silinir

**Önemli:** Hiçbir aşamada platform "bozuk" hâlde kalmamalı. Eski renderer çalışmaya devam ederken yeni renderer üzerinde çalışılır.

## Roadmap (İndikatif)

| Faz | Kapsam | Tahmini Süre |
|---|---|---|
| 0 | Foundation: IR tasarımı, view registry, feature flag | 1 hafta |
| 1 | State Machine view renderer | 2 hafta |
| 2 | BDD renderer | 3 hafta |
| 3 | IBD renderer | 2 hafta |
| 4 | Requirement renderer | 2 hafta |
| 5 | Action/Activity renderer | 2 hafta |
| 6 | Use Case renderer | 1 hafta |
| 7 | Cleanup — eski transformer'ın silinmesi | 1 hafta |

Toplam: ~14 hafta (3-4 ay). Tam zamanlı değil — Antigravity Claude ile asenkron çalışma. Her faz bağımsız değer üretir.

## Başarı Kriterleri

Bu refactor "başarılı" sayılır eğer, refactor sonunda:

1. Aynı SysML v2 modeli pilot implementation ile Systemodel'de **semantically equivalent** rendere üretir (pixel-perfect değil, ama element/edge/label uyumlu)
2. Sen artık ekran görüntüsü üzerinde manual düzeltme yapma ihtiyacı duymuyorsun
3. Her view tipi için en az 10 fixture örnek testten geçiyor
4. Yeni bir view tipi eklemek için "burayı kopyala buraya yapıştır" patternı belli
5. Build/bundle size **artmamış** (yeni kod eski kod kadar) veya kabul edilebilir oranda artmış

## Sprint Brief Yapısı

Her sprint için:
- Brief.md (kapsam, gereksinim, kabul kriteri)
- Requirements.sysml (dogfooding için MBSE gereksinim modeli)
- (Bittiğinde) AsBuilt.md (gerçekten ne yapıldı, nasıl test edildi)

## Karar Geçmişi (DR — Decision Record)

| Tarih | Karar | Sebep |
|---|---|---|
| 2026-05-12 | View-First architecture seçildi (Yaklaşım A yerine) | Bug pattern view-specific edge case'lerden kaynaklanıyor |
| 2026-05-12 | Strangler Fig pattern | Platform sürekli çalışır kalmalı, dogfooding kesilmemeli |
| 2026-05-12 | OMG pilot implementation referans render | Spec final, açık erişimli, otoriter |
| 2026-05-12 | İlk sprint Faz 0 + Faz 1 | State machine en acil sorun |
