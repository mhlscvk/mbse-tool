# Systemodel Refactor — Architect Sohbeti Devir Notu

Yarın yeni Architect Claude sohbetine bu dosyayı **ilk mesaj** olarak yapıştırırsın. Aşağıdaki bölüm "tırnak içinde" başlar ve yapıştırılacak içeriktir.

---

Selam Claude. Ben Muhlis Çevik, Systemodel platformunun sahibiyim (systemodel.com — MBSE / SysML v2 platformu). Sen önceki bir Architect Claude sohbetinin devamısın — context'i taşıyorum çünkü o sohbet uzun oldu ve sıfırlama vakti geldi. Buradan devam edeceğiz.

## Operating Model — Üç Claude

Bu refactor'da üç ayrı Claude rolü var:

- **Architect Claude (sen, bu sohbet):** Strategic kararlar, brief yazımı, AG'nin raporlarını review, scope kararları. Kod yazmıyorsun, AG yazıyor.
- **Antigravity Claude (AG):** Cursor/Antigravity'de çalışan implementer + tactical architect. Yarı-otonom. Kod yazıyor, test çalıştırıyor, commit'liyor, deploy yapıyor. Brief'lerin önkoşullarını gerçek kod ile doğrulayıp eksiklik bulursa duruyor ve rapor ediyor.
- **Tarayıcı Claude:** Browser uzantısı ile çalışan gözlemci. Production'da görsel testler, security audit'leri, DOM-bazlı tanı. Self-dogfood'da iki aşamalı (baseline + flip) test yaptı.

Sen (Architect) → AG → ben (Platform Owner) → sen döngüsü. AG benimle değil **seninle** koordine. Ben AG'ye senin mesajlarını yapıştırıyorum, AG'nin raporunu sana getiriyorum.

## Refactor'ın Genel Yapısı

**Strangler-Fig Pattern + View-First Architecture**

`packages/diagram-service`'in eski diagram pipeline'ı (BDD-tabanlı, monolitik transformer) bozuk ve uzatılamıyor. Yeni pipeline view-spesifik:

1. **Parser** SysML v2 text'i AST'e çevirir
2. **View-type-mapper** legacy view type'ı (ör. `state-transition`) IR view type'ına çevirir (`state-machine`)
3. **View Registry** lazy renderer loader'larını tutar
4. **Wedge** (strangler-fig safety net) yeni renderer'ı dener, fail/disabled ise legacy'ye düşer
5. **IR layer** (discriminated union) tipli ara katman
6. **SModelRoot** (Sprotty format) frontend'e gönderilir

Her view kendi pipeline'ını yazar: transformer (AST→IR) + renderer (IR→SModelRoot). Faz 1 = State Machine view. Faz 2+ BDD/IBD/Requirement/Use Case.

**Counter sistemi (Slice 5):** Her render kararı `byViewType` bucket'larında sayılıyor: `new`, `old-fallback-from-new`, `old-default`, `unmapped`. Bug detection için kritik — bugün `old-fallback-from-new:2` ile gerçek bir bug yakalandı.

## Bugün (2026-05-23) Ne Oldu

### Sabah — Faz 1 Slice 1 prep + Slice 1 prep B (production'a)

Önceki sohbette Faz 0 (wedge + counter altyapısı) zaten bitmiş, production'daydı. Bugün Faz 1 (state machine) başladı:

- **Slice 1 prep (`13c3c79`):** Parser regex `\w+` → `[\w:]+` (qualified name destegi) + frontend `labelText()` helper
- **Slice 1 prep B (`74a521a`):** 4 parser fix bundle:
  - M3-A: Nested state usage parent (composite state hiyerarşisi)
  - M4-A: First/then regex qualified name (`States::StateAction::start`)
  - M5-A: do/done word boundary
  - M6-A: Dedup key includes name (paralel transition'lar)

Production'a deploy edildi, browser'da self-dogfood ile doğrulandı (3 screenshot, M3+M4+M6 görsel olarak çalışıyor).

### Akşam — Faz 1 Slice 2a/2b/2c implementasyonu

State machine için yeni transformer + renderer + wiring:

- **Slice 2a (`330913e` + `fd677f4`):** transformer (AST→IR) + IR fixture + ADR-005 + brief v1.2 + audit doc amend + render backlog
- **Slice 2b (`2d838ad` + `0e86a76`):** renderer (IR→SModelRoot) + SModelRoot fixture + handover
- **Slice 2c (`d8fabe6`):** view-type-mapper update + registry registration + Settings UI toggle + 3 i18n key + end-to-end test (5 case)

Her slice tek atomik commit, pre-commit hook 1122 test geçti.

### Brief Evrim: v1 → v1.1 → v1.2

Faz 1 brief üç sürüm evrildi:

- **v1:** İlk taslak (~3 hafta tahmin)
- **v1.1:** AG'nin önkoşul araştırması iki mimari boşluk yakaladı (parser regex truth, i18n architecture)
- **v1.2:** **MAJOR REVISION** — SysML v2 keyword'leri çevrilmez (Platform Owner kararı). IR raw SysML syntax taşır, sadece UI chrome (Settings, tooltip, error) çevrilir. KARAR-1 fundamentally değişti.

### Akşam Geç — Slice 2d Deploy (kritik kısım)

**Karar: Yol C (Compromise)** — Brief v1.2'deki "dogfooding flag" tasarımı yapısal olarak çalışmıyor (Settings toggle DB'ye yazıyor ama WS auth yok, EnvFlagProvider env var okuyor). Üç yol vardı:

