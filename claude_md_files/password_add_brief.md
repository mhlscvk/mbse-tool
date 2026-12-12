# Brief: Password Add for Google-Authenticated Users (Flow 1)

## 1. Bağlam

Systemodel platformunda kullanıcılar şu an iki yöntemden biriyle kayıt olabiliyor:
- **Email + şifre** ile kayıt → `passwordHash` set ediliyor
- **Google OAuth** ile kayıt → `passwordHash` null kalıyor, `googleId` set ediliyor

Sorun: Google ile kayıt olan kullanıcılar **sadece** Google üzerinden giriş yapabiliyor. Şifre eklemenin bir yolu yok.

Hedef: Google ile authenticated kullanıcıların Settings panelinden şifre belirleyebilmesi ve böylece her iki yöntemle giriş yapabilmesi.

## 2. Kapsam

### In scope
- Settings sayfasında yeni "Security" alt-paneli (varsa mevcut Security paneline ekle)
- `POST /api/auth/password/set` endpoint — passwordHash'i null olan kullanıcılar için
- Password validation (mevcut register endpoint'indeki kurallarla aynı)
- Başarılı password set sonrası confirmation email
- Login sayfasında, email girildiğinde kullanıcının auth method'larını gösteren UX (aşağıda detay)

### Out of scope (bu sprint'te değil)
- Email/şifre kayıtlı kullanıcının Google bağlaması (Akış 2)
- Otomatik account linking (Akış 3) — ayrı bir security review gerektiriyor
- Password change flow (passwordHash zaten varken değiştirme) — şu an "forgot password" üzerinden hallediliyor
- Two-factor authentication

## 3. Önkoşullar — Mevcut Sistem Doğrulaması

Implementation'a başlamadan önce şunları doğrula ve gerekirse bana sor:

1. **Prisma schema'da `User` modeli** — `passwordHash` ve `googleId` field'ları opsiyonel mi? (Beklenen: ikisi de `String?`)
2. **Mevcut register endpoint'indeki password validation kuralları** — minimum karakter, büyük harf, rakam, özel karakter zorunluluğu var mı? (Aynısını uygulayacağız)
3. **Mevcut password hashing** — bcryptjs salt rounds kaç? (Aynısını kullan)
4. **Email service** — `nodemailer` ile transactional email gönderiliyor mu? Template sistemi nasıl? (Aynı sistemi kullan)

Bu 4 noktayı doğrulamadan başlama.

## 4. Fonksiyonel Gereksinimler

### FR-PWD-01: Set Password Endpoint
```
POST /api/auth/password/set
Auth: JWT required (mevcut middleware)
Body: { password: string, confirmPassword: string }
```

**Davranış:**
- Kullanıcı JWT'den çek (auth middleware halletti zaten)
- `user.passwordHash` zaten varsa → **409 Conflict** dön: `{ error: "PASSWORD_ALREADY_SET", message: "Bu hesapta zaten şifre tanımlı. Şifrenizi değiştirmek için 'Forgot password' kullanın." }`
- `password !== confirmPassword` → **400 Bad Request**: `{ error: "PASSWORD_MISMATCH" }`
- Password validation fail → **400 Bad Request** + specific error code (Zod schema ile)
- Başarılı → bcrypt hash, `User.passwordHash` update, **200 OK**: `{ success: true }`
- Yan etki: Confirmation email gönder (FR-PWD-03)

### FR-PWD-02: Settings UI
Mevcut Settings sayfasında "Security" panelinde yeni bir kart/section:

**Durum 1: Kullanıcının `passwordHash` null (Google-only)**
- Başlık: "Add password"
- Açıklama: "Google ile giriş yapıyorsunuz. Ayrıca şifre belirleyerek email ile de giriş yapabilirsiniz."
- Form: New password + Confirm password
- Submit button: "Set password"
- Validation: real-time (Zod resolver ile, react-hook-form var mı kontrol et — yoksa basit useState)
- Success state: "Şifreniz ayarlandı. Artık email ile de giriş yapabilirsiniz." + onay emaili gönderildiği bilgisi

**Durum 2: Kullanıcının `passwordHash` zaten var**
- Bilgi göster: "Bu hesapta şifre tanımlı."
- "Change password" linki → "Forgot password" akışına yönlendir (mevcut)

### FR-PWD-03: Confirmation Email
Password ekleme başarılı olduğunda kullanıcının email'ine bilgi maili git:

**Subject:** "Hesabınıza şifre eklendi"
**Body (kısa, mevcut template stiline uygun):**
> [Kullanıcı adı] merhaba,
>
> Systemodel hesabınıza yeni bir şifre eklendi. Artık [email] adresiyle hem Google ile hem de şifrenizle giriş yapabilirsiniz.
>
> Eğer bu işlemi siz yapmadıysanız, hesabınız ele geçirilmiş olabilir. Hemen şifrenizi sıfırlayın ve Google bağlantınızı kontrol edin: [link]
>
> Systemodel ekibi

**Neden önemli:** Eğer bir saldırgan kullanıcının Google oturumunu ele geçirip şifre eklerse, kullanıcı bu emaille uyanır.

### FR-PWD-04: Login Page UX Enhancement
Login sayfasında, email field'a değer girildikten sonra (blur veya 500ms debounce):

- `GET /api/auth/methods?email=<email>` endpoint çağrılır
- Response: `{ hasPassword: boolean, hasGoogle: boolean }`
- UI buna göre adapte olur:
  - `hasPassword && hasGoogle` → "You can sign in with password or Google" + her iki seçenek de aktif
  - `hasPassword && !hasGoogle` → password field göster (mevcut davranış)
  - `!hasPassword && hasGoogle` → password field disable + "Bu hesap Google ile giriş yapıyor" + Google button highlight
  - Hiçbiri yok (email DB'de yok) → mevcut davranış (form submit'e bırak, attacker'a info verme)

**Privacy notu:** Bu endpoint email enumeration vector. Mevcut kayıt sisteminin email enumeration'a karşı koruması (aynı response, timing-safe) burada da uygulanmalı:
- Email DB'de yoksa: `{ hasPassword: false, hasGoogle: false }` dön (random delay ile timing-safe)
- Email DB'de varsa: gerçek değerleri dön

Bu trade-off: UX iyileşmesi vs. minor info disclosure. Kabul edilebilir çünkü zaten "Forgot password" akışı bu bilgiyi sızdırabilir. Ama timing-safe olsun.

## 5. Non-Functional Gereksinimler

### NFR-PWD-01: Security
- bcrypt cost ≥ 10 (mevcut sistemle aynı)
- Rate limit: `POST /password/set` → 5 attempt / 1 hour / user
- Rate limit: `GET /auth/methods` → 10 attempt / 1 minute / IP
- CSRF: mevcut middleware kullanılmalı
- Password Zod schema regex'i `validator` library ile değil custom regex ile yapılmalı (predictable, reviewable)

### NFR-PWD-02: Audit
Password ekleme audit log'a yazılmalı (mevcut audit pattern varsa kullan):
```
{
  userId,
  action: "PASSWORD_ADDED",
  timestamp,
  ipAddress,
  userAgent
}
```

### NFR-PWD-03: Test Coverage
Minimum test'ler:
- Happy path: Google user şifre ekler, başarılı
- Conflict: passwordHash zaten varken endpoint çağrılır → 409
- Validation: weak password → 400
- Mismatch: confirmPassword farklı → 400
- Auth: JWT yok → 401
- `/auth/methods`: email yok / sadece password / sadece google / her ikisi → 4 case
- Email enumeration: timing-safe verification

## 6. Kabul Kriterleri

- [ ] Google ile kayıt olmuş bir test user'la giriş yap → Settings → Security → "Add password" görünüyor
- [ ] Geçerli password gir → başarı mesajı, confirmation email gönderildi
- [ ] Aynı kullanıcı çıkış yap → email + yeni şifre ile giriş yapabiliyor
- [ ] Aynı kullanıcı çıkış yap → Google ile de hâlâ giriş yapabiliyor (mevcut akış bozulmadı)
- [ ] Aynı kullanıcı Settings'e tekrar girdiğinde "şifre zaten tanımlı" durumu görünüyor
- [ ] Login sayfasında Google-only kullanıcının emaili girilince password field disable oluyor
- [ ] Login sayfasında her iki yöntemi olan kullanıcının emaili girilince ikisi de aktif
- [ ] Email enumeration testi: olmayan email girilince response timing 200ms ± 50ms (var olan email ile aynı)
- [ ] Rate limit testi: 6. attempt 429 dönüyor
- [ ] Mevcut 1006 test bozulmadı
- [ ] Yeni testler eklendi (yukarıdaki 7 case)

## 7. Kısıtlar

- **Mevcut Prisma schema değişmemeli** — sadece backend route + UI
- **Mevcut auth middleware'i kullan** — yeni JWT logic yazma
- **Mevcut email template stilini takip et** — yeni branding üretme
- **Mevcut Settings sayfası yapısı** — yeni route ekleme, mevcut tab'ı kullan
- **i18n** — eğer Türkçe/İngilizce desteği varsa, mesajları her iki dilde ekle. Yoksa şimdilik İngilizce yaz, ama mesajları sabit (constant) olarak dışarı çıkar ki sonradan i18n eklenebilsin

## 8. Deliverable Listesi

1. `packages/api-server/src/routes/auth.ts` — yeni endpoint'ler (`/password/set`, `/auth/methods`)
2. `packages/api-server/src/services/auth-service.ts` (veya benzer) — password add iş mantığı
3. `packages/api-server/src/config/schemas.ts` — Zod schema (mevcut password regex'i ile aynı)
4. `packages/api-server/src/templates/email/password-added.html` (veya benzer template path)
5. `packages/web-client/src/pages/Settings/Security.tsx` (veya benzer) — UI section
6. `packages/web-client/src/pages/Login/Login.tsx` — auth method probe + UI adaptation
7. `packages/web-client/src/services/api-client.ts` — yeni endpoint client method'ları
8. Test dosyaları (her layer için)
9. README veya `docs/auth.md` güncellemesi

## 9. Sıra Önerisi

1. Önce mevcut sistemi anla — register endpoint'indeki password kurallarını, bcrypt config'i, email template'ini bul
2. Backend: `/password/set` endpoint + service + test
3. Backend: `/auth/methods` endpoint + test
4. Email template
5. Frontend: Settings UI
6. Frontend: Login UX
7. End-to-end test (manual)

## 10. Sorular (Antigravity Claude'a)

Aşağıdaki noktalarda netleştirme gerekirse bana sor:
- Mevcut audit log mekanizması var mı, yoksa structured logging mi yetiyor?
- Email template Markdown mı HTML mi?
- Settings sayfası nasıl organize? Tab'lı mı, accordion mı? (Mevcut yapıyı takip etmek için)
- i18n kullanılıyor mu?
