# Brief: i18n Foundation — UI Localization (Phase 1 of 3)

## 1. Bağlam

Systemodel platformu şu an sadece İngilizce. Türkiye pazarına yönelmek ve hedef kitlenin önemli bir kısmının (özellikle MBSE'ye yeni başlayan Türk mühendisler) deneyimini iyileştirmek için Türkçe destek ekleniyor.

Bu brief üç aşamalı bir lokalizasyon planının **birinci aşamasıdır** — i18n altyapısı kurulumu ve tüm UI metinlerinin lokalizasyonu. Email template'leri ve AI system prompt'ları sonraki aşamalarda ele alınacak (kapsam dışında).

## 2. Strateji

- **Varsayılan dil:** Türkçe
- **Dil tespiti:** Browser'ın `Accept-Language` header'ı (ilk ziyaret) → kullanıcı tercihi (sonraki ziyaretler)
- **Dil değiştirme:** Header'da text-based dropdown (`TR` / `EN`, hover'da tam isim)
- **Persist:** localStorage + authenticated user ise DB'de `User.preferredLanguage` field'ı

## 3. Kapsam

### In scope
- i18n altyapısı (library seçimi + setup)
- Tüm web-client UI metinlerinin externalize edilmesi
- Türkçe (`tr`) ve İngilizce (`en`) translation dosyaları
- Browser dili tespit logic'i (`Accept-Language`)
- localStorage persist + DB persist (authenticated user)
- Header'da dil seçici dropdown
- Date/time/number formatting (locale-aware)
- Pluralization desteği (Türkçe + İngilizce)
- Türkçe-spesifik karakter handling (`i/İ`, `ı/I` toLowerCase/toUpperCase issues)

### Out of scope (sonraki aşamalar)
- Email template lokalizasyonu (Aşama 2)
- AI system prompt'larının Türkçe versiyonu (Aşama 3)
- Training modülü içeriğinin çevirisi (Aşama 3)
- LSP hover bilgileri (sonraki aşama)
- SysML v2 keyword'leri çevirisi — **kapsam dışı, syntax İngilizce kalacak**

### Explicit out of scope
- 3. dil eklenmesi (Almanca, Arapça vb.) — altyapı izin versin ama bu sprint'te eklenmiyor
- RTL (right-to-left) desteği
- URL routing değişikliği (`/tr/projects` gibi prefix kullanımı yok)

## 4. Önkoşullar — Mevcut Sistem Doğrulaması

Implementation öncesi şunları doğrula ve gerekirse bana sor:

1. **Mevcut UI string'leri** — kabaca kaç adet ve nerede dağılmış? (hızlı bir grep ile tahmin)
2. **State management** — Zustand store'ları nasıl organize? (i18n state'i için yeni store mu yoksa mevcut bir store'a mı eklemeli)
3. **User schema** — `User` model'ında `preferredLanguage` benzeri bir field var mı? (Yoksa migration gerekli — schema değişikliğinden kaçınmak istiyoruz, ama bu küçük ve gerekli)
4. **Date/number formatting** — şu an `Date.toLocaleString` mi yoksa `date-fns` / `dayjs` mi kullanılıyor?
5. **Mevcut header bileşeni** — dil seçici nereye eklenecek, mevcut yapı nasıl?

## 5. Library Seçimi

Antigravity Claude'un kararına bırakıyorum, ama tercih sırası:

1. **i18next + react-i18next** — yaygın, dokümantasyon güçlü, namespacing ve lazy-loading destekli
2. **react-intl (FormatJS)** — daha modern, ICU MessageFormat (pluralization için ideal), build-time extraction
3. **Custom solution** — sadece eğer 1 ve 2 mevcut bağımlılıklarla çakışıyorsa

**Karar kriteri:** Mevcut bundle size etkisi, TypeScript desteği, namespacing yeteneği. Antigravity Claude tercihini ve gerekçesini yazılı olarak belirtsin.

## 6. Fonksiyonel Gereksinimler

### FR-I18N-01: Translation Key Structure
Tüm UI metinleri namespace'li key'lerle organize edilmeli:

```
auth.login.title              → "Giriş yap" / "Sign in"
auth.login.email_placeholder  → "E-posta adresiniz" / "Your email"
auth.login.submit             → "Giriş yap" / "Sign in"
projects.create.button        → "Yeni proje" / "New project"
errors.network                → "Bağlantı hatası" / "Network error"
common.save                   → "Kaydet" / "Save"
common.cancel                 → "İptal" / "Cancel"
```

**Naming convention:**
- Lowercase, snake_case
- Hierarchical (page → section → element)
- `common.*` reusable terimler için
- `errors.*` hata mesajları için
- Anlamı tanımlayın, içeriği değil (`button.submit` ❌, `auth.login.submit` ✅)

