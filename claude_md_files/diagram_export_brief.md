# Brief: Export Diagram as Image

## 1. Bağlam

Systemodel'de SysML v2 modelleri otomatik diyagrama dönüşüyor (diagram-service üzerinden ELK layout ile). Şu an kullanıcının bu diyagramı **dışarı aktarma** yolu yok.

Hedef: Diagram viewer'da görüntülenen aktif diyagramı resim dosyası olarak indirme.

## 2. Kapsam

### In scope
- Diagram viewer'a "Export" butonu/menüsü ekle
- PNG formatında export (yüksek çözünürlük — minimum 2x device pixel ratio)
- SVG formatında export (vector — yeniden kullanılabilir)
- Dosya adı: `<project-name>_<file-name>_<view-type>_<timestamp>.{png|svg}`
- Client-side rendering (server'a yük bindirme yok)

### Out of scope
- PDF export → ileride
- Multi-page export → ileride
- Custom resolution/format options → şimdilik PNG için sabit 2x DPR
- Watermark, branding → şimdilik yok
- Batch export (birden fazla diyagram tek seferde) → ileride

## 3. Önkoşullar — Mevcut Sistem Doğrulaması

1. **Diagram render mekanizması** — şu an SVG mi üretiliyor yoksa Canvas mı? (Beklenen: SVG çünkü ELK layout output'u SVG-friendly. Ama HTML/CSS overlay olabilir.)
2. **Diagram'ın DOM yapısı** — root SVG element'i tekil olarak seçilebilir mi? (data-testid, id, veya class ile)
3. **Mevcut export library'si** — projede `html-to-image`, `dom-to-image`, `html2canvas` gibi bir kütüphane var mı?

## 4. Fonksiyonel Gereksinimler

### FR-EXP-01: Export Button
Diagram viewer'ın toolbar'ında (veya kebab menüde) "Export" action'ı:
- Dropdown ile iki seçenek: "Export as PNG" / "Export as SVG"
- Disabled state: diagram render edilmemişse veya parse hatası varsa

### FR-EXP-02: SVG Export
SVG export, render edilen SVG element'inin doğrudan dosya olarak kaydedilmesi:
- Inline `<style>` blokları SVG'ye gömülmeli (external CSS varsa)
- Font'lar embed edilmeli veya web-safe font fallback olmalı
- Width/height attribute'ları viewBox'a uygun şekilde set edilmeli
- XML declaration eklenmeli (`<?xml version="1.0"?>`)

### FR-EXP-03: PNG Export
SVG → PNG dönüşümü client-side:
- Canvas API kullanılabilir (SVG → drawImage → toBlob)
- Veya `html-to-image` benzeri library
- Çözünürlük: `window.devicePixelRatio * 2` minimum (retina kalitesinde)
- Background: explicit beyaz (transparent değil — yapıştırılan yerlerde okunaklı olsun)
- Diagram clipping yok — tüm content içerilmeli (viewBox bounds + padding)

### FR-EXP-04: Filename Generation
```
{project-name}_{file-name}_{view-type}_{YYYYMMDD-HHmmss}.{png|svg}
```
Örnek: `systemodel_authentication_BDD_20260510-143022.png`

Sanitization: Türkçe karakterler ve özel karakterler filename-safe karakterlere çevrilmeli (`ı → i`, `ö → o`, boşluk → `_`, vb.).

## 5. Non-Functional Gereksinimler

### NFR-EXP-01: Performance
- Export işlemi 3 saniyeden uzun sürmemeli (orta boy diyagram için, ~50 element)
- UI bloklanmamalı (web worker veya async/await ile)
- Export sırasında "Exporting..." loading state göster

### NFR-EXP-02: Browser Compatibility
- Modern browser'larda çalışmalı (Chrome, Firefox, Safari, Edge — son 2 major version)
- Mobile browser'da fallback: "Bu özellik desktop'ta önerilir" uyarısı (export butonu hâlâ çalışsın ama)

### NFR-EXP-03: Privacy
- Export tamamen client-side olmalı — diagram verisi server'a gitmemeli
- Telemetri/analytics yok (henüz analytics altyapısı kurulu değil zaten)

## 6. Kabul Kriterleri

- [ ] Bir SysML model aç → diagram render edildi → Export menüsü görünüyor
- [ ] "Export as PNG" tıkla → 3 saniye içinde PNG dosyası indirildi
- [ ] İndirilen PNG'yi aç → tüm diyagram görünüyor, kesilme yok
- [ ] PNG çözünürlüğü retina kalitede (zoom yapıldığında bulanmıyor)
- [ ] "Export as SVG" tıkla → SVG indirildi
- [ ] SVG'yi browser'da aç → diagram doğru render ediliyor (fontlar, renkler dahil)
- [ ] SVG'yi başka bir tool'a (Inkscape, Figma) import et → açılıyor
- [ ] Dosya adı doğru formatta (project, file, view, timestamp)
- [ ] Türkçe karakter içeren proje adıyla test edildi → safe filename
- [ ] Boş veya hatalı diagram → Export butonu disabled
- [ ] Mevcut testler bozulmadı

## 7. Kısıtlar

- **Yeni server endpoint eklenmemeli** — tamamen client-side
- **Build size minimum etkilenmeli** — eğer library kullanılacaksa tree-shakeable olmalı
- **Mevcut diagram render pipeline'ı değişmemeli** — sadece "snapshot" alıp dosya yapılacak

## 8. Deliverable Listesi

1. `packages/web-client/src/components/Diagram/ExportMenu.tsx` (veya benzer)
2. `packages/web-client/src/utils/diagram-export.ts` — export utility (PNG ve SVG için)
3. `packages/web-client/src/utils/filename-sanitize.ts` — filename helper
4. Test'ler (utility'ler için unit test)
5. README veya `docs/diagram-export.md` kısa not

## 9. Sıra Önerisi

1. Mevcut diagram render'ın DOM yapısını incele (önkoşullar)
2. SVG export'unu önce yap (daha basit, doğrudan serialize)
3. PNG export (SVG → Canvas → Blob)
4. Filename sanitization + timestamp logic
5. UI: Export menu
6. Test

## 10. Sorular (Antigravity Claude'a)

- Diagram toolbar'ı mevcut mu? Yoksa nereye eklemeli? (Kebab menu, header, sidebar?)
- PNG için library mi yoksa native Canvas API mi tercih?
- Bir style decision: SVG'de `xmlns` attribute'u set edilmeli, başka attribute eksiklikleri var mı kontrol et.
