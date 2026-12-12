# Slice 6 Discovery Brief — Interconnection View Porto

**Slice:** Phase 2 Slice 6 — Interconnection view'ın yeni mimariye porto edilmesi
**Brief sürümü:** Discovery v1.0 (interconnection — general'dan PIVOT)
**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code / Antigravity)
**Önceki tur referansı:** `phase2_slice6_discovery.md` (general view discovery — terkedildi ama bilgi kullanışlı)
**Repo HEAD:** `49653c7`

---

## 1. Bağlam — Neden Interconnection (Neden General Değil)

Önceki discovery turunda AG general view'ı haritaladı. Bulgular:
- ✓ Paylaşılan `transformToBDD` dispatcher, izole branch yok
- ✓ General view ≈15 node şekli + 7+ edge türü = en zengin yüzey
- ✓ Dedicated fixture/golden yok, hepsi assertion-based test
- ✓ Wedge view-agnostic, pipeline tek akış

**Platform Owner kararı:** General **terkedilmedi**, ama **şu an için ertelendi**. Strangler-fig'in ikinci porto'su olarak **daha dar yüzeyli interconnection view** seçildi — düşük risk ısınma. General sonraki turlardan birinde gelecek.

**Bu turun amacı:** Interconnection view'ın haritasını çıkar — general için öğrendiğimiz pattern'i uygula ama yüzey/karakter/bağımlılık farklılıklarını ampirik yakala.

---

## 2. Önceki Turdan Devralınan Doğrulanmış Bilgiler

Bunlar **✓ verified** kabul edilebilir, tekrar doğrulanması gerekmiyor:

- `transformToBDD` (`bdd-transformer.ts:612`) 8 view'ın paylaşılan dispatcher'ı; view-specific mantık inline `viewType === '...'` koşullarıyla
- Yeni mimari pattern: shared-types/diagram-ir/`<view>`.ts + rendering/`<view>`/{transformer,renderer,index}.ts + view-type-mapper case + viewRegistry.register (state-machine emsali, 3 dosya + ayrı shared-types)
- Pipeline wedge view-agnostic (`pipeline.ts:51-120`), her view için tek akış
- `bdd-transformer.ts` ancak tüm view'lar porto edilince silinebilir (paylaşılan helper'lar yetim kalmaz)
- Diagram-service hiç vitest snapshot kullanmıyor — hepsi assertion-based
- Counter `:3002` `/internal/renderer-stats` canlı erişilebilir (SSH)

---

## 3. Interconnection-Spesifik Sorular

> ⚠️ Aşağıdaki **her hipotez** Architect varsayımı, ⚠️ assumed. Senin canlı kanıtınla `✓ verified` / `✗ refuted` / `🔍 partial` etiketle (§5.7 disipline).

### Q1 — Interconnection view'ın legacy yapısı

```bash
# bdd-transformer.ts'te interconnection-spesifik koşullar:
grep -n "interconnection\|Interconnection\|INTERCONNECTION" packages/diagram-service/src/transformer/bdd-transformer.ts
grep -n "interconnection" packages/diagram-service/src/transformer/view-filters.ts

# View-type-mapper / view-config:
grep -n "interconnection" packages/diagram-service/src/rendering/view-type-mapper.ts
grep -rn "interconnection" packages/diagram-service/src/rendering/view-config.ts 2>/dev/null || echo "view-config.ts not found"

# Type tanımı:
grep -rn "ViewType.*=" packages/diagram-service/src/ --include="*.ts" | head -10
```

