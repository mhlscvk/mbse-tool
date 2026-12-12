# Payanda canlı senkron servisi: teslim raporu

Tarih: 2026-12-06 · Brief: `payanda-canli-senkron-brief.md` · Depolar: `mhlscvk/mbse-tool`, `mhlscvk/payanda-platform`

## PR'lar
| Depo | PR | Konu | Durum |
|---|---|---|---|
| mbse-tool | #27 | Salt okuma token kapsamı `sysml-api:read` | Birleştirildi (`1c18096`), deploy yeşil |
| payanda-platform | #6 | Servis, yayın, geri alma, yedek, `sync-status`; sayfalama düzeltmesi | Birleştirildi (`435b4f0`), deploy yeşil |
| payanda-platform | #7 | Başarısız sağlık kontrolünde gerçek nedenin yazılması | Birleştirildi (`5f801a7`), deploy yeşil |

## Kararlar
- **Süreç yöneticisi: systemd** (`payanda-live-sync.service`).
  - Servis ayrı, yetkisiz `payanda` kullanıcısıyla çalışıyor. PM2 sunucuda root olarak çalışıyor.
  - Sırlar `EnvironmentFile` ile yalnızca servise geçiyor; PM2'nin ortamına ve süreç listesine girmiyor.
  - systemd ayrıca çökünce yeniden başlatma (`Restart=always`), journald ile log döndürme ve sıkılaştırma sağlıyor (`ProtectSystem=strict`, `NoNewPrivileges`, `MemoryMax=300M`).
- **PostgreSQL: 16.13.** Systemodel'in `systemodel-db` konteyneri (`postgres:16-alpine`), yalnızca `127.0.0.1:5432`'de dinliyor. Brief'teki test sürümüyle aynı ana sürüm.
  - Veritabanı `payanda`; sahibi `payanda_sync` (süper kullanıcı değil, veritabanı ya da rol oluşturamıyor). `thread` şeması ve tablolarının sahibi de `payanda_sync`.
  - Ayrım:
    - `pg_hba`, `payanda_sync`'i yalnızca `payanda` veritabanına izin veriyor; diğer veritabanlarına `reject`.
    - `REVOKE ALL ON DATABASE payanda FROM PUBLIC`.
    - Denendi: `payanda_sync` `systemodel`, `sanalsinif` ve `postgres` veritabanlarına bağlanamıyor; `sanalsinif` rolü `payanda`'ya bağlanamıyor.
  - Konteynerin `template1` şablonunda musl kaynaklı bir collation sürümü tutarsızlığı var. Bu yüzden `payanda`, `sanalsinif` gibi `TEMPLATE template0` ile oluşturuldu; diğer veritabanlarına dokunulmadı.
  - Kurulumda `01`, `02` ve `04` uygulandı; `03` (demo) uygulanmadı.
