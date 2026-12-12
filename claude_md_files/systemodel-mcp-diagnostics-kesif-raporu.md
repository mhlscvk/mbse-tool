# Keşif Raporu: Systemodel MCP diagnostik araçları

**Brief:** `systemodel-mcp-diagnostics-brief.md` · **Tarih:** 2026-12-04 · **Durum:** Yalnızca keşif yapıldı, kod yazılmadı.

## Özet
Brief, editördeki hataların bir "SysML LSP Server" tarafından üretildiğini varsayıyor. Bu varsayım yanlış. Editördeki hataları diagram-service içindeki regex tabanlı, tek dosyalık bir parser üretiyor. Brief'teki örnek mesajlar (`Name resolution error`, `cannot be cast to <Feature>`) kodda hiç geçmiyor. Bu yüzden **kabul testi 2 ve 3, editörün kullandığı motorla mevcut haliyle geçemez.** Ayrıca `create_file`, MCP için bilinçli olarak engellenmiş durumda. Bunu açmak bir politika kararı gerektiriyor.

## 1. MCP sunucusu
- Konum: `packages/api-server/src/mcp/tools.ts`. Production'da PM2 `api` süreci olarak, :3003 portunda çalışıyor.
- Kimlik doğrulama `routes/mcp.ts` içinde, iki yoldan biriyle yapılıyor: JWT ya da `mcp_…` token. Her oturum için kullanıcıya özel bir MCP sunucusu açılıyor; `userId` ve `userRole` closure ile araçlara iletiliyor.
- Sahiplik kontrolü araçlar arasında **tutarsız**:
  - `list_projects`, `list_files` ve `search_files` filtreyi `ownerId: userId` ile yapıyor. Kullanıcı yalnızca kendi projelerini görüyor.
  - `read_file`, `update_file` ve `apply_edit` ise `readFileWithAccessCheck` kullanıyor. Bu kontrol daha geniş; role göre SYSTEM ve STARTUP projelerine de izin veriyor.
- Mevcut araçlar: list_projects, list_files, read_file, update_file, apply_edit, search_files.

## 2. "SysML LSP Server" gerçekte ne?
- `packages/lsp-server` (:3001), syside-languageserver'a (sysml-2ls fork'u) WebSocket–stdio köprüsü kuruyor. Ancak **web-client bu köprüyü hiç kullanmıyor.** `createLspClient()` hiçbir yerden çağrılmıyor, yani bu kod ölü.
- syside binary'si yerel makinede yok (`sysml-language-server` dizini mevcut değil). Production'da kurulu olup olmadığı **doğrulanamadı**, çünkü SSH erişim izni verilmedi.
- **Editördeki diagnostiklerin gerçek kaynağı** diagram-service (:3002, PM2 `diagram`). Akış şöyle: WebSocket üzerinden `parseSysMLText(uri, content)` çağrılıyor → parser `DiagramDiagnostic[]` döndürüyor → bunlar Monaco marker'larına dönüştürülüyor.
- Bu parser'ın özellikleri:
  - Regex tabanlı (`diagram-service/src/parser/sysml-text-parser.ts`, ~3300 satır).
  - **Tek dosya** çözümlüyor; çapraz dosya desteği yok.
  - Standart kütüphane gerçek dosyalardan değil, gömülü bir isim tablosundan (`STDLIB_PACKAGES`) geliyor.
  - Ürettiği mesajlar şunlar: `Unknown type: X`, `Duplicate definition: X`, `'X' is not exported by package 'Y'`, guard hataları, `Package 'PayandaCore' is not a recognized standard library package` (severity: info).
  - Tip/metasınıf uyumu kontrolü **yok** (ör. "cannot be cast to <Feature>").
  - Bir `source` alanı yok. "SysML LSP Server" ifadesi kodda hiç geçmiyor.
- Sonuç: Brief'teki örnek mesajlar büyük ihtimalle başka bir araçtan geliyor (ör. VS Code SysIDE ya da Pilot implementation). Systemodel editörü bu hataları göstermiyor.

## 3. Ortam
- claude.ai connector'ı `systemodel.com/mcp` adresine, yani production'daki **`api`** sürecine bağlanıyor. Brief'te adı geçen `diagram` :3002 süreci MCP sunucusu değil; diagnostik motoru orada çalışıyor.
- Bu nedenle diagnostik üretmek için api-server'ın diagram-service'e erişmesi gerekiyor. İki yol var: localhost üzerinden bir iç uç nokta açmak ya da parser'ı paylaşılan bir paket olarak api-server'a almak.

