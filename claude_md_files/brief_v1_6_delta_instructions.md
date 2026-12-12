# Brief v1.6 — Cerrahi Delta Yönergeleri (AG için)

**Yazım yöntemi:** Slice 5'teki "Brief v1.4 cerrahi delta" pattern'inin tekrarı.
**Kaynak:** `claude_md_files/renderer_refactor_phase1_brief_v1_5.md` (996 satır)
**Hedef:** Brief v1.6, ~1100-1200 satır (delta +120-200)
**Materyal:** Slice 3+4+5'ten biriken 25+ pattern + 23 anti-pattern #21 tetiklenmesi

---

## A. Yeni Canonical Pattern'ler (§5'e ekle veya yeni §5.X olarak)

### A1. AG cross-verification disipline'i

**Konum:** §5 yeni alt-bölüm (5.5'ten sonra veya canonical pattern listesine ek).

**İçerik:**

> **AG handover-vs-canlı-kod cross-verification.** Fresh AG session devraldığında, mevcut handover'ları (canonical brief + slice handover'ları) **canlı kodla cross-check** etmeli. Devralınan iddialar doğrulanmadan kabul edilmez. Slice 3a örneği: AG cross-verify yaparak "Pseudo-initial implement edilmemiş" iddiasını çürüttü (transformer:60-61, renderer:186-200, DiagramViewer:2288-2301'de kod mevcut). Bu disipline, anti-pattern #21'in AG-tarafı pozitif uygulamasıdır.

**Kanıt referansları:** 
- `claude_md_files/phase2_slice3a_handover.md` (Slice 3a discovery)
- `claude_md_files/phase2_slice4_handover.md` §5 saga #21 üreten Tarayıcı tarafı

---

### A2. AG memory tarih-kapsamlama disipline'i

**Konum:** §9'a (handover etiketi disipline) ek alt-bölüm.

**İçerik:**

> **Çapraz-session bellek tarih-kapsamlama.** AG session'lar arası bellek kullanırken eski memory'leri tarih-kapsamlamalı (örn. "Mar–Apr 2026 era") ve yeni bellek dosyaları açılarak ayrı tutulmalı. Slice 2d.1 kapanışında AG eski `project_recent_rendering_work.md` memory'sini "Mar–Apr 2026 era" diye işaretledi, `project_phase1_renderer_refactor.md` yeni memory'yi yarattı. Bu, çapraz-session bellek karışıklığını önler.

**Kanıt:** Slice 2d.1 close-out (Brief v1.4 hazırlık materyali)

---

### A3. Architect mikro-discovery gate'leri

**Konum:** §8 (Discovery → Brief Revision → Implementation pattern) alt-bölümü.

**İçerik:**

> **Architect mikro-discovery gate'leri.** Brief yazımı sırasında varsayım barındıran her karar için Architect "CP-1 mikro-discovery" gate'i ekleyebilir — AG'ye küçük doğrulama görevi (örn. "codebase'deki diğer X hataları Y mı Z mi?"). Slice 4 örneği: 400 vs 422 status code seçimi için Architect CP-1'e "codebase pattern doğrulama" gate'i ekledi; AG `lib/errors.ts`'te 422 sınıfı olmadığını + 28 BadRequest occurrence'ı saydı, brief planı doğrulandı. Bu mikro-gate'ler erken-tahmin (anti-pattern #13) ve devralınan-iddia (anti-pattern #21) tuzaklarından kaçınır.

**Kanıt:** `claude_md_files/phase2_slice4_cp1_discovery.md` (§c: 400 vs 422)

---

### A4. Built artifact grep = deployed-code teyit

**Konum:** §5 (DOM programatik teyit) alt-bölüm veya §4.1 (Counter PRIMARY) yanına ek.

**İçerik:**

> **Built artifact grep — deployed-code teyit pattern.** API-server (PM2 process) veya frontend bundle deploy'larında, **prod'daki çalışan kod'un kaynaktaki fix'i içerdiğini** doğrulamak için built JS'te grep yapılır. Bu, Counter PRIMARY ve DOM teyidin api-server/static deploy karşılığıdır. Örnek: Slice 4 W1 deploy'unda `grep -c "BadRequest" auth.js` (W1 mesajı), Slice 5 W1+W2 deploy'unda `grep -c "parentsWithEntry" view-filters.js` (kaldırılan kod artık bundle'da yok). Esbuild semantik kontrolü yapmadığı için pre-deploy `npx tsc` ile birlikte kullanılır (§3.2.1).

