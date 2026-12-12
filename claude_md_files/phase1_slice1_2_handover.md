# Renderer Refactor — Faz 1 Slice 1 + Slice 2 (yarım) Oturum Devir Notu

**Son güncelleme:** 2026-05-21 (Slice 1 prep deployed + Slice 2 ilk checkpoint geçildi, ikinci checkpoint Architect onayında bloke)
**Branş:** master
**Live commit:** `13c3c79` (Slice 1 prep — parser regex + frontend hook)
**Working tree commits:** ADR-005 + model.sysml + expected-ir.json yazıldı ama henüz commit edilmedi (Slice 2 işi)
**Strateji:** `claude_md_files/renderer_refactor_strategy_v2.md`
**Aktif brief:** `claude_md_files/renderer_refactor_phase1_brief_v1_1.md` (v1 çıkar context'inden)
**Audit:** `claude_md_files/state_machine_conformance_audit.md`
**Önceki handover:** `claude_md_files/phase0_slice5_handover.md`

---

## 1. TL;DR — Nerede Kaldık

Faz 1'in **Slice 1 prep** adımı production'da çalışıyor (parser regex + frontend label i18nKey hook). Hiçbir kullanıcı tarafından görülebilir değişiklik yok. Sayaç doğal artıyor, davranış preservation kanıtlandı.

**Slice 2** (asıl state-machine renderer) başladı:
- İlk checkpoint **geçildi** (ADR-005 + expected-ir.json hand-written) — Architect 5 sorudan 4'ünü onayladı, 5. soru için Çözüm A uygulandı (model.sysml yazıldı, IR edges AST source order'a göre yeniden sıralandı).
- İkinci checkpoint (transformer + expected-ir match) **başlamadan duruldu** — exploration testi 3 yeni parser bulgusu çıkardı, Architect onayı bekleniyor.

Architect onayı gelmeden transformer kodu yazılmıyor — yanlış AST üzerine kod yazmak en pahalı hata.

## 2. Slice 1 prep — DEPLOYED

### Live durumu

