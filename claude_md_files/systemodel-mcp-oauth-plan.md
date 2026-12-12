# Plan: Systemodel MCP'yi claude.ai uzak bağlantısı (OAuth 2.0) yapmak

Tarih: 2026-12-05 · Yazan: Claude Code · Onaya: Muhlis / claude.ai · Brief: `mobil-gelistirme-altyapisi-brief.md` §1
Durum: **plan, uygulanmadı**. Onaydan sonra dal + PR ile uygulanacak.

## 0. Özet
- **Yetkilendirme sunucusu (AS) Systemodel'in kendisi olacak.** Kullanıcı zaten Systemodel hesabıyla giriş yapıyor; ayrı bir IdP (Auth0 vb.) gerekmiyor.
- **Uygulama:** MCP SDK'nın (`@modelcontextprotocol/sdk` 1.27.1, kurulu) hazır `mcpAuthRouter` bileşeni kullanılacak, verisi Prisma'da tutulacak. Router metadata, `/authorize`, `/token`, `/register` (DCR) ve `/revoke` uç noktalarını veriyor; PKCE S256 doğrulamasını ve form-encoded token isteklerini kendisi yapıyor.
- **İstemci kaydı: dinamik istemci kaydı (DCR).**
  - Muhlis hiçbir istemci kimliği ya da sırrı girmez, gelişmiş ayarlara da girmez. Brief'in tercihi bu.
  - SDK CIMD desteklemiyor. Claude, CIMD ilan edilmediğinde DCR'ye geçiyor (belge: "otherwise falls back to DCR").
- **Kullanıcı akışı:**
  1. claude.ai'da "Bağlan"a basılır.
  2. Systemodel'in giriş ekranı açılır; oturum açıksa doğrudan onay ekranı gelir.
  3. "Bağlan / Onayla" seçilir.
  4. Kullanıcı claude.ai'a geri döner.
- **Yetki:** OAuth ile verilen erişim bugünkü `mcp_` token'ıyla aynı yetkiye sahip olur: aynı kullanıcı, aynı rol, aynı least-privilege MCP politikası. Mevcut `mcp_` token'ları (Claude Desktop) çalışmaya devam eder.

## 1. Kaynaklar
- https://claude.com/docs/connectors/building/authentication
- https://claude.com/docs/connectors/building/troubleshooting
- https://claude.com/docs/connectors/building/lazy-authentication
- https://platform.claude.com/docs/en/api/ip-addresses

Belgeden bağlayıcı gereksinimler:
- **Keşif:** Yetkisiz isteğe **`401`** dönülmeli ve `WWW-Authenticate: Bearer resource_metadata="…"` başlığı eklenmeli. `200` + `isError` girişi tetiklemez.
- **Kaynak metadata'sı:** Protected resource metadata'daki `resource` alanı, girilen MCP adresiyle birebir aynı olmalı (`https://systemodel.com/mcp`). Claude `authorization_servers` listesinin yalnızca ilk girdisini kullanır.
- **Yetkilendirme sunucusu:**
  - AS metadata adresi `/.well-known/oauth-authorization-server` olmalı. `code_challenge_methods_supported: ["S256"]` ilan edilmeli.
  - Token uç noktası `application/x-www-form-urlencoded` kabul etmeli.
- **Callback adresleri:**
  - claude.ai web, masaüstü ve mobil: yalnızca `https://claude.ai/api/mcp/auth_callback`.
  - Claude Code: `http://localhost:<port>/callback` ve `http://127.0.0.1:<port>/callback`, port fark etmeksizin.
- **Refresh token:**
  - Claude'un yaptığı gibi public istemcilerde refresh token her kullanımda **döndürülmeli** (rotation). Yeni token, eskisini geçersiz kılan yanıtın içinde dönmeli.
  - Geçersiz refresh token için `invalid_grant` dönülmeli.
- **`resource` parametresi (RFC 8707):** Claude bunu yetkilendirme ve token isteklerinde gönderir. Token'ın hedef kitlesi (audience) MCP adresine bağlanmalı.
- **Zaman sınırları:** Keşif, kayıt ve token uç noktaları 10 sn, yenileme 30 sn içinde yanıt vermeli.
- **Ağ:**
  - Sunucu adının herkese açık bir A kaydı olmalı.
  - Başka bir host'a yönlendiren 3xx `Authorization` başlığını düşürür.
  - Claude'un çıkış IP'leri: `160.79.104.0/21` ve `153.61.208.0/20`.

