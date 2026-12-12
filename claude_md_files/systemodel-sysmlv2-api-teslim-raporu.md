# Teslim raporu: SysML v2 API (salt okunur), Faz 1

Tarih: 2026-12-05 · Brief: `systemodel-sysmlv2-api-brief.md` · Kararlar: `systemodel-sysmlv2-api-faz0-kararlar.md` · Ölçüm: `systemodel-sysmlv2-api-faz0-olcum-sonuclari.md`

## 0. Özet
- **Commit'ler:** `59a31f7` (özellik) ve `3a4342e` (pilot düzeltmesi) `master`'a gönderildi. Toplam 38 dosya değişti, +2713/−59 satır.
- **Production:** `https://systemodel.com/api/sysml/v2/projects` 2026-12-05'te token olmadan `401` döndü: `{"@type":"Error","description":"Valid Bearer token required (session JWT or mcp_ token)"}`. Yani route canlıda.
- **Birim testleri:** api-server 418/418 geçti. Bunların 36'sı yeni testler: `sysml-api`, `sysml-commits`, `project-change`, `sysml-uuid`.
- **Henüz yapılmadı:** PayandaCore üzerindeki production kabul testleri (§5) ve örnek yanıtların production'dan alınması (§4). Bunun için token'lı erişim gerekiyor. Ayrıntısı §6'da.

## 1. Kararların uygulanması
| Karar (Faz 0) | Durum |
| --- | --- |
| §1 Kimlik `UUIDv5(projeUUID, "1\|" + doğal anahtar)`, isimsiz elemanlar için doğal anahtarlar | Uygulandı: `packages/sysml-pilot/src/.../StableIds.java` |
| Ek 1: çakışmada sıra soneki + `x-systemodel-parse.warnings` | Uygulandı. Commit'te hiçbir `@id` iki kez geçmez. |
| Ek 2: `idScheme: 1` proje kaydında sabit | `Project.sysmlIdScheme` ilk commit'te yazılıyor ve sonra değişmiyor. Her commit de kendi `idScheme`'ini taşıyor. |
| Ek 3: kimliği değiştiren işlemlerin belgelenmesi | Belgelendi: `docs/sysml-v2-api.md` → "What changes an `@id`" |
| §2 Web kayıtları için 2 sn debounce; MCP/AI yazımları anında commit + `commitId` | Uygulandı. MCP yazma araçlarının yanıtına `commitId` (`parseStatus: pending`) eklendi. |
| §3 Pilot 0.63.1, değiştirilmeden, sürüm sabit | Pilot sha256 ile sabitlenmiş olarak indiriliyor (`scripts/fetch-pilot.sh`). Sürüm pilot `/health` yanıtında ve commit'in `x-systemodel-parse.pilotVersion` alanında görünüyor. |
| §4 `-Xmx512m`, 800 MB restart | PM2 tanımı aşağıda (§3) |
| Uyarılar varken durum `ok` | Öyle. Uyarılar `issues` alanına yazılıyor. |

**Kararlardan bir sapma:** Kararlar §3'e göre pilot sürümü API yanıtlarında değil, yalnızca sağlık uç noktasında raporlanacaktı. Ben sürümü commit'in `x-systemodel-parse` uzantısına da ekledim (`pilotVersion`). Böylece hangi commit'in hangi pilot sürümüyle ayrıştığı sonradan da okunabiliyor. Bu alan bir uzantı olduğu için OMG şemasına uyan istemciler onu görmezden gelir. İstenmezse kaldırılabilir.

## 2. Değişiklik özeti

### API (api-server)
- **Route:** `routes/sysml-api.ts`, `/api/sysml/v2` altında yalnızca GET kabul eder. Diğer yöntemler `405` döner. Uç noktalar şunlar: `projects`, `projects/{id}`, `branches` (tek dal `main`), `commits`, `commits/{id}`, `elements`, `elements/{id}`, `roots`, `elements/{id}/relationships?direction=in|out|both`.
- **Sayfalama ve hata biçimi:** Sayfalama keyset tabanlı. Parametreler `page[size]` (varsayılan 100, en fazla 1000), `page[after]` ve `page[before]`; sonraki/önceki sayfa `Link` başlığında döner. Hatalar `{"@type":"Error","description":…}` biçiminde.
- **Ayrıştırılmamış commit:** Commit `pending` durumundaysa eleman uç noktaları en fazla 20 sn bekler, sonra `503` döner.
- **Yetki (`lib/request-auth.ts`):**
  - JWT ve `mcp_` token kabul edilir. Bu mantık `/mcp` ile ortak koda taşındı.
  - Listeleme yalnızca kullanıcının kendi projelerini ve üyesi olduğu startup'ların projelerini döndürür.
  - Tek proje erişiminde `assertProjectAccess` kullanılır. Okunamayan proje `404` döner.