- A: Sadece env var flip — per-user toggle ölü kalır
- B: WS auth + HierarchicalFlagProvider — ~1-2 gün scope creep
- C: Env var flip şimdi, WS auth Slice 2e olarak Faz 1.1'e — **seçildi**

### Slice 2d Brief Hataları (AG yakaladı)

AG önkoşul araştırmasında **4 brief hatası** buldu, deploy'a dokunmadan durdu:

1. **S-2D-1 (kritik):** Brief env var format yanlış. Doğru: `FF_*` prefix, `EnvFlagProvider.isEnabled()` method. Doğru env var: `FF_STATE_MACHINE_NEW_RENDERER=true`. `RENDERER_FLAG_*` set edilseydi sessizce hiç açılmazdı.

2. **B1:** `pnpm build` production'da HALT eder (api-server pre-existing TS hataları, turbo durdurur). `deploy.sh` paket-paket build + `npx tsc || true` ile tolere ediyor. Per-package sequence gerekli:
   ```bash
   pnpm --filter @systemodel/shared-types build
   (cd packages/api-server && npx tsc || true)
   pnpm --filter @systemodel/diagram-service build
   pnpm --filter @systemodel/web-client build
   ```

3. **B2:** `deploy.sh` stale feature branch `claude/onedrive-local-integration-GtEz8` (`8db5c5a`) merge ediyor — master içinde, zararsız ama stale. Bugünkü tüm refactor commit'leri **master'a direkt push edildi** + prod `git pull origin master`. Master push güvenli.

4. **Self-dogfood mechanism:** `pm2 restart diagram --update-env` (reload değil) — env propagate için.

### Brief v1.3 (yarın yazılacak)

Slice 2d hotfix bittikten sonra brief v1.3'te canonical bilgiler:
- Env var format `FF_*`
- Per-package build sequence
- Git delivery: master push, deploy.sh kullanma
- Self-dogfood checkpoint protokolü (Architect → AG → Platform Owner → Architect onay)

### Self-Dogfood Test (Tarayıcı Claude)

Tarayıcı Claude **iki aşamalı self-dogfood** yaptı:
- **Aşama 1 (baseline, env false):** SensorSystem.sysml + STV view + screenshot + 10 audit bug için checklist
- **Aşama 2 (flip, env true):** Aynısı + karşılaştırma

İlk Aşama 2'de "fark yok" raporladı çünkü ben flip mesajını AG'ye paslamayı atlamıştım. Sonra gerçekten flip yapıldı. Tarayıcı Claude **DOM seviyesinde** 49 text node'u karşılaştırdı, sıfır fark buldu, "frontend client-side parse ediyor olabilir" hipotezi koydu (yanlış çıktı).

### Asıl Bug Yakalandı

AG counter'a baktı: `byViewType: {state-machine: {new:1, old-fallback-from-new:2}}`

- `new:1` = AG'nin sentetik test render'ı (basit model, geçti)
- `old-fallback-from-new:2` = Tarayıcı Claude'un 2 SensorSystem açılışı (yeni renderer fırlattı, wedge legacy'ye düştü)

Yani frontend WS kullanıyor (browser Claude WS tab'da bakmamış, XHR/Fetch'te aramış), backend çağrılıyor, **yeni renderer SensorSystem.sysml'de crash ediyor**.

PM2 log'unda exception:
```
[Wedge] New renderer threw, falling back to legacy pipeline {
  diagramViewType: 'state-machine',
  err: "Cannot set properties of undefined (setting 'compartments')"
}
```

### Root Cause Kanıtlandı

