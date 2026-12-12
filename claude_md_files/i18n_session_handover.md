# i18n Oturum Devir Notu

**Son güncelleme:** 2026-05-13 (3. oturum sonu)
**Branş:** master
**Brief:** `claude_md_files/i18n_phase1_brief.md`

## TL;DR — Nerede Kaldık

Phase 1 i18n **UI tarafı %100 tamamlandı**. Geriye kalan tek teknik iş: bundle size doğrulama + production deploy. Terminoloji review hâlâ Muhlis'in onayını bekliyor.

### 3. oturumda yapılan (2026-05-13)

1. **Tarayıcı doğrulama altyapısı** — dev server başlatıldı (Vite :5173, api :3003, diagram :3002, lsp :3001), DB'de 3 sistem projesi doğrulandı (Examples / Örnekler / Standard Libraries)
2. **4 diagram renderer externalize** — `GridRenderer`, `SequenceRenderer`, `BrowserRenderer`, `GeometryRenderer` → 24 yeni `diagram.*` key
3. **DiagramContextMenu komple externalize** — `useTranslation` import bile yoktu; 14 hardcoded string + 19 yeni `diagram.ctx_*` key (sağ-tık menüsünün tamamı)
4. **EditorPage kalan string'ler** — confirm dialog, Request butonu, Problems panel "errors/warnings/Ln/Col", status bar "No problems"/"X lines", "Apply:" fix tooltip, "other" lock fallback → 8 yeni `editor.*` key
5. **SettingsPage kalan string'ler** — token "Created/Last used/Expires" metadata, "this user" fallback, 2 screenshot `alt` attribute → 6 yeni `settings.*` key
6. **BugReportButton** — `alt="preview"` → 1 yeni `bug_report.alt_preview` key

**3. oturumda eklenen toplam:** ~58 yeni i18n key (en.json + tr.json eşit kaldı).

### 2. oturumda yapılan (geçmiş)

