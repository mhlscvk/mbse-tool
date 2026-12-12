# Teslim Raporu: Systemodel MCP diagnostik ve oluşturma araçları

**Tarih:** 2026-12-04 · **Kaynak:** `systemodel-mcp-diagnostics-kararlar.md`
**Durum:** Kod tamam ve yerelde test edildi. **Commit atılmadı, deploy yapılmadı.** PayandaCore kabul testleri production'da koşulacak, çünkü bu proje yalnızca production veritabanında bulunuyor.

## 1. Değişiklik özeti

### diagram-service
- **`parser/sysml-text-parser.ts`**: `parseSysMLText(uri, source, options?)` fonksiyonuna isteğe bağlı `{ externalPackages }` parametresi eklendi.
  - Kardeş dosyalardaki paketler, stdlib paketleriyle aynı yolla çözülüyor. İsim çakışmasında stdlib öncelikli.
  - Import olmadan yazılan tam nitelikli referanslar da çözülüyor (`PayandaCore::LifecycleState`).
  - Editörün WebSocket yolu bu parametreyi geçmiyor, dolayısıyla editörün davranışı değişmedi.
- **Yeni `diagnostics/project-diagnostics.ts`**:
  - `extractPackageSymbols()`: Bir dosyanın üst düzey paketlerini ve bu paketlerdeki tanımları çıkarır. İç içe paketler üst düzey pakete düzleştirilir.
  - `diagnoseProject()`: Her dosyayı diğer dosyaların sembolleriyle birlikte çözümler.
  - Kullanıcının seçtiği isimler (ör. `constructor`, `__proto__`) prototip zehirlenmesine yol açmasın diye null-prototype map kullanılıyor.
- **`index.ts`**: Yeni uç nokta `POST /internal/diagnostics`.
  - Yalnızca loopback çağrılarını kabul eder.
  - `X-Forwarded-For` veya `X-Real-IP` başlığı taşıyan istekleri, yani nginx üzerinden gelenleri reddeder.
  - `INTERNAL_API_TOKEN` tanımlıysa `x-internal-token` başlığını zorunlu tutar.
  - En fazla 200 dosya ve 25 MB gövde kabul eder.

### api-server
- **Yeni `services/diagnostics-ops.ts`**:
  - `getFileDiagnostics`, `validateContent` ve `writeDiagnosticsSummary` fonksiyonları.
  - diagram-service'e dosyalar DB id'leriyle gönderiliyor, böylece aynı adlı iki dosya çakışmıyor.
  - Zaman aşımı 15 sn. Servise ulaşılamazsa 503 dönüyor. Yazma araçlarında diagnostik hatası yazımı bozmuyor; yanıtta `diagnosticsError` alanı olarak bildiriliyor.
- **Yeni `services/project-ops.ts`**: `createUserProject` eklendi. Yalnızca USER tipinde, üst proje olmadan proje açar.
- **`lib/id-generator.ts`**: `projectOwnerRef()` ortak fonksiyonu eklendi. REST `POST /projects` ve `/clone` uç noktaları artık bu fonksiyonu kullanıyor; davranışları aynı kaldı.
- **`services/file-ops.ts`**:
  - Engel listeleri ayrıldı: `CREATE_BLOCKED_SOURCES = {ai_chat}`, `DELETE_BLOCKED_SOURCES = {mcp, ai_chat}`.
  - `createFile(…, 'mcp')`, servis katmanında sahiplik kontrolünü ve aynı ad kontrolünü (409) yeniden yapıyor.
  - Yeni fonksiyonlar: `assertOwnedPersonalProject` ve `assertOwnedPersonalFile`.
- **`lib/errors.ts`**: `Conflict` (409) ve `ServiceUnavailable` (503) hata sınıfları eklendi.
- **`config/constants.ts`**: Diagnostik limitleri eklendi (200 diagnostik / 20 önizleme / 15 sn / 200 dosya / 20 override).
- **`mcp/tools.ts`**:
  - Yeni araçlar: `get_diagnostics`, `validate_content`, `create_project`, `create_file`.
  - `update_file` ve `apply_edit` artık sahiplik kontrolü yapıyor ve yanıtlarına diagnostik bloğu ekliyor.

### Dokümantasyon
- CLAUDE.md'deki politika bölümü yeniden yazıldı ve "MCP diagnostics" bölümü eklendi.
- README'deki MCP araç listesi güncellendi.