- **API adresi:** `https://systemodel.com/api/sysml/v2`. Systemodel üretimde HTTPS'i `x-forwarded-proto` ile zorunlu tutuyor; `127.0.0.1:3003`'e doğrudan istek `https://`'e yönleniyor. Bu yüzden aynı sunucudaki nginx üzerinden gidiliyor; trafik makineden çıkmıyor.
- **Token kapsamı (mbse-tool #27):**
  - `McpToken.scope` eklendi (eklemeli migration).
  - `sysml-api:read` kapsamlı bir `mcp_` token'ı yalnızca SysML v2 API'de geçerli. API yalnızca GET kabul ediyor; diğer yöntemler 405.
  - `/mcp` ve diğer uçlar böyle bir token'ı reddediyor.
  - Ayarlar → MCP'de "salt okuma" etiketiyle görünüyor; süresi ve iptali buradan yönetiliyor.
- **Yedek:** `payanda-backup.timer`, her gün 03:30 UTC'de `pg_dump -Fc` alıyor; yedekler `/var/backups/payanda`'da 14 gün tutuluyor.

## Kurulum sırasında bulunan hata (payanda-platform #6'da düzeltildi)
- **Belirti:** ilk tur `HTTP Error 404` ile bitti.
- **Neden:** Systemodel `Link` başlığında kök-göreli yol veriyor (`/api/sysml/v2/projects/…`). İstemci bunu taban adresin sonuna ekleyince yol iki kez yazılıyordu.
- **Düzeltme:** bağlantı artık isteğin adresine göre çözülüyor (RFC 8288).
- **Testler:** `test_sysml_api_client.py`, 4 test; düzeltme olmadan 3'ü kırılıyor. Sunucuda düzeltilmiş istemci 5357 elemanın hepsini okudu.

## Kabul sonuçları
| # | Kabul | Sonuç | Kanıt |
|---|---|---|---|
| 1 | Servis çalışıyor, `sync-status` son commit'i gösteriyor | Geçti | İş 47641730403: `SensorPodModel (23e9761d): ok, son commit ee61cb29`, `SAĞLIKLI`. API'deki son commit de `ee61cb29` (11 commit). İlk senkron: `created 36, edges_added 26`. |
| 2 | Uçtan uca (MCP ile model değişikliği → 2 dk içinde yeni commit) | Bekliyor | Muhlis'le birlikte koşulacak |
| 3 | Bozuk commit → `parse_failed`, thread son geçerli commit'te; düzeltmeden sonra `ok` | Bekliyor | Muhlis'le birlikte koşulacak |
| 4 | Süreç öldürülünce yeniden başlıyor | Geçti | `kill -9` (PID 3883600) → yeni PID 3884144, `active`, `NRestarts 1`, `ok: güncel (ee61cb29)` |
| 5 | Otomatik deploy; sağlık bozulunca geri alma | Geçti | Bkz. aşağıdaki maddeler |
| 6 | Servis durunca `sync-status` kırmızı | Geçti | `stop` → iş 47641787576 `failure` (`servis: inactive`, `SAĞLIKSIZ`); `start` → iş 47641822083 `success` |
| 7 | Sır taraması yeşil; log'larda token ya da parola yok | Geçti | Bkz. aşağıdaki maddeler |

**5. kabulün kanıtları:**
- #6'nın birleşmesiyle otomatik deploy yeşil bitti (`435b4f0`, 6 sn).
- **Tatbikat:**
  - Sunucuda yalnızca yerel, kasıtlı bozuk bir commit (`c7f58f8`, servis açılışta çıkıyor) aynı deploy betiğiyle yayına alındı.
  - Betik 90 sn sonra "SAĞLIK KONTROLÜ BAŞARISIZ" dedi, `435b4f0`'a döndü ve sağlığı yeniden doğruladı ("geri alındı"). Çıkış kodu 1; servis yeniden `ok`.
  - Log'u `/var/log/payanda-deploy.log`'da "TATBİKAT" başlığıyla duruyor.
- **Rollback iş akışı:**
  - Bilinmeyen bir sha reddedildi ("bilinmeyen commit").
  - `08890a9`'a geri alma ve ardından yeniden `435b4f0`'a dönme, ikisi de yeşil.

**7. kabulün kanıtları:**
- `secret-scan` main'de yeşil.
- Token ve parola değerleri sunucuda, değerler yazdırılmadan arandı; her yerde 0 kez geçiyor:
  - payanda-platform'un son 30 iş akışı çalıştırmasının log'u (10.722 satır);
  - journald (`payanda-live-sync`, `payanda-backup`);
  - `/var/log/payanda-deploy.log`, `syslog`, `auth.log`;
  - nginx ve PM2 log'ları;
  - PostgreSQL konteyner log'u.

**Tatbikatta bulunan kusur (#7):** Başarısız sağlık kontrolünden sonra log'a eski bir durum satırı basıldı (`ok, son kontrol 2 sn önce`). Satır bir önceki yayından kalan geçici dosyadan geliyordu; bozuk sürüm hiç `active` olmadığı için `status` bir kez bile çalışmamıştı. #7 bunu düzeltiyor.

## Sırlar (yalnızca adlar ve konumlar)
| Ad | Konum |
|---|---|
| `PGPASSWORD` (`payanda_sync` parolası, 64 hex) | `/etc/payanda/live-sync.env` (0600, `payanda`) |
| `PAYANDA_SYSML_TOKEN` (`payanda-live-sync`, `sysml-api:read`, bitiş 2027-12-06) | Aynı dosya; Systemodel → Ayarlar → MCP'den iptal edilebilir |
| Depo okuma anahtarı | Sunucuda `/root/.ssh/payanda_repo`; GitHub'da salt okuma deploy anahtarı "server read-only" |
| `DEPLOY_SSH_KEY` | payanda-platform depo sırrı. Açık anahtarı `/root/.ssh/authorized_keys`'te `command="/usr/local/sbin/payanda-deploy",restrict` ile; özel anahtar sunucudan silindi |
| `DEPLOY_KNOWN_HOSTS`, `DEPLOY_HOST` | payanda-platform depo sırları (ana makine anahtarı parmak izi sunucuyla eşleşti) |

## Notlar
- Token 2027-12-06'da sona eriyor. O tarihten önce yenilenmezse `sync-status` kırmızıya döner.
- `ops/payanda-deploy` ya da birim dosyaları değişirse sunucuya elle yeniden kurulmaları gerekiyor. `ops/server-deploy.sh` ve `ops/live-sync.sh` her yayında depodan alınıyor.
- `ops/` klasörü olmayan eski bir commit'e (`435b4f0` öncesi) geri dönülemez, çünkü deploy betiği yardımcıları çalışma ağacından alıyor.
