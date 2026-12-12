# Tarayıcı Claude — Slice 2d.3 Self-Dogfood Brief

**Görev:** Production'da Slice 2d.3 hotfix'ini görsel doğrula. Tarayıcı sende, tüm adımları sen yap.

---

## Bağlam (Kısa)

Slice 2d.1'de multi-root state machine crash'i çözüldü, hotfix permanent global flip yapıldı. **Ama dogfood screenshot'ında bir UX defekti (Bug-RENDER-02) fark edildi:** Multi-root container'larının isim label'ları diagram'da görünmüyor — kullanıcı "hangi 'On' hangi sisteme ait" anlayamıyor.

Slice 2d.3 bunu çözdü. Tasarım: AG keşfinde fark etti ki **frontend `DiagramViewer.tsx:2197` zaten nested + hasChildren node'ları title-bar'lı container olarak çiziyor** (composite state mekanizması). Yani fix tek transformer değişikliği: top-level StateUsage container'ları normal `kind: 'state'` node olarak emit et — frontend zaten label'lı container olarak çizer.

**Beklenen sonuç:** SensorSystemStates ve DeliverSSStates artık **«state» SensorSystemStates** ve **«state» DeliverSSStates** title-bar'lı container'lar olarak görünmeli, içlerinde mevcut state'ler nested.

