# plm.payandalab.com: yayın ve Systemodel girişi brief'i

Tarih: 2026-12-06 · Hazırlayan: claude.ai · Uygulayan: Antigravity Claude · Depolar: `mhlscvk/mbse-tool` (OAuth istemcisi), `mhlscvk/payanda-platform` (servis, yayın)

## Amaç
plm ekranlarını `https://plm.payandalab.com` adresinde, yalnızca izinli Systemodel hesaplarının girebileceği biçimde yayına almak.

Uygulama hazır: `payanda-platform` PR #10, `payanda_mvp.plm_web`. Uygulama Flask'tır ve gunicorn ile çalışır. Thread veritabanını salt okur.

Bu brief iki işi kapsar:
- Systemodel'de bir OAuth istemcisi ve kullanıcı bilgisi uç noktası.
- Sunucu tarafı: veritabanı rolü, servis, nginx/TLS, yayın ve izleme.

Genel kurallar her iş için geçerli:
- PR ile çalış; commit'e dosyaları adıyla ekle.
- Migration'lar eklemeli olsun; her değişiklik testle gelsin.
- Sırlar yalnızca sunucudaki env dosyalarında ve GitHub Secrets'ta durur. Hiçbir token, parola ya da istemci anahtarı sohbete, log'a, commit'e veya PR açıklamasına yazılmaz.

## Uygulamanın beklediği (bilgi için)
- **Giriş akışı:** OAuth 2.0 yetkilendirme kodu + PKCE (S256), gizli istemci (`client_secret_post`). Uç noktalar `{issuer}/.well-known/oauth-authorization-server` belgesinden okunur: `authorization_endpoint`, `token_endpoint`, `userinfo_endpoint`.
- **Kullanıcı bilgisi:** `userinfo_endpoint` Bearer token'la çağrılır. Yanıtta `sub` (ya da `id`) olmalı, `email` ve `name` beklenir.
- **İzin:** Kullanıcının `sub` ya da `email` değeri `PAYANDA_PLM_ALLOWED` listesinde değilse 403 döner.
- **Ortam değişkenleri:**
  - `PAYANDA_DSN`, `PGPASSWORD`: veritabanı bağlantısı.
  - `PAYANDA_PLM_SECRET`: oturum imzası.
  - `PAYANDA_AUTH_ISSUER`, `PAYANDA_AUTH_CLIENT_ID`, `PAYANDA_AUTH_CLIENT_SECRET`, `PAYANDA_AUTH_REDIRECT_URI`: Systemodel girişi.
  - `PAYANDA_AUTH_SCOPE`: varsayılan `openid profile email`.
  - `PAYANDA_PLM_ALLOWED`: izinli hesaplar.
  - **`PAYANDA_PLM_AUTH` sunucuda tanımlanmamalı.** `dev` değeri sağlayıcısız girişi açar ve yalnızca yerel geliştirme içindir.
- **Sağlık:** `GET /health`, girişsiz, `{"status":"ok"}` döner; veritabanına `SELECT 1` atar.

## 1. Systemodel: Payanda plm için OAuth istemcisi (mbse-tool)
- **İstemci kaydı:** Mevcut OAuth sunucusuna (MCP için kurulan) önceden kayıtlı, **gizli** bir istemci ekle: `payanda-plm`.
  - Dinamik kayıtla değil, sunucuda bir kez oluşturulsun.
  - Dönüş adresi tam eşleşmeyle yalnızca `https://plm.payandalab.com/auth/callback` olsun.
- **Kapsamlar:** `openid profile email`. Systemodel'de karşılıkları başka adlarla varsa onları kullan ve rapora yaz; uygulamada `PAYANDA_AUTH_SCOPE` ile ayarlanır.
- **Kullanıcı bilgisi uç noktası:**
  - `userinfo_endpoint` yoksa ekle: `sub` (Systemodel kullanıcı kimliği), `email`, `name` dönsün.
  - Metadata belgesinde (`/.well-known/oauth-authorization-server`) ilan edilsin.
- **Token'ın sınırı:** Bu istemciye verilen token yalnızca kullanıcı bilgisini okuyabilsin. MCP, SysML v2 API ve diğer uçlar bu token'ı reddetsin; `sysml-api:read` kapsamında yaptığın ayrımın aynısı.
- **Onay ekranı:** "Payanda plm" adını ve istenen bilgileri (ad, e-posta) göstersin.
- **İstemci anahtarı:** Sunucuda üretilip yalnızca `/etc/payanda/plm-web.env`'e yazılsın. Değer hiçbir yerde görünmesin.

**Testler:**
- Yanlış dönüş adresi reddedilir.
- PKCE olmadan ya da yanlış `code_verifier` ile token alınamaz.
- Bu istemcinin token'ı `/mcp`'de ve `/api/sysml/v2`'de 401/403 alır.
- `userinfo` doğru alanları döner.

## 2. Veritabanı: salt okuma rolü
- Yeni bir rol oluştur: `payanda_web`.
  - Yalnızca `payanda` veritabanına `CONNECT` ve `thread` şemasında `USAGE` yetkisi olsun.
  - Bütün tablo ve görünümlerde yalnızca `SELECT` yetkisi olsun.
  - Sonradan eklenecek tablolar için: `ALTER DEFAULT PRIVILEGES FOR ROLE payanda_sync IN SCHEMA thread GRANT SELECT ON TABLES TO payanda_web`.