### FR-I18N-02: Translation File Format
- `packages/web-client/src/i18n/tr.json` ve `en.json`
- Nested object structure (i18next varsayılanı)
- Comment yok (JSON), ama key isimleri açıklayıcı olsun
- Her iki dosya **aynı key set'ine sahip olmalı** — eksik key'ler build-time'da uyarı verecek

### FR-I18N-03: Browser Language Detection
İlk ziyarette dil tespit logic'i:

```
1. localStorage'da preferredLanguage var mı?
   → Varsa onu kullan
2. Authenticated user ise DB'den User.preferredLanguage al
   → Varsa onu kullan, localStorage'a yaz
3. Browser Accept-Language'i kontrol et
   → 'tr' veya 'tr-TR' varsa → Türkçe
   → 'en' varsa → İngilizce
4. Hiçbiri uymazsa → varsayılan Türkçe
```

**Backend tarafı:** SPA'nın initial render'ı için server-side detection gerekmeyebilir (client-side yeterli). Ama API'den döndürülen hata mesajlarının dilini belirlemek için `Accept-Language` header'ı parse edilmeli.

### FR-I18N-04: Language Switcher UI
Header'a dil seçici ekle:

```
[TR ▾]
   Türkçe ✓
   English
```

- Text-only (bayrak ikonu yok — politik konuları ve dil ≠ ülke kafa karışıklığını önlemek için)
- Aktif dil işaretli (checkmark)
- Tıklayınca dropdown açılır, seçim yapılınca:
  - i18n state güncellenir (anında re-render)
  - localStorage'a yazılır
  - Authenticated user ise API'ye PATCH (`/api/users/me/preferences`) gönderilir
  - Sayfa yenilemesi gerekmez

### FR-I18N-05: User Preference Persistence
Authenticated user'ın dil tercihi kalıcı olmalı:

- **Schema:** `User.preferredLanguage` field'ı (`String?` — null ise browser tercihi kullanılır)
- **Endpoint:** `PATCH /api/users/me/preferences` body: `{ preferredLanguage: 'tr' | 'en' }`
- **Auth:** JWT required
- **Response:** Updated user preferences
- **Yan etki:** localStorage'da da güncellenir (sync)

### FR-I18N-06: Locale-Aware Formatting
Date, time, number formatting Intl API ile yapılmalı:

```typescript
new Intl.DateTimeFormat('tr-TR').format(date)  // "10.05.2026"
new Intl.DateTimeFormat('en-US').format(date)  // "5/10/2026"
new Intl.NumberFormat('tr-TR').format(1234.5)  // "1.234,5"
new Intl.NumberFormat('en-US').format(1234.5)  // "1,234.5"
```

Aktif locale i18n state'inden alınmalı, hardcoded olmamalı.

### FR-I18N-07: Pluralization
Türkçe ve İngilizce pluralization farklı çalışıyor — i18n library'sinin plural rules'ünü kullan:

```
en: { "files": { "one": "{{count}} file", "other": "{{count}} files" } }
tr: { "files": { "one": "{{count}} dosya", "other": "{{count}} dosya" } }
```

(Türkçe'de tekil/çoğul farkı yoktur — aynı kelime, ama yine de plural rule kullanmak ileride sürpriz dilleri korur.)

### FR-I18N-08: Türkçe Karakter Handling
JavaScript'te `'I'.toLowerCase()` → `'i'` (yanlış Türkçe için, doğrusu `'ı'`).
Tüm `toLowerCase()` ve `toUpperCase()` çağrıları için locale-aware versiyon kullan:

```typescript
'I'.toLocaleLowerCase('tr-TR')  // 'ı' ✓
'i'.toLocaleUpperCase('tr-TR')  // 'İ' ✓
```

**Aksiyon:** Mevcut codebase'de string casing yapılan tüm yerleri tara (özellikle email validation, search/filter, sort) ve gerekirse locale parametresi ekle. Ama dikkat: email karşılaştırması için **her zaman `'en'` locale** kullan (email'ler dil-bağımsız).

## 7. Non-Functional Gereksinimler