## 2. Bugünkü durum (incelendi)
- `/mcp` Streamable HTTP ile internetten erişilebilir. Kimlik doğrulama yapılmamış isteğe şu an `401` + JSON dönüyor, ama `WWW-Authenticate` başlığı **yok**.
- **nginx (`sites-enabled/systemodel`):** `/.well-known/*` için bir `location` tanımı **yok**. Bu istekler SPA'nın `index.html`'ine düşer ve keşif başarısız olur; düzeltilmesi gerekiyor. IP kısıtı yok.
- **ufw:** 443 her yerden açık. Claude IP'leri için ek bir işlem gerekmiyor.
- **Web oturumu:** JWT, tarayıcıda (zustand persist, localStorage) tutuluyor. Onay ekranı bu oturumu kullanabilir.

## 3. Tasarım

### 3.1 Adresler
| Ne | Adres |
| --- | --- |
| MCP (kaynak) | `https://systemodel.com/mcp` |
| Protected resource metadata | `/.well-known/oauth-protected-resource/mcp`; kökteki `/.well-known/oauth-protected-resource` de aynı belgeyi döner |
| AS metadata (issuer `https://systemodel.com`) | `/.well-known/oauth-authorization-server` |
| authorize / token / register / revoke | `/api/oauth/authorize`, `/api/oauth/token`, `/api/oauth/register`, `/api/oauth/revoke` (mevcut nginx `/api/` kuralından geçer) |
| Onay ekranı (SPA) | `/oauth/consent?req=<istek id>` |

**nginx değişikliği:** `location ^~ /.well-known/oauth-` → `proxy_pass http://127.0.0.1:3003;`. Başka bir değişiklik gerekmiyor.

### 3.2 Akış
1. **Keşif:** Claude yetkisiz bir `POST /mcp` gönderir → `401` + `WWW-Authenticate: Bearer resource_metadata="https://systemodel.com/.well-known/oauth-protected-resource/mcp"`.
2. **Metadata:** Claude protected resource metadata'sını, ardından AS metadata'sını okur.
3. **Kayıt:** Claude `POST /api/oauth/register` (DCR) ile kendini kaydeder.
   - Yalnızca izinli callback adresleri kabul edilir: claude.ai callback'i ve loopback adresleri.
   - Başka bir `redirect_uris` içeren kayıt `400 invalid_redirect_uri` ile reddedilir. Bu, açık kaydın oltalama için kullanılmasını engeller.
4. **Yetkilendirme isteği:** Claude kullanıcıyı `GET /api/oauth/authorize` adresine gönderir. SDK istemciyi, `redirect_uri`'yi ve PKCE'yi doğrular.
   - Sağlayıcımız isteği veritabanına yazar (`OAuthAuthRequest`, 10 dk ömürlü) ve kullanıcıyı `/oauth/consent?req=…` ekranına yönlendirir.
5. **Onay ekranı:**
   - Oturum yoksa `/login` açılır, girişten sonra onay ekranına dönülür.
   - Ekranda istemci adı, **yönlendirilecek alan adı (`claude.ai`)**, hesap e-postası ve verilecek yetki görünür: "Systemodel MCP araçları: projelerini okuma, kendi kişisel projelerine yazma".
   - Düğmeler: **Bağlan** / Vazgeç.
