# Phase 2 Slice 6c — Interface Def/Usage Ayrımı (Discovery Brief)

**Slice:** Phase 2 Slice 6c — Interface definition ↔ usage yanlış edge sorunu
**Brief türü:** Discovery (kök neden keşfi — impl brief'i Adım 0 sonrası)
**Tarih:** 2026-05-28
**Devralan:** AG (Claude Code)
**Repo HEAD:** `2a6fd8a` (Slice 6b kapanış)
**Önceki:** Slice 6a (IV porto), Slice 6b (K1/K2.2 layout fix — kapandı)

---

## 1. Sorun Tanımı (Platform Owner görsel tespiti, CP-3.c)

Slice 6b CP-3 görsel onayında **yeni yapısal sorun** tespit edildi. K1/K2.2 layout fix'inden **bağımsız** — daha derin, transformer/filter seviyesi semantik sorun.

**Yanlış olan:** `interface def TypeA_to_TypeC` container'ının **iç port'ları** (a1, a4, b1, b12, a9, pin1, pin3, pin4...) ile `system` part'ı altındaki `device.usbC` / `power_adapter.usbA` **usage'ları** arasında **kodda olmayan** edge'ler çiziliyor.

Görsel kanıt: `interfaces.sysml` IV ve GV render'larında 10+ edge `interface def` içinden `system part` node'larına uzanıyor (`usbC.a1 → converter.a1`, `usbC.a12 → converter.a12`, vb.). Bu edge'ler **tanım (definition) ile kullanım (usage) bağlamlarını yanlışça birbirine bağlıyor**.

**Kod gerçeği (Platform Owner):** Bu edge'ler modelde **yok**. `interface def`'in içinde `interface connect usbC.a1 to converter.a1` ifadeleri var, ama bunlar **def'in iç bağlantıları** — system part'taki usage'larla ilgisi yok.

---

## 2. SysML v2 Semantiği (Platform Owner referansı)

### Doğru model anlayışı

**`interface def TypeA_to_TypeC`** bir **tanım**:
- İç yapısı var: `part converter` + iki `end` (usbC : USB_C, usbA : USB_A) + bunlar arası `interface connect`'ler
- Bu tanım **kendi başına** bir şeydir — system'den bağımsız

**`system` part'ında:**
- `power_adapter.usbA` (USB_A tipi) ↔ `device.usbC` (USB_C tipi) arasında bağlantı
- Bu bağlantının **tipi** TypeA_to_TypeC
- Yani: `interface : TypeA_to_TypeC connect power_adapter.usbA to device.usbC`

**Kritik ayrım:** Definition'ın iç port'ları (converter.a1 vb.) ile usage'lar (device.usbC vb.) **ayrı bağlamlarda yaşar**. Birbirine bağlanmamalı.

### MagicGrid Referans Gösterimi (2 ayrı view)

**Referans 1 — Interface def kendi view'ı:**
- `«interface def» TypeA to TypeC` container
- İçinde converter (part) + usbC:USB-C (sol end) + usbA:USB-A (sağ end)
- Port'lar arası `interface connect` ilişkileri **sadece def içinde** (a1↔pin4, a4↔pin1, vb.)
- Conjugate port'lar `^` prefix ile (`^a1`, `^pin4`)

**Referans 2 — System part view'ı:**
- `«part» system` içinde power_adapter + device
- `usbA : USB-A` ↔ `usbC : USB-C` bağlantısı (port'lar küçük kare)
- Bağlantı üzerinde `: TypeA to TypeC` tip label'ı
- **Kesikli çizgi** ile `«interface» : TypeA to TypeC` usage gösterimi

**IV temel karakteristiği (Platform Owner):** Part'lar üzerindeki port'lar küçük kare; port'lar arası bağlantılar ilişki olarak gösterilir.

---

## 3. Discovery Soruları (AG İçin — Adım 0)

### Q1 — Yanlış edge'ler nerede üretiliyor?

`interface def`'in içindeki `interface connect usbC.a1 to converter.a1` ifadeleri parser'da nasıl temsil ediliyor? Transformer/filter bunları hangi node'lara map'liyor?

**Hipotez (doğrulanmalı):** `usbC` hem `interface def` içinde (end port) hem `system.device` altında (usage) görünüyor. Parser/transformer edge'i **yanlış `usbC`'ye** (usage olan) bağlıyor olabilir — qualified name çözümlemesi bağlamı kaybediyor.

**Bakılacak yerler:**
- `view-filters.ts` `filterInterconnectionView` — interface def içeriğini nasıl ele alıyor?
- Transformer edge üretimi — `interface connect` edge'lerinin source/target çözümlemesi
- Parser — dotted path (`usbC.a1`) çözümlemesi (Slice 6b Adım 0'da "dotted-path collapse" keşfedildi; ilgili olabilir)

### Q2 — Definition gövdesi IV'de gösteriliyor mu?

Slice 6a K3.2 kararı: *"interface def gövdesi IV'de gösterilmez, usage scope"*. Ama şu an `interface def TypeA_to_TypeC` container'ı **gösteriliyor** (converter part'ıyla birlikte). Bu K3.2 ile çelişiyor mu?

**Netleştir:** K3.2 "definition gövde **içeriği** (ref flow gibi) gösterilmez" demekti (flows.sysml `ref flow`'ları). Ama interface def'in **part/port yapısı** gösteriliyor. Bu farklı bir durum — def'in structural içeriği IV'de görünüyor ama bağlantıları yanlış.

**Soru:** IV'de interface def **hiç gösterilmemeli mi** (sadece usage), yoksa **kendi container'ı içinde** gösterilmeli mi (MagicGrid Referans 1 gibi)? Bu Platform Owner kararı olabilir — AG seçenekleri sunsun.

### Q3 — Doğru gösterim ne olmalı?

MagicGrid 2 ayrı view kullanıyor (def view + system view). Systemodel tek IV'de gösteriyor. Seçenekler:
- **(i)** IV'de interface def **container'ını kaldır**, sadece usage bağlantısını göster (system part + usbA↔usbC + tip label)
- **(ii)** Interface def'i **ayrı bir bölüm** olarak göster (kendi iç bağlantılarıyla), usage'dan **ayrı** (edge köprüsü yok)
- **(iii)** Başka bir yaklaşım

**AG analiz etsin, seçenek sunsun. Platform Owner karar verecek.**

### Q4 — Cross-view etki

Bu sorun hem IV hem GV'de görünüyor (Platform Owner her ikisini de pasladı). Yani sorun **paylaşılan katmanda** (transformer/filter veya frontend), view-spesifik renderer'da değil.

**Doğrula:** Fix hangi katmanda olacak?
- Transformer/filter (paylaşılan) → hem IV hem GV otomatik düzelir
- IV renderer (Slice 6a, izole) → sadece IV düzelir, GV ayrı fix gerekir

**Not:** GV henüz porto edilmedi (legacy `bdd-transformer.ts`). Eğer fix paylaşılan filter/transformer katmanındaysa, hem yeni IV renderer hem legacy GV etkilenir.

---

## 4. Aşamalı Yaklaşım (Platform Owner kararı: α)

Platform Owner verimlilik odaklı, sıralı düzeltme onayladı:

**Aşama 1 (acil — görsel temizlik):** Yanlış def↔usage edge'lerini **kaldır**. Def iç port'ları ile usage'lar arası kodda-olmayan köprüleri kes. Bu görseli derhal "temizler" (kaotik edge yumağı gider).

**Aşama 2 (doğru gösterim):** MagicGrid'e benzet:
- System part'ta usage bağlantısı (usbA↔usbC, tip label `: TypeA to TypeC`)
- Kesikli çizgi ile `«interface»` usage gösterimi
- Interface def kendi bağlamında (eğer gösterilecekse Q3'e göre)

**Her aşama bağımsız deploy edilebilir** — Platform Owner istediğinde canlıya alır (deploy timing Platform Owner'da).

---

## 5. Adım 0 Çıktı Beklentisi

AG Adım 0 keşfinde:
- Q1: Yanlış edge üretim mekanizması (path:line + minimal repro/probe)
- Q2: K3.2 ile ilişki netleştirme (def gövde gösterimi)
- Q3: Doğru gösterim seçenekleri (i/ii/iii) + AG önerisi
- Q4: Fix katmanı (paylaşılan transformer/filter mi, izole renderer mı)
- 🔍 Honest gaps
- Aşama 1 scope'u (yanlış edge kaldırma) için ön fix yaklaşımı

**Çıktı:** `claude_md_files/phase2_slice6c_adim0_kesif.md`

**Önemli:** Bu discovery brief, impl brief'i DEĞİL. Adım 0 sonrası ben impl brief'i (v1.0) yazacağım. Şu an sadece **kök neden + seçenek analizi** istiyorum.

---

## 6. Disipline (Slice 6a + 6b emsalleri)

- **§5.6 A6 self-caught:** Kök neden ararken sapma/sürpriz → raporla
- **A12:** Hipotez kurarsan empirik test et; çürürse re-discovery (Slice 6b emsali)
- **§5.7 #22.4:** Bu sorun IV+GV ortak — cross-view mekanizma. "IV'de böyle, GV'de de öyle" varsayma, empirik kontrol et
- **§8.2.1:** Edge üretim call-site haritası (`grep -rn` interface connect / edge source-target çözümleme)
- **Dotted-path collapse (Slice 6b Adım 0' keşfi):** Bu sorun onunla ilgili olabilir — parser `usbC.a1`'i `usbC`'ye çözümlüyordu. İncele.

---

## 7. Paralel İşler (Architect tarafı)

Sen Adım 0 keşfine başlarken ben paralel:
- **Slice 6b kapanış raporu** yazıyorum (K1/K2.2 ✓, interface def/usage Slice 6c'ye devredildi)
- **Brief v1.6 revizyonu** (Slice 6a + 6b'den 8 canonical pattern)

Bunlar seni bekletmez — Adım 0 keşfin bağımsız ilerler.

---

**Slice 6c Adım 0 keşfine başla.** Kök neden + seçenek analizi paslat. Impl brief'i sonra.

— Architect Claude