## 2. Kararlara göre uygulama notları
- **Önemli bulgu (karar 4):** Admin'in oluşturduğu SYSTEM projelerinde `ownerId` admin'in kendisi. Bu yüzden yalnızca `ownerId: userId` kontrolü, admin'in MCP üzerinden SYSTEM dosyalarına yazmasına izin verirdi. Kabul testi 5 de admin hesabıyla geçemezdi.
  - Uygulanan kural: `ownerId = caller AND projectType = USER AND !isSystem`.
  - Bu kural kabul edilmezse 403 dönüyor: "MCP can only write to your own personal projects". Dosya hiç görünmüyorsa genel bir "not found" mesajı dönüyor.
- `read_file`, `get_diagnostics` ve `validate_content`, rol bazlı okuma yetkisiyle çalışıyor (karar 4'e uygun).
- **`validate_content` için iki ek özellik** (kabul testi 3 yazıldığı haliyle uygulanabilsin diye):
  - **`otherFiles` (çıktı):** Değişiklik uygulandığında hata veya uyarı alan kardeş dosyalar.
  - **`overrides` (isteğe bağlı girdi, en fazla 20):** Diğer dosyaları da bellekte değiştirmeye yarar. Gerekçe: Testin ikinci adımında `PayandaCore.sysml` kayıtlı haliyle kaldığı için `LifecycleState` çözülürdü ve beklenen hata çıkmazdı. Çözüm: Tek çağrıda `content` (Ornek + yeni attribute) ile `overrides: [{ PayandaCore.sysml, yeniden adlandırılmış içerik }]` birlikte gönderiliyor.
- **AI chat (`ai/tools.ts`) değişmedi.** Yeni araçlar yalnızca MCP'de. AI için de istenirse provider whitelist'i ve testlerin güncellenmesi gerekir.
- `source` alanı `"Systemodel"`. Parser hata kodu üretmediği için `code` alanı yok. Bunun yerine, parser öneri ürettiğinde `fixes` alanı doluyor (ör. "Change to 'PowerSupplyUnit'").

## 3. Test sonuçları (yerel)
- api-server: **380/380** test geçti (önceki 345'e, mevcut testlerdeki güncellemelerle birlikte yeni testler eklendi).
  - Yeni test dosyaları: `diagnostics-ops.test.ts` ve `project-ops.test.ts`.
  - `file-ops.test.ts` içinde MCP create ve sahiplik testleri, `id-generator.test.ts` içinde `projectOwnerRef` testleri eklendi.
- diagram-service: **716/716** test geçti. Yeni dosya: `project-diagnostics.test.ts` (12 test).
- İki pakette de `tsc --noEmit` temiz.
- **Uçtan uca (yerel diagram-service + api-server istemci kodu):**
  - Token ile istek: 200.
  - Token olmadan istek: 403.
  - `X-Forwarded-For` başlığıyla istek: 403.
  - Bozuk gövde: 400.
  - Servis kapalıyken: 503 "Diagnostics service unavailable".

### Gerçek örnek yanıtlar (yerel uçtan uca çalıştırma)
Çapraz dosya: `PayandaCore` içinde `LifecycleState` → `LifecycleStat` yapıldı, Ornek ise `LifecycleState` kullanıyor:
```json
{
  "fileId": "ornek", "fileName": "Ornek.sysml",
  "summary": { "errors": 0, "warnings": 1, "infos": 0 },
  "diagnostics": [{
    "severity": "warning", "line": 3, "column": 17, "endLine": 3, "endColumn": 31,
    "message": "Unknown type: 'LifecycleState' is not defined", "source": "Systemodel",
    "fixes": [{ "title": "Change to 'LifecycleStat'", "newText": "LifecycleStat" }]
  }],
  "truncated": false
}
```
Yanlış yazılmış tip, kardeş dosya import'u çözülmüş halde. "not a recognized standard library package" bilgi mesajı artık çıkmıyor:
```json
{"severity":"warning","message":"Unknown type: 'PowerSupplyUnitt' is not defined","line":3,"column":14,"endLine":3,"endColumn":30,
 "fixes":[{"title":"Change to 'PowerSupplyUnit'","newText":"PowerSupplyUnit"}]}
```
Production'daki PayandaCore yanıtları deploy sonrasında eklenecek.

## 4. Kabul testleri: beklenen sonuçlar ve dikkat edilecek noktalar
1. **`get_diagnostics`:** `errors: 0` ve "not a recognized…" mesajı yok. Geçmesi bekleniyor. Ancak dosyada bu parser'ın başka uyarıları varsa (ör. desteklenmeyen sözdizimi), onlar `warnings` olarak görünebilir.
2. **`PowerSupplyUnitt`:** 79. satırda `Unknown type: 'PowerSupplyUnitt' is not defined` dönmeli. **Not: Severity `warning`, `error` değil.** Bu, parser'ın editörde de kullandığı mevcut davranış. Dosya değişmez.
3. **Çapraz dosya:** Tek çağrıda `validate_content(fileName: Ornek, content: Ornek + "attribute s : LifecycleState;", overrides: [{fileName: "PayandaCore.sysml", content: <LifecycleStat>}])` gönderilmeli. Sonuçta `Unknown type: 'LifecycleState'` dönmeli. Alternatif yol: Yalnızca PayandaCore'u değiştirip `otherFiles` alanına bakmak; bu yol Ornek zaten `LifecycleState` kullanıyorsa çalışır.
   - **Metadata notu:** Parser metadata kullanımlarını (`@PayandaItem`, `#PayandaItm`) **kontrol etmiyor**. Yerel deneyde `@PayandaItm` için diagnostik üretilmedi.
4. **`create_project` + `create_file`:** Proje ve dosya `list_projects` / `list_files` içinde görünmeli. Aynı adla ikinci `create_file` çağrısı "already exists" hatası vermeli. Bu durum birim testiyle doğrulandı.
5. **SYSTEM dosyasına `update_file`:** 403 "MCP can only write to your own personal projects" dönmeli. Admin hesabıyla da reddediliyor; bu durum birim testiyle doğrulandı.
6. **Diğer projeler:** `validate_content` ve `get_diagnostics` hiçbir şey yazmıyor. Yazma araçları yalnızca hedef dosyaya yazıyor.

## 5. Açık konular / takip işleri
- **Editörle tam eşlik:** MCP artık çapraz dosya çözümlemesi yapıyor, editör ise hâlâ tek dosyayla çalışıyor. Bu yüzden PayandaCore projesinde editör "not a recognized standard library package" bilgisini ve kardeş dosya tiplerinde `Unknown type` uyarılarını göstermeye devam edecek. Eşlik için web-client'ın parse isteğine kardeş dosyaları (ya da sembol tablosunu) eklemesi gerekir. Bu ayrı bir iş olarak ele alınabilir.
- `lsp-server` paketi ölü kod. Kaldırılması ayrıca değerlendirilebilir.
- `list_projects` hâlâ `ownerId` filtresiyle çalışıyor. Admin'in sahibi olduğu SYSTEM projeleri listede görünüyor, ancak MCP bunlara yazamıyor.

## 6. Deploy adımları (production)
1. Yerelde commit atılıp `git push origin master` yapılır. Bu adım için kullanıcı onayı bekleniyor.
2. Production'da:
   ```bash
   cd /opt/systemodel && git pull origin master
   pnpm install
   pnpm --filter @systemodel/shared-types build
   (cd packages/api-server && npx tsc || true)
   pnpm --filter @systemodel/diagram-service build
   ```
3. **Önerilen:** Aynı rastgele `INTERNAL_API_TOKEN` değeri iki `.env` dosyasına da eklenir: `packages/api-server/.env` ve `packages/diagram-service/.env`. Örnek değer üretimi: `openssl rand -hex 32`. Bu token mevcut `/internal/renderer-stats` uç noktasını da korur. Token tanımlanmasa da uç nokta yalnızca loopback çağrılarını ve proxy başlığı taşımayan istekleri kabul eder.
   - `DIAGRAM_SERVICE_URL` varsayılan olarak `http://localhost:3002`; değiştirmeye gerek yok.
4. Servisler yeniden yüklenir: `pm2 reload ecosystem.config.cjs --update-env`. Yalnızca bu iki süreç için: `pm2 reload ecosystem.config.cjs --only api,diagram --update-env`.
5. Sağlık kontrolü: `bash scripts/health-check.sh`. Ardından claude.ai connector'ı yeniden bağlanır (yeni araç listesinin yüklenmesi için) ve yukarıdaki kabul testleri koşulur.
