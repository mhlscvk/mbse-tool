# Slice 6 — Visual Calibration Mikro-Discovery

**Slice:** Phase 2 Slice 6 — Interconnection view porto + visual calibration
**Brief türü:** Mikro-discovery (Brief v1.6 §5.6 A3 canonical pattern)
**Tarih:** 2026-05-27
**Devralan:** AG (Claude Code)
**Önceki tur:** `phase2_slice6_interconnection_discovery.md` (mimari/kod yapısı haritalandı)
**Repo HEAD:** `49653c7`

---

## 1. Bağlam — Bu Mikro-Discovery Neden

Slice 6 hedefi netleşti: **porto + kalibrasyon (B)** — yani interconnection view'ı yeni mimariye taşırken, **bilinçli görsel düzeltmeler** de yapacağız. Bunu, MagicGrid (CATIA Magic) çıktısı referans alınarak yapıyoruz.

**Bilinen tek kalibrasyon (Platform Owner onaylı):**
- Conjugated port → type isminin başına `~` prefix gelecek (textual: `port outlet : ~Outlet` → görselde port etiketi `outlet : ~Outlet`)

**Belirsizlikler (bu turda haritalanacak):**
- Edge türleri (connection / interface / flow / bind) için mevcut renderer ne yapıyor, MagicGrid ne yapıyor, fark var mı?
- Port konumları, nested part içindeki port gösterimi
- Diğer sapmalar

**Disipline notu (Brief v1.6 §10.3 #13):** Architect bu sapmaları kafadan listeleyemez (ampirik test gerek). Bu yüzden AG turu kanıt toplar, sonra Platform Owner her sapma için "düzelt / koru" kararı verir.

---

## 2. Görev — Görsel Kalibrasyon Karşılaştırması

### 2.1 Mevcut Systemodel render'ını çıkar

`packages/diagram-service/tests/fixtures/` altında veya `claude_md_files/` dizininde uygun bir interconnection test modeli bul ya da `interfaces.sysml`'i (Platform Owner paylaştı, repo'ya kopyalanabilir) kullan.

İki yöntem var:
- **(a) Canlı prod:** systemodel.com'a giriş yap (eğer hesap erişimi varsa), `interfaces.sysml`'i yükle, interconnection view'ı aç, screenshot al
- **(b) Headless render:** Eğer (a) zorsa, `transformToBDD(model, 'interconnection')` çıktısını al (script ile), oluşan SModel'i analiz et (DOM render'ı olmadan)

(a) tercih edilir — gerçek görsel çıktı kalibrasyon için en sağlam veri.

### 2.2 Karşılaştırma matrisi

Aşağıdaki tabloyu **ham veri** olarak doldur. **Yorum yapma, varsayım yazma.** Sadece "legacy nasıl gözüküyor / MagicGrid nasıl gözüküyor" gözlemleri.

**Referans kaynaklar:**
- MagicGrid renderları için: Platform Owner'ın paylaştığı görseller (`flows.sysml` için sağ panel, `interfaces.sysml` için CatiaMagic_Interfaces.png, edge örneği için package1.jpg)
- Eğer karşılaştırma için ek MagicGrid render gerekirse, "🔍 görsel yok" diye işaretle, Platform Owner ek görsel paslayacak