### NFR-I18N-01: Performance
- Translation dosyaları lazy-load edilmeli (initial bundle'a girmemeli)
- Dil değiştirme sonrası re-render <100ms
- Bundle size artışı <50KB (library + translations dahil)

### NFR-I18N-02: Maintainability
- Yeni bir UI metni eklendiğinde key + tr + en üçü birlikte commit edilmeli
- Eksik translation'lar build sırasında warning vermeli (mümkünse error)
- Lint rule veya pre-commit hook: hardcoded string'leri yakala

### NFR-I18N-03: Test Coverage
- Dil tespit logic'i unit test (her senaryo için)
- Language switcher integration test
- Türkçe karakter handling test'leri

### NFR-I18N-04: Accessibility
- Dil seçici keyboard ile erişilebilir
- `<html lang="tr">` veya `<html lang="en">` aktif dile göre güncellenmeli (screen reader için)

## 8. Çeviri Kalitesi

### Önemli not
**Otomatik çeviri kullanma.** Antigravity Claude metinleri direkt Türkçeye çevirebilir, ama MBSE / sistem mühendisliği jargon'unda doğru terminoloji kullanmak şart. Örneğin:
- "Block Definition Diagram" → "Blok Tanım Diyagramı" (literal) vs "BDD" (akademik kullanım) — duruma göre
- "Requirement" → "Gereksinim" (standart)
- "Stakeholder" → "Paydaş" (standart)
- "Deploy" → "Yayına al" / "Dağıt" (context bağımlı)
- "Endpoint" → "Uç nokta" / "Endpoint" (teknik terimler genelde İngilizce kalır)

**Yaklaşım:** Antigravity Claude çevirileri **draft** olarak yazsın, ama her translation key için bana review için liste çıkarsın. Ben Türkçe MBSE jargon'unda son okumayı yapacağım.

**Style guide:**
- Sen-dil değil, siz-dil kullan ("Giriş yapın" değil "Giriş yap")
- Kısa ve net, mühendis tonunda
- "lütfen" gibi gereksiz yumuşatıcılardan kaçın
- Hata mesajları neyin yanlış olduğunu söylesin, suçlamasın

## 9. Kabul Kriterleri

- [ ] i18n library kuruldu, gerekçesi yazılı belirtildi
- [ ] `tr.json` ve `en.json` dosyaları oluşturuldu, key set'leri identical
- [ ] Tüm hardcoded UI string'leri externalize edildi (sample bir grep ile doğrulandı: `grep -r "['\"][A-Z][a-zA-Z ]\{4,\}['\"]"` minimal sonuç dönmeli)
- [ ] Yeni kullanıcı browser dili Türkçe ise → site Türkçe açılıyor
- [ ] Browser dili İngilizce → site İngilizce açılıyor
- [ ] Header'da TR/EN dropdown var, çalışıyor
- [ ] Dil değiştirildikten sonra refresh yapılınca tercih korunuyor (localStorage)
- [ ] Authenticated user dilini değiştirdikten sonra başka cihazda da Türkçe açılıyor (DB persist)
- [ ] Date format Türkçe modda `10.05.2026`, İngilizce modda `5/10/2026`
- [ ] Number format locale-aware
- [ ] `<html lang="...">` güncel
- [ ] Türkçe karakter casing test'i geçiyor
- [ ] Mevcut 1006 test bozulmadı
- [ ] Yeni test'ler eklendi (dil tespit, switcher, casing)
- [ ] Çeviri review listesi çıkarıldı (Markdown veya CSV)

## 10. Kısıtlar

- **Schema değişikliği minimum** — sadece `User.preferredLanguage` ekle, başka değişiklik yok
- **Backward compatibility** — eski JWT token'lı oturumlar bozulmamalı
- **SSR/SEO yok** — şu an SPA, server-side i18n gerekmiyor
- **Bundle size disiplini** — translation dosyaları code-split edilmeli

## 11. Deliverable Listesi

1. `packages/web-client/src/i18n/index.ts` — i18n config + initialization
2. `packages/web-client/src/i18n/tr.json` — Türkçe translations
3. `packages/web-client/src/i18n/en.json` — İngilizce translations
4. `packages/web-client/src/components/LanguageSwitcher.tsx`
5. `packages/web-client/src/store/i18n-store.ts` (Zustand) — aktif dil state'i
6. `packages/web-client/src/utils/locale.ts` — Türkçe karakter helper'ları
7. `packages/api-server/prisma/migrations/.../migration.sql` — `preferredLanguage` field
8. `packages/api-server/src/routes/users.ts` — `/users/me/preferences` endpoint
9. Test'ler
10. **Çeviri review listesi** — `docs/translation-review.md` (key + EN + TR (draft) tablosu)
11. README güncellemesi (i18n nasıl extend edilir)

## 12. Sıra Önerisi

1. Mevcut sistemi anla (önkoşullar) + library seç
2. i18n altyapısını kur (init, config, store)
3. Translation dosyalarını oluştur (key structure)
4. Bir pilot sayfayı (login veya settings) end-to-end externalize et — pattern'i doğrula
5. Schema migration + endpoint
6. LanguageSwitcher component
7. Browser detection + persist logic
8. Geri kalan tüm sayfalardaki string'leri externalize et (mekanik iş)
9. Türkçe karakter audit (toLowerCase/toUpperCase tarama)
10. Date/number formatting refactor
11. Test coverage
12. Translation review listesini bana hazırla

## 13. Sorular (Antigravity Claude'a)

- Mevcut Zustand store organizasyonu nasıl — yeni `i18nStore` mı, mevcut bir store'a mı eklemeli?
- React Suspense ile lazy-loading yapılıyor mu?
- Mevcut hata mesajları nasıl handle ediliyor (toast, modal, inline) — i18n key map'lemesi nereden çekilecek?
- API hata response'larının `error` field'ı zaten translation key olarak mı dönüyor, yoksa human-readable string mi? (Backend response'larının da i18n'e uyum sağlaması için)