**Production durumu:** AG deploy etti. Yeni renderer hâlâ aktif (FF Slice 2d.1'den permanent), Slice 2d.3 kodu canlı, counter sıfır baseline, log temizlendi. Backend'de AG canlı log polling yapıyor paralel.

---

## Görev Akışı

### Aşama 0: Browser Hazırlığı

1. **systemodel.com**'a git, login ol (otomatik veya prompt)
2. **DevTools aç (F12)**, üç panel hazır:
   - **Network paneli** — **WS filtresi seç** (Filter: WS, XHR/Fetch DEĞİL — kritik)
   - **Console paneli** — error/warn görünürlüğü
   - **Elements paneli** — DOM inceleme için yedek
3. Network paneli kayıt yapıyor olsun (record aktif), **preserve log açık**

### Aşama 1: Proje Açma

1. **Deneme** projesini bul, aç (DB id `cmolrsqrq002oglb7a41d5fz5`)
2. **SensorSystem.sysml** dosyasını bul, aç
3. **STV view sekmesini seç** — WS bağlantısını tetikleyecek

### Aşama 2: WS Mesaj Trafiğini İncele

STV view açıldığında Network panel WS sekmesinde `ws://systemodel.com/diagram` (veya `wss://`) bağlantısı görünür. Bu bağlantıya tıkla, **Messages** sekmesini aç.

**Server response'unda ara:**
- `rendererUsed` field'ı:
  - **`"new"`** → ✅ yeni renderer çalışıyor (beklenen, Slice 2d.1'den beri permanent)
  - **`"old-fallback-from-new"`** → ❌ Slice 2d.3 fix'i crash etti, rollback gerek
  - **`"old-default"`** → ⚠️ flag kopmuş

**Console'da ara:**
- `[Wedge] New renderer threw` warning'i → ❌ rollback gerek
- Diğer SysML/diagram error'ları → raporla

**SModel payload'ında ara (mümkünse):**
- `state__SensorSystemStates` ve `state__DeliverSSStates` ID'li node'lar var mı? (Bu Slice 2d.3'ün ana kanıtı)

---

### Aşama 3: Görsel Doğrulama — Container Label Test (ASIL TEST)

Bu Slice 2d.3'ün **birincil kanıtı**. Diagram canvas'ında **iki bağımsız state machine** artık **isim label'larıyla** görünmeli:

#### 3.1 SensorSystemStates Container

**Beklenen görsel:**
- Title-bar'lı kutu, stereotype **«state»** + name **SensorSystemStates**
- İçinde nested: On (composite), Off, Error state'leri
- On state'i kendi içinde Normal, Degraded composite — bu **iç içe iki seviye container** görünmeli

**Slice 2d.1'den önce:** Container yoktu, sadece On/Off/Error direkt görünüyordu. **Slice 2d.3'ten sonra:** Container çevresinde frame + üst label.

#### 3.2 DeliverSSStates Container

**Beklenen görsel:**
- Title-bar'lı kutu, stereotype **«state»** + name **DeliverSSStates**
- İçinde nested: On, Off state'leri

#### 3.3 Görsel Tutarlılık Kontrolü

Bu kritik bir kalite kontrol:
- **SensorSystemStates** container'ının title-bar stili **On composite state**'inin title-bar stili ile **aynı mı**? (İkisi de StateUsage, ikisi de aynı dilde olmalı)
- **DeliverSSStates** container'ının title-bar stili de aynı stilde mi?
- Görsel hierarchy okunaklı mı: outer container → composite state → leaf state, hepsi tutarlı title-bar dilinde

#### 3.4 Genel Render Sağlığı

- Edge'ler (transition'lar, composition'lar) doğru bağlı mı?
- Label okunabilir mi (Türkçe karakter sorunu yok)?
- Layout broken mı (üst üste binme, kopuk render)?
- "Sığdır" sonrası temiz görünüm

#### 3.5 Screenshot — Tam diagram canvas screenshot'ı al

Önemli karşılaştırma: Dün gece çektiğin screenshot'la **side-by-side** karşılaştırılabilir olsun. Aynı zoom seviyesi, aynı görünüm.

---

### Aşama 4: Counter Sorgu (eğer mümkünse)

Admin endpoint `/api/admin/renderer-stats` Bearer token ister (browser'dan erişemezsin). Internal endpoint `/internal/renderer-stats` host-only.

**Erişemezsen atla, AG zaten counter polling yapıyor backend'den.** AG raporu paralel gelecek.

---

## Raporlama Formatı

Architect'e (bana) şu yapıda rapor:

```
ASAMA 0 - Browser: [OK / detay]
ASAMA 1 - Proje açma:
  - Deneme bulundu: [evet/hayır]
  - SensorSystem.sysml açıldı: [evet/hayır]
  - STV seçildi: [evet/hayır]

ASAMA 2 - WS:
  - Bağlantı: [URL]
  - Server response, rendererUsed: [değer]
  - Console error/warn: [yok / liste]
  - SModel'de state__SensorSystemStates / state__DeliverSSStates: [var/yok]

ASAMA 3 - Görsel (BİRİNCİL KANIT):
  - SensorSystemStates container görünür mü: [evet/hayır]
    - Title-bar var mı: [evet/hayır]
    - Stereotype «state» + name "SensorSystemStates": [doğru/eksik]
    - İçeride On/Off/Error nested: [OK/detay]
  - DeliverSSStates container görünür mü: [evet/hayır]
    - Title-bar var mı: [evet/hayır]
    - Stereotype «state» + name "DeliverSSStates": [doğru/eksik]
    - İçeride On/Off nested: [OK/detay]
  - Görsel tutarlılık (SensorSystemStates ile On composite aynı stil): [OK/detay]
  - Genel layout: [OK/sorun]
  - Screenshot: [paylaşıldı]

ASAMA 4 - Counter: [erişildi/atlandı]

GENEL SONUÇ:
  [TEMIZ → Slice 2d.3 başarılı, kapanışa hazır]
  [SORUN → rollback gerek + sorun açıklaması]
  [ŞÜPHE → Architect inceleme gerekli]
```

---

## Operasyonel Notlar (Slice 2d.1'den ders)

1. **WS panel kritik:** Backend WS üzerinden konuşuyor; XHR/Fetch'te diagram trafiği YOK. WS tab'da `ws://systemodel.com/diagram` connection'ını bul, **Messages** sekmesindeki frame'leri tek tek incele.

2. **DevTools panel açılamazsa fallback:** WebSocket.prototype.send monkey-patch + DOM analizi + console + network kombinasyonu. Slice 2d.1'de bunu yapmıştın, aynı approach.

3. **Hipotez kurma, kanıt topla:** Beklenmedik bir şey görürsen "muhtemelen X" deme. Spesifik ne gördüğünü, hangi field'da, hangi değerle raporla.

4. **Sorun çıkarsa DUR:** Kendi başına çözmeye çalışma — rollback komutu sende değil, AG'de. Bug bulursan dur, raporla.

5. **Container label = birincil kanıt:** Eğer SensorSystemStates ve DeliverSSStates title-bar'ları görünüyorsa Slice 2d.3 başarılı. Eğer hâlâ görünmüyorsa hotfix etkisiz.

6. **Görsel tutarlılık önemli:** Container'ların stilinin composite state'lerle (On içinde Normal/Degraded) **aynı olması** A′ yaklaşımının temel iddiası. Farklılık varsa raporla.

Hazır olduğunda Aşama 0'dan başla. Dikkatli ol. Sorun çıkarsa DUR ve raporla.