- **Live commit:** `13c3c79` "Phase 1 Slice 1 (prep): parser regex + frontend label hook"
- **Deploy zamanı:** 2026-05-21 ~19:09 UTC (Slice 1 prep reload)
- **Production:** https://systemodel.com, Hetzner 65.109.134.254, PM2 api/lsp/diagram 3 servis online
- **Test toplam:** 1087 (619 diagram-service + 340 api-server + 128 web-client)
- **Bundle delta:** 0 KB gzip (Phase 0 baseline'ından değişmedi)

### Slice 1 prep'te ne yapıldı

| Değişiklik | Dosya | Açıklama |
|---|---|---|
| Parser regex | `packages/diagram-service/src/parser/sysml-text-parser.ts:2738` | `\w+` → `[\w:]+` trigger group. `accept ItemDefs::PowerOn via sensor2Platform` AST'te `name="ItemDefs::PowerOn via sensor2Platform"` taşıyor (önceden "ItemDefs via sensor2Platform"). |
| Parser regression test | `sysml-text-parser.state.test.ts` (+19 satır) | Bug-SM-01 regression test. Parser 391 → 392. |
| SLabel.data field | `packages/shared-types/src/diagram.ts` | `data?: Record<string, unknown>` eklendi. Geriye uyumlu, opsiyonel. |
| Frontend label hook | `DiagramViewer.tsx:380-385` + 2 JSX wrap | `labelText(label)` helper, closure içinde `tr`. Own + inherited compartment labels wrap edildi. Eski SModelRoot'lar (data.i18nKey yok) text field'ı fallback ile aynen kullanılıyor. |

### Production gözlem durumu

Pre-deploy: `{totalRenders:25, byViewType:{general:20, interconnection:4, state-transition:1}, unmapped:25}`
Post-deploy +3dk: `{totalRenders:49, byViewType:{general:49}, unmapped:49}`

Counter reload'da sıfırlandı (beklenen), 3 dakika içinde 49'a çıktı = wedge live counting. Hepsi `old-default` outcome, hepsi `unmapped` (no mapper entry henüz) — davranış preservation kanıtlandı.

### SSE 503 kategorize edildi

Brief §5.1 "SSE 503" diye geçen pattern aslında iki ayrı şey:

- **Pattern A:** `/mcp` upstream timeout, ~5dk periyodik, tek client (Muhlis'in MCP polling'i). Brief ve Faz 1 ile alakası yok. Muhlis Faz 1 sürecinde MCP polling'i azaltacağını söyledi.
- **Pattern B:** `/api/.../events` SSE drop, **deploy reload'unun doğal artifact'ı**. PM2 api-server'ı reload ederken canlı SSE bağlantıları kopar. 17:11:50'de 1 olay (benim deploy'um), sonra temiz.

### Audit Bug-SM-01 kök sebep

Audit hipotezi yanlıştı. Audit: "transformer qualified name'in son segmentini almıyor". Gerçek: **parser regex `\w+` `::` karakterini yakalamıyor, `PowerOn` AST'te hiç yok**. Slice 1 prep parser fix'i bu kök sebebi çözdü. Audit doc Slice 2 sonunda güncellenecek (her bug'a "Çözüldü" + commit hash).

## 3. Slice 2 — İlk Checkpoint Geçildi

### Ne yapıldı (commit edilmedi)

| Deliverable | Dosya | Durum |
|---|---|---|
| ADR-005 | `docs/adr/005-state-machine-renderer.md` | Yazıldı. MADR 4.0 format, 4 karar (D1-D4) + ID convention (S4) + Edge order (S5) + Decisions deferred (audit §Şüpheli 5 Nokta) |
| expected-ir.json | `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-ir.json` | Yazıldı. Audit "Doğru Render"a uygun. Edges array AST source order'a göre sıralandı (S5 Çözüm A). |
| model.sysml | `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/model.sysml` | Yazıldı. `state On { state Normal {...} state Degraded {...} ... }` nested syntax, 11 transition audit'in L33-L61 sırasında. |

### 5 Architect cevabı (kayda alındı)

| Soru | Cevap | Uygulama |
|---|---|---|
| **S1** Error'ın yeri | Doğru: On'a parallel, top-level | IR'da Error top-level, On'un containedNodes'unda yok |
| **S2** On içi initial source | Doğru: transition On içinde tanımlı, ayrı pseudo-state instance | IR'da `pseudo-initial__top` ve `pseudo-initial__on` ayrı nodes |
| **S3** Empty exit | S1 default: compartment hiç eklenmez | Degraded'ın exit yok IR'da |
| **S4** ID convention | Doğru, ADR-005'e yaz | ADR-005'e ID convention bölümü eklendi (state__, pseudo-initial__container, edge__src_to_tgt, collision suffix) |
| **S5** Edge sıralama | Çözüm A: model.sysml audit yapısına uydur | model.sysml audit L33-L61 sırasında transitions, IR edges AST source order'da |

### ADR-005'in "Decisions deferred" bölümü

Audit §Şüpheli 5 Nokta defaults'larla notes section'a girdi:
1. `via <port>` label format — tek satır, raw SLabel.text
2. Composite action display — name-only (Option A)
3. Empty exit action — hidden (S1)
4. Stereotype prefix — `entry /` (UML default slash)
5. Pseudo-state geometric position — ELK karar versin

Bu 5 nokta implementation sırasında "ben buradayken karar verdim, kod yorum'da ADR-005'e link" şeklinde uygulanacak. Pilot reference ile manuel doğrulama Phase 1 close öncesi.

## 4. Slice 2 — İkinci Checkpoint BLOKE

### Architect'e gidecek 3 yeni mimari bulgu (M3, M4, M5)

Transformer TDD adımına geçmeden önce exploration testi yazıp `model.sysml`'i gerçekten parse ettim. AST output beklediğimden ÇOK FARKLI. Üç ayrı parser sorunu:

#### M3 — Nested state usages parser'da düzleştiriliyor (KRİTİK)

`state On { state Normal {...} state Degraded {...} }` syntax'i parse edildiğinde composition edges:

```
SensorSystemStates → On
SensorSystemStates → Normal      ← On'un kardeşi, içinde değil
SensorSystemStates → Degraded    ← aynı
SensorSystemStates → Off
SensorSystemStates → Error
```

Action node'ları doğru biçimde nested (`On → behavior__On_entry_activation`), ama **state usage'ları için iç içe geçme bozuk**.

IR'ın `containedNodes/containedEdges` kavramı audit "Doğru Render"a uyabilmek için Normal/Degraded'ı On altında gerektiriyor. Mevcut AST'ten çıkarılamaz (heuristic dışında).

**Çözümler:**
- **M3-A:** Parser'da nested state usage parsing fix. Doğru çözüm, scope = parser tek dosya + tests etki ölçümü.
- **M3-B:** Transformer heuristic (transition scope'larından nesting infer et). Brittle.
- **M3-C:** IR semantiğini değiştir (Normal/Degraded On'un kardeşi). Audit "Doğru Render"a aykırı.

**Önerim: M3-A.** Faz 2+ BDD/IBD renderer'larda da heuristic patlar.

#### M4 — Pseudo-state transition'ları silently drop ediliyor (KRİTİK)

11 transition bekliyordum, AST'te **6 var**. Eksik 5:

| Beklenen transition | Parser sonucu |
|---|---|
| `first States::StateAction::start ... then Normal` | DROP |
| `first Error then States::StateAction::done` | DROP |
| `first States::StateAction::start then Off` | DROP |
| `first Error accept ItemDefs::PowerOff then Off` | Sadece edge parse, label "" |
| `first On then States::StateAction::done` | DROP |

Kök sebep KARAR-4 ile **aynı aile**. `parseTransitionBody`'de:

```typescript
const firstMatch = body.match(/\bfirst\s+(\w+)/);  // ← \w+ "States" yakalar
const thenMatch = body.match(/\bthen\s+(\w+)/);    // ← aynı
```

`\w+` `::` yakalamıyor → `States::StateAction::start` → `States` truncate. `States` adlı node yok → `resolveNodeAtOffset` undefined → transition silently dropped.

**Çözüm M4-A (analog Slice 1 prep KARAR-4):**
1. `first/then` regexes: `\w+` → `[\w:]+`
2. ensureSpecialNode'a qualified name desteği: son segmenti al (`States::StateAction::start` → `start`), `SPECIAL_NAMES` check'i son segment üzerinde yap.
3. resolveNodeAtOffset qualified name verildiğinde son segmente düşür.

Bu fix audit Bug-SM-04 ve Bug-SM-08'in gerçek kök sebebi. Audit "kaynak veya hedef render edilmediği için transition çizilmiyor" diye nitelendirmişti, ama gerçekte **transition AST'e hiç girmiyor**.

#### M5 — Phantom `do action / ne` node'ları (DÜŞÜK ETKİ)

AST'te modelde olmayan iki adet DoActionUsage:
```
behavior__SensorSystemStates_do_ne  (name: "do action / ne")    DUPLICATE
behavior__SensorSystemStates_do_ne  (name: "do action / ne")    DUPLICATE
```

Olmayan "ne" eylemi. Büyük olasılıkla `done` kelimesindeki "do" prefix'i tetikliyor. Aynı id ile iki kayıt — Map.set override'ı tutarsız.

**Çözüm M5-B (önerim):** Transformer-side filter (görmezden gel). Phantom'lar transformer'ın izleyeceği composition edges'te sadece SensorSystemStates'in altında, On'un içinde değil — yani action kind'ı != entry/do/exit gibi sıkı filter ile elenir. Parser detaylı triage Phase 1.1'e.

### Slice 2 ikinci checkpoint sorusu

**Önerilen Slice 1 prep B:** M3-A + M4-A birleşik commit, Slice 1 prep ile aynı CI patrönlüğünde deploy. M5-B transformer'da işlenir.

**Süre tahmini:**
- M4-A (analog KARAR-4): 1-2 saat (3 regex + ensureSpecialNode tweak + regression tests)
- M3-A (nested state usage): 3-6 saat. Parser'ın state usage parsing path'ini bul, içinde olduğunu bilen mantık ekle, mevcut testleri sınırla (state nesting expecting parser tests etkilenebilir).
- M5-B: 0 (transformer filter, ayrı iş değil)

Sonra Slice 2 ikinci checkpoint:
- Transformer kodu yazılır
- expected-ir.json ile match olur (gerekirse şu anki IR ufak ayarlamalar geçirir — AST id format'ı parser sonrası bilinir hale gelir)
- Audit bug'ları regression test'leri ile doğrulanmış olur

## 5. Working Tree Durumu

Uncommitted dosyalar (Slice 2 işi):
```
modified:   .claude/settings.local.json   (alakasız, commit etme)
new file:   docs/adr/005-state-machine-renderer.md
new file:   packages/diagram-service/tests/fixtures/state-machine/sensor-systems/model.sysml
modified:   packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-ir.json (boş scaffold'tan dolduruldu)
new file:   packages/diagram-service/src/rendering/state-machine/_exploration.test.ts   (geçici, Architect AST'i görsün diye bıraktım)
```

Bu işlerin tek bir Slice 2a commit'i olarak ship edilmesi muhtemel **ama** Slice 1 prep B (parser fixes) ondan önce gitmeli. İki seçenek:

1. **Slice 1 prep B önce, sonra Slice 2a.** Parser fixes (M3-A + M4-A) ayrı commit, deploy, gözlem. Sonra Slice 2a (ADR-005 + expected-ir + model + transformer + tests). Daha temiz, regresyon izleme kolay.
2. **Birleşik commit.** Parser fixes + ADR + fixture + transformer hep birlikte. Daha hızlı ama regresyon olursa hangisinin yaptığı belirsiz.

Önerim: **1**. Faz 0 pattern'i. Her parser fix'i ayrı, deploy edilebilir, gözlemlenebilir.

## 6. Açık Task List

| ID | Status | Subject |
|---|---|---|
| #1 | completed | Verify prerequisites (4.1-4.4) |
| #2 | completed | Draft ADR-005 |
| #3 | completed | Write expected-ir.json by hand |
| #4 | in_progress (bloke) | Implement transformer (AST → IR) TDD |
| #5 | pending | Write expected-smodel.json by hand |
| #6 | pending | Implement renderer (IR → SModelRoot) TDD |
| #7 | pending | Wire mapper + registry registration |
| #8 | pending | Build Settings UI flag toggle + i18n keys |
| #9 | pending | Integration test fixture |
| #10 | pending | Local smoke test |
| #11 | pending | Deploy to production with dogfooding step |
| #12 | pending | Production smoke + audit checklist |
| #13 | pending | Phase 1 final report |
| #14 | completed | Parser regex fix (KARAR-4 / FR-PH1-09) |
| #15 | completed | Frontend label i18nKey hook (FR-PH1-08) |

Eklenmesi muhtemel (Architect onayına göre):
- **#16 (yeni):** Parser fix M4-A — first/then regex + ensureSpecialNode qualified-name desteği (Slice 1 prep B parçası)
- **#17 (yeni):** Parser fix M3-A — nested state usage parsing (Slice 1 prep B parçası)

## 7. Sonraki Oturumda İlk Yapacakların

1. **Bu handover'ı oku** — tam bağlam burada
2. **v1.1 brief'i context'e al:** `claude_md_files/renderer_refactor_phase1_brief_v1_1.md`. v1'i ÇIKAR (yalnız v1.1 geçerli).
3. **Architect cevabını bekle** — M3, M4, M5 için. Üç bulgu ve önerilen çözümler bölüm 4'te detaylı. Architect:
   - M3-A vs B vs C tercih
   - M4-A onay
   - M5-B onay
   - Slice 1 prep B birleşik mi ayrı mı (önerim: ayrı, Faz 0 pattern)
4. **Working tree'yi koru.** Uncommitted ADR-005, model.sysml, expected-ir.json değerli iş — silmeyin. `_exploration.test.ts` Architect kararı sonrası silinir veya tutulur.
5. **Production durumu kontrol et:**
   ```bash
   ssh root@65.109.134.254 'curl -s http://localhost:3002/internal/renderer-stats'
   ```
   Beklenen: counter doğal artmış, byViewType'ta `general/interconnection/state-transition` outcome=old-default. Hepsi unmapped.
6. **Önemli hatırlatma:** Slice 1 prep'ten sonra production'a yeni commit gitmedi. Working tree'deki Slice 2 işi local. Architect onayından önce push etme.

## 8. Açık Konular (referans için checklist)

### Phase 0'dan miras (hâlâ açık)
- [ ] WebSocket auth (Faz 1+ için)
- [ ] `HierarchicalFlagProvider` per-user katmanı (WS auth ile)
- [ ] `RendererStats` Redis persistence (Faz 7+, opsiyonel)
- [ ] SSE 503 monitoring (monitoring stack ile)

### Faz 1 prep B (M3 + M4 sonrası açılır)
- [ ] Slice 2 transformer TDD (Task #4)
- [ ] expected-smodel.json hand-write (Task #5)
- [ ] Renderer TDD (Task #6)
- [ ] Settings UI toggle (Task #8)
- [ ] Integration fixture (Task #9)
- [ ] Audit doc update — her bug "Çözüldü" + commit hash (Slice 2 sonunda)

### Bilgilendirme
- M3/M4/M5 architect onayı **ZORUNLU** transformer yazımı için. Yanlış AST üzerine kod yazmak en pahalı hata.
- Pattern üçüncü kez: brief teorik olarak sağlam ama kod ile temas çatlak gösteriyor. KARAR-4 (Slice 1 prep) parser fix'inin akrabası bu yeni fix'ler. Audit doc'taki "yan etki" nitelendirmesi yanlıştı — kök sebep parser, transformer değil.

## 9. Önemli Dosyaların Konumları

| Tip | Konum |
|---|---|
| Bu handover | `claude_md_files/phase1_slice1_2_handover.md` |
| Aktif brief | `claude_md_files/renderer_refactor_phase1_brief_v1_1.md` |
| Audit | `claude_md_files/state_machine_conformance_audit.md` |
| Strategy | `claude_md_files/renderer_refactor_strategy_v2.md` |
| Önceki handover | `claude_md_files/phase0_slice5_handover.md` |
| ADR-005 (yeni, uncommitted) | `docs/adr/005-state-machine-renderer.md` |
| model.sysml (yeni, uncommitted) | `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/model.sysml` |
| expected-ir.json (modified, uncommitted) | `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-ir.json` |
| Exploration test (geçici, uncommitted) | `packages/diagram-service/src/rendering/state-machine/_exploration.test.ts` |
| Phase 0 final report | `docs/phase-0-final-report.md` |
| Phase 0 deployment runbook | `claude_md_files/phase0_deployment_runbook.md` |

## 10. Live Commit Zinciri (chronological)

```
13c3c79 Phase 1 Slice 1 (prep): parser regex + frontend label hook   ← LIVE on production
54dc47f Phase 0 session handover for next AG session
410c6f7 Slice 5: stats bucket = raw legacy ViewType when no mapping exists
507c219 Fix TS build: add missing 'connections' field to SysMLModel test fixture
bbc6c0f Add Phase 0 deployment runbook to claude_md_files/
85fb996 Phase 0 docs: link state machine conformance audit
711141f Renderer refactor Phase 0 (Slice 4): tests, ADRs, architecture, final report
4d3d6f6 Renderer refactor Phase 0 (Slice 3): wedge + observability
a168125 Renderer refactor Phase 0 (Slice 2): API surface
7fecaaf Renderer refactor Phase 0: IR foundation
```

Live: `13c3c79`. Production: https://systemodel.com. Sayaç: byViewType'ta 49+ render, hepsi `old-default + unmapped` (Slice 1 prep yalnız altyapı; davranış değişmedi).

---

**Özet bekleyen iş:** Architect onayı (M3-A + M4-A + M5-B + Slice 1 prep B ayrı commit pattern) → parser fixes → Slice 2 ikinci checkpoint (transformer + expected-ir match) → expected-smodel + renderer → UI + integration → Slice 2 close → deploy.