## 4. Politika çakışması: create_file
- CLAUDE.md'deki "MCP & AI Least-Privilege Policy" kuralı `create_file` ve `delete_file` araçlarını MCP ile AI'dan bilinçli olarak kaldırmış.
- Kural iki katmanda uygulanıyor: araç tanımlarından kaldırılmış, ayrıca `file-ops.ts` içindeki `CREATE_DELETE_BLOCKED_SOURCES = {'mcp','ai_chat'}` ile server tarafında engelleniyor. Bu davranış testlerle korunuyor.
- `create_project` aracı hiç yok. Proje oluşturma mantığı yalnızca REST'te (`routes/projects.ts`, `POST /`) bulunuyor; display ID üretimi ve proje tipi (USER/STARTUP/SYSTEM) kararları da orada.

## 5. Seçenekler

### A — Editörün motorunu kullan (önerilen)
1. diagram-service'e bir iç uç nokta eklenir: `POST /internal/diagnostics` `{ files, target }`. Yalnızca localhost'tan erişilir ve bir secret header ile korunur.
2. Parser'a isteğe bağlı bir `externalSymbols` parametresi eklenir. Projenin diğer dosyalarındaki paket ve tanım isimleri bu parametreyle import'a açılır; böylece çapraz dosya çözümleme sağlanır.
3. api-server'a `services/diagnostics-ops.ts` eklenir: en fazla 200 diagnostik, 15 sn zaman aşımı, 1 tabanlı satır/sütun.
4. `get_diagnostics` ve `validate_content` araçları eklenir. `update_file` ve `apply_edit` yanıtlarına `summary` ile ilk 20 diagnostik eklenir; mevcut metin korunur, JSON bloğu sona eklenir. Aynı araçlar `ai/tools.ts`'e de eklenir.

- **Artısı:** MCP ajanının gördüğü hatalar, editörde görünenlerle birebir aynı olur.
- **Eksisi:** Semantik derinlik yok. Kabul testi 2 bu haliyle geçmez ve başka bir testle değiştirilmesi gerekir; örneğin tanımsız bir tip kullanımı. Kabul testi 3, çapraz dosya desteği eklendikten sonra `Unknown type` diagnostiği olarak geçer. Ancak parser'ın metadata kullanımlarını (`#PayandaItm`) kontrol edip etmediği ayrıca doğrulanmalı.

### B — syside-languageserver'ı headless çalıştır
- **Artısı:** Gerçek semantik hataları verir (cast hatası dahil); kabul testi 2 muhtemelen geçer.
- **Eksisi:**
  - Binary'nin kurulması ve stdlib'in yapılandırılması gerekir.
  - sysml-2ls arşivlenmiş, eski bir proje; yeni sözdiziminde sahte hata üretebilir.
  - Her istekte süreç başlatmak pahalı (havuz gerekebilir).
  - En önemlisi: **editörün gösterdiğinden farklı hatalar** döndürür.

## 6. Kararınız gereken konular
1. **Motor:** A mı, B mi? A seçilirse, kabul testi 2 yerine hangi test kullanılacak?
2. **`create_file`:** MCP için least-privilege politikası gevşetilsin mi? (`delete_file` engelli kalır; CLAUDE.md ve testler güncellenir.)
3. **`create_project`:** Yalnızca USER tipinde, üst proje olmadan proje açması yeterli mi?
4. **Sahiplik tutarsızlığı:** Mevcut araçlar olduğu gibi kalsın mı (brief "davranış bozulmaz" diyor), yoksa `read_file`/`update_file` da `ownerId` ile sınırlansın mı?
5. **(B için)** Production'da syside kurulu mu? Kontrol için: `ssh root@<prod> 'ls /opt; pm2 logs lsp --lines 15 --nostream'`

## Teslim notu
Deploy hem `api` hem `diagram` süreçlerini etkiler. Her paket ayrı derlenir (`shared-types` → `api-server (tsc || true)` → `diagram-service`), ardından `pm2 reload ecosystem.config.cjs --update-env` çalıştırılır.
