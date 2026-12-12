# SYSTEMODEL MBSE PLATFORM — HANDOVER DOKÜMANI

**Tarih:** 2026-05-28
**Hazırlayan:** Architect Claude (mevcut oturum)
**Devralan:** Architect Claude (yeni oturum)
**Durum:** Slice 6c Aşama 1 deploy edildi, **CP-3 görsel onay bekliyor** (Platform Owner görsel kontrolünden başlanacak)

---

## 0. İLK İŞ — YENİ SOHBET NE YAPMALI

**Platform Owner görsel kontrol yapacak.** interfaces.sysml'i tarayıcıda IV + GV view'larda açıp şunları doğrulayacak:
1. Spurious edge yumağı (14 edge interface def↔system part) gitti mi?
2. GV'de de aynı temizlik var mı (cross-view fix kanıtı)?
3. Def-local end'ler (usbC/usbA) interface def içinde doğru mu?
4. Def-internal edge'ler (a1↔pin4 vb.) korundu mu?
5. System-level (power_adapter.usbA ↔ device.usbC) doğru mu?

**Platform Owner cevabına göre:**
- **(A) Temizlendi + Aşama 2 kararı:** (iii) yeterli → Slice 6c kapanır / (i) veya (ii) → Aşama 2 yeni impl
- **(B) Hâlâ sorun:** Kök neden turu (ama CP-1 headless kanıtı 14→0 güçlü, beklenmiyor)

Görsel onaydan sonra **Brief v1.6 revizyonu** sırada (10+ canonical pattern birikti — aşağıda liste).

---

## 1. ROL & ORKESTRASYON

**Architect Claude (sen, yeni oturum):** Strateji, brief yazımı, checkpoint onayları, kök neden analizi. claude.ai'da çalışıyorsun.

**Üçlü orkestrasyon:**
- **claude.ai (Architect):** Strateji + brief + onay (sen)
- **AG (Claude Code):** Kod + deploy. Repo `C:\SysteModel` ↔ prod `/opt/systemodel`. Commit + push + Hetzner deploy yapıyor
- **Tarayıcı Claude:** Browser QA, DOM ölçümleri, görsel re-probe

**Platform Owner:** Muhlis Çevik (Türkiye, METU aerospace, MBSE odaklı). Türkçe konuşuyor. **Şu anki odağı: VERİMLİLİK.** Mikro-kararlarla yorulmak istemiyor — Architect makul varsayımları alıp ilerletmeli, sadece gerçek ürün-kararı gereken noktada durmalı. Platform Owner deploy timing'i kendi kontrolünde tutuyor ("canlıya istediğin zaman alabilirsin").

**İletişim dili:** Türkçe.

---

## 2. PROJE TEKNİK ZEMİNİ

**Ürün:** Systemodel (systemodel.com) — SysML v2 tabanlı MBSE modelleme platformu. AI-destekli SysML v2 editing, MCP server entegrasyonu var.

**Repo:** github.com/mhlscvk/mbse-tool, **master-based** (tüm slice'lar master'da, working branch master).

**Prod:** Hetzner `root@65.109.134.254`, repo `/opt/systemodel`
- PM2 process'leri: **`diagram`** (id 9 — DİKKAT: `diagram-service` değil, sadece `diagram`), `api`, `lsp`
- Counter: `:3002/internal/renderer-stats` (PRIMARY port 3002, :3003 YOK)
- NGINX: SPA static serve `/opt/systemodel/packages/web-client/dist` (frontend deploy = rebuild yeterli, PM2 restart gerekmez)
- **Backend deploy (parser/diagram-service):** `pm2 restart diagram` GEREKLİ

