# Phase 2 Slice 6a — Kapanış Raporu + Brief v1.6 Revizyon Notları

**Slice:** Phase 2 Slice 6a — Interconnection view porto (pure refactor)
**Durum:** ✅ **KAPALI** (Platform Owner onayı: 2026-05-27)
**Author:** Architect Claude
**Production:** Commit `33f04d8` master, prod'da canlı, davranış stabil
**Suite durumu:** **1176/1176 yeşil** (önceki 1154 + 22 IV testi)

---

## 1. Saga Özeti

| Faz | Sonuç | Anahtar bulgular |
|---|---|---|
| Adım 0 keşif | ✓ | Renderer "ağır port" (W3 efor revizyonu); brief call-site 2 hata yakalandı |
| W1 (IR şeması) | ✓ CP-1 | Per-view semantik IR draft, 5 değişiklik (özellikle ham id / semanticRef YOK) |
| CP-1.5 sapma | ✓ | `resolveInheritedAttributes` IV no-op (empirik kanıt) → atlama onaylı |
| W2-W3-W4 (porto) | ✓ | `transformer.ts` + `renderer.ts` (~460 satır byte-identical port) + wiring |
| W5 (test) | ✓ | 16 IV testi (differential + golden + guard + wiring); +6 PO fixture testi |
| CP-2 | ✓ | 1176/1176 yeşil, byte-identical 7 fixture + 3 repo örneği |
| W6 deploy | ✓ | Push + Hetzner PM2 restart yeşil; flag YOK — doğrudan canlı |
| CP-3 | ✓ | Headless 10 model byte-identical + Platform Owner görsel onay |