**Kanıt:** 
- Slice 4 CP-3 deploy raporu (auth.js W1 mesajı, startup-ops.js + startups.js W3 includeEmail)
- Slice 5 CP-3 deploy raporu (view-filters.js parentsWithEntry/startToEntry = 0)

---

### A5. HTTPS 302 redirect bypass workaround

**Konum:** §6 (gotcha'lar) listesine ek.

**İçerik:**

> **HTTPS 302 prod localhost gotcha.** Prod'da `x-forwarded-proto !== https` zorlaması localhost curl'ünü 302'liyor. Health/ready check'leri için `-H "x-forwarded-proto: https"` header ile bypass edilir. Slice 4 + Slice 5 deploy'larında her health probe'a bu header eklendi.

**Kanıt:** `claude_md_files/phase2_slice4_handover.md` §3 CP-3 ADIM 4 + Slice 5 CP-3 ADIM 5

---

### A6. Self-caught issue raporlama disipline'i

**Konum:** §3.2.1 (Pre-deploy tsc) altına ek alt-bölüm veya yeni §3.X.

**İçerik:**

> **Self-caught issue raporlama disipline'i.** Implementation sırasında AG yakaladığı tsc hatasını / build başarısızlığını / cross-check çelişkisini açıkça raporlar (gizlenmez veya kıyıdan geçilmez). Bu dürüst raporlama, hem disipline kanıtıdır hem de Brief v1.5 §3.2.1 pre-deploy tsc pattern'inin canlı örneklenmesidir. Slice 4 örneği: AG ilk tsc'de `user!.passwordHash` `string|null` hatasını commit öncesi yakaladı, `hash` değişkenine ayrıştırdı, tekrar tsc temiz. Commit öncesi per-package tsc adımı yakaladı — disipline işe yaradı. Slice 5'te 4 farklı self-caught issue (path range, golden path, mock factory, duplicate golden entry).

**Kanıt:**
- Slice 4 CP-2 raporu (passwordHash string|null self-caught)
- Slice 5 CP-2 raporu (4 self-caught issue listesi)

---

### A7. Repro-script on real prod model (regression-guard)

**Konum:** Yeni §X — "Reproduction Disipline'i" (Slice 2d.1 + Slice 5 örneklerini birleştirir).

**İçerik:**

> **Repro-script gerçek prod modelinde regression-guard.** Karmaşık bug atıflarında veya tasarım kararı revizyonlarında, statik kod-okuma + fixture testi yetmez; **gerçek prod modeli üzerinde katman-katman pipeline trace** yapılır. Slice 2d.1 örneği: `reproduce-sensor-bug.ts` multi-root crash atfını çözdü. Slice 5 örneği: `reproduce-slice5-pseudo-initial.ts` D-FILTER-01 mekanizmasını kanıtladı (raw IR 2 → post-filter 0 → SModel 0). Repro-script "fix sonrası tekrar koş + post-filter 0 → 2 görme" deseniyle regression-guard işlevi görür. IP hijyeni: gerçek model SELECT-only çekilir, kullanılır, silinir (gitignored).

**Kanıt:**
- `packages/diagram-service/scripts/reproduce-sensor-bug.ts` (Slice 2d.1)
- `packages/diagram-service/scripts/reproduce-slice5-pseudo-initial.ts` (Slice 5)

---

### A8. Combined evidence (positive + negative) tablosu

**Konum:** §5 (kanıt üçgenlemesi) ek pattern.

**İçerik:**

> **Combined evidence tablosu — pozitif/negatif kanıt üçgenlemesi.** Security veya filter davranış değişikliklerinde, **aynı veri üzerinde farklı role/koşulla** test edilerek kontrast tablosu çıkarılır. Slice 4 örneği: ENT-S2P-002 startup'ında SITE_ADMIN 4/4 email görür, STARTUP_USER 0/4 görür — aynı veri, role-based projeksiyon farkı, fix kanıt üçgeninin en güçlü kanıtı. Bu pattern frontend smoke disipline için canonical: tek role değil, zıt role'lerle kontrast.

**Kanıt:** `claude_md_files/phase2_slice4_handover.md` §3 CP-4 Combined evidence tablosu

---

### A9. WS-frame inspect = backend→frontend kontrat kanıtı

**Konum:** §2 (render kanalı) veya §5 (DOM teyit) yanına.

**İçerik:**

> **WebSocket frame inspect — backend→frontend kontrat seviyesi kanıt.** DOM/visual teyidin altında, **backend'in frontend'e gönderdiği ham JSON içeriğini** doğrulamak için WS frame'leri yakalanır. `MessageEvent.prototype.data` getter override, prototip-yamasından önce başlamış WS bağlantıları için canonical pattern (standart addEventListener/onmessage patch'leri bu durumda çalışmaz). Slice 5 örneği: `kind:'model'` frame'inde `model.children` arama (pseudo-initial veya startnode cssClass), backend'in node göndermediğini kesinleştirdi → β (frontend) elendi. Render kanalı netleşmesi: **WS asıl model kanalı, SSE control/keepalive**.

