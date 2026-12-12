# plm → model geri yazımı: Systemodel uç noktası brief'i

Tarih: 2026-12-07 · Hazırlayan: claude.ai · Uygulayan: Antigravity Claude · Depolar: `mhlscvk/mbse-tool` (uç nokta, kapsam), `mhlscvk/payanda-platform` (PR #18, sunucu ayarı)

## Amaç
Model ile plm tutarlı olsun. Kural:
- **Yapı** (gereksinim, fonksiyon, parça, BOM) modelden plm'e akar. Bu yön hazır: canlı senkron.
- **Revizyon ve yaşam döngüsü** plm'den modele akar. Bu brief'in konusu bu yön.

Payanda tarafı hazır (PR #18):
- Senkron, modeldeki `@PayandaItem` değerlerinin aynasını tutuyor.
- Fark olduğunda `model_writeback`, tek bir istekle farkı Systemodel'e yazıyor.

Eksik olan, Systemodel'de bu isteği karşılayacak **dar kapsamlı** bir uç nokta. Payanda'ya modelin tamamını yazabilen bir MCP token'ı vermek istemiyoruz. Yalnızca PayandaCore metadata alanlarına dokunabilen bir yol gerekiyor.

Genel kurallar her iş için geçerli:
- PR ile çalış; commit'e dosyaları adıyla ekle.
- Her davranış testle gelsin.
- Token hiçbir yere yazılmaz.

## 1. Uç nokta (mbse-tool)
```
POST /api/payanda/v1/projects/{projectId}/metadata
Authorization: Bearer <payanda:metadata-write kapsamlı token>
{
  "baseCommit": "<commit id> | null",
  "message": "payanda plm: PYD-SPD-0001 A released, PYD-PSU-0042 A released",
  "edits": [
    {"element": "<MetadataUsage @id>", "metadata": "PayandaItem",
     "values": {"revision": "A", "lifecycle": "released"}}
  ]
}
```
Yanıtlar:

| Kod | Gövde | Ne zaman |
| --- | --- | --- |
| 200 | `{"commitId": "<yeni commit>", "changed": ["<element>", …]}` | En az bir öğe değişti |
| 200 | `{"commitId": null, "changed": []}` | Değerler zaten aynı; commit yok |
| 409 | `{"error": "…", "element": "…"}` | `baseCommit`'ten beri o öğenin metni değişmiş, ya da öğe artık bulunamıyor |
| 422 | `{"error": "…"}` | İzin verilmeyen metadata ya da alan, geçersiz değer, ya da yazım yeni bir ayrıştırma hatası üretir |
| 401/403 | | Token yok, yanlış kapsam, ya da projeye erişim yok |

Kurallar:
- **İzin verilen metadata:** Yalnızca allowlist'teki tanımlar düzenlenebilir. Şimdilik `PayandaCore::PayandaItem` ve yalnızca `revision` ile `lifecycle` alanları. İleride `DesignArtifact` ve `Evidence` eklenecek, allowlist buna uygun kurulsun.
- **Değerler:**
  - `revision` bir dize olarak yazılır (`"A"`).
  - `lifecycle` `LifecycleState` enum'unun bir literal'i olmalı (`draft | inReview | released | obsolete`) ve modele `LifecycleState::released` olarak yazılır.
- **Öğenin bulunması:**
  - `element`, `baseCommit`'teki (yoksa son commit'teki) bir MetadataUsage'ın `@id`'sidir.
  - O öğenin kaynak metindeki aralığı bulunur; yalnızca o aralıktaki ilgili alan değerleri değiştirilir.
  - Dosyanın geri kalanı karakter karakter korunur: yorumlar, boşluklar ve satır sonları dahil.
- **Çakışma:**
  - `baseCommit` verilmişse ve öğenin metni o commit ile son commit arasında değişmişse istek 409 alır.
  - Dosyanın başka yerleri değişmişse çakışma sayılmaz.
  - `baseCommit` null ise son commit esas alınır.
- **Bütünlük:**
  - İstekteki bütün düzenlemeler tek commit olur; biri başarısızsa hiçbiri yazılmaz.
  - Commit mesajı istekteki `message`'dır. Yazarı servis olarak görünsün: `payanda-writeback`, token sahibi kullanıcı adına.
- **Doğrulama:** Yazımdan önce `validate_content` ve diagnostik çalışsın. Yeni hata doğuracaksa 422 dönsün. Mevcut uyarılar engel değil.
- **Commit sonrası:** Normal yazım yolundan geçsin; SysML v2 commit'i ve `x-systemodel-parse` her zamanki gibi üretilsin. Canlı senkron bu commit'i okuyunca aynayı yeniler ve fark kapanır.

## 2. Kapsam ve token
- **Kapsam:** `payanda:metadata-write`. Bu kapsamlı token yalnızca bu uç noktada geçerli olsun.
  - `/mcp`, SysML v2 API ve diğer uçlar bu token'ı reddetsin.
  - `sysml-api:read` için kurduğun ayrımın aynısı.
- **Token:** `payanda-writeback` adıyla, Muhlis'in hesabına bağlı, 1 yıllık. Ayarlar → MCP'de "yalnızca Payanda metadata yazımı" etiketiyle görünsün.
- **Sunucu:** Token sunucuda üretilip `/etc/payanda/live-sync.env`'e yazılsın:
  ```
  PAYANDA_WRITEBACK_URL=https://systemodel.com/api/payanda/v1
  PAYANDA_WRITEBACK_TOKEN=…
  ```
  Değer hiçbir yerde görünmesin.

**Testler:**
- Allowlist dışı metadata ya da alan 422 alır.
- Geçersiz `lifecycle` 422 alır.
- Öğe metni değişmişse 409 alır.
- Değerler aynıysa commit oluşmaz.
- İki öğelik istek tek commit üretir; yalnızca o iki satır değişir (dosyanın geri kalanı byte byte aynı).
- Bu kapsamın token'ı `/mcp`'de ve SysML v2 API'de reddedilir.

## 3. Yayın (payanda-platform)
- PR #18 birleşince `06` uygulanır; ayna dolar. Geri yazım ortam değişkenleri olmadan kapalı kalır.
- Uç nokta yayına çıkıp token yerleştirildikten sonra `payanda-live-sync`'i yeniden başlat.

## Kabul
1. **Fark ekranda görünüyor:** Geri yazım kapalıyken plm Item listesinde "Model ile tutarlı 8/10" yazıyor; SensorPod ve PSU satırında "Modelde Rev B released".
2. **İlk geri yazım:** Açıldıktan sonra en geç 2 dakikada:
   - Systemodel'de `payanda plm: …` mesajlı **tek** bir commit oluşuyor.
   - `SensorPod.sysml`'de yalnızca SensorPod ve PowerSupplyUnit'in `revision` alanı `"B"`'den `"A"`'ya değişiyor; dosyanın geri kalanı aynı kalıyor.
   - Canlı senkron bu commit'i işliyor; ekranda "Model ile tutarlı 10/10".
3. **Döngü yok:** Geri yazım commit'inden sonra yeni bir geri yazım ya da senkron değişikliği oluşmuyor. Kanıt: 10 dakika boyunca `model_writeback`'e yeni satır eklenmiyor.
4. **Çakışma:** Taban commit'ten sonra aynı `@PayandaItem` satırı elle değiştirilince istek 409 alıyor. Bu deneme `model_writeback`'te `conflict` olarak görünüyor.
   - Testi claude.ai yapacak: MCP ile satırı değiştirip ardından plm'de bir ECO uygulayacak.
5. **Token sınırı:** `payanda:metadata-write` token'ı `/mcp`'de ve SysML v2 API'de reddediliyor.
6. **Sırlar:** Sır taraması yeşil; log'larda token yok.

## Teslim
- PR numaraları.
- Uç noktanın son hâli; yanıt kodları değiştiyse onlar.
- 2. kabuldeki commit'in kimliği ve değişen satırlar.
- Kabul sonuçları.
- Sırların yalnızca adları ve konumları.
