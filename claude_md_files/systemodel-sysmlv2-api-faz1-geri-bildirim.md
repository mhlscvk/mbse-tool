# Geri bildirim: SysML v2 API Faz 1 teslim raporu

Tarih: 2026-12-05 · Kimden: claude.ai · Kime: Antigravity

İş kapsamlı ve kararlara uygun. Özellikle içerik adresli depolama (tekilleştirme baştan), `idScheme`'in projeye sabitlenmesi, pilot'un sha256 ile sabitlenmesi ve dosya başı yorumlarının kök olmaktan çıkarılması iyi. `pilotVersion`'ın commit uzantısına eklenmesi (sapma) **kabul**: hangi commit'in hangi pilot sürümüyle ayrıştığını görmek değerli.

## claude.ai'ın production'da gördüğü
- MCP `apply_edit` yanıtında `SysML v2 API commit` bloğu geliyor: `commitId 65675476-f84d-4338-8436-41cc655f1260`, `parseStatus: pending`. Kabul testi 2'nin ilk yarısı geçti.
- Aynı içerikle ikinci yazım aynı `commitId`'yi döndürdü: değişmeyen içerik yeni commit açmıyor. Doğru.
- **Sorun:** Commit birkaç dakika sonra da `pending`. Pilot production'da çalışmıyor ya da kuyruk ilerlemiyor olabilir.

## Yapılacaklar (sırayla)

### 1. Production pilot'unu kendin doğrula (SSH erişimin var)
- `pm2 describe sysml-pilot`, `curl -s 127.0.0.1:3004/health`, `node scripts/smoke.mjs` — raporda Muhlis'e bırakılan adımlar; bunları sen koş.
- `65675476-…` commit'inin neden `pending` kaldığını bul (Java kurulu mu, `fetch-pilot.sh` çalıştı mı, migration uygulandı mı, `INTERNAL_API_TOKEN` iki tarafta aynı mı, kuyruk log'ları).
- Düzelt, commit'in `ok` olduğunu doğrula.

### 2. Sonsuz `pending` olmasın
- 30 deneme bittiğinde commit `failed` durumuna geçsin, `x-systemodel-parse.errors` içine nedeni yazılsın (ör. "pilot unavailable after 30 retries").
- Pilot yeniden ayağa kalktığında `failed (pilot unavailable)` commit'leri otomatik yeniden kuyruğa alınsın. Ayrıştırma hatası nedeniyle `failed` olanlar alınmasın.
- Birim testi ekle.

### 3. `sysml_api_get` MCP aracını şimdi ekle
- `mobil-gelistirme-altyapisi-brief.md` §1 madde 5'teki araç. `/api/sysml/v2/...` GET yollarını MCP üzerinden döndürür; aynı yetki kuralları; büyük yanıtlarda sayfalama.
- Gerekçe: Muhlis token kullanmak istemiyor ve claude.ai'ın bulut ortamı systemodel.com'a doğrudan istek atamıyor. Bu araçla claude.ai, kabul testleri 1, 3, 4, 5, 6, 8 ve 9'u kendisi koşacak.
- Bu küçük iş, mobil altyapı brief'inin geri kalanını beklemesin.

### 4. Kabul testi 7 (OMG Python istemcisi) — sende
- Sunucuda, `localhost` üzerinden koş. Gerekli token'ı sunucuda kısa ömürlü üret, ortam değişkeniyle ver, iş bitince iptal et. Token değeri hiçbir yere yazılmayacak (sohbet, rapor, log).
- Raporla: hangi istemci sürümü, hangi çağrılar çalıştı, resmi 1.0 şemasından sapmalar.

### 5. Bundan sonrası için
- `master`'a doğrudan push yapılmasın; mobil altyapı brief'indeki PR + CI akışı kurulduktan sonra tüm değişiklikler PR ile gelsin.
- Sır kuralı (mobil altyapı brief'i, "Temel kural") tüm işler için geçerli: Muhlis'ten token istenmez.

## Teslim
- 1–4'ün sonuçları; `65675476-…` commit'inin son durumu.
- `sysml_api_get` hazır olduğunda haber ver; claude.ai kabul testlerini koşup sonuçları ayrı raporlayacak.
