# Systemodel'in arayüz sözleşmeleri

| Yol | İçerik |
| --- | --- |
| `platform.json` | Tanıtım belgesi (`/.well-known/platform.json`; protokol: `mhlscvk/platform-protokolu`). nginx'te `location = /.well-known/platform.json` api-server'a (3003) gitmeli |
| `olaylar/v1/sema.json` | Olay akışı `GET /events/v1`: yanıt, hata ve sorgu (JSON Schema 2020-12). nginx'te `location /events/` api-server'a (3003) gitmeli |
| `geri-yazim/v1/turler.json` | Payanda'nın modele yazabildiği türler, metadata alanları ve öznitelikler; `PAYANDA_WRITE_CONTRACT` ile testte eşlenir, payanda-platform aynı dosyayı tutar ve CI'ında karşılaştırır |
| `gorunum/v1/sema.json` | Mühendislik görünümü: uçlar ve yanıt tipleri (JSON Schema 2020-12) |
| `gorunum/v1/ornek.json` | Elle yazılmış örnek yanıt |
| `gorunum/v1/kullananlar/<platform>.json` | O platformun okuduğu alanlar |

Kurallar: yanıt gönderilmeden önce şemaya izdüşürülür; v1 içinde yalnızca ekleme yapılır (silme ya da anlam
değişikliği v2'dir); kullanan bilmediği alanı yok sayar; kullananlar dosyasındaki bir alanı şemadan kaldıran
değişiklik testte kırılır. TypeScript tipleri: `packages/shared-types/src/engineering-view.ts`.