1. **Sistem örnekleri TR çevirisi** — 40 demo dosya + 620 entry identifier map
2. **DB yeniden yapılandırması** — `Examples` (EN) / `Örnekler` (TR) / `Standard Libraries` (dil-nötr) üç ayrı top-level system projesi
3. **Dil-bazlı proje filtresi** — frontend `useI18nStore` ile uygun dil setini gösterir, Standard Libraries her zaman görünür
4. **DiagramViewer externalize** — toolbar (36 key) + SVG legend (54 key, export'a da yansır)
5. **ElementPanel externalize** — `KIND_LABEL_KEYS`/`EDGE_KIND_LABEL_KEYS` pattern ile 115 key, runtime'da `tr()` ile çözülüyor

**Test/build durumu (3. oturum sonu):**
- web-client: **128 test** geçiyor, tsc temiz
- api-server: 321 test geçiyor, tsc temiz
- Toplam i18n key sayısı: **~660** (en.json + tr.json eşit, parity testi yeşil)

## Yeni Mimari Parçaları

### Sistem Örnekleri (api-server)

```
packages/api-server/
├── prisma/
│   ├── examples/                    # EN demo (8 dir, 40 file) + Standard Libraries (3 dir, 39 file)
│   ├── examples-tr/                 # TR demo (8 dir, 40 file) — Standard Libraries hariç
│   └── seed-examples.ts             # 3 top-level system projesi seed eder
├── scripts/
│   └── translate-examples.mts       # examples/ → examples-tr/ üreten one-off script (620 ident map)
└── src/
    ├── routes/admin.ts              # POST /sync-examples — her iki dizini de senkronize eder
    └── services/examples-sync.ts    # rootName ('Examples' | 'Örnekler') bazlı doğru dizine yazar
```

**Dosya isim ve identifier çevirisi:** `IDENT_MAP` (script içinde, ~620 entry). Standard Libraries hariç tutulur — OMG resmi kütüphanesi, kullanıcı modelleri ona referans veriyor, asla çevrilmemeli.

### Dil-Bazlı Sistem Projesi Filtresi (frontend)

`ProjectsPage.tsx`:
```ts
const hiddenSystemRoot = language === 'tr' ? 'Examples' : 'Örnekler';
const visible = projects.filter(p => !(p.projectType === 'SYSTEM' && !p.parentId && p.name === hiddenSystemRoot));
```

API yine flat liste döner (tree olarak), frontend root seviyesinde filtreliyor. Standard Libraries her dilde görünür çünkü adı 'Examples' veya 'Örnekler' değil.

### ElementPanel — KIND_LABEL_KEYS Pattern

Önceden statik İngilizce label'lar vardı (`KIND_LABELS: Record<string, string>`). Artık her kind bir i18n key'e map'leniyor:

```ts
const KIND_LABEL_KEYS: Record<string, string> = {
  partdefinition: 'element_panel.kind_part_def',
  // ... 60 entry
};

// Component içinde:
const kindLabel = useCallback(
  (kind: string) => (KIND_LABEL_KEYS[kind] ? tr(KIND_LABEL_KEYS[kind]) : kind),
  [tr],
);
```

Aynı pattern `EDGE_KIND_LABEL_KEYS` için de uygulandı. Bu sayede dil değişince anlık güncelleme oluyor.

### DiagramViewer SVG Legend

`diagram.legend_*` (30 element türü), `diagram.edge_*` (16 ilişki türü), `diagram.view_label_*` (8 view) key'leri eklendi. Bu legend'lar **export edilen PNG/SVG'ye gömülü** — yani Türkçe diyagram export'u tamamen Türkçe.

## DB Yapısı (Güncel)

```
projects (isSystem=true, parentId=null) — 3 top-level system project:
├── Examples (projectType=SYSTEM)               ← EN modunda görünür
│   ├── Behavior, Cases, ..., Vehicle Model     (8 alt, 40 dosya)
├── Örnekler (projectType=SYSTEM)               ← TR modunda görünür
│   ├── Davranis, Senaryolar, ..., Arac Modeli  (8 alt, 40 dosya)
└── Standard Libraries (projectType=SYSTEM)     ← Her zaman görünür
    ├── Domain Libraries, Quantities and Units, Systems Library  (3 alt, 39 dosya)
```

**Önemli:** Eski seed'den kalma yanlış `projectType='USER'` kayıtları SQL UPDATE ile düzeltildi. Yeni `seed-examples.ts` artık doğru tipte oluşturuyor.

## Tamamlanmamış İşler

### 1. Tarayıcıda Doğrulama (hâlâ açık)
Dev server 3. oturumda başlatıldı ama görsel doğrulama bitirilemedi (oturum kapatıldı). Bir sonraki oturumda:
```powershell
docker start systemodel-db
pnpm dev
```
Kontrol edilecekler:
- Sol panel — TR/EN'de doğru system projeleri görünüyor mu (Standard Libraries her ikisinde de)
- DiagramViewer toolbar Türkçe (özellikle export menüsü, view selector tooltipleri)
- ElementPanel sağda — tab başlıkları, KIND label'ları (Parça Tanımı, Eylem Kullanımı vb.), ilişki etiketleri
- **YENİ — sağ tık menüsü** — Element/İlişki başlığı, Al/İade Et, "{user} tarafından alındı", Kilit Talep Et
- **YENİ — EditorPage status bar** — "X hata, Y uyarı", "Sat L, Süt C", "Sorun yok", "X satır"
- **YENİ — Sequence/Grid/Browser/Geometry renderer'ları** — boş durum mesajları, sekme/legend etiketleri, filter placeholder
- Diyagram export PNG/SVG — gömülü legend Türkçe olmalı
- Bir TR örneği aç (örn. Örnekler/Arac Modeli/BasitAracModeli.sysml) — parser kabul ediyor mu, diyagram render oluyor mu

### 2. Parser TR Identifier Uyumluluğu
TR identifier'ları (Arac, Motor, AracCalismaDurumlari, vb.) ASCII PascalCase — parser problem yapmamalı ama yine de browser'da test edilmedi. Sorun olursa `translate-examples.mts` içindeki `IDENT_MAP`'i revize edip yeniden seed.

### 3. Doc String'lerinin Çevirisi (opsiyonel)
Çevirme script'i sadece identifier çeviriyor. `doc /* ... */` blokları kısmen İngilizce kalıyor (örn. `/* The actual kutle shall be less than the istenen kutle. */`). Mekanik olarak çevrilmedi çünkü prose. İstenirse her dosya elden geçirilebilir.

### ~~4. SequenceRenderer.tsx / GridRenderer.tsx~~ ✅ TAMAM (3. oturum)
Ek olarak `BrowserRenderer` ve `GeometryRenderer` de bu oturumda externalize edildi. 24 yeni `diagram.*` key. Renderer'ların hepsi `useTranslation` kullanıyor.

### ~~4b. DiagramContextMenu.tsx~~ ✅ TAMAM (3. oturum)
`useTranslation` import bile yoktu — komple eksikti. 14 hardcoded string + 19 yeni `diagram.ctx_*` key. Sağ tık menüsünün tamamı artık TR/EN.

### ~~4c. EditorPage detay string'leri~~ ✅ TAMAM (3. oturum)
Confirm dialog, Request butonu, Problems paneli ("errors/warnings/Ln/Col"), status bar ("No problems"/"X lines"), "Apply: fix" tooltip → 8 yeni `editor.*` key.

### ~~4d. SettingsPage detay string'leri~~ ✅ TAMAM (3. oturum)
Token "Created/Last used/Expires" metadata fragmentleri, "this user" fallback, screenshot `alt` attribute'leri → 6 yeni `settings.*` key.

### ~~4e. BugReportButton~~ ✅ TAMAM (3. oturum)
`alt="preview"` → 1 yeni `bug_report.alt_preview` key.

### 5. Terminoloji Review (öncelik)
`docs/translation-review.md` — özellikle 🔴 flag'li öğeler (kilit/iade, view name'leri, MBSE jargon). **Muhlis'in pas atması gereken yer.** Yeni eklenen 3. oturum key'leri de aynı terminoloji havuzunu kullanıyor:
- `ctx_check_in` = "İade Et", `ctx_check_out` = "Al", `ctx_request_unlock` = "Kilit Talep Et" — kilit/iade ailesi 🔴
- `editor.request_btn` = "Talep Et" — kilit talep terminolojisi 🔴
- `editor.problems_line_col` = "Sat L, Süt C" — kısaltılmış, alternatifi "Satır L, Sütun C" 🟡
- `sequence_legend_sync` = "eşli/gönder" — UML "sync/send" terimi 🟡, alternatif "senkron/gönder"

