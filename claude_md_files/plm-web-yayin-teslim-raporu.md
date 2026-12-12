# plm.payandalab.com: yayın ve Systemodel girişi, teslim raporu

Tarih: 2026-12-06 · Brief: `plm-web-yayin-brief.md` · Depolar: `mhlscvk/mbse-tool`, `mhlscvk/payanda-platform`

## PR'lar
| Depo | PR | Konu | Durum |
|---|---|---|---|
| mbse-tool | #29 | OAuth giriş istemcileri ve `userinfo` (`payanda-plm`) | Birleştirildi (`2f23923`), deploy yeşil |
| payanda-platform | #11 | Web servisi, nginx, salt okuma rolü, birlikte yayın ve izleme | Birleştirildi (`c231900`), deploy yeşil |
| payanda-platform | #12 | Oturumlar sunucu tarafında | Birleştirildi (`83a3184`), deploy yeşil |

Ayrıca bu oturumda: mbse-tool #28 (editör anahtar kelimeleri ve kardeş dosya importları).

## Kapsamlar ve userinfo
- **Kapsamlar:** `openid profile email` (Systemodel'de aynı adlarla). `openid` her zaman verilir. `mcp` ve `offline_access` bu istemciye verilmez (`invalid_scope`).
- **`userinfo`:** `GET https://systemodel.com/api/oauth/userinfo`, Bearer token'la. Döndürdüğü alanlar:
  - `sub`: Systemodel kullanıcı kimliği;
  - `name`: `profile` kapsamıyla;
  - `email`: `email` kapsamıyla.
  - Metadata belgesinde `userinfo_endpoint` olarak ilan ediliyor.
- **İstemci `payanda-plm`:**
  - Gizli istemci (`client_secret_post`). Dinamik kayıtla değil, sunucuda `prisma/oauth-client.ts` ile kaydedildi; Systemodel yalnızca anahtarın sha256'sını saklıyor.
  - Dönüş adresi tam eşleşmeyle yalnızca `https://plm.payandalab.com/auth/callback`.
  - Token 5 dakikalık, yenileme token'ı yok. `userinfo` kaynağına bağlı; `/mcp` ve SysML v2 API reddediyor.
- **Onay ekranı:** "Systemodel ile giriş", "Payanda plm" adı, yalnızca "adını ve e-posta adresini görmek" ve "Projelerini ve dosyalarını açamaz, değiştiremez".

## DNS
Senin yapman gereken bir şey yok: `plm.payandalab.com` zaten 65.109.134.254'ü gösteriyor.

## Kabul sonuçları
| # | Kabul | Sonuç | Kanıt |
|---|---|---|---|
| 1 | Giriş, Item listesi | Geçti | Muhlis telefondan girdi, Item listesi açıldı. Log'da `/` → `/auth/login` → `/auth/callback` 302 → `/` 200 (18:24:10–18:24:25 UTC). Verilen token: `userinfo` kaynağına bağlı, `openid profile email`, yenileme token'ı yok. Veritabanında canlı senkronun 10 Item'ı var. |
| 2 | Yetkisiz hesap 403 | Geçti | Muhlis izin listesinde olmayan başka bir Systemodel hesabıyla denedi. `/auth/callback` 18:27:29 ve 18:27:42 UTC'de 403 döndü; sonrasında hiçbir sayfa 200 dönmedi, oturum açılmadı. 18:27:50'de bir dönüş daha 401 ile bitti (onayda "Vazgeç", giriş iptal). |
| 3 | Token sınırı | Testte geçti; üretimde gerçek token'la denenmedi | Bkz. aşağıdaki maddeler |
| 4 | Veritabanı ve dosya ayrımı | Geçti | Bkz. aşağıdaki maddeler |
| 5 | Güvenlik başlıkları, log | Geçti | Bkz. aşağıdaki maddeler |
| 6 | Birlikte yayın, geri alma | Geçti | Bkz. aşağıdaki maddeler |
| 7 | İzleme | Geçti | Web servisi durdu → `sync-status` iş 47684240577 `failure` (`plm web servisi: inactive`, `SAĞLIKSIZ`); başladı → iş 47684288279 `success` |
| 8 | Sırlar | Geçti | Bkz. aşağıdaki maddeler |

**3. kabulün kanıtları:**
- **Uçtan uca testler (#29, `oauth-signin.e2e.test.ts`, gerçek HTTP):**
  - bu istemcinin token'ı `/mcp`'de ve `/api/sysml/v2`'de 401 alıyor;
  - `userinfo` MCP token'ını reddediyor.
- **Üretimde denenenler:**
  - yanlış dönüş adresi 400;
  - PKCE olmadan istek `invalid_request`;
  - `mcp` kapsamı `invalid_scope`;
  - eksik ya da yanlış istemci anahtarı 401 `invalid_client`;
  - token'sız `userinfo` 401.
- **Denenmeyen:** Gerçek bir `payanda-plm` token'ının `/mcp`'de reddedilmesi üretimde denenmedi, çünkü uygulama token'ı saklamıyor.
- **Destekleyen bulgu:** Muhlis'in girişinde verilen token veritabanında `userinfo` kaynağına bağlı. `/mcp` yalnızca MCP kaynağına bağlı token'ları kabul ediyor (`verifyAccessToken`); bu, reddi kod düzeyinde destekliyor ama gerçek bir istekle doğrulanmış değil.

**4. kabulün kanıtları:**
- `payanda_web` ile `INSERT`, `DELETE` ve `CREATE` → "permission denied". `UPDATE` denemesi yetki kontrolüne varmadan sözdizimi hatası verdi; rolün `UPDATE` yetkisi zaten yok.
- Veri yazan `run_baseline_check` → "permission denied".
- `check_baseline` ve `baseline_diff` çalışıyor. Sunucuda baseline yok, bu yüzden ikisi de 0 satır döndü.
- `default_transaction_read_only = on`.
- `systemodel`, `sanalsinif`, `postgres` ve `template1` veritabanlarına bağlantı `pg_hba` tarafından reddediliyor.
- `payanda-web` kullanıcısı `live-sync.env`'i okuyamıyor, `/etc/payanda`'ya giremiyor; `payanda` kullanıcısı `plm-web.env`'i okuyamıyor.

**5. kabulün kanıtları:**
- **Başlıklar:** HSTS (`max-age=31536000; includeSubDomains`), uygulamanın CSP'si (`script-src 'none'` …), çerez `Secure; HttpOnly; SameSite=Lax`.
- **Erişim:** `/health` dışarıdan 404; http adresi https'e yönleniyor.
- **Log:** `/auth/callback?code=…` isteği ne nginx'in ne gunicorn'un erişim log'unda sorgu dizesi bırakıyor. Deneme değeri log'larda 0 kez geçiyor.

**6. kabulün kanıtları:**
- #11'in yayını iki servisi birlikte başlattı; ikisinin sağlığı da geçti (`c231900`).
- **Tatbikat:**
  - Sunucuda yalnızca yerel, web `/health`'i 503 yapan bir commit (`71da5f8`) yayın betiğiyle yayına alındı.
  - Betik 90 sn sonra "son sağlık sonucu (plm web): … 503" dedi ve iki servisi birlikte `c231900`'e döndürdü ("geri alındı"). Çıkış kodu 1; iki servis de `active`, web `/health` ok.
  - Log'u `/var/log/payanda-deploy.log`'da "TATBİKAT" başlığıyla duruyor.

**8. kabulün kanıtları:**
- `secret-scan` main'de yeşil.
- `PGPASSWORD`, `PAYANDA_PLM_SECRET` ve `PAYANDA_AUTH_CLIENT_SECRET` değerleri yazdırılmadan arandı; her yerde 0 eşleşme:
  - iki deponun son 30 iş akışı log'u (28.405 satır);
  - PostgreSQL konteyner log'u, journald;
  - `payanda-deploy.log`, `syslog`, `auth.log`;
  - nginx ve PM2 log'ları.
- Bu rapor da değer içermiyor.

## Sırlar (yalnızca adlar ve konumlar)
| Ad | Konum |
|---|---|
| `PGPASSWORD` (`payanda_web` parolası) | `/etc/payanda/plm-web.env` (0600, `payanda-web`) |
| `PAYANDA_PLM_SECRET` (oturum imzası, 64 hex) | Aynı dosya |
| `PAYANDA_AUTH_CLIENT_SECRET` (`payanda-plm` istemci anahtarı) | Aynı dosya; Systemodel'de yalnızca sha256'sı (`oauth_clients.secretHash`) |
| `PAYANDA_PLM_ALLOWED` (sır değil) | Aynı dosya; Muhlis'in Systemodel e-postası |
| TLS anahtarı | `/etc/letsencrypt/live/plm.payandalab.com/` (certbot, otomatik yenileme) |

## Notlar
- **Oturum çerezi (payanda-platform #12, `83a3184`):** Oturumlar sunucu tarafında (`/var/lib/payanda-plm-web`, 0700). Çerezde yalnızca 43 karakterlik rastgele kimlik var (üretimde denendi); PKCE doğrulayıcısı ve `state` sunucudaki dosyada. Kimlik giriş başlarken ve tamamlanınca yenileniyor; çıkış oturumu siliyor.
- **Elle kurulum:** nginx dosyası (`ops/nginx/plm.payandalab.conf`), birim dosyaları ve `ops/payanda-deploy` değişirse sunucuya elle yeniden kurulmaları gerekiyor.
- **Anahtar yenileme:** Aynı `oauth-client.ts signin` komutu yeni bir anahtarla çalıştırılır, ardından env dosyası güncellenip servis yeniden başlatılır.
