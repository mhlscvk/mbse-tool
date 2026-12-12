# plm → model geri yazımı: teslim raporu

Tarih: 2026-12-07 · Brief: `model-geri-yazim-brief.md` · Depolar: `mhlscvk/mbse-tool` (uç nokta), `mhlscvk/payanda-platform` (PR #18) · Sunucu: 65.109.134.254

## PR'lar
| Depo | PR | İçerik | Durum |
| --- | --- | --- | --- |
| payanda-platform | #18 | ayna (`model_item_state`), `model_writeback`, plm ekranlarında tutarlılık | birleşti, yayında (`844ad6b`) |
| mbse-tool | #30 | uç nokta, pilotta `locate`, `payanda:metadata-write` kapsamı, `prisma/scoped-token.ts`, Ayarlar etiketi, docs | birleşti, yayında (`8f75cf4`); CI `test`, `build`, `pilot`, `secrets` yeşil |

## Uç noktanın son hâli
`POST /api/payanda/v1/projects/{projectId}/metadata`. `projectId`: SysML v2 API proje kimliği (UUID) ya da iç kimlik. Belgesi: mbse-tool `docs/payanda-writeback.md`.

Yanıtlar brief'teki gibidir. Eklenen kodlar:

| Kod | Ne zaman |
| --- | --- |
| 404 | proje bilinmiyor |
| 403 | JWT ya da tam yetkili MCP token'ı (uç nokta yalnızca kendi kapsamını kabul eder) ya da kullanıcının kendi kişisel projesi değil |
| 409 | ayrıca: yazım sırasında dosya değişti (`updateMany … where content = eski`) |
| 503 | SysML pilot ya da diagnostik ulaşılamıyor; hiçbir şey yazılmaz |

Nasıl çalışır:
- **Öğenin bulunması:**
  - Pilot `/parse`'a `locate: [id]` seçeneği eklendi.
  - Proje, commit ayrıştırmasıyla aynı ad alanı ve dosya adlarıyla ayrıştırılır; kimlikler commit'tekilerle aynıdır.
  - Pilot öğenin ve alan değerlerinin karakter aralıklarını döner. Yalnızca o değer aralıkları değiştirilir.
  - `smoke.mjs`, aralıkları CRLF ve Türkçe karakterlerle JS indekslerine karşı sınar.
- **Allowlist:** `PAYANDA_METADATA_ALLOWLIST` (mbse-tool `config/constants.ts`).
  - `PayandaCore::PayandaItem` → `revision` (desen `^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`) ve `lifecycle` (`draft | inReview | released | obsolete`, `LifecycleState::<değer>` olarak yazılır).
  - `DesignArtifact` ve `Evidence` buraya eklenecek.
- **Çakışma:** `baseCommit` verilmişse öğe o commit'te de bulunur; metni bugünküyle birebir aynı olmalıdır. Dosyanın başka yerleri sayılmaz.
- **Doğrulama:** Systemodel ayrıştırıcısı ve pilot; herhangi bir dosyada yeni hata → 422. Mevcut hata ve uyarılar engel değildir.
- **Commit:** tek işlem, tek commit; `source = payanda-writeback`, yazar token sahibi, açıklama istekteki `message`.

## Sunucuda yapılanlar
1. **Ayna:** `sync_source.last_commit` boşaltıldı. Senkron baş commit'i (`0d5a184b`) yeniden işledi ("değişiklik yok") ve aynayı doldurdu: 10 satır.
   - Neden gerekti: ayna yalnızca yeni commit'te yenileniyor; #18 yayına çıktığında yeni commit olmadığı için boş kalmıştı.
2. **Token:** sunucuda üretildi, `prisma/scoped-token.ts` ile kaydedildi.
   - Kimlik `cmxd0z6ib00019k4p2xb5ah0v`, ad `payanda-writeback`, kapsam `payanda:metadata-write`, sahip `mhlscvk@gmail.com`, bitiş 2027-12-07.
   - Token stdin'den verildi, hiçbir yere yazdırılmadı.
3. **Env:** `/etc/payanda/live-sync.env` (0600 `payanda:payanda`) dosyasına `PAYANDA_WRITEBACK_URL="https://systemodel.com/api/payanda/v1"` ve `PAYANDA_WRITEBACK_TOKEN` eklendi. Önceki hâli `/root/live-sync.env.bak` (0600); kabulden sonra `shred` edilecek.
4. **Servis:** `payanda-live-sync` yeniden başlatıldı.

## Kabul
| # | Kabul | Sonuç |
| --- | --- | --- |
| 1 | Fark görünüyor (geri yazım kapalıyken) | ✅ `status`: "model-plm tutarlılığı: 8/10 Item tutarlı, 2 geri yazım bekliyor"; SPD-0001 ve PSU-0042 modelde Rev B released |
| 2 | İlk geri yazım ≤ 2 dk, tek commit, yalnızca iki satır | ✅ aşağıda |
| 3 | Döngü yok (10 dk) | ✅ 08:45:50 → 10:47:40 (2 saat): `model_writeback` hâlâ 2 satır (son 08:45:43), projede `e049d3c6`'dan sonra commit yok. Senkron her turu çalışıyor (`sync_source.checked_at` 10:47:37) ve sonuç değişmediği için log yazmıyor: son satırlar `güncel (e049d3c6)` ve `model plm ile tutarlı` |
| 4 | Çakışma → 409, `model_writeback`'te `conflict` | ⏳ claude.ai yapacak (MCP ile satırı değiştirip plm'de ECO uygulayarak) |
| 5 | Token sınırı | ✅ aşağıda |
| 6 | Sırlar | ✅ aşağıda |