6. **Kod üretimi:** "Bağlan" `POST /api/oauth/consent` çağırır (JWT ile, mevcut CSRF kuralı geçerli).
   - Sunucu tek kullanımlık bir kod üretir (60 sn ömürlü, veritabanında hash'li) ve yönlendirme adresini döner.
   - SPA kullanıcıyı `https://claude.ai/api/mcp/auth_callback?code=…&state=…` adresine yönlendirir.
7. **Token:** Claude `POST /api/oauth/token` ile `code` + `code_verifier` + `resource` gönderir; access ve refresh token alır.
8. **MCP istekleri:** `Authorization: Bearer <access token>` ile gelir. `authenticateBearer` yeni token türünü tanır: hash'i, süresini, iptal durumunu ve hedef kitlenin `https://systemodel.com/mcp` olduğunu kontrol eder. Ardından bugünkü `{userId, userRole}` değerini döner.

### 3.3 Token'lar
- **Format:** Opak rastgele token'lar. Access token `smo_at_…`, refresh token `smo_rt_…`, en az 32 bayt.
  - JWT değil, çünkü iptal edilebilmeleri gerekiyor.
  - Veritabanında **yalnızca sha256 hash'leri** tutulur.
- **Ömür:** Access token 1 saat, refresh token 30 gün (her kullanımda döndürülür).
  - Claude, süre dolmadan 5 dk önce kendiliğinden yeniler.
  - Kullanıcı 30 gün boyunca bağlantıyı hiç kullanmazsa yeniden "Bağlan" gerekir.
- **Yeniden kullanım tespiti:** Kullanılmış bir refresh token tekrar gelirse o token ailesinin tamamı iptal edilir ve `invalid_grant` dönülür.
- **Scope:** Tek scope, `mcp`. `scopes_supported: ["mcp"]`. Ayrıca `offline_access` ilan edilir; Claude bunu da ister ve refresh token alır.
- **Hedef kitle:** `resource` parametresi `https://systemodel.com/mcp` değilse istek reddedilir. Token yalnızca `/mcp` için geçerli; `/api/sysml/v2` ve web API'si için **geçersiz**. Gerekirse sonradan ayrı bir karar konusu.

### 3.4 Veritabanı (yeni migration, yalnızca ekleme)
| Model | İçerik |
| --- | --- |
| `OAuthClient` | `clientId`, `clientName`, `redirectUris[]`, `createdAt`, `lastUsedAt`. Public istemci, sır yok. |
| `OAuthAuthRequest` | id, clientId, redirectUri, PKCE challenge, state, scope, resource, expiresAt (10 dk), userId (onaydan sonra), codeHash, codeExpiresAt (60 sn), used |
| `OAuthToken` | id, kind (access/refresh), tokenHash (unique), familyId, clientId, userId, scope, resource, expiresAt, revokedAt, createdAt, lastUsedAt |

Süresi dolmuş satırlar günlük bir temizlik işiyle silinir.

### 3.5 Kod yerleşimi (mevcut mimariye uygun)
- `services/oauth-ops.ts`: SDK'nın `OAuthServerProvider` ve `OAuthRegisteredClientsStore` arayüzlerinin Prisma uygulaması. Bütün iş mantığı burada.
- `routes/oauth.ts`: `mcpAuthRouter` (`issuerUrl=https://systemodel.com`, `baseUrl=https://systemodel.com/api/oauth`, `resourceServerUrl=https://systemodel.com/mcp`) ile onay uç noktaları:
  - `GET /api/oauth/requests/:id`: onay ekranına bilgi verir;
  - `POST /api/oauth/consent`;
  - `GET/DELETE /api/oauth/connections`: bağlı uygulamaları listeleme ve iptal.
- `lib/request-auth.ts`: `smo_at_` dalı eklenir.
- `routes/mcp.ts`: `401` yanıtlarına `WWW-Authenticate` başlığı eklenir.
- `config/constants.ts`: token ömürleri, izinli callback'ler ve rate limit değerleri.
- **web-client:**
  - `OAuthConsentPage`. `/login` sayfası onaydan sonra geri dönebilmek için `?next=` parametresini destekleyecek.
  - Ayarlar → **"Bağlı uygulamalar"** bölümü: claude.ai bağlantısını görme ve telefondan tek dokunuşla iptal etme.
- **Rate limit:** `/register` ve `/token` için mevcut `auth` katmanına benzer sıkı sınırlar.

### 3.6 Güvenlik kontrol listesi
- **Sırlar:** Kullanıcıya hiçbir sır gösterilmez, kopyalatılmaz. Token'lar log'a yazılmaz.
- **PKCE:** Yalnızca S256 kabul edilir.
- **Kodlar:** Tek kullanımlık ve 60 sn ömürlü. Kod, onu alan istemciye ve `redirect_uri`'ye bağlıdır.
- **Callback'ler:** Kayıtta ve yetkilendirmede izinli listeyle birebir eşleşme aranır (loopback'te port hariç).
- **Onay ekranı:**
  - Yönlendirilecek alan adını gösterir.
  - Başka sitelere gömülmeye karşı korunur (`Content-Security-Policy: frame-ancestors 'none'`).
  - Onay isteği yalnızca JSON ve JWT ile kabul edilir; mevcut CSRF kuralı geçerli.
- **Yetki:** MCP least-privilege politikası değişmez. OAuth yalnızca kimliği belirler.
- **Hata yanıtları:** Hata ayrıntısı sızdırılmaz. OAuth hataları RFC 6749 kodlarıyla döner.