- `pg_hba` kuralları `payanda_sync`'teki gibi olsun: yalnızca `payanda` veritabanına izin, diğer veritabanlarına `reject`.
- **Deneyip rapora yaz:**
  - `payanda_web` ile `INSERT`, `UPDATE` ve `DELETE` reddediliyor.
  - `check_baseline` ve `baseline_diff` çalışıyor.
  - `payanda_web` diğer veritabanlarına bağlanamıyor.

## 3. Servis
- **Kullanıcı:** Ayrı bir sistem kullanıcısı aç: `payanda-web`.
  - `/etc/payanda/live-sync.env`'i (SysML API token'ı) **okuyamasın**.
  - Canlı senkron da web'in env dosyasını okuyamasın.
- **Env dosyası:** `/etc/payanda/plm-web.env` (izin `0600`, sahibi `payanda-web`):
  ```
  PAYANDA_DSN="host=127.0.0.1 port=5432 user=payanda_web dbname=payanda"
  PGPASSWORD=…
  PAYANDA_PLM_SECRET=…                 # sunucuda üretilen 64 hex
  PAYANDA_AUTH_ISSUER=https://systemodel.com
  PAYANDA_AUTH_CLIENT_ID=payanda-plm
  PAYANDA_AUTH_CLIENT_SECRET=…
  PAYANDA_AUTH_REDIRECT_URI=https://plm.payandalab.com/auth/callback
  PAYANDA_PLM_ALLOWED=<Muhlis'in Systemodel hesabının e-postası>
  ```
- **Birim dosyası:** `ops/payanda-plm-web.service`, systemd:
  - Komut: `gunicorn -b 127.0.0.1:8090 -w 2 'payanda_mvp.plm_web.app:create_app()'`, çalışma dizini `mvp/`.
  - `Restart=always`.
  - Canlı senkrondaki sıkılaştırma: `ProtectSystem=strict`, `NoNewPrivileges`, `MemoryMax`.
  - Erişim log'unda sorgu dizesi yazılmasın. `/auth/callback?code=…` log'a düşmemeli.

## 4. nginx ve alan adı
- **DNS:** `plm.payandalab.com` için kayıt.
  - payandalab.com'un DNS'i senin erişiminde değilse, Muhlis'e eklemesi gereken kaydı tam olarak yaz (tür, ad, değer). Gerisini sen yap.
- **TLS:** certbot ile, otomatik yenileme açık.
- **Vekil sunucu:** `127.0.0.1:8090`'a proxy; `X-Forwarded-Proto` ve `Host` başlıkları iletilsin.
- **Başlıklar:** HSTS açık. Uygulama CSP'yi kendisi gönderiyor; nginx onu değiştirmesin.
- **Erişim:** `/health` dışarıya kapalı olsun; yalnızca sunucudan erişilsin.
- **Hız sınırı:** `/auth/` yollarına makul bir sınır koy.

## 5. Yayın ve izleme (payanda-platform)
- **`ops/server-deploy.sh`:**
  - İki servisi de yeniden başlatsın.
  - Sağlık kontrolüne `curl -fsS http://127.0.0.1:8090/health` eklensin.
  - İkisinden biri sağlıksızsa iki servis birlikte önceki commit'e dönsün.
- **`payanda-deploy status` ve `sync-status`:** Web servisinin durumunu ve `/health` sonucunu da göstersin; web servisi durursa iş kırmızı bitsin.
- **Belgeler:** `docs/sunucu-kurulumu.md`'ye web servisinin bölümünü ekle.
  - Sırların yalnızca adları ve konumları yazılsın.
  - `CLAUDE.md` → "Sunucu ve yayın" bölümüne bir satır ekle.

## Kabul
1. **Giriş:** `https://plm.payandalab.com` Systemodel'in giriş/onay sayfasına yönlendiriyor. Muhlis'in hesabıyla girince Item listesi açılıyor; canlı senkronun 10 Item'ı orada.
2. **Yetkisiz hesap:** İzin listesinde olmayan başka bir Systemodel hesabı 403 alıyor; oturum açılmıyor.
3. **Token sınırı:** `payanda-plm` istemcisinin token'ı `/mcp`'de ve `/api/sysml/v2`'de reddediliyor.
4. **Veritabanı:** `payanda_web` hiçbir şey yazamıyor; `payanda-web` kullanıcısı `live-sync.env`'i okuyamıyor.
5. **Güvenlik başlıkları:** Yanıtlarda HSTS, CSP ve güvenli çerez var. Erişim log'unda `code=` geçmiyor.
6. **Yayın:** Bir PR birleşince iki servis birlikte yayına çıkıyor. Web sağlık kontrolü kasıtlı bozulunca geri alma çalışıyor.
7. **İzleme:** `sync-status` web servisini de raporluyor; servis durunca kırmızı.
8. **Sırlar:** Sır taraması yeşil. Log'larda, iş çıktılarında ve raporda istemci anahtarı, parola ya da oturum anahtarı yok.

## Teslim
- PR numaraları.
- Kapsam adları ve `userinfo` alanları.
- DNS'te Muhlis'in yapması gereken bir şey varsa o kayıt.
- Kabul sonuçları ve kanıtları.
- Sırların yalnızca adları ve konumları.

Telefondan ilk girişi Muhlis yapacak; 1. kabulün son adımı odur.