### 6. Bundle Size Doğrulama
```bash
pnpm --filter @systemodel/web-client build
ls -lh packages/web-client/dist/assets/*.js
```
Brief'in NFR-I18N-01 hedefi <50KB artış. Şu an synchronous import — eğer büyürse code-split düşünülebilir.

### 7. Production Deployment
- Migration: zaten production'a deploy edildi (`20260511000000_add_user_preferred_language`)
- DB seed: production'da çalıştırmak gerekiyor — `npx tsx prisma/seed-examples.ts import` (eski Examples dahil silip yeniden seed edecek, dikkat!)
- Daha güvenli: `POST /api/admin/sync-examples` endpoint'ini admin token ile çağırmak (idempotent)
- Build + sync: `pnpm build` → `dist`'i Hetzner'a sync → `pm2 start ecosystem.config.cjs`

### 8. EditorPage AI Internal References
AI assistant'ın internal prompt referansları hala İngilizce. Brief'te Phase 3 olarak işaretli — şu an out-of-scope.

### 9. LegendPanel Swatch Kısaltmaları (KASTEN ÇEVRİLMEDİ)
`LegendPanel.tsx` içindeki ~23 kısaltma (`def`, `part`, `attr`, `port`, `enum`, `act`, `state`, `req`, `cst`, `ifc`, `alloc`, ...) gerçek SysML v2 dil keyword'leriyle paralel görsel sembolik etiketler. SysML dilinin kendisi İngilizce olduğu için bunlar bilinçli olarak İngilizce bırakıldı (⚪ loanword kategorisi).

## Test Durumu (3. oturum sonu)

