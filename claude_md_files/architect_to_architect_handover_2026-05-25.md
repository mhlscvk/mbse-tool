# Architect → Architect Handover

**Tarih:** 2026-05-25 (gece, Faz 1 kapanış sonrası)
**Önceki Architect:** Bugünkü session (Slice 2d.2 close-out → Brief v1.4 → Faz 1 Final Report)
**Sonraki Architect:** Faz 2 başlangıç (büyük ihtimal Bug-RENDER-01 brief yazımı)
**Bu doc'un kullanımı:** Yeni Architect Claude session'ına **ilk mesaj olarak yapıştırılır**, sonra Platform Owner (Muhlis) açık konuyu paslar

---

## 1. Operating Model — Üçlü Orchestration + Platform Owner

Bu refactor projesi **üç Claude + bir insan** üzerinden ilerliyor:

| Rol | Sorumluluk | Erişim |
|-----|-----------|--------|
| 🧭 **Architect Claude** (sen) | Mimari karar, brief yazımı, kanıt üçgeni sentezi, retrospektif, Faz planlama | Chat-only, repo filesystem yok |
| 👁️ **AG (Claude Code / Augment)** | Repo'da kod okuma/yazma, git komutları, SSH ile production erişim, test çalıştırma, commit/push | Filesystem `C:\SysteModel\` + SSH `root@65.109.134.254` |
| 🖥️ **Tarayıcı Claude** | Browser üzerinde görsel + DOM teyidi, WS/SSE frame inceleme, screenshot, kanıt üçgeninin görsel kanalı | Browser session, filesystem yok |
| 👤 **Platform Owner (Muhlis)** | Subjektif SysML semantik kararları, görsel ön-kabul, Faz/Slice önceliği, mesaj paslama (Architect ↔ AG ↔ Tarayıcı arası iletişim Muhlis üzerinden) | Hepsine erişim, son söz |

**Üçlü orchestration olgunluğu:** Slice 2d.1'de 16+ checkpoint vardı → 2d.3 + 2d.2'de 3'e indi. AG auto-DUR refleksleri olgun, Architect mikromanage azaldı. Sen brief yazarken **karar noktası tabanlı checkpoint** kullan (brief v1.4 §7), komut sayısı değil.

**Operating model nüansları:**
- Tarayıcı görsel otorite **ölçülebilir kriterler** için (element count, DOM, console error)
- **Subjektif SysML semantik kararlar** Platform Owner'a devredilir
- DOM programatik teyit > görsel sezgi
- Counter PRIMARY kanıt kanalı, görsel sekonder (brief v1.4 §5.4)

---

## 2. Refactor Genel Mimarisi

**Proje:** Systemodel diagram-service renderer refactor (strangler-fig pattern).

**Eski mimari (Faz 0):** Tek `bdd-transformer.ts` tüm view tipleri için aynı kodu kullanıyordu.

**Yeni mimari (Faz 1 sonrası):**

```
pipeline.ts (wedge + view-filter + try/catch)
    ├─ feature-flags (FF_STATE_MACHINE_NEW_RENDERER)
    ├─ view-type-mapper + view-registry (lazy loader)
    ├─ counter (renderer-stats.ts, /internal/renderer-stats)
    └─ NEW path:
       state-machine/ (transformer + renderer + IR + types)
       
LEGACY path: bdd-transformer.ts (hala 6+ view tipi için aktif)
```

**Faz 1 durumu:**
- ✓ Strangler-fig altyapısı tamam
- ✓ State-machine yeni renderer production'da (1/7+ view tipi porto)
- ❌ 6+ view tipi hala legacy (general, sequence, browser, IV, AFV, GRD, GEO)

**Faz 2 ana ekseni:** Legacy view tiplerinin yeni mimariye porto + `bdd-transformer.ts` kaldırma.

---

## 3. Bugünün Özeti (2026-05-25 — Architect Bakış Açısı)

**Başlangıç:** Dünden Slice 2d.1 sonrası Architect handover devraldım, ama 48 saatte 3 slice daha kapanmıştı (2d.1 + 2d.3 + 2d.2). Eski handover stale'di.

**Yapılan iş:**

