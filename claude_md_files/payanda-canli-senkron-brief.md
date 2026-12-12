# Payanda canlı senkron servisi: sunucu kurulumu brief'i

Tarih: 2026-12-06 · Hazırlayan: claude.ai · Uygulayan: Antigravity Claude · Depolar: `mhlscvk/payanda-platform` (servis), `mhlscvk/mbse-tool` (token)

## Amaç
Systemodel'de bir modele her kayıt yapıldığında Payanda thread'i birkaç dakika içinde, kimse elle bir şey çalıştırmadan güncellensin. Servisin kodu hazır (`payanda-platform`, PR #5): `python -m payanda_mvp.live_sync`. Bu brief sunucu tarafını kapsar: veritabanı, token, süreç, deploy ve izleme.

Genel kurallar: PR ile çalış; sırlar yalnızca sunucudaki env dosyalarında ve GitHub Secrets'ta durur; hiçbir token ya da parola sohbete, log'a, commit'e veya PR açıklamasına yazılmaz; commit'e dosyalar adıyla eklenir.

## Servisin davranışı (bilgi için)
- `PAYANDA_SYNC_INTERVAL` saniyede bir (varsayılan 30) projenin head commit'ini okur.
- Commit `pending` ise bekler. `failed` ise thread'e dokunmaz. `ok`/`partial` ise senkronlar.
- Durum `thread.sync_source` tablosunda tutulur. `status --max-age N` komutu sağlık kontrolü yapar: kayıt yoksa, durum `error` ise ya da son kontrol N saniyeden eskiyse çıkış kodu 1 döner.
- SIGTERM'de temiz kapanır. API ya da veritabanı kesintisinde çökmez; bağlantıyı yeniler ve devam eder.
- Log'a yalnızca durum satırı yazar: tarih, durum, commit'in ilk 8 karakteri ve değişiklik sayıları.

## 1. Salt okuma API token'ı (mbse-tool)
- Servis için yalnızca SysML v2 API'yi okuyabilen bir token gerekiyor: `GET /api/sysml/v2/**`. MCP yazma araçları ve diğer uçlar kapalı olmalı.
- Mevcut token türlerinde böyle bir kapsam varsa onu kullan. Yoksa ekle (ör. `scope: sysml-api:read`), testle birlikte.
- Token Muhlis'in hesabına bağlı olsun; servis yalnızca PayandaCore projesini okuyacak. Adı `payanda-live-sync` olsun; süresi ve iptali Systemodel'den yönetilebilsin.
- Token'ı sunucuda üret ve doğrudan env dosyasına yaz. Değer hiçbir yerde görünmesin.

## 2. Veritabanı
- Sunucudaki PostgreSQL'de ayrı bir veritabanı (`payanda`) ve rol (`payanda_sync`) oluştur. Systemodel'in veritabanıyla paylaşım ya da ortak yetki olmasın; dışarıdan erişime kapalı olsun.
- PostgreSQL sürümünü rapora yaz. Şema PostgreSQL 16'da test edildi; daha eski bir sürümse uyumluluğu dene ve rapora ekle.
- Kurulum: `thread-db/01_thread_schema.sql`, `02_seed_core_ontology.sql`, `04_sync_state.sql`. **`03_demo_psu_baseline.sql`'i çalıştırma** (demo verisi).
- `thread` şemasının sahibi `payanda_sync` olsun. Rolün parolası env dosyasında ya da `.pgpass`'ta dursun.
- Günlük `pg_dump` yedeği al, 14 gün sakla. Thread yalnızca ekleme yapılan bir kayıt; kaybı geri getirilemez.

## 3. Servis
- Sistem kullanıcısı `payanda`. Kod `/opt/payanda-platform`, Python 3.12 venv. Sunucuda yalnızca `requirements.txt` kurulur.
- Env dosyası `/etc/payanda/live-sync.env` (izin `0600`, sahibi `payanda`):
  ```
  PAYANDA_DSN=host=… port=… user=payanda_sync dbname=payanda
  PGPASSWORD=…                      # ya da .pgpass
  PAYANDA_SYSML_API=…               # tercihen localhost üzerinden iç adres
  PAYANDA_SYSML_TOKEN=…
  PAYANDA_SYNC_PROJECT=23e9761d-03ff-53b5-a604-cea0e738764a
  PAYANDA_SYNC_PACKAGE=SensorPodModel
  PAYANDA_SYNC_INTERVAL=30
  PAYANDA_TENANT=payandalab
  PAYANDA_ORG=payandalab
  ```
- Süreç yöneticisi olarak Systemodel'le tutarlı olması için PM2, ya da systemd. Seçimini gerekçesiyle rapora yaz. Çökünce yeniden başlasın; log döndürme açık olsun.
- Komut: `python -m payanda_mvp.live_sync run` (çalışma dizini `mvp/`).

## 4. Deploy (payanda-platform)
`mbse-tool`'daki modelin aynısı:
- `main`'e push → `test` ve `manifest` işleri yeşilse `deploy` işi çalışır.
- SSH anahtarı komut kısıtlı olsun (`command="/usr/local/sbin/payanda-deploy",restrict`). Sarmalayıcı yalnızca `deploy <sha>`, `rollback <sha>` ve `status` kabul etsin; kilit alsın ve commit'in `main`'de olduğunu doğrulasın.
- `deploy` adımları:
  1. Checkout ve `pip install -r requirements.txt`.
  2. `thread-db/` altında `04` ve sonrası numaralı şema dosyalarını sırayla uygula. Bu dosyalar tekrar çalıştırılabilir yazılıyor (kural `CLAUDE.md`'de); `01`–`03` deploy'da çalışmaz.
  3. Servisi yeniden başlat.
  4. 90 saniye içinde `live_sync status --max-age 120` çıkış kodu 0 vermezse önceki commit'e dön ve işi kırmızı bitir.
- Özel depo ücretsiz planda ortam (environment) sırlarını desteklemiyorsa depo sırlarını kullan; `deploy` işi yalnızca `main` push'unda çalışsın.

## 5. Telefondan izleme
- `.github/workflows/sync-status.yml` ekle. İki tetikleyicisi olsun: `workflow_dispatch` ve saatte bir `schedule`.
- İş, sarmalayıcının `status` komutunu çağırsın; o da `live_sync status --max-age 300` çıktısını iş log'una yazsın. Sağlıksızsa iş kırmızı bitsin; GitHub bildirimi telefona düşer.
- claude.ai tarafında bu işi `gh` ile tetikleyip log'unu okuyacağım; servis durumunu sunucuya girmeden böyle göreceğim.

## Kabul
1. Servis çalışıyor. `sync-status` iş log'unda `SensorPodModel … ok, son commit <head>` görünüyor; `<head>` projenin o anki son commit'i.
2. **Uçtan uca:** claude.ai MCP ile `SensorPod.sysml`'de bir değişiklik yapar (ör. bir `massBudget` değeri). En geç 2 dakika sonra `sync-status`'ta yeni commit ve `versioned` sayısı görünür.
3. **Bozuk commit:** Ayrıştırılamayan bir commit `parse_failed` olarak görünür, thread son geçerli commit'te kalır. Düzeltme commit'inden sonra durum yeniden `ok` olur.
4. Süreç öldürülünce kendiliğinden yeniden başlıyor.
5. **Deploy:** Bir PR birleşince otomatik deploy yeşil. Sağlık kontrolü kasıtlı bozulduğunda geri alma çalışıyor (tatbikat Systemodel'dekiyle aynı).
6. Servis durdurulduğunda `sync-status` kırmızı bitiyor.
7. Sır taraması yeşil. Log'larda, iş çıktılarında ve rapor içinde token ya da parola yok.

## Teslim
PR numaraları, seçilen süreç yöneticisi ve gerekçesi, PostgreSQL sürümü, kabul sonuçları (kanıtlarıyla) ve sırların yalnızca adları ve konumları. 2. ve 3. kabul testlerini birlikte koşalım: hazır olduğunda haber ver, model değişikliğini ben yapayım.