| # | Element / davranış | Legacy (Systemodel) gözlem | MagicGrid gözlem | Fark var mı? |
|---|---|---|---|---|
| 1 | Conjugated port etiketi | (gözlem) | `~Type` prefix | EVET (zaten onaylı) |
| 2 | Edge: connection (düz çizgi) | | | |
| 3 | Edge: interface | | | |
| 4 | Edge: flow | | | |
| 5 | Edge: bind | | | |
| 6 | Port konumu (part sınırında küçük kare) | | | |
| 7 | Flow port'unda küçük ok işareti | | | |
| 8 | Bind edge'inde `=` işareti | | | |
| 9 | Nested part içinde alt-part'ların port gösterimi | | | |
| 10 | Part başlık stili (sekmeli vs tam-genişlik bar) | | | |
| 11 | Renk paleti (mevcut Systemodel paletini koruyacağız, sadece görsel uyum notu) | | | |
| 12 | Edge label konumu (label çizgi üzerinde mi, port yanında mı) | | | |
| 13 | Multi-port hedef (örn. usbC.* → converter.*) çizgi birleşmesi | | | |
| 14 | Interface usage gösterimi (Catia Magic'te interface ayrı bir container olarak içinde end port'larıyla; Systemodel'de?) | | | |
| 15 | Conjugated port: text-only `~` prefix yeterli mi yoksa ayrı görsel işaret de var mı (örn. ok yönü tersine, renk değişimi)? | | | |

**Eklemek istediğin başka sapma varsa** satır ekle.

### 2.3 Bağlam notları

Her satır için **path:line** veya **kaynak referansı** ekle:
- Legacy davranış kaynağı: `bdd-transformer.ts:XYZ` (kod nereyi tanımlıyor) veya screenshot
- MagicGrid kaynak: hangi görsel + zoom seviyesi

Eğer bir davranış için **kod statik okumayla** anlaşılıyorsa (örn. "conjugated port `~` prefix renderer'da `:218-230` arasında işlenmiyor"), bunu da not düş — fix scope'unu belirlemeye yardım eder.

---

## 3. Açık Sorular Listesi (Platform Owner kararı bekleyen)

Karşılaştırma matrisinden çıkan **her gerçek sapma için** Platform Owner'a yönlendirilen bir soru üret. Format:

```
SORU-X: <element/davranış>
Legacy: <ne yapıyor>
MagicGrid: <ne yapıyor>
Kalibrasyon adayı: [DÜZELT / KORU / 🔍 net değil]
Sebep önerisi (kısa): <senin önerin>
```

**Kalibrasyon adayı seçim kuralı:**
- **DÜZELT** öneri: legacy'de açıkça yanlış veya eksik (örn. conjugated port `~` yok)
- **KORU** öneri: legacy'de farklı ama bilinçli/savunulabilir bir tasarım kararı (örn. Systemodel paleti vs MagicGrid yeşil paleti)
- **🔍 net değil:** sen karar veremiyorsun, Platform Owner kararı şart

**Önemli:** Aday öneriyorsun ama final kararı Platform Owner verecek. Architect ben de aynı disipline'i tutacağım — varsayım yok.

---

## 4. Çıktı Formatı

Dosya yolu: `claude_md_files/phase2_slice6_visual_calibration.md`

Yapı:
```
# Phase 2 Slice 6 — Visual Calibration Discovery

## §1 — Karşılaştırma Matrisi (ham veri, 15+ satır)
## §2 — Platform Owner Kararı Bekleyen Sorular (SORU-1, SORU-2, ...)
## §3 — Honest Gaps (🔍 — ek görsel veya başka kanal gerekli)
## §4 — Kod Etkisi Ön-Analiz (sapma → hangi kod dosyası dokunulacak, kaba liste)
```

**§4 zorunlu değil** ama AG'nin kendi analizinden çıkıyorsa eklenmesi brief v1.0'a yardımcı. Çağrı sitesi haritası (§8.2.1) **brief v1.0'da** zorunlu olacak; bu turda kabataslak yeterli.

**Commit durumu:** Uncommitted bırak. Brief v1.0 ile tek commit'e insin (Slice 5 emsali).

---

## 5. Disipline Hatırlatmaları

- **Anti-pattern #13 (erken brief):** Karşılaştırma matrisinde varsayım YAZMA. Sadece gözlem. Eğer canlı render'a erişemiyorsan, "🔍 erişim yok, ek görsel gerek" diye işaretle, varsayım yapma.
- **§5.5 domain ayrımı:** Browser render gerektiriyor mu? Eğer evet, AG → Tarayıcı Claude'a route et (Platform Owner üzerinden). AG kendi domain'inden (statik kod + headless render) ne kadar çıkarabilirse o kadar yap.
- **§5.7 Architect-tarafı #21:** Bu briefte koyduğum **15 satırlık liste** Architect varsayımı. Eksik/fazla olabilir. Senin gözlemine göre liste **düzelt** — yeni satır ekle, bana mantıklı gelmeyen satırı çıkar, vs.
- **Süre hedefi:** ~15-30 dk (gerçek render bulmak ekstra süre alabilir).

---

## 6. Geri Dönüş

Karşılaştırma matrisi + sorular listesi hazır olunca chat'e özet pasla:
1. Matriste **kaç sapma** çıktı
2. Sorular listesinde **kaç Platform Owner kararı** bekliyor
3. AG'nin **DÜZELT/KORU/🔍** önerileri (her soru için)
4. Honest gap'ler (🔍 — görsel yok, başka tur gerekli, vs.)

Sonra ben Platform Owner'a sorular listesini paslıyorum, onun onayından sonra brief v1.0 yazıyorum.

---

**İyi keşifler.** Bu tur kanıt-toplama; karar verme işi değil. Yorum yapma, varsayım yapma.

— Architect Claude