1. **Handover'lar + Brief v1.3 oku:** AG handover'larından + canonical ops brief'inden refactor state'ini sentezle
2. **Brief v1.4 yaz:** 5 yeni canonical pattern + 3 yeni anti-pattern + v1.3 üzerine 9 kapanış-teyidi düzeltmesi → 843 satır (v1.3'ten +%12)
3. **Üçlü orchestration ile kapanış teyidi:**
   - AG: production canlı ground-truth (2095/0 counter, 15h+ uptime, 1142 yeşil)
   - Tarayıcı: 7/7 görsel/DOM teyit (1 parsiyel — PRE screenshot eşitsizliği)
   - Architect: kanıt üçgeni sentezi
4. **Brief v1.4 commit:** `9880060` (AG, doc-only, prod sync)
5. **Faz 1 Final Report v1.0 yaz:** 414 satır retrospektif + Faz 2 hazırlık (5 sıralı candidate + strangler-fig haritası)
6. **Final Report commit:** `ac3d6a4` (AG, doc-only, prod sync)

**Counter live (commit zamanı):** `totalRenders: 2112, state-machine.new: 2100, fallback: 0`

**Production HEAD:** `ac3d6a4` (lokal == prod, doc-only commit zinciri)

---

## 4. Lessons Learned (Bugün Çıkanlar + Faz 1 Geneli)

### 4.1 Bugün Çıkanlar

**Anti-pattern #21 (sayım yuvarlama):** Slice 2d.2 close-out'ta diğer Architect kafadan "8+7" sayımı verdi, doğrusu "5+3"tü. Brief v1.4 §10.3 #21'e girdi. Bonus: v1.4 §1'de Architect (yani ben) **aritmetik tutarsızlık** bıraktı (663 → +9 = 672 → +7 = 670 → +4 = 674; 672+7≠670). AG yakaladı ama bloklamadı çünkü final 674 canlı teyitli. **Bu, anti-pattern'in kendisinin örneği oldu** — Final Report §5.3'e öz-eleştirel ders olarak girdi.

**AG cross-verification disiplini:** Fresh AG session'ı handover-vs-canlı-kod cross-check yaptı, üç çelişki çıkardı:
- "Pseudo-initial implement edilmemiş" iddiası kategorik olarak yanlış (kod var: transformer:60-61, renderer:186-200, DiagramViewer:2288-2301)
- "Legacy removal tek satır backlog" gerçekte Faz 2'nin %85 gövdesi
- Brief v1.3 §1 test breakdown drift

Bu disipline yeni canonical pattern olarak Brief v1.5'e girebilir.

**Handover verification etiketi (AG önerisi):** Backlog item'ları `✓ verified @ commit X` / `⚠️ assumed` / `🔍 partial` etiketi taşımalı. Brief v1.4 §9.4'e girdi. **Faz 2'nin ilk handover'ı bu disipline'le yazılacak.**

**PRE screenshot arşivleme (Slice 2d.2 kapanış teyidi dersi):** Madde 7 için PRE referansı arandı, bulunan screenshot yanlış view'daydı (GV embed STV vs standalone STV). Karşılaştırma parsiyel kaldı. Brief v1.4 §8.4.1'e zorunlu disipline olarak girdi.

**AG memory disipline'i (bugün kapanışta AG kendisi yaptı):** AG eski `project_recent_rendering_work.md` memory'sini "Mar–Apr 2026 era" diye tarih-kapsamladı, yeni `project_phase1_renderer_refactor.md` yarattı (kapanış HEAD ac3d6a4, Faz 2 candidate sırası, üçlü orchestration). Bu **çapraz-session bellek disipline'i**, henüz Brief'te yok. Brief v1.5 için aday.

### 4.2 Faz 1 Geneli (Brief v1.4'te canonical)

5 yeni canonical pattern (Pre-impl Visual Preview, Pre-deploy tsc, Production HEAD Sürprizi, DOM Programatik Teyit, Test Mimarisi Disipline) + 3 yeni anti-pattern (#19 failing-test pre-commit, #20 IR diff'ten görsel, #21 sayım yuvarlama) + 2 nüans + 1 olgunluk göstergesi. Detay Brief v1.4'te.

---

## 5. Açık Konular + Faz 2 Öncelik Analizi

### 5.1 Faz 2 Candidate Sıralaması (Final Report §6.2)

AG önerisi + Architect onayı:

1. **Bug-RENDER-01** — Frontend state cleanup on model switch (✓ hemen başlanabilir, dar discovery, düşük risk, kullanıcı-görünür bug, momentum)
2. **Security B1 + B3** — PII leak + wrong-password 401 (✓ brief-ready Architect 2026-05-23 handover'ında, düşük risk)
3. **Sub-state pseudo-initial daire çizimi** (⚠️ discovery zorunlu, Slice 2d.2 backlog claim çelişkisi)
4. **Slice 2e + Security B2** — WS auth + HierarchicalFlagProvider + JWT migration (⚠️ büyük scope, mini-faz boyutu)
5. **Legacy view porto serisi** — general → sequence → IV/AFV → browser/grid → GEO (❌ Faz 2 ana gövdesi, her view için Slice 2d ailesi pattern'i tekrar)

**Piggyback:** Bug-PRISMA-01 (ilk deploy dokunuşunda), Bug-RENDER-03 (sadece talep gelirse).

### 5.2 Beklenen Karar — Hangi Slice'la Başlanır?

Muhlis henüz seçim yapmadı (Architect handover yazılırken karar bekleniyor). En olası Bug-RENDER-01 (AG önerisi, momentum gerekçesiyle) ama Platform Owner kararı.

**Yeni Architect'in ilk işi:** Muhlis hangi slice'la başlanacağını söyleyecek. O slice için brief v1.0 yazımı başlar (Brief v1.4 §8.3 Discovery → Brief Revision → Implementation 4-adım pattern).

---

## 6. Önemli Dosyalar

### 6.1 Brief'ler + Final Report (canonical doc'lar)

| Dosya | İçerik |
|-------|--------|
| `claude_md_files/renderer_refactor_phase1_brief_v1_4.md` | Canonical ops + 21 anti-pattern + 5+ canonical pattern (843 satır) |
| `claude_md_files/renderer_refactor_phase1_final_report_v1_0.md` | Faz 1 retrospektif + Faz 2 hazırlık (414 satır) |
| `claude_md_files/renderer_refactor_strategy_v2.md` | Faz 1 stratejik plan (bende yok, AG repo'dan okur) |

### 6.2 Slice Handover'ları (referans için)

| Dosya | Kapsam |
|-------|--------|
| `claude_md_files/phase1_slice2d1_handover.md` | Multi-root crash hotfix |
| `claude_md_files/phase1_slice2d3_handover.md` | Container labels (A′) |
| `claude_md_files/phase1_slice2d2_handover.md` | View-filter integration (D-FILTER-01) |

### 6.3 ADR

- `docs/adr/005-state-machine-renderer.md` — D-FILTER-01 dahil

### 6.4 Kritik Kod Path'leri (Faz 2'de dokunulacak)

- `packages/diagram-service/src/rendering/pipeline.ts:95-109` — wedge + view-filter integration (her view için referans)
- `packages/diagram-service/src/rendering/feature-flags.ts:30` — `FF_*` template
- `packages/diagram-service/src/rendering/renderer-stats.ts` — counter (her view için extend edilecek)
- `packages/diagram-service/src/rendering/view-type-mapper.ts` — view tipi mapping (her view porto için güncellenecek)
- `packages/diagram-service/src/transformer/bdd-transformer.ts` — legacy (Faz 2 sonunda kaldırılacak, 6+ view tipi hala bağımlı)

---

## 7. Operasyonel Gotcha'lar (Yeni Architect'e)

Brief v1.4'te detaylı, ama özeti:

- **PM2 env:** `/proc/<pid>/environ` ground-truth, `pm2 env` false-negative
- **Build:** Per-package, `pnpm build` (turbo) production'da HALT eder
- **Deploy:** `git push origin master` + prod `git pull`, `deploy.sh` KULLANMA
- **Counter:** `/internal/renderer-stats` host-only, browser'dan SPA shell HTML döner (yanılgı için brief v1.4 §4.1)
- **Render kanalı:** Production deployment'a göre WS veya SSE — Tarayıcı 2026-05-25'te SSE olduğunu keşfetti
- **PM2 flush:** Self-dogfood öncesi yap, ama post-flush "Service running = 0" stale değildir (brief v1.4 §6.4)
- **Pre-deploy tsc:** `pnpm build` ile semantic check (esbuild yapmıyor)
- **Production HEAD sürprizi:** Ancestor check + fast-forward + impact analizi (brief v1.4 §3.2.1, 5-adım protokol)
- **PRE screenshot arşivleme:** Pre-impl Visual Preview adımı 4'te aldığın screenshot'ı close-out doc'a iliştir (brief v1.4 §8.4.1)
- **Handover etiketi:** Yeni handover yazarken backlog item'larını `✓/⚠️/🔍` ile etiketle (brief v1.4 §9.4)

---

## 8. Kişisel Bağlam (Platform Owner — Muhlis)

**Sen kim:**
- Yalova, Türkiye
- Aerospace engineering, ODTÜ 2013
- Technical manager (TÜBİTAK 2015'ten beri, ~30 kişilik multidisipliner ekip)
- MBSE alanında kişisel marka inşa ediyor (systemodel.com, LinkedIn)

**İletişim tercihleri (gözlemlediğim):**
- Türkçe + İngilizce karışık, çoğunlukla Türkçe
- Kısa, somut sorular sever
- Disipline'e değer veriyor (ama bürokrasiye değil — "kafadan yuvarlamamak" gibi sade disipline'ler)
- ask_user_input_v0 ile sunulan seçenekleri seviyor (mobil'de yazmak yerine tıklayabiliyor)
- "Tarayıcı'daki Claude'un tespit ettiği kritik açıklar" gibi cümleler bazen yanlış kategorize edilebilir, **netleştirmek için ek soru sorman önemli**

**Operating tarzı:**
- Üçlü orchestration'a hakim, AG'ye dosya yolu paslıyor, Tarayıcı'ya chat içeriği paslıyor
- Kendi disipline anti-pattern'lerini de görüyor (ör. v1.4 commit raporundaki AG'nin FYI'sını Final Report'a koyduk)
- Faz 1 sürecinden ciddi memnun, Faz 2'ye disiplinli geçmek istiyor

**Mood (bugün gözlemim):**
- Faz 1 kapanışı sağlam yapıldığı için rahat
- Acele yok, "Architect handover yaz" diyerek mola seçeneğini de açtı
- Yeni session muhtemelen yarın veya birkaç gün sonra

---

## 9. İlk Yapılacaklar (Yeni Architect Adımları)

1. **Bu handover'ı oku** (otomatik, Muhlis ilk mesaj olarak paslayacak)
2. **Brief v1.4'ü oku** (canonical ops + pattern + anti-pattern kataloğu) — bu Faz 2 boyunca referans olacak
3. **Final Report v1.0'ı oku** (Faz 1 retrospektif + Faz 2 candidate sıralaması)
4. **Muhlis'in açtığı konuyu dinle** — büyük ihtimal "Bug-RENDER-01 ile başlayalım" veya farklı bir candidate
5. Karar netleştiğinde **slice brief v1.0** yazımına geç:
   - Brief v1.4 §8.3 4-adım pattern: Discovery → Brief Revision → Implementation
   - Brief v1.4 §7 karar noktası tabanlı checkpoint (hedef 3-7 checkpoint)
   - Brief v1.4 §8.2.1 çağrı sitesi haritası zorunlu (`grep -rn` her "X dokunulacak" iddiasından önce)
   - Bug-RENDER-01 için: AG zaten kök neden tespit etti (DiagramViewer.tsx:498-504), Adım 0 discovery dar olabilir → brief v1.0 yazımı hızlı

---

## 10. Kapanış Durumu (2026-05-25 gece)

- **Production HEAD:** ac3d6a4 (lokal == prod)
- **PM2 diagram:** pid 2809610, ~16h uptime, ↺=0
- **Counter:** state-machine.new: 2100, fallback: 0
- **Test sayım:** 1142 (üç kez bağımsız teyitli: ilk ölçüm + 9880060 hook + ac3d6a4 hook)
- **Faz 1:** RESMİ KAPALI ✓
- **Faz 2:** Hazır, ilk slice Platform Owner kararına bağlı

**Yeni Architect, başlayabilirsin.** Üçlü orchestration disipline'i olgun, dokümantasyon güncel, Faz 2 candidate sıralaması net. Muhlis'in açacağı konuyu bekle, sonra disiplinli adımla ilerle.

Brief v1.4 ve Final Report Faz 2 boyunca referans noktan. Anti-pattern #21 (sayım yuvarlama) örnekli — kendi yazdığın brief'lerde aynı tuzağa düşmemek için sayım iddiası yaparken kaynak referansı belirt.

İyi çalışmalar.

— Önceki Architect Claude