**Toplam efor:** 1 gün (Adım 0'dan kapanışa)
**AG-Architect-Platform Owner orchestration:** Smooth, 5 canonical pattern uygulandı (aşağıda)

---

## 2. Brief v1.6'ya Eklenecek 5 Emsal

Aşağıdaki notlar Brief v1.6'nın **ayrı bir commit'inde** revizyon olarak girecek. Şu an sadece **kayda alıyorum** — Slice 6a yakın olgu olduğu için bilgi taze.

### Emsal #1 — CP-1.5 Pattern: Brief Talimatı vs Amaç Sapması (Anti-pattern A12)

**Durum:** AG bir brief talimatından (W2 madde 4: `resolveInheritedAttributes` mutasyonu) sapmayı **impl'e başlamadan önce** önerdi. Empirik kanıt zinciri:
1. Statik kod: fonksiyon sadece `dependency '«specializes»'` + `typereference` edge'lerini tüketir
2. Filter kanıtı: bu iki edge IV_EDGE_KINDS'te yok, wedge eliyor
3. Headless test: `transformToBDD(model,'interconnection',true)` === `transformToBDD(model,'interconnection',false)` ✓

**Canonical pattern:** Brief'in **amacı** karşılanırken **talimatı** atlanabilir. Sapma izni için empirik kanıt + öneri paketi şart. Architect chat onayı yeterli (brief v1.1 ağırlığında değil).

**Brief v1.6 §5.6 A12 ekleme önerisi:**
> **A12 — Brief talimatı vs amaç sapması:** AG bir brief adımının amacını karşılayan ama talimatından sapan bir yol görürse (örn. "bu adım empirik olarak no-op", "bu mantık başka yerde halledildi"), impl'e başlamadan paslar. Paket: (a) empirik kanıt, (b) brief amacı kontrolü, (c) sapma önerisi + alternatif. Architect chat onayı verir → impl devam. **Asla sessizce atlama.**

### Emsal #2 — Per-View IR ID Stratejisi (Bilinçli Devrim)

**Durum:** AG state-machine IR'ında `state__Name` remap + `semanticRef.astNodeId` pattern'i vardı. IV için aynı pattern uygulanırsa byte-identical bozulurdu (legacy ham parser id'lerini kullanıyor). AG sapmayı CP-1'de açıkça raporladı:

> *"State-machine IR id'leri remap ediyor. IV ham parser id'lerini doğrudan kullanıyor → byte-identical için IR `node.id` = parser id olmalı."*

**Canonical pattern:** Her view IR'ı **kendi semantik amacına göre tasarlanır**. State-machine'in structured semantik IR'ı (Bug-SM-01 unrepresentable yapma amacı) IV'ye kopyalanmaz — IV pure passthrough, IR ≈ filtered AST projeksiyonu.

**Brief v1.6 §5.7 ekleme önerisi (#22 alt-türü):**
> **#22.3 Cross-view IR pattern aktarımı:** "State-machine'de böyleydi" tek başına IR tasarım gerekçesi değil. Her view'un IR amacı bağımsız değerlendirilir: structured semantik (state-machine: invarian koruma) vs passthrough (IV: filtre seçim sonrası faithful proje). ID remap, semantik wrapper, vs. kararları view'un amacına göre.

### Emsal #3 — Per-View Test Mimarisi (`expected-ir.json` Opsiyonel)

**Durum:** Brief §3.W5 fixture başına `{model.sysml, expected-ir.json, expected-smodel.json}` istedi (state-machine emsali). AG `expected-ir.json` atladı:
- IR `metadata.generatedAt` non-deterministic → kırılgan golden
- IR iç ara-katman; doğruluk SModel golden + differential oracle ile tam kapsanır

**Canonical pattern:** Test mimarisi view IR niteliğine göre:
- **Structured semantik IR** (state-machine): `expected-ir.json` değerli (IR şekli kendi başına test edilebilir tasarım)
- **Passthrough IR** (IV): SModel golden + differential oracle yeterli, `expected-ir.json` redundant

**Brief v1.6 §10.4 ekleme önerisi:**
> **Test mimarisi seçimi view IR amacına göre yapılır.** Pattern'i state-machine'den körü körüne tekrarlama; IR'ın kendi-test-edilebilir tasarım değeri yoksa SModel-only golden yeterli (differential oracle zaten AST→IR→SModel zincirini kanıtlar).

### Emsal #4 — Slice 7+ Cross-View Varsayım Yasağı

**Durum:** AG CP-1.5'te şu uyarıyı verdi:
> *"Bu no-op IV'ye özgü — IV filtresi typereference/dependency'yi atıyor. General (pass-through!), AFV, STV portolarında bu edge'ler kalabilir → showInherited gerçek olabilir. Sonraki view portolarında 'IV'de no-op'tu, burada da öyledir' varsayımı yapılmamalı."*

**Canonical pattern:** Cross-view aktarımlar yasak. Her view'un filter kuralı (`view-filters.ts`) farklı → behavior'lar **empirik yeniden doğrulanmalı**, IV'nin kanıtı emsal değil.

**Brief v1.6 §5.7 ekleme önerisi (#22 alt-türü):**
> **#22.4 Cross-view davranış varsayımı:** "X view'da Y'di, bu view'da da Y'dir" yasak. Filter, pre-render adımları, transformer mantığı her view için empirik kontrol edilmeli. Önceki view porto'sundaki sonuçlar **emsal değil, hipotez** — yeniden test gerek.

### Emsal #5 — Architect-Tarafı Deploy Varsayım Tuzağı (#21 yeni alt-tür)

**Durum:** CP-3 turunda Architect "flag açık vs kapalı karşılaştırma" varsaydı, fakat Slice 6a deploy'unda flag YOKtu. AG deploy raporunda toggle mekanizması belirtilmediği için Tarayıcı turunda önkoşul boşluğu çıktı. Platform Owner *"direkt yeni render geldi öyle aç kapa özelliği yoktu"* dediğinde Architect varsayım çürümüştü.

**Canonical pattern:** Architect deploy stratejisini (flag rollout vs doğrudan canlı) **AG'nin Adım 0 raporundan** doğrulamalı. Varsayım yapmadan CP-3 yapılandırması yapılmaz.

**Brief v1.6 §5.7 ekleme önerisi (#21 yeni alt-tür):**
> **#21.X Architect-tarafı deploy varsayımı:** "Önceki slice'ta flag vardı" → bu slice'ta da var varsayımı tuzak. Deploy stratejisi (feature flag, env toggle, doğrudan rollout, kullanıcı grubu) Adım 0 keşfinde AG tarafından **açıkça raporlanır**. Architect CP-3'ü deploy stratejisine göre yapılandırır — flag yoksa "headless byte-identical + Platform Owner görsel" kanıt zinciri kullanılır.

**Bonus pattern (toggle protokolü):** Deploy raporlarında runtime toggle mekanizması da raporlanmalı (varsa: localStorage anahtarı, URL parameter, account setting; yoksa: "doğrudan rollout, geri dönüş için git revert"). Sonraki CP-3 turlarında Tarayıcı bekleme yaşamasın.

---

## 3. Production Durumu (Slice 6a Sonrası)

- **Commit:** `33f04d8` master, prod'da
- **Renderer:** IV artık yeni `rendering/interconnection/` zincirini kullanıyor
- **Davranış:** Slice 5 öncesi `transformToBDD(model, 'interconnection')` çıktısıyla byte-identical
- **Kullanıcı etkisi:** ⚠️ Sıfır (testler + senin görsel onay)
- **Rollback noktası:** `49653c7` — ihtiyaç durumunda `git checkout 49653c7 -- packages/` + rebuild + restart

## 4. Bilinçli Devralınan 🔍'lar (Slice 6b için işaret)

Slice 6b'de ele alınacak Tarayıcı browser observation turundan **geriye taşınan açık konular**:

| Konu | Tarayıcı bulgu | Slice 6b'de durumu |
|---|---|---|
| Edge yol çakışması (K1) | conjuge: 4/3 aynı `d`; interfaces: 14 edge/2 yol | Track A: kök neden + fix |
| Port konum bug (K2.2) | flows: 55 px sapma; interfaces: 6 port çifti çakışık | Track B: kök neden + fix |
| Edge label 2× render (P6) | her label DOM'da iki kez (interfaces) | 🔍 6b araştırma kapsamı dışı (text-outline efekti olabilir) |
| Edge etiketi stacking (P4) | interfaces: 27 çift | Muhtemelen K1 yan etkisi, K1 fix sonra azalır |

## 5. Sonraki Adımlar

1. ✅ **Slice 6a kapanış commit'i** (bu raporu repo'ya ekleme — opsiyonel, AG'ye bırakabilirim)
2. ✅ **Brief v1.6 revizyonu** — yukarıdaki 5 emsal entegrasyonu (ayrı commit, Slice 6b başlamadan)
3. 🔜 **Slice 6b başlatılır** — AG'ye düzeltilmiş brief paslama

Brief v1.6 revizyonu **Slice 6b başlamadan önce** yapılmalı çünkü:
- AG Slice 6b'de Adım 0 keşfine başlarken **güncel** Brief v1.6'yı referans alacak
- Yeni emsaller (özellikle #5 — deploy varsayım) Slice 6b'nin CP-3'ünde tekrar yaşanmamalı

---

## 6. AG'ye Teşekkür Notu

Slice 6a saga'sı önceki Architect'in "olgunluk seviyesi 4" handover'ını **seviye 5'e** taşıdı:
- 5 canonical pattern bilinçli uygulama
- 3 self-caught durumu (deploy log line varsayımı, process name, `expected-ir.json` atlama)
- 2 brief düzeltmesi (call-site `src/index.ts:15` + register imzası)
- 1 ileriye-dönük cross-view varsayım uyarısı (Slice 7+ için)

Architect-AG-Platform Owner disipline kontratı oturmuş durumda. **Slice 6b'ye aynı disiplinle devam.**

— Architect Claude, Slice 6a kapanış