- **Commit üretimi:**
  - `file-ops.ts` yazımdan sonra `projectChanged()` çağırır (`services/project-change.ts`). `index.ts` bu çağrıya `recordProjectChange` fonksiyonunu bağlar.
  - `services/sysml-commits.ts` projenin bütün dosyalarını dondurur. İçerik bir önceki commit'le aynıysa yeni commit açılmaz, mevcut head döner.
- **Ayrıştırma kuyruğu:**
  - Commit'ler süreç içindeki bir kuyrukla pilot'a gönderilir.
  - Pilot kapalıysa ya da kütüphanesini yüklüyorsa 10 sn arayla en fazla 30 kez yeniden denenir.
  - api-server açılırken `pending` durumda kalmış commit'ler kuyruğa geri alınır.
- **Veritabanı:** Migration `20261204180000_add_sysml_v2_api_commits` dört tablo ekler:
  - `sysml_commits`;
  - `sysml_blobs`: dosya içerikleri, sha256 ile içerik adresli;
  - `sysml_element_data`: eleman JSON'u, sha256 ile içerik adresli;
  - `sysml_commit_elements`: commit ile eleman arasındaki bağlar.

  Ayrıca `Project` modeline `sysmlUuid` ve `sysmlIdScheme` alanları eklendi. Ölçümde tek paketin 7,5 MB çıkmasıyla ilgili tekilleştirme planı (§6) böylece baştan uygulandı: değişmeyen elemanlar ardışık commit'lerde aynı satırı paylaşır.
- **UUID'ler:** Proje `@id` = `UUIDv5(SYSTEMODEL_NS, "project:" + id)` (`lib/sysml-uuid.ts`).
- **Sabitler (`config/constants.ts`):**
  - `SYSML_COMMIT_DEBOUNCE_MS=2000`
  - `SYSML_PILOT_TIMEOUT_MS=180000`
  - `SYSML_PILOT_RETRY_MS=10000`
  - `SYSML_PILOT_MAX_RETRIES=30`
  - `SYSML_PARSE_WAIT_MS=20000`
  - `SYSML_ID_SCHEME=1`

### Pilot servisi (`packages/sysml-pilot`, Java)
- **`PilotServer.java`:**
  - Yalnızca `127.0.0.1:3004` adresine bağlanır.
  - `X-Forwarded-For` veya `X-Real-IP` başlığı taşıyan istekleri reddeder.
  - `x-internal-token` başlığını zorunlu tutar.
  - Ayrıştırma istekleri tek tek işlenir, çünkü pilot thread-safe değil.
  - `GET /health` ve `POST /parse` uç noktaları var.
- **`ModelExporter.java`:**
  - Pilot'un kendi serileştiricisini (`JsonElementProcessingFacade.createApiModelElement`) kullanır; `%publish` da bunu kullanıyor.
  - Validasyondan önce bütün dosyaları indeksler. Böylece dosya sırası ne olursa olsun dosyalar arası import'lar çözülür.
- **`StableIds.java`:** idScheme 1 doğal anahtar tablosu. Ayrıntısı `docs/sysml-v2-api.md` belgesinde.
- **Duman testi ve test modelleri:** `scripts/smoke.mjs` ve `test-models/` (`CoreLib`, `PodModel`). Bu modeller PayandaCore'daki yapıların küçük kopyaları: metadata `partNumber`, `[3]` çokluğu, satisfy/allocate. Duman testinin kontrolleri:
  - durum `ok`, tekrarlanan `@id` yok, bütün kimlikler v5;
  - yorum değişikliği, ters dosya sırası ve ilgisiz bir ekleme sonrasında kimlikler aynı kalıyor;
  - bozuk bir dosya `partial` sonucu veriyor ve servis ayakta kalıyor.