**Cevap formatı:**
- Interconnection için inline koşulların path:line listesi (genel'in `:670-679`, `:699` emsali)
- Toplam interconnection-spesifik satır sayısı (yaklaşık)
- View-type-mapper'da nereye düşüyor (null mı, yoksa map var mı)
- Diğer view'larla paylaşılan mantığın oranı (gözlem)

### Q2 — Interconnection'ın görsel/semantik yüzeyi

Bu Q kritik — test stratejisi (golden vs differential) kararı buna bağlı.

```bash
# Interconnection view'da hangi node şekilleri/edge'ler render ediliyor?
# nodeToSNode'da interconnection ile ilgili kod:
grep -B 2 -A 5 "interconnection" packages/diagram-service/src/transformer/bdd-transformer.ts

# Filter'da interconnection:
grep -B 2 -A 20 "filterInterconnection\|interconnection" packages/diagram-service/src/transformer/view-filters.ts | head -80
```

**Cevap formatı:**
- Interconnection view ne render ediyor? (Hangi node tipleri, hangi edge tipleri)
- General'a kıyasla yüzey büyüklüğü kabaca: yarı yarıya mı, %20 mi, %80 mi?
- View-filter aktif mi (general'ın pass-through olduğu gibi) yoksa içerik mi filtreliyor?
- State-machine'in `pseudo-initial` gibi özel davranışları var mı?

### Q3 — Test bağımlılığı (call site map)

```bash
# Interconnection için fixture var mı?
find packages/diagram-service -name "*interconnection*" 2>/dev/null

# Interconnection test'leri:
grep -rln "interconnection" packages/diagram-service/src --include="*.test.ts"
grep -rln "'interconnection'" packages/diagram-service --include="*.test.ts" --include="*.ts"

# Her test dosyasında interconnection geçiş sayısı:
grep -rn "'interconnection'" packages/diagram-service --include="*.test.ts" | wc -l
```

**Cevap formatı:**
- Interconnection-spesifik fixture var mı? (Var/yok + path)
- Hangi test dosyalarında, kaç test interconnection'a bağımlı
- Bu testler explicit mi (`transformToBDD(model, 'interconnection')`) yoksa implicit mi
- Snapshot var mı (beklenen "yok" ama doğrula)

### Q4 — Counter baseline (CANLI)

```bash
ssh root@65.109.134.254 'curl -s http://localhost:3002/internal/renderer-stats' | jq .
```

**Cevap formatı:**
- Ham JSON çıktısı
- Interconnection bucket'ı görünüyor mu? (Eğer `unmapped`'a düşüyorsa o da bilgi)
- Toplam trafik içinde interconnection'ın yüzdesi

### Q5 — Diğer view'larla ortaklık ve sınır

Interconnection'ın yakın akrabaları var mı (örn. action-flow, IV)? Bunlar paylaşılan kod/koşullarla bağlı mı?

```bash
# IV, AFV, action-flow ile interconnection'ın iç içe geçtiği yerler:
grep -n "interconnection\|action-flow\|'iv'\|'afv'" packages/diagram-service/src/transformer/bdd-transformer.ts | head -30
```

**Cevap formatı:**
- Interconnection'ı porto edersen, AFV/IV gibi yakın view'lar etkilenir mi?
- Brief v1.0'da scope sınırı net çizilebilir mi (sadece interconnection mı, yoksa "interconnection ailesi" mi)?

### Q6 — Honest gaps (🔍)

Statik kod okumayla çözemediğin her şey için 🔍 işareti ve hangi domain'in çözebileceğini belirt.

Özellikle dikkat etmeni istediğim olası gap alanları:
- Görsel davranış riski (low/medium/high) — Pre-impl Visual Preview gerekli mi?
- Frontend `DiagramViewer.tsx` coupling (general için 🔍'di, interconnection için aynı mı?)

---

## 4. Discovery Çıktısı Formatı

Önceki tur emsali (`phase2_slice6_discovery.md`). Tek markdown dosyası:

```
# Phase 2 Slice 6 Discovery Report — Interconnection View Porto

## §1 — Soruların Cevapları
### Q1: ... 
### Q2: ... (kritik — test stratejisini belirler)
### Q3: ...
### Q4: ... (canlı counter)
### Q5: ...
### Q6: Honest gaps (🔍 listesi)

## §2 — Devralınan İddialar Tablosu
| Architect'in iddiası | Kaynak | Doğrulama | Kanıt |

## §3 — Brief v1.0 İçin Öneriler
- Test stratejisi önerin (golden / differential / hibrit) — Q2 yüzey büyüklüğüne göre
- WI ayrımı önerin (önceki tur şablonu: W1 IR, W2 transformer, W3 renderer, W4 wiring, W5 test, W6 visual preview)
- Pre-impl Visual Preview gerekli mi?
- Checkpoint sayısı

## §4 — Açık Sorular Platform Owner'a
```

**Dosya yolu:** `claude_md_files/phase2_slice6_interconnection_discovery.md`
**Commit durumu:** Uncommitted bırak, brief v1.0 ile tek commit'te insin (Slice 5 emsali).

---

## 5. Disipline Hatırlatmaları

Önceki tur disipline'ini sürdür:
- §5.7 #21 alt-türleri: her iddiama path:line kanıt
- §8.2.1 çağrı sitesi haritası: "X dokunulacak" iddiası için `grep -rn`
- §5.5 domain ayrımı: browser probe gerekirse "Tarayıcı'ya devret"
- §4.1 counter port `:3002`
- §5.6 A6: self-caught issue'yu açıkça raporla

**Yeni:** Önceki turun sonuçlarını bağlam olarak kullan ama interconnection için **yeniden ampirik doğrula**. General'da gördüğün bir şeyin interconnection'da aynı olduğunu varsayma — Architect'in en sık tuzağı bu (§5.7 zihinsel model ↔ kod, anti-pattern #22).

---

## 6. Beklediğim Süre + Kapsam

- Hedef süre: ~30 dk (önceki tur emsali, materyal tanıdık)
- Çıktı: tek markdown, ~150-200 satır (önceki 193 satırdı)
- Repro-script gerekli değil bu turda

---

## 7. Geri Dönüş Beklentisi

Discovery raporunu yazınca chat'e şu özet:
1. §1-§4 başlıkları altında bulgular
2. Architect varsayımlarından (özellikle "yüzey daha dar" hipotezi) hangisi ✓/✗
3. Test stratejisi önerin (Q2 yüzey büyüklüğüne göre — bu kritik karar)
4. Önerdiğin WI ayrımı + checkpoint sayısı

Sonra ben brief v1.0 yazımına geçerim.

---

**İyi keşifler.** Önceki tur disipline'in mükemmeldi — devam et.

— Architect Claude