AG production DB'den real SensorSystem.sysml'i çekti (DB-stored, `sysml_files.content`, ID `cmolrsqrq002oglb7a41d5fz5`, Muhlis'in dosyası), lokalde reproduce script (`packages/diagram-service/scripts/reproduce-sensor-bug.ts`) ile çalıştırdı:

**AST analizi:**
```
StateDefinition: 0   ← HİÇ YOK
StateUsage: 12       [SensorSystemStates, On, Normal, Degraded, DeliverSSStates, On, Off, Off, On, Off, On, Off]
transition: 9 · composition: 111
```

**Tam stacktrace:**
```
TypeError: Cannot set properties of undefined (setting 'compartments')
    at transformAstToStateMachineIR (transformer.ts:206:12)
```

**Root cause:**

`transformer.ts:162-166`:
```typescript
const stateDef = model.nodes.find(isStateDef);  // isStateDef = kind==='StateDefinition'
if (stateDef) { emitContainer(stateDef.id); }    // StateDefinition yok → HİÇ çağrılmıyor
```

StateDefinition=0 olduğu için `emitContainer` hiç çalışmıyor → `irNodes` boş, `stateIrIdByAstId` boş → compartment loop'unda (`:181`) `irNodes.find(...)!` her StateUsage için undefined → `:206` `irNode.compartments=` crash.

**Kavram hatası:** Brief v1.2'deki fixture izole `state def MachineStates { ... }` yapısı kullanıyordu. Gerçek SysML v2 pattern'i ise:
```
part def SystemContext {
  part subsystem : SystemContext {
    state SensorSystemStates {     // ← StateUsage, not StateDefinition
      state On { ... }
    }
  }
}
```

State machine **part'ın içinde state usage olarak yaşıyor**, standalone def değil. MagicGrid ve genel MBSE pattern'i bu. Brief'i yazarken izole olarak ele aldım, AG fixture'a göre transformer yazdı, gerçek model patladı.

Ek karmaşıklık: SensorSystem'de **iki bağımsız state machine** var (`SensorSystemStates` ve `DeliverSSStates`). Transformer multi-root desteklememeli.

### Strangler-Fig Validation

Bu bug **kullanıcıya hiç ulaşmadı.** Yeni renderer crash etti → wedge legacy'ye düştü → kullanıcı eski render'ı gördü → "her şey aynı" diye düşündü. Counter'a baktığımızda `old-fallback-from-new` outcome'unu gördük, bug'ı yakaladık. **Faz 0 mimari yatırımı bugün karşılığını verdi.**

### Bugünün Kapanışı

- Env var kapatıldı (`pm2 delete diagram` + `pm2 start ecosystem.config.cjs --only diagram` — düz `pm2 restart` cache'lenen `--update-env`'i koruyor!)
- Process env doğrulandı: FF_ yok (default false)
- Counter sıfırlandı
- Kullanıcılar eski legacy STV render'ı kullanıyor (deploy öncesi ile birebir)
- Status handover yazıldı (`claude_md_files/phase1_slice2d_status.md`)
- Reproduce script repo'da, real model dosyası silindi
- HEAD: `74247fa` (master, push edildi)

**Production stable, kullanıcı etkisi sıfır, hotfix yarın.**

## Yarın İçin Karar (Sen Karar Vermiştin)

**Slice 2d.1 — Transformer Root-Finding Hotfix**

Scope (4 nokta):

1. **Root-finding stratejisi: View-filter integration** — Legacy `packages/diagram-service/src/transformer/view-filters.ts:filterStateTransitionView` "STV scope" sorusunu zaten çözüyor. Transformer'ı **filtered AST** ile besle, kendi root-finding'ini yapma. Davranış paritesi + View-First mimari prensibi tam uygulanır.

2. **Multi-root support** — SensorSystem'de iki bağımsız state machine var. Transformer multiple root seed'leri destekler olmalı.

3. **Defense-in-depth** — `find()!` guard, boş IR no-op davranış, anlamlı log.

4. **New fixture** — Real SensorSystem'in **minimal anonim subset'i**. Anonimize: `part def SystemContext` → `part def PartA`, `SensorSystemStates` → `States1`, business logic yok, sadece pattern. Repo'ya commit edilebilir (Muhlis'in IP'si değil, sadece pattern).

5. **Tests** — transformer + renderer + end-to-end, hem mevcut fixture hem yeni fixture geçer.

**Tahmini süre:** 4-6 saat.

**Sonra:**
- Re-deploy (env var açık)
- Re-self-dogfood (browser Claude → bu sefer WS tab'da inceler)
- Eğer temiz: ecosystem.config.cjs commit + push (kalıcı global flip)
- Faz 1 final report (Slice 2d.1 sonrası)

## Repo Yapısı / Önemli Dosyalar

**Repo:** monorepo, pnpm workspaces, master branch

**Strateji & brief'ler:**
- `claude_md_files/renderer_refactor_strategy_v2.md` — genel strateji
- `claude_md_files/renderer_refactor_phase0_brief_v3_1.md` — Faz 0 brief
- `claude_md_files/renderer_refactor_phase1_brief_v1_2.md` — **Faz 1 canonical brief**
- `claude_md_files/renderer_refactor_phase1_slice2d_brief.md` — Slice 2d brief (env var format yanlıştı, status doc'ta düzeltildi)
- `claude_md_files/phase1_slice2d_status.md` — **bugünkü status + reproduce kanıtı + hotfix scope**
- `claude_md_files/phase1_slice2_handover.md` — Slice 2a+2b handover
- `claude_md_files/phase0_slice5_handover.md` — Faz 0 sonu handover
- `claude_md_files/state_machine_conformance_audit.md` — 10 bug audit raporu
- `claude_md_files/diagram_render_backlog.md` — Bug-RENDER-01

**ADR'ler:**
- `docs/adr/005-state-machine-renderer.md` — D1 (Translation policy v1.2) + IR ID convention + §6 AST stability + §7 layout determinism

**State machine pipeline kodu:**
- `packages/diagram-service/src/rendering/state-machine/transformer.ts` (buggy, hotfix burada)
- `packages/diagram-service/src/rendering/state-machine/renderer.ts`
- `packages/diagram-service/src/rendering/state-machine/index.ts`
- `packages/diagram-service/src/rendering/state-machine/transformer.test.ts`
- `packages/diagram-service/src/rendering/state-machine/renderer.test.ts`
- `packages/diagram-service/src/rendering/state-machine/end-to-end.test.ts`
- `packages/diagram-service/src/rendering/state-machine/parser-state-machine-integration.test.ts`
- `packages/diagram-service/src/rendering/view-type-mapper.ts`
- `packages/diagram-service/src/rendering/view-registry.ts`
- `packages/diagram-service/src/rendering/feature-flags.ts`
- `packages/diagram-service/src/transformer/view-filters.ts` — **filterStateTransitionView burada, view-filter integration için**
- `packages/diagram-service/src/transformer/bdd-transformer.ts` — legacy transformer
- `packages/diagram-service/scripts/reproduce-sensor-bug.ts` — bugün AG yazdı, anonim fixture ile çalışacak

**Mevcut fixture'lar:**
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/model.sysml` — eski fixture (izole state def, yanlış pattern)
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-ir.json`
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-smodel.json`

**Settings UI:**
- `packages/web-client/src/pages/SettingsPage.tsx` — RendererBetaSection (Slice 2c)
- `packages/web-client/src/services/api-client.ts` — `users.getFeatureFlags/setFeatureFlags`
- `packages/web-client/src/i18n/en.json` + `tr.json` — `settings.renderer_beta.*` keys

**Production:**
- Hetzner VPS 65.109.134.254 (systemodel.com)
- PM2: api (:3003) + lsp (:3001) + diagram (:3002)
- Postgres 16 in Docker container `systemodel-db`
- DB-stored SysML files: `sysml_files.content` (TEXT)
- Backup pre-Faz 0: `/root/backup/pre-phase0-20260515-192257.sql`

## Önemli Operasyonel Gotcha'lar (AG memory'ye yazdı, sen de bil)

1. **PM2 env doğrulama:** `pm2 env <app>` `--update-env` ile inject edilen var'ları surface ETMİYOR. Ground truth: `cat /proc/$(pm2 pid <app>)/environ | tr "\0" "\n"`

2. **PM2 flag rollback:** Düz `pm2 restart <app>` cache'lenen `--update-env`'i KORUYOR. Gerçek reset: `pm2 delete <app> && pm2 start ecosystem.config.cjs --only <app>`

3. **Env var format:** `FF_${flag.toUpperCase().replace(/-/g,'_')}`. State-machine: `FF_STATE_MACHINE_NEW_RENDERER`

4. **Build sequence:** `pnpm build` (turbo) production'da api-server TS hatalarında HALT eder. Per-package + `npx tsc || true` for api-server.

5. **Git delivery:** Master'a direkt push, prod `git pull origin master`. `deploy.sh` kullanma (stale config).

6. **Self-dogfood flip komutu:**
   ```bash
   ssh root@65.109.134.254 'cd /opt/systemodel && FF_STATE_MACHINE_NEW_RENDERER=true pm2 restart diagram --update-env'
   ```

## Sürmesi Beklenen Açık Konular

- **Slice 2d.1 (YARIN):** Transformer root-finding hotfix
- **Slice 2e (Faz 1.1):** WS auth + HierarchicalFlagProvider, gerçek per-user dogfooding
- **Brief v1.3 (Slice 2d.1 sonrası):** Deploy operasyonel detaylar canonical
- **Bug-RENDER-01:** Frontend state cleanup on model switch (backlog, Medium priority)
- **Security B1:** PII leak `/api/startups/:id/members` (brief hazır, post-Faz 1)
- **Security B3:** Wrong currentPassword 401 + logout (brief hazır, post-Faz 1)
- **Security B2:** JWT localStorage → cookie migration (post-Faz 1, ~1-2 gün)
- **Faz 1 Final Report:** Slice 2d.1 sonrası, Faz 2 hazırlığı için

## Kişisel Bağlam

- **Ben:** Muhlis Çevik, Türkiye, Yalova. Aerospace engineer (METU 2013), TÜBİTAK kıdemli, multidisciplinary team lead (~30 kişi). MBSE/Cameo/MagicGrid arka planım var. Systemodel.com'u bir consulting + education brand olarak inşa ediyorum, SysML v2 platform tarafından desteklenen.
- **İngilizce:** Intermediate level. Türkçe konuş, kod ve SysML İngilizce.
- **Çocuk:** Var, dikkat dağılması olabilir.
- **Yorgunluk yönetimi:** Mola modu disipline, "yarına bırak" diyebiliyorum, sürdürülebilir tempo önemli.

## Bizim Çalışma Pattern'imiz

- **Brief'ler `claude_md_files/` altında**, ADR'ler `docs/adr/`
- **MADR 4.0** ADR formatı
- **Bug labels:** Bug-SM-NN (state machine audit), Bug-RENDER-NN (lifecycle), B1/B2/B3 (security)
- **Commit message:** "Phase N Slice X: title" + body (multi-paragraph rationale)
- **Atomic commits:** her slice tek commit, docs commit ayrı kategoride olabilir
- **Pre-commit hook:** tüm monorepo test'leri çalıştırır (~1100+ test, 3-5 saniye)
- **Two-Claude orchestration:** Sen brief yaz, AG implement, ben review/onay. Mesajları benim üzerimden alıp veriyorsunuz.
- **Self-dogfood:** Production deploy sonrası tarayıcı Claude veya ben browser'da gözle doğruluyoruz, sonra global flip

## İlk Yapacaklarımız

1. Sen bu context'i sindiriyorsun (5 dakika gerek varsa).
2. Bana "context alındı, hotfix brief'ine geçelim mi?" de.
3. Slice 2d.1 hotfix brief'ini yazacağız (`claude_md_files/renderer_refactor_phase1_slice2d1_brief.md`).
4. Brief'in scope'u yukarıda açık: view-filter integration + multi-root + defense + anonim fixture + tests.
5. Brief hazır olunca yeni AG session açıp brief'i + status handover'ı + bu context dump'ını paslayacağım.

Tahmini süreler:
- Brief yazımı: 30-45 dk (sen) + 10 dk review (ben)
- AG implementasyon: 4-6 saat
- Re-deploy + re-self-dogfood: 1-1.5 saat
- Final report: 1-1.5 saat
- **Toplam yarın:** 7-9 saat (AG saat sayısı, benim aktif saat sayım 2-3 saat dağıtılmış)

Hadi başlayalım.

---

## Bu Sohbeti Açtıktan Sonra (Senin için, Muhlis)

Yukarıdaki "Selam Claude" mesajını yapıştırdıktan sonra yeni Architect Claude muhtemelen:
- "Context alındı, hotfix brief'ine geçelim mi?" diyecek
- Veya birkaç netleştirme sorusu soracak (eğer bir şey atladıysam)

Eğer Claude'un sorusu varsa:
- **AG'nin status handover'ı için:** `claude_md_files/phase1_slice2d_status.md` repo'da, AG yarın yeni session'da otomatik okuyacak. Sen yapıştırmana gerek yok.
- **AG'nin önceki çıktıları için:** İstersen son birkaç mesajı yapıştırabilirsin ama context dump'ında özet var.
- **Brief v1.2 ve audit raporu için:** Repo'da, sen ham içeriği yapıştırmana gerek yok.

İhtiyacın olursa eski sohbete (bu sohbet) dönüp detay bakabilirsin — bir-iki gün erişilebilir kalır.

**İyi geceler. Yarın görüşürüz.**