- **`3a4342e` düzeltmeleri:**
  1. Kütüphane yolu artık mutlak. Göreli yolda boşluklar `%20` olarak kodlanıyordu, EMF bunları çözmüyordu ve kütüphane yüklenemiyordu.
  2. Paketlerin dışındaki dosya başı yorumları (`/* … */`) isimsiz kök eleman olarak çıkıyordu. Artık dışa aktarılmıyorlar; `roots` yalnızca üst düzey paketleri döndürüyor.

### MCP
- `update_file`, `apply_edit` ve `create_file` yanıtlarının sonunda bir `SysML v2 API commit` bloğu var: `{commitId, parseStatus}`. Bu, Payanda'nın kendi yazımının commit'ini kesin olarak bulabilmesi için eklendi.

### Operasyon ve belgeler
- `scripts/health-check.sh` pilot `/health` uç noktasını 60 sn'ye kadar bekleyerek kontrol ediyor. PM2 süreç sayımına `sysml-pilot` da eklendi.
- Belgeler: `docs/sysml-v2-api.md` kullanıcı belgesi, `packages/sysml-pilot/README.md` servis belgesi. CLAUDE.md de güncellendi.

## 3. Deploy ve kaynak gereksinimleri
- **Sunucuda gerekenler:**
  - Java 21 JRE (`openjdk-21-jre-headless`). JDK gerekmiyor, çünkü sarmalayıcı jar (`prebuilt/sysml-pilot.jar`, ~19 KB) repoda commit'li.
  - Pilot kütüphaneleri: `bash packages/sysml-pilot/scripts/fetch-pilot.sh` bunları `lib/` dizinine indirir. Dizin gitignore'da, betik idempotent ve sha256 doğrulaması yapıyor.
  - `prisma migrate deploy` ile yeni migration'ın uygulanması.
  - api-server ile ortak `INTERNAL_API_TOKEN`. Pilot bu değeri `../api-server/.env` dosyasından okur.
- **PM2 tanımı (`ecosystem.config.cjs`):**
  ```js
  {
    name: 'sysml-pilot',
    script: 'scripts/start.sh',
    interpreter: 'bash',
    cwd: './packages/sysml-pilot',
    max_memory_restart: '800M',
    env: { PILOT_PORT: '3004', PILOT_JAVA_OPTS: '-Xms128m -Xmx512m' },
  }
  ```