**Paket yapısı:**
- `packages/shared-types/src/diagram-ir/` — per-view IR şemaları
- `packages/diagram-service/src/parser/sysml-text-parser.ts` — SysML v2 parser
- `packages/diagram-service/src/rendering/<view>/` — per-view renderer (state-machine, interconnection)
- `packages/diagram-service/src/transformer/bdd-transformer.ts` — LEGACY (henüz porto edilmemiş view'lar burayı kullanıyor: GV, AFV, vb.)
- `packages/diagram-service/src/transformer/view-filters.ts` — view filtreleri
- `packages/web-client/src/components/Diagram/DiagramViewer.tsx` — frontend (SModel → DOM, snap + edge routing — TÜM view'lar paylaşıyor)

**Deploy emsali (Slice 6a/6b/6c'den öğrenilen):**
- Frontend değişiklik (web-client): git pull + `pnpm -F web-client build`, PM2 dokunulmaz (NGINX static)
- Backend değişiklik (parser/diagram-service): git pull + `pnpm -F shared-types build && pnpm -F diagram-service build` + `pm2 restart diagram`

---

## 3. STRATEJİK MİMARİ KARARLARI (KALICI)

**Strangler-fig porto stratejisi:** Legacy `bdd-transformer.ts` view-by-view yeni state-machine-style mimariye taşınıyor. Tüm view'lar porto edilince legacy silinir.

**[DECISION] Per-view IR + renderer (α):** Her view kendi semantik IR + renderer'ını yazar. Platform Owner kararı (sürdürülebilirlik — view'lar bağımsız evrim). Bileşik IR reddedildi.
- State-machine: structured semantik IR (Bug-SM-01 unrepresentable yapma amacı)
- Interconnection: passthrough IR (filtered AST projeksiyonu, ham id, semanticRef YOK)
- Her view IR amacına göre tasarlanır, state-machine körü körüne kopyalanmaz

**[DECISION] Paylaşılan katmanlar:** Renderer'lar per-view ayrı AMA:
- Frontend `DiagramViewer.tsx` (SModel→DOM) — paylaşılan
- Parser `sysml-text-parser.ts` — paylaşılan
- Bu katmanlardaki fix'ler tüm view'ları etkiler (Slice 6c parser fix = IV+GV+AFV+STV otomatik düzelir)

**Checkpoint disiplini:** Her slice Adım 0 keşif → CP-1 (IR/kök neden) → CP-1.5 (ara, opsiyonel) → CP-2 (suite) → CP-3 (deploy + görsel/Tarayıcı, BLOKLAYICI).

---

## 4. SLICE 6 SAGA — TAM DURUM

### Slice 6a — Interconnection View Porto ✅ KAPALI
- **Commit:** `33f04d8` (porto W1-W5 `8b002dc` + PO fixtures `33f04d8`)
- Pure refactor, byte-identical. Legacy IV → yeni `rendering/interconnection/`
- Teslimat: `shared-types/diagram-ir/interconnection.ts` + `rendering/interconnection/{transformer,renderer,index}.ts` + wiring + differential oracle test
- **CP-1.5 sapması:** `resolveInheritedAttributes` IV no-op (empirik), atlandı + guard test
- **Per-view IR id kararı:** Ham parser id, semanticRef YOK (state-machine'den bilinçli sapma)
- **expected-ir.json atlandı:** IR non-deterministic, SModel golden + differential yeterli
- Flag YOK — doğrudan rollout, byte-identical kanıtı + Platform Owner görsel onay
- Fixture: basic/multi-port/conjugated/inheritance (self-author) + po-conjuge/po-flows/po-interfaces (gerçek modeller)

### Slice 6b — Frontend Kalibrasyon (K1+K2.2) ✅ KAPALI
- **Commit:** `2a6fd8a` (W3' `f6701ac` + W2'+W4 `2a6fd8a`)
- **K2.2 (port konum bug):** ✅ ÇÖZÜLDÜ — `DiagramViewer.tsx` snap loop iki-pass, pin'leri (parent,side) grupla + min-gap(20) dağıt. Pure helper `pin-distribution.ts` + 9 test
- **K1 (edge yol çakışması):** ✅ ÇÖZÜLDÜ — `offset===0` (unique) orthogonal route korunur (identity), `offset!==0` (bundled) fan-curve. Kök neden: dotted-path collapse (parser `usbC.a1`→`usbC`)
- **Adım 0 hipotezi çürüdü:** "K1 ⊂ K2.2" yanlıştı, Adım 0' mikro-discovery ile gerçek mekanizma bulundu (A12 hipotez çürümesi pattern)
- Tarayıcı CP-3: K1=0, K2.2=0, cross-view regresyon=0, BONUS GV'de K1 12→0
- **Identity-by-construction:** Çakışmasız durumda no-op → cross-view safety matematik garanti

### Slice 6c — Interface Def/Usage Ayrımı 🔄 AŞAMA 1 DEPLOY EDİLDİ, CP-3 BEKLİYOR
- **Commit:** `73fd108` (parser fix + 2 golden + 1 test + Adım 0 doc)
- **Sorun (Bug-IV-DEF-USAGE-01):** Platform Owner CP-3.c görselinde tespit etti — `interface def TypeA_to_TypeC` iç port'ları ile `system` part usage'ları arasında KODDA OLMAYAN 14 edge çiziliyor (`usbC.a1 → converter.a1` gibi). Semantik yanlış (tanım↔kullanım köprüsü)
- **Kök neden (Adım 0 — AG headless probe):** İKİ COUPLED PARSER BUG:
  - **Bug-A:** `end <name> : <Type>` deklarasyonları sıfır node üretiyor (parser sessizce atıyor)
  - **Bug-B:** `resolveType:514` flat global, scope-blind → `usbC` def-local yokken system-level `device.usbC`'ye bağlanıyor
- **Aşama 1 fix (DEPLOY EDİLDİ):**
  - W1: end handler (named + anonim + conjugate `~`). Anonim ends per-def synth name (end1, end2 — tip-çakışması önleme)
  - W2: scope-aware resolver — `findOwnerDef(match.index)` → def-local lookup first, global fallback. Outside-def identity
  - W3: golden re-gen (po-interfaces 98→102, po-flows 29→33, diğer 5 değişmedi)
  - W4: 8 yeni parser test
- **CP-1 empirik kanıt:** spurious 14→0, def-local end'ler oluştu, system-level korundu, anonim ends çalışıyor
- **CP-2:** Suite 1193 yeşil (345 + 704 + 144)
- **Fix katmanı:** PAYLAŞILAN PARSER → IV+GV+AFV+STV otomatik düzelir (cross-view etki İSTENİR, bug zaten cross-view)
- **⏳ CP-3 BEKLİYOR:** Platform Owner görsel onay (interfaces.sysml IV+GV)

### Slice 6c Aşama 2 — ERTELENDİ
- Aşama 1 (parser fix) hijyenik zemin kurdu. Aşama 2 = MagicGrid görsel gösterim tercihi
- Platform Owner CP-3 sonrası karar verecek:
  - **(iii):** Aşama 1 doğal sonucu yeterli → Slice 6c kapanır (sıfır ek iş, en verimli)
  - **(i):** IV'de interface def container kaldır, sadece usage göster (MagicGrid Referans 2 — system + usbA↔usbC + tip label + kesikli «interface»)
  - **(ii):** Def'i görsel ayır (MagicGrid 2-view, orta-büyük iş)
- **MagicGrid referans görseller** Platform Owner pasladı (handover'a eklenemez ama şu yapıda):
  - Image 1: interface def kendi view'ı (converter + iki end + iç connect'ler, conjugate `^` prefix)
  - Image 2: system part view (power_adapter↔device, usbA↔usbC, tip label `: TypeA to TypeC`, kesikli `«interface»` usage)

---

## 5. SUITE DURUMU

**Mevcut: 1193 yeşil** (api-server 345 + diagram-service 704 + web-client 144)
- Slice 6a öncesi: 1154
- +16 IV porto + 6 PO fixture + 9 pin-distribution + 8 parser interface-ends = +39

**Rollback noktaları:**
- Slice 6a öncesi: `49653c7`
- Slice 6a kapanış: `33f04d8`
- Slice 6b kapanış: `2a6fd8a`
- Slice 6c Aşama 1: `73fd108` (mevcut HEAD)

---

## 6. BRIEF v1.6 REVİZYONU — BEKLEYEN (10+ CANONICAL PATTERN)

Slice 6 saga'sından biriken emsaller. **Slice 6c kapandıktan sonra** tek seferde Brief v1.6'ya entegre edilecek (her tur yeni ekleniyordu, toplu daha verimli).

**Slice 6a (5):**
1. **A12** — Brief talimatı vs amaç sapması (CP-1.5: resolveInheritedAttributes no-op kanıtı → atlama)
2. **§5.7 #22.3** — Cross-view IR pattern aktarımı yasak (state-machine IR ≠ IV IR)
3. **§5.7 #22.4** — Cross-view davranış varsayımı yasak (her view filter farklı, empirik kontrol)
4. **§10.4** — Test mimarisi view IR amacına göre (structured = expected-ir.json değerli; passthrough = SModel golden yeterli)
5. **§5.7 #21.X** — Architect-tarafı deploy varsayım tuzağı (process name `diagram` vs `diagram-service`, log line varsayımı, pm2 restart gereği, flag varlığı — hepsi AG'den doğrulatılmalı)

**Slice 6b (3):**
6. **A12 hipotez çürümesi** — Hipotez kur, empirik test et, çürürse kör yeni hipotez kurma → re-discovery yap. Brief orijinal planına dönüş kanıt-yönelimli
7. **Browser brief DOM selektör pre-flight** — Architect DOM selektörlerini varsaymasın (systemodel.com `data-node-id="usage__X_Y"`, `def__X`, `pkg__X` şeması). Tarayıcı pre-flight adapte eder, probe library sabitlenmeli
8. **Identity-by-construction** — Cross-view fix'ler çakışmasız durumda no-op olmalı → cross-view safety matematik garanti. Pure helper'a çıkar + identity case unit test

**Slice 6c (2+):**
9. **Parser-level cross-view fix** — Sorun en alt katmanda (parser) olabilir; rendering mükemmelken girdi kirli olabilir. Headless probe ile parsed model doğrula. Paylaşılan parser fix = tüm view'lar otomatik düzelir (cross-view etki istenir)
10. **Golden re-gen bilinçli baseline** — Parser/transformer fix golden'ları kırar; bu regresyon değil, doğru-yönde baseline değişikliği. Differential oracle korunur (her iki taraf yeni parser). Commit mesajında "intentional baseline change, NOT regression" net

---

## 7. AG DİSİPLİN DURUMU

**Olgunluk seviyesi 5** (önceki Architect handover'ında 4'tü, Slice 6 boyunca 5'e yükseldi).

AG'nin tutarlı uyguladığı pattern'ler:
- **§5.6 A6 self-caught:** Sorunu yaşamadan ÖNCE yakalama (deploy log line varsayımı, pm2 restart gereksizliği, anonim end naming çakışması)
- **A12:** Brief talimatından sapma için empirik kanıt + öneri paketi
- **Adım 0 mikro-discovery:** Hipotez çürümesini dürüstçe kabul + re-discovery
- **Headless probe:** Browser'a gitmeden parsed model'de kanıt (Slice 6c kök neden)
- **Pure helper extraction:** Test edilebilirlik (pin-distribution.ts)
- **Deploy inisiyatifi almama:** Canlı değişiklik = Platform Owner kararı

AG'ye güven yüksek. Brief'in AMACINI yorumluyor, sadece talimatı takip etmiyor.

---

## 8. ÖNEMLİ FIXTURE'LAR (3 GERÇEK MODEL)

`packages/diagram-service/tests/fixtures/interconnection/`:
- **po-conjuge/model.sysml** — 4 edge türü minimal (connection/interface/flow/binding + conjugate `~portDef1`)
- **po-flows/model.sysml** — vehicle interconnection, `interface def 'Fuel Interface'` ANONİM end'ler (`end : Outlet; end : ~Outlet;`), `ref flow`/`ref binding`
- **po-interfaces/model.sysml** — USB-A/USB-C/TypeA_to_TypeC, converter, multi-port + nested interface connect. EN ZENGİN model, K1/spurious edge testlerinin ana kaynağı

Bu üçü hem differential oracle hem Tarayıcı re-probe'da kullanıldı.

---

## 9. ÇÖZÜLMEMİŞ 🔍 (BİLİNEN GAP'LER)

- **Dotted-path leaf resolution:** `usbC.a1` parser'da `usbC`'ye collapse oluyor. Slice 6b K1 fix kompanse ediyor. Eğer Aşama 2'de `usbC.a1` sub-port gösterimi istenirse ayrı slice (Slice 6d?)
- **Connection def end desteği:** Kod yolu var (kind kontrolünde ConnectionDefinition dahil) ama fixture yok, test yok. İleride connection def end'li model çıkarsa test eklenir
- **interfaces IV edge label çakışma 6→4:** Sıfır değil (Slice 6b sonrası). Bloklayıcı değil, gelecek
- **AFV fixture eksikliği:** Slice 6b CP-3'te SensorSystem AFV bulundu (28 node) ama CP-1.5 baseline'ı yok
- **Probe varyant tutarsızlığı:** `with-text` vs `any-path` edge sayımı — probe library tek varyanta sabitlenmeli

---

## 10. OUTPUT DOSYALARI (Bu Oturumdan)

Tüm brief/rapor/onaylar `/mnt/user-data/outputs/`'ta. Slice 6c serisi:
- `phase2_slice6c_discovery_brief.md`
- `phase2_slice6c_asama1_impl_brief_v1_0.md`
- `phase2_slice6c_cp2_onay_deploy.md`
- (AG tarafında: `claude_md_files/phase2_slice6c_adim0_kesif.md`)

Slice 6a/6b serisi de aynı dizinde (kapanış raporları, CP onayları, browser brief'leri).

---

## 11. SONRAKİ ADIMLAR (ÖNCELİK SIRASI)

1. **🔜 ŞİMDİ:** Platform Owner görsel kontrol (interfaces.sysml IV+GV) → CP-3 onay/red
2. **CP-3 sonrası:** Aşama 2 kararı (iii/i/ii) — Platform Owner görsel tercihi
3. **Slice 6c kapanış** (Aşama 2 (iii) ise hemen, i/ii ise yeni impl sonrası)
4. **Brief v1.6 revizyonu** — 10+ canonical pattern toplu entegrasyon
5. **Slice 7 önceliklendirme** — sonraki view porto adayı (general view? Faz 2 ana gövdesi). Veya Aşama 2 (i)/(ii) eğer Slice 6c'de seçildiyse

---

## 12. PLATFORM OWNER İLETİŞİM NOTU

- Türkçe konuşuyor
- Şu an **yoruldu**, uzun saga oldu. Yeni sohbette taze başlangıç
- **Verimlilik odağı** — mikro-kararlarla yorma, makul varsayımları al, sadece gerçek ürün-kararında dur
- Deploy timing kendi kontrolünde
- Görsel onay + ürün gösterim tercihleri (Aşama 2 gibi) onun domain'i — Architect seçenek sunar, o seçer
- MagicGrid'i referans alıyor ama birebir benzemek şart değil ("yeterince temiz" olması yetebilir)

---

**Yeni oturum buradan başlar: Platform Owner interfaces.sysml görsel kontrolünü yapacak, sonucu paslayacak. Architect (sen) CP-3 onay/red + Aşama 2 kararını yönetir.**

— Architect Claude (mevcut oturum kapanış)