| Paket | Test |
|---|---|
| web-client | 128 (i18n parity testi dahil — yeni key'lerle hâlâ yeşil) |
| api-server | 321 (users/preferences dahil) |
| diagram-service | 598 |
| **Toplam** | **1047** |

Hepsi geçiyor, tsc her pakette temiz. Vite HMR 3. oturumun tüm 6 dosya değişikliğini hatasız aldı.

## Anahtar Dosya Yer İmleri (Güncellenmiş)

```
packages/web-client/src/
├── i18n/
│   ├── tr.json, en.json          # ~660 key, 11 namespace (3. oturumda diagram.ctx_*, sequence_*, grid_*, browser_*, geometry_*, editor confirm/problems/status, settings token_*, bug_report alt_* eklendi)
│   └── types.d.ts                # en.json'dan derive ediliyor (otomatik)
├── store/i18n.ts                 # Zustand persist
├── components/Diagram/
│   ├── DiagramViewer.tsx         # tr() ile toolbar + SVG legend
│   ├── ElementPanel.tsx          # KIND_LABEL_KEYS pattern
│   ├── DiagramContextMenu.tsx    # YENİ (3. oturum) — sağ tık menüsü tamamen tr()
│   ├── SequenceRenderer.tsx      # YENİ (3. oturum) — boş durum, legend, ctx menu
│   ├── GridRenderer.tsx          # YENİ (3. oturum) — REL_TABS labelKey pattern
│   ├── BrowserRenderer.tsx       # YENİ (3. oturum) — filter placeholder, boş durum
│   └── GeometryRenderer.tsx      # YENİ (3. oturum) — başlık + açıklama
├── pages/
│   ├── ProjectsPage.tsx          # language-based system project filtering
│   ├── EditorPage.tsx            # 3. oturumda problems panel, status bar, confirm, Request btn tamamlandı
│   └── SettingsPage.tsx          # 3. oturumda token metadata, alt attrs tamamlandı
└── components/
    └── BugReportButton.tsx       # 3. oturumda alt_preview eklendi

packages/api-server/
├── prisma/
│   ├── examples-tr/              # YENİ — 40 TR dosya
│   ├── examples/                 # Mevcut — 40 EN demo + 39 Standard Libraries
│   └── seed-examples.ts          # Üçlü top-level seed
├── scripts/
│   └── translate-examples.mts    # YENİ — 620 entry IDENT_MAP
└── src/
    ├── routes/admin.ts           # sync-examples her iki dizini
    └── services/examples-sync.ts # rootName-bazlı dizin seçimi

docs/translation-review.md         # Terminoloji review (henüz tamamlanmadı)
```

## Dev Komutları

```powershell
# Setup
docker start systemodel-db
pnpm install

# Dev
pnpm dev

# TR örnekleri yeniden üret (identifier eklenirse)
cd packages/api-server
npx tsx scripts/translate-examples.mts

# Seed
npx tsx prisma/seed-examples.ts import

# Tests
pnpm --filter @systemodel/web-client test
pnpm --filter @systemodel/api-server test

# Type-check
pnpm --filter @systemodel/web-client exec tsc --noEmit

# DB inspect (TR doğrulama için faydalı)
docker exec systemodel-db psql -U postgres -d systemodel -c "SELECT name, \"projectType\" FROM projects WHERE \"isSystem\"=true AND \"parentId\" IS NULL;"
```

## Açık Sorular (devamı)

1. **Parser TR identifier'ı sorunsuz kabul ediyor mu?** — Browser'da TR örneği açıp test edilecek.
2. **doc string'leri çevrilecek mi?** — Şu an karma (TR identifier + EN cümle). Estetik mesele.
3. **MBSE jargon onayı** — `docs/translation-review.md` üzerinden Muhlis'in pas atması gereken seçimler var.
4. **SequenceRenderer/GridRenderer ne zaman?** — Phase 1.5, opsiyonel.
5. **Production deployment hangi yaklaşımla?** — `seed-examples.ts import` (force) vs `POST /sync-examples` (idempotent)? Production verisi varsa ikincisi daha güvenli.