- **Kaynak kullanımı (Faz 0 ölçümü, PayandaCore'un 3 dosyası):**
  - Kütüphane yükleme 5–8 sn sürüyor ve her restart'ta tekrarlanıyor. Bu sürede `/health` yanıtı `loading`, api-server da yeniden deniyor.
  - Ayrıştırma dosya başına 0,5–1,5 sn.
  - Kütüphane yüklendikten sonra canlı heap ~135 MB, tepe RSS ~400 MB.
- **Pilot sürümünü yükseltmek:**
  1. `fetch-pilot.sh` içindeki VERSION, URL ve SHA256 değerlerini, `PilotServer.java` içindeki `PILOT_VERSION` değerini değiştir.
  2. Sarmalayıcıyı yeniden derle.
  3. Kabul testi 6'yı yeniden koş.

  Yeni pilot anahtarları değiştiriyorsa kimlikleri sessizce değiştirme; `StableIds.SCHEME` değerini artır.

## 4. Örnek yanıtlar
Bunlar **production'dan alınmadı**; token'lı erişim gerekiyor (§6). Aşağıdaki biçimler `services/sysml-api.ts` serileştiricisinden ve `docs/sysml-v2-api.md` belgesinden geliyor. Gerçek değerler kabul testiyle birlikte eklenecek.

**Commit kaydı** (`GET /projects/{p}/commits/{c}`):
```json
{
  "@id": "<commit uuid>", "@type": "Commit",
  "owningProject": { "@id": "<project uuid>" },
  "previousCommit": [ { "@id": "<önceki commit>" } ],
  "created": "<ISO zaman>",
  "x-systemodel-parse": {
    "status": "ok", "errors": [], "issues": [ /* pilot uyarıları */ ], "warnings": [],
    "files": [ { "name": "SensorPod.sysml", "status": "ok" } ],
    "idScheme": 1, "pilotVersion": "0.63.1", "elementCount": "<n>",
    "parsedAt": "<ISO zaman>", "source": "mcp"
  }
}
```

**SensorPod elemanı** (`GET …/elements/{id}`): Pilot'un kendi API JSON'u döner (`@type: "PartDefinition"`, `declaredName: "SensorPod"`, `owningNamespace`, `ownedFeature`, türetilmiş alanlar). Tek fark, `@id` ve bütün referansların idScheme 1 kimlikleriyle yeniden yazılmış olması.

## 5. Kabul testleri (brief'teki 9 madde)
| # | Test | Durum |
| --- | --- | --- |
| 1 | `GET /projects` PayandaCore'u döndürür, OMG şemasına uyar | Production'da koşulmadı. Birim testi: liste yalnızca sahip olunan ve startup projelerini döndürüyor. |
| 2 | MCP yazımı → 1 commit, `status = ok` | Production'da koşulmadı. Birim testi: MCP/AI yazımı anında commit üretiyor, değişmeyen içerik yeni commit açmıyor. |
| 3 | SensorPod, çokluk 3, `partNumber`, satisfy/allocate | Production'da koşulmadı. Yerel duman testinde PodModel ile karşılığı var (`PN-POD-0001`, `LiteralInteger 3`, 2 satisfy, 1 allocate). |
| 4 | `roots` = PayandaCore, PowerSubsystemExample, SensorPodModel | Production'da koşulmadı. Dosya başı yorumlarının kök olarak çıkması `3a4342e` ile düzeltildi. |
| 5 | SensorPod `relationships` → sahiplik ilişkileri | Production'da koşulmadı. Duman testi: Pod'dan çıkan FeatureMembership ilişkileri dönüyor. |
| 6 | Yorum değişikliğinde kimlikler aynı | Production'da koşulmadı. Duman testinde var (yorum, dosya sırası, ilgisiz ekleme). |
| 7 | OMG Python istemcisiyle çalışabilirlik | **Yapılmadı.** Kararlar dosyasındaki "Faz 1 başında şema uyumu kontrolü" de yapılmadı. |
| 8 | Bozuk dosya → `partial`/`failed`, servis çökmez | Production'da koşulmadı. Duman testinde var. |
| 9 | Başka kullanıcıların projeleri listelenmez | Birim testiyle kapsanıyor. Production'da koşulmadı. |

**Duman testi hakkında:** `smoke.mjs` çalışan bir pilot'a karşı koşuyor. Bu oturumda pilot jar'ı çalıştırılmadı, çünkü indirilen jar'ın çalıştırılması izin sisteminde reddediliyor (bkz. kararlar §4). Bu yüzden duman testinin son PASS/FAIL çıktısı bu raporda yok. `3a4342e`'deki iki hata pilot'u gerçek bir dizinde çalıştırırken bulundu.

## 6. Açık işler ve gerekenler
1. **Production doğrulaması (Muhlis):** Sunucuda sırayla:
   ```bash
   pm2 describe sysml-pilot
   curl -s 127.0.0.1:3004/health
   cd /opt/systemodel/packages/sysml-pilot && node scripts/smoke.mjs
   ```
   Sonra PayandaCore için bir `mcp_` token ile 1–9 numaralı kabul testleri koşulacak. Token ya da SSH izni verilirse bu adımları ben de koşabilirim.
2. **Test 7:** OMG Python istemcisi kurulup projeleri, commit'leri ve elemanları listelemesi denenecek. Şemadan sapma varsa raporlanacak.
3. **Beklenen uyarılar:** SensorPod.sysml'in 110–112. satırlarındaki 3 `Bound features should have conforming types` uyarısı commit'in `issues` alanında görünmeli. Durum yine `ok` kalmalı.
4. **Sonraki iş (kapsam dışı):** pilot hatalarını MCP `get_diagnostics`'e `source: "SysML Pilot"` olarak eklemek; tag'ler; Payanda senkron servisinin bu API'yi okuması.