**Kanıt:** Slice 5 Tarayıcı WS-frame probe raporu + Slice 5 close-out §5

---

### A10. Implementation item bağımlılıklarının erken keşfi

**Konum:** §8 (CP-1 disipline) alt-bölüm.

**İçerik:**

> **CP-1 implementation item bağımlılıkları erken keşfi.** Brief'te "bağımsız" görünen WI'lar, CP-1 discovery'de coupled olduğu ortaya çıkabilir. Slice 5 örneği: Brief'te W1 (`view-filters.ts:171-178` parent-entry-hide kaldır) ve W2 (`:207-216` edge remap güncelle) "koordineli" diye işaretliydi, ama AG CP-1'de orphan-prune analizini yaparak **W1 tek başına orphan-prune'a takılır** → coupled olduğunu kanıtladı (`:235` CONTROL_KINDS StartNode dahil, `:245-251` content-neighbor şartı). Bu erken keşif, implementasyon sırasında çakacak bug'ı önledi.

**Kanıt:** Slice 5 CP-1 raporu (§4.2 orphan-prune analizi)

---

### A11. Tasarım kararlarının iteratif revizyonu

**Konum:** Yeni §X — "Pre-impl Visual Preview iteratif revizyon" (§5.4'ün uzantısı).

**İçerik:**

> **Onaylı tasarım kararlarının iteratif revizyonu.** Slice 2d.2'de Pre-impl Visual Preview + Platform Owner-onaylı D-FILTER-01 ("entry action replaces start circle in STV"), Slice 5'in derin discovery'siyle (Tarayıcı probe + AG üçlü tanı + repro-script) **yeniden değerlendirildi ve revize edildi**. Karar zinciri: SysML semantik (initial vs entry-action ayrı kavramlar) + standart uyumu + anlam netliği. Bu, Brief v1.5 §5.4'teki "subjektif SysML semantik kararlar Platform Owner'a devredilir" pattern'inin canlı revizyon örneğidir. Onaylı kararlar bile kanıt zincirini öğrenince revize edilebilir — ADR güncelleme (W5) süreciyle resmi kayıt alınır.

**Kanıt:** Slice 5 brief §1 + W5 ADR-005 D-FILTER-01 revoked notu

---

### A12. Conditional select (Prisma) attribute removal

**Konum:** §X yeni — "Security fix uygulama desenleri".

**İçerik:**

> **Prisma conditional select pattern.** Security fix'lerde alan-bazlı erişim kontrolü için Prisma'da `select: { field: includeFlag }` kullanılır — `includeFlag false` ise alan çıktıdan **tamamen çıkarılır** (null değil, undefined değil, **anahtar yok**). Slice 4 B1 örneği: `listMembers(startupId, includeEmail)` STARTUP_USER için user objesinde email anahtarını döndürmez. Tarayıcı smoke'da `'email' in user` = false ile doğrulandı.

**Kanıt:** Slice 4 W3 (startup-ops.ts:139) + Tarayıcı SMOKE-B Test 2 raporu

---

## B. Yeni Anti-Pattern'ler (§10.3'e ekle)

### B1. Anti-pattern #22 — Architect zihinsel modeli ↔ kod-gerçeklik farkı

**Konum:** §10.3 yeni anti-pattern numarası.

**İçerik:**

> **#22 — Architect zihinsel modeli kod-gerçeklikten farklı olabilir.** Brief yazımı sırasında Architect'in kafasındaki UX framing, kod yapısıyla birebir uyuşmayabilir. Slice 5 örneği: Brief §1'de "entry-action ve initial ayrı görseller, **2 ok**" yazıldı; AG kod-okumayla gerçek görsel "**1 ok** + entry içeride composition child" olduğunu gösterdi (`behaviorToSNode` mekanizması). Brief vizyonu doğru (ayrı kavramlar), ama framing imprecise. Düzeltme: implementation sırasında AG'nin kod-okuması Architect framing'ini düzeltir. Tedbir: brief'te "muhtemel görsel sonuç X olabilir, AG impl sırasında doğrulayacak" disclaimer kullan.

**Kanıt:** Slice 5 CP-1 raporu (§4.1 edge remap) + brief §1 framing

---

### B2. Anti-pattern #23 — Path range varsayımı imprecise

**Konum:** §10.3 yeni anti-pattern.

**İçerik:**

> **#23 — Path range varsayımı imprecise olabilir.** Architect brief'inde "X:N-M satırları kaldır" derken aralık fazladan kod içerebilir. Slice 5 örneği: Brief "view-filters.ts:162-216 entry-hide + remap bloğu kaldır" dedi; AG kod-okumayla aralığın `:180-196` reparent'ini içerdiğini ve **korunması gerektiğini** kanıtladı. Körü körüne aralık silme genel filter mantığını kırardı. Tedbir: brief'te aralık verirken **fonksiyonel blok ismi** ekle ("entry-hide bloğu" + "remap bloğu" gibi), AG yapısal sınırı kod-okumayla doğrular.

**Kanıt:** Slice 5 CP-2 raporu, "self-caught #1: :162-216 imprecise"

---

### B3. Anti-pattern #24 — Fixture vs prod uyuşmazlığı

**Konum:** §10.3 yeni anti-pattern.

**İçerik:**

> **#24 — Fixture-test yeşil ama prod'u temsil etmiyor.** Backend testleri (`end-to-end.test.ts`) fixture'a karşı yeşil olsa bile, fixture **gerçek prod model yapısını temsil etmeyebilir**. Slice 5 örneği: `end-to-end.test.ts:282` fixture'da `pseudo-initial__top` korunduğunu test ediyordu (test yeşil), ama gerçek prod modelinde top-level initial **yok**, sadece 2 sub-state initial var, ikisi de parent-entry-action'lı, ikisi de filter'a takılıyor. Test prod davranışını yakalayamıyordu. Tedbir: kritik fix sonrası repro-script ile gerçek prod modelinde de doğrula (A7 pattern).

**Kanıt:** Slice 5 brief §2.3 + repro-script raporu

---

### B4. Anti-pattern #25 — Selector hipotez tuzağı (false-negative chain)

**Konum:** §10.3 yeni anti-pattern.

**İçerik:**

> **#25 — Selector hipotez tuzağı (false-negative çürütme zinciri).** Slice 2d.2'de "DOM count = 0" gözlemi `[id*="pseudo-initial"]` selector'ı kullanmıştı; Slice 5 discovery'sinde Architect+AG bunu "pre-3a `data-node-id` yoktu = false-negative" diye varsaydı. Tarayıcı bonus probe'u (`oldSelector` vs `newSelector` ikisi de 0) bu **false-negative hipotezini de çürüttü** — selector yanlışlığı değil, gerçekten render eksikliği. Yani "false-negative" tahmini bir devralınan iddia daha. Tedbir: çürütme zincirlerinin her halkasını ayrı kanıtla, "false-negative" gibi düzeltme-tahmilleri de #21 disipline'ine tabi.

**Kanıt:** Slice 5 Tarayıcı probe (#1) bonus selector karşılaştırması

---

### B5. Anti-pattern #26 — Naming asimetrisi (cssClass ↔ data-node-id)

**Konum:** §10.3 yeni anti-pattern (yumuşak/bilgi notu).

**İçerik:**

> **#26 — Naming asimetrisi: SNode cssClass DOM'a yansımayabilir.** Renderer SNode'da `cssClasses: ['startnode']` üretir, DiagramViewer bunu `data-node-id` SVG group'una çevirir ama `class` attribute'una yansıtmaz. Tarayıcı smoke veya doc'ta `.startnode` selector'ı arayan kod **hiçbir element bulamaz**. Slice 5 SMOKE-A'da ortaya çıktı (3. yan-bulgu). Tedbir: spec/dokümantasyon yazarken renderer çıktı path'inin tam DOM tezahürünü doğrula (kod-okuma veya test).

**Kanıt:** Slice 5 Tarayıcı SMOKE-A raporu

---

## C. Architect-tarafı #21 Saga'sı (§5.4'e veya yeni §X olarak)

### C1. Yeni §X — "Architect-tarafı anti-pattern #21 alt-türleri"

**Konum:** §5.4 ("Subjektif SysML semantik") alt-bölümünden hemen sonra yeni alt-bölüm.

**İçerik:**

> **Architect-tarafı anti-pattern #21 alt-türleri.** Anti-pattern #21 ("devralınan iddiaya körü körüne güvenme") sadece sub-agent'a güvenmemek değil, **Architect kendi üretilen iddiaya** da tabidir. Slice 3+4+5 saga'sında 8+ Architect-tarafı #21 örneği tetiklendi:
>
> | Alt-tür | Örnek (Slice / kanıt) |
> |---|---|
> | **Port typo** | Slice 4 CP-3 protokolünde counter `:3003` (gerçek `:3002`) — AG canonical hatırlayıp düzeltti |
> | **Role varsayımı** | Slice 4 smoke planında "Muhlis SITE_ADMIN" — Tarayıcı JWT decode çürüttü |
> | **Format varsayımı** | Slice 4 brief'te role UPPER_SNAKE; gerçek lowercase ('admin'/'editor') |
> | **UI hipotezi** | Slice 4 SSO gap analizinde "UI string-match yapıyor"; AG kod: koşulsuz generic render |
> | **Görsel framing** | Slice 5 brief §1 "2 ok"; AG kod-okuma: 1 ok + içeride entry (#22) |
> | **Path range** | Slice 5 brief "162-216 kaldır" reparent içeriyordu (#23) |
> | **Golden path** | Slice 5 brief `test-fixtures/...` yanlış; gerçek `tests/fixtures/state-machine/sensor-systems/` |
> | **Mock factory varsayımı** | Slice 5 W4 mock-model cssClass destekliyor varsayımı; AG: yeni factory gerek |
> | **MOOT tahmini** | Slice 5 AG discovery "MOOT en olası"; Tarayıcı: render yok, gerçek bug |
> | **False-negative hipotezi** | Slice 5 "selector pre-3a yanlış" tahmini çürüdü (#25) |
>
> Disipline çıkarımı: Brief yazımı, plan oluşturma, hipotez üretimi — hepsi #21 disipline'ine tabi. Architect her kendi iddiayı path:line kanıtıyla doğrulamaya çalışmalı; doğrulayamadığında "varsayım, AG/Tarayıcı doğrulayacak" disclaimer'ı kullanmalı.

**Kanıt:** Slice 3+4+5 handover'larındaki §5 saga tabloları

---

## D. Multi-katman Kanıt Zinciri Pattern'i (§X yeni)

### D1. Yeni §X — "Multi-katman discovery zinciri"

**Konum:** §8 (Discovery → Brief Revision → Implementation) alt-bölümünden sonra yeni alt-bölüm.

**İçerik:**

> **Multi-katman kanıt zinciri.** Karmaşık atıf gerektiren durumlarda, tek bir discovery turu yetmez. Slice 5 saga'sı 6-katman kanıt zincirinin canlı örneği:
>
> 1. **Discovery** (AG statik kod-okuma): çelişen iddiaları kategorize et, hipotezleri listele
> 2. **Tarayıcı probe #1** (runtime gözlem): hipotezi doğrudan test et, sonuç sürpriz olabilir
> 3. **AG üçlü tanı** (α/β/γ): kalan hipotezleri katmanlara ayır, eleme yap
> 4. **Tarayıcı probe #2** (disambiguation): backend mi frontend mi sorusuna kesin cevap
> 5. **AG repro-script** (gerçek prod model): mekanizmayı pipeline'da pinle
> 6. **Implementation + Smoke** (fix kanıt üçgeni: kod-test-runtime)
>
> Her katman bir önceki sonucuna bağlı; brief yazımı **son katman sonrası** yapılır. Erken brief yazımı (anti-pattern #13) ile kaçınılır. Brief v1.5 §8.3 4-adım disipline'i (Discovery → Brief → Implementation → Close-out) bu saga'da **6-adım'a uzadı**.

**Kanıt:** Slice 5 saga toplamı (discovery → 2 probe → üçlü tanı → repro → smoke)

---

## E. Stale Notlar / Güncellemeler

### E1. §1 Test sayım güncellemesi (Slice 5 kapanışı)

**Konum:** §1 baseline rakamları.

**İçerik:**

> Slice 4 → Slice 5 progression: 1151 → 1154 (+3 web-client: `pseudo-initial.test.tsx`). 
> Production HEAD: `588c5b7` (Slice 5 kod) + `a90ff77` (close-out docs); lokal == origin == prod.

**Düzeltme:** Brief v1.5'teki test sayım not kalemini güncelle.

---

### E2. §2 PM2 reload pattern'i — diagram + api ayrı örnekler

**Konum:** §2.2 (PM2 reload disipline).

**İçerik:**

> İki PM2 reload örneği şimdi var (api ve diagram):
> - **api reload** (Slice 4 W1+W3 deploy): `pm2 delete api && pm2 start ecosystem.config.cjs --only api`
> - **diagram reload** (Slice 5 W1+W2 deploy): `pm2 delete diagram && pm2 start ecosystem.config.cjs --only diagram`
> Her ikisi de **restart DEĞİL, delete + start** — fresh process ile env değişikliklerinin yüklenmesi garanti.

**Düzeltme:** v1.5 §2.2'de tek api örneği vardı; diagram örneği ekle.

---

### E3. §4.1 Counter PRIMARY — port düzeltmesi

**Konum:** §4.1 (Counter telemetri).

**İçerik:**

> Counter endpoint: `/internal/renderer-stats` (diagram-service port `:3002`, **api-server `:3003` DEĞİL**). Bu Slice 4 CP-3 protokolünde Architect'in port typo'su yapıldığı için netleştirilmesi gereken bir kayıt — canonical hatırlatma.

**Düzeltme:** v1.5'te belki örtük; explicit hale getir.

---

### E4. §11 Önemli dosyalar — yeni dosyalar (Slice 4 + 5)

**Konum:** §11 (önemli dosyalar listesi).

**İçerik:** Aşağıdaki dosyalar ekle:
- `packages/api-server/src/routes/auth.ts:310` (Slice 4 W1)
- `packages/api-server/src/services/startup-ops.ts:139` (Slice 4 W3)
- `packages/api-server/src/routes/startups.ts:141` (Slice 4 W3)
- `packages/shared-types/src/api.ts:77` (Slice 4 W3, email opsiyonel)
- `packages/diagram-service/src/transformer/view-filters.ts:162` (Slice 5 W1+W2, D-FILTER-01 geri çekildi)
- `packages/diagram-service/tests/fixtures/state-machine/sensor-systems/expected-*-filtered.json` (Slice 5 W3 goldens)
- `packages/web-client/src/test-utils/mock-model.ts` (Slice 5 W4 `createMockModelWithClasses`)
- `packages/web-client/src/components/Diagram/pseudo-initial.test.tsx` (Slice 5 W4)
- `packages/diagram-service/scripts/reproduce-slice5-pseudo-initial.ts` (Slice 5 repro)
- `docs/adr/005-state-machine-renderer.md` (D-FILTER-01 Revision)

---

### E5. Anti-pattern #21 saga sayım (§10.3)

**Konum:** §10.3 #21 üst bilgisi.

**İçerik:**

> #21 saga toplam tetiklenme: **23** (Slice 3: 5 + Slice 4: 7 + Slice 5: 11). Architect-tarafı alt-türleri 8+ (§C1'deki tablo). Disipline 23 turun 22'sini yakaladı.

**Düzeltme:** v1.5'teki sayımı (Slice 4 sonrası 12'ydi) güncelle.

---

## F. Yapısal Notlar

### F1. Brief v1.5 → v1.6 commit mesajı önerisi

```
canonical ops: Brief v1.5 → v1.6 (Slice 3+4+5 saga deltas)

- 12 yeni canonical pattern (A1-A12): AG cross-verify, memory tarih-kapsamla, 
  Architect mikro-discovery, built artifact grep, HTTPS 302 workaround, 
  self-caught raporlama, repro-script regression-guard, combined evidence, 
  WS-frame inspect, item bağımlılık erken keşfi, tasarım iteratif revizyon, 
  Prisma conditional select
- 5 yeni anti-pattern (#22-#26): zihinsel model ↔ kod, path range imprecise, 
  fixture vs prod, selector false-negative chain, naming asimetrisi
- Architect-tarafı #21 alt-türleri tablosu (§C1)
- Multi-katman kanıt zinciri pattern (§D1)
- Stale notlar güncellendi (test sayım, PM2 örnekler, port typo, dosya 
  listeleri, #21 saga sayımı)
- ~150-200 satır delta, toplam ~1150-1200 satır
```

### F2. Numaralandırma çakışmaları

- A1-A12 yeni canonical pattern'ler v1.5'te numarasız "pattern" tarzında yazılmıştı; v1.6'da hepsini numaralı (§5.X.Y veya benzer) yapsan iyi olur, ama AG bunu kendi yapısal kararıyla halletsin.
- §10.3 anti-pattern numaraları zaten ardışık (#21 son numara); #22-#26 ekleme.

### F3. Cerrahi prensip

- v1.5'in mevcut bölümlerini **kaldırma, sadece ek yap**.
- Stale notları **güncelle, silme** (versiyon-içi izlenebilirlik için).
- Her yeni pattern'e **kanıt referansı** ekle (Slice N handover, dosya:satır, smoke raporu).
- "Brief v1.6 (2026-05-26)" yazım tarihi headerde belirt.

---

## G. AG İçin Final Talimat

Brief v1.5'i baseline al, aşağıdaki yönergeleri **sırasıyla cerrahi delta** uygula:

1. **A1-A12** (12 yeni canonical pattern) — uygun bölümlere ekle, her birine kanıt referansı koy
2. **B1-B5** (5 yeni anti-pattern) — §10.3'e #22-#26 olarak ekle
3. **C1** (Architect-tarafı #21 alt-türleri tablosu) — §5.4'ten sonra yeni alt-bölüm
4. **D1** (Multi-katman kanıt zinciri) — §8'den sonra yeni alt-bölüm
5. **E1-E5** (stale notlar güncellemesi) — ilgili bölümlerde inline update

Hedef satır sayısı: 1150-1200 (v1.5: 996, delta: +150-200).

Her yeni pattern için yazım stili v1.5'in mevcut canonical pattern'leri ile uyumlu olsun:
- Başlık (kalın, kısa)
- 2-4 cümle açıklama
- Slice X örneği (kanıt referansı)
- Tedbir/çıkarım (gerekirse)

Brief yazımı tamamlandıktan sonra:
1. Per-package build (etkilenmemeli ama disipline)
2. Pre-commit hook (1154 green)
3. Commit (explicit path, push yok — Architect kararı bekle)
4. Architect'e rapor (yeni satır sayısı + kalem özetleri)

— Architect Claude, 2026-05-26