## 4. Test planı
- **Birim testleri:**
  - kayıtta callback izin listesi;
  - authorize isteğinin oluşturulması ve süresinin dolması;
  - onay: kodun tek kullanımlık ve süreli olması;
  - token: PKCE doğrulaması, yanlış `code_verifier`, `resource` uyuşmazlığı;
  - refresh token'ın döndürülmesi, yeniden kullanımda ailenin iptali ve `invalid_grant`;
  - access token'ın süresinin dolması ve iptali;
  - `authenticateBearer` içinde `smo_at_` dalı;
  - `/mcp` 401 yanıtındaki `WWW-Authenticate` başlığı;
  - metadata belgelerinin içeriği.
- **Uçtan uca (yerel):** MCP SDK'nın kendi OAuth istemcisiyle (`@modelcontextprotocol/sdk/client/auth`) bütün akış koşulur: keşif → kayıt → authorize → onay (testte otomatik) → token → `tools/list` → refresh.
- **Production:**
  - Deploy sonrası `curl` ile keşif uç noktaları kontrol edilir: `401` başlığı, metadata JSON'ları.
  - Son olarak Muhlis telefondan bağlantıyı ekler.
  - claude.ai bağlantı üzerinden `list_projects` ve `sysml_api_get` çağırır.

## 5. Uygulama sırası (tek PR)
1. Migration + `oauth-ops.ts` + birim testleri.
2. `routes/oauth.ts`, `/mcp` 401 başlığı, `request-auth`.
3. web-client: onay sayfası, `/login?next=`, "Bağlı uygulamalar".
4. Yerel uçtan uca test.
5. PR. Muhlis birleştirir, ardından deploy: migration, nginx `/.well-known/oauth-` kuralı, `pm2 reload`.
6. Production keşif kontrolleri, ardından Muhlis'e telefon talimatı (aşağıda taslak).

**Geri alma:**
- PR revert edilir ve nginx kuralı kaldırılır.
- Yeni tablolar zararsız olarak kalabilir.
- `mcp_` token'ları hiç etkilenmediği için Claude Desktop bağlantısı kesintisiz sürer.

## 6. Telefon talimatı (taslak; deploy sonrası kesinleşecek)
1. claude.ai (uygulama ya da tarayıcı) → **Ayarlar → Bağlayıcılar (Connectors) → Özel bağlayıcı ekle (Add custom connector)**.
2. Ad: `Systemodel` · URL: `https://systemodel.com/mcp` → **Ekle**.
3. **Bağlan**'a bas. Systemodel giriş ekranı açılır (oturum açıksa doğrudan onay ekranı).
4. Onay ekranında "claude.ai" yazdığını gör → **Bağlan**.
5. claude.ai'a dönülür; bağlayıcı "bağlı" görünür.

Gelişmiş ayarlara, istemci kimliğine ya da token'a gerek yok. Bağlantıyı kesmek için: Systemodel → Ayarlar → Bağlı uygulamalar → İptal.

## 7. Onay istenen kararlar
1. **İstemci kaydı:** Yalnızca DCR, CIMD yok (SDK desteklemiyor; Claude DCR'ye geçiyor). **Önerim: evet.**
2. **Token ömürleri:** Access 1 saat, refresh 30 gün (her kullanımda döndürülür). **Önerim: evet.**
3. **Token kapsamı:** OAuth token'ları yalnızca `/mcp` için geçerli; `/api/sysml/v2` için değil. **Önerim: evet.** claude.ai'ın ihtiyacı `sysml_api_get` ile zaten karşılanıyor.
4. **Onay sıklığı:** Her yeni bağlantıda onay ekranı gösterilir, "hatırla" yok. **Önerim: evet.** Bağlantı başına bir kez yapılıyor.
5. **"Bağlı uygulamalar" bölümü:** Ayarlar'a eklenip telefondan iptal edilebilsin. **Önerim: evet**, bu PR'da.
6. **Önceden kayıtlı istemci (`oauth_anthropic_creds`):** Gerekmiyor; dizin listelemesi için ileride düşünülebilir.

## 8. Kapsam dışı (brief'in diğer maddeleri, ayrı işler)
- CI (GitHub Actions), otomatik deploy ve geri alma, dal koruması, PR şablonu, `CLAUDE.md`'nin bulut oturumları için güncellenmesi, `payanda-platform` deposu (brief §2–6).
- Kabul testi raporundaki bulgu 1: pilot hatalarının `get_diagnostics`'e `source: "SysML Pilot"` olarak eklenmesi. claude.ai öncelikli olarak işaretledi.