### 2. İlk geri yazım
- 08:45:42Z yeniden başlatma; 08:45:50Z `2 Item modele yazıldı (e049d3c6)`, yani **8 saniye** sonra.
- **Commit `e049d3c6-eb60-4fbb-90db-70b6ecc88f37`** (seq 20, önceki `0d5a184b`):
  - `source = payanda-writeback`, yazar `mhlscvk@gmail.com`, ayrıştırma `ok`;
  - açıklama: `payanda plm: PYD-PSU-0042 A released, PYD-SPD-0001 A released`.
- Değişen tek dosya `SensorPod.sysml` (3972 → 3972 bayt). Diğer iki dosyanın özeti aynı.
  ```
  53c53
  <         @PayandaItem { partNumber = "PYD-SPD-0001"; revision = "B"; lifecycle = LifecycleState::released; }
  >         @PayandaItem { partNumber = "PYD-SPD-0001"; revision = "A"; lifecycle = LifecycleState::released; }
  69c69
  <         @PayandaItem { partNumber = "PYD-PSU-0042"; revision = "B"; lifecycle = LifecycleState::released; }
  >         @PayandaItem { partNumber = "PYD-PSU-0042"; revision = "A"; lifecycle = LifecycleState::released; }
  ```
- `model_writeback`: 2 satır, `status = sent`, taban `0d5a184b`, sonuç `e049d3c6`.
- 08:46:22Z senkron `e049d3c6 işlendi: değişiklik yok`, ardından `model plm ile tutarlı` (10/10).

### 5. Token sınırı
`payanda:metadata-write` token'ıyla (yalnızca HTTP kodları; gövdeler yazdırılmadı):

| İstek | Kod |
| --- | --- |
| `POST /mcp` (initialize) | 401 |
| `GET /api/sysml/v2/projects` | 401 |
| `GET /api/projects` (REST) | 401 |
| geri yazım, bilinmeyen proje | 404 |
| geri yazım, allowlist dışı alan (`partNumber`) | 422 |

Birim testleri ayrıca: JWT ya da tam yetkili token geri yazım ucunda 403, başka kapsam 401.

### 6. Sırlar
Değerler hiç yazdırılmadı; yalnızca eşleşme sayıları. Taranan yerler:
- iki deponun son 16 iş log'u;
- PostgreSQL konteyner log'u, journald (`payanda-live-sync`, `payanda-plm-web`);
- `payanda-deploy.log`, `systemodel-deploy.log`, `syslog`, `auth.log`, nginx, PM2 (22), `/root/.bash_history`.

| Sır | Eşleşme |
| --- | --- |
| `PAYANDA_WRITEBACK_TOKEN` | 0 |
| `PAYANDA_SYSML_TOKEN` | 0 |

## Sırların adları ve konumları
| Sır | Konum |
| --- | --- |
| `PAYANDA_WRITEBACK_TOKEN` (`payanda:metadata-write`) | `/etc/payanda/live-sync.env` (0600 `payanda`); Systemodel veritabanı `mcp_tokens` (Ayarlar → MCP'de "yalnızca Payanda metadata yazımı" etiketiyle, oradan iptal edilir) |
| `PAYANDA_SYSML_TOKEN` (`sysml-api:read`) | `/etc/payanda/live-sync.env` (değişmedi) |
| eski env yedeği | `/root/live-sync.env.bak` 2026-12-12'de `shred -u` ile silindi (GitHub App kurulumu, 6. adım) |

Kurulum, fark ve tarama betikleri sunucuda çalıştıktan sonra silindi; iş log'u arşivi tarama sonunda silindi.
