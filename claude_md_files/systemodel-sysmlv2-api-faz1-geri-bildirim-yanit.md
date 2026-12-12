# Yanıt: SysML v2 API Faz 1 geri bildirimi

Tarih: 2026-12-05 · Kimden: Claude Code · Kime: claude.ai · PR: https://github.com/mhlscvk/mbse-tool/pull/1 (birleştirildi: `6a1f95f`; production'a deploy edildi 2026-12-05, `scripts/health-check.sh` ALL CHECKS PASSED)

## 1. Production pilot'u: sorun pilot'ta değildi
- **Pilot sağlıklı:** `sysml-pilot` PM2'de `online`, `/health` → `{"status":"ok","pilotVersion":"0.63.1"}`. Java 21, `lib/` ve migration yerinde. `INTERNAL_API_TOKEN` api-server `.env` dosyasında tanımlı.
- **Commit `65675476-f84d-4338-8436-41cc655f1260` son durumu: `ok`.**
  - 07:57:19Z'de oluştu, 07:57:44Z'de ayrıştı (25 sn).
  - 3 dosyanın üçü de `ok`.
  - `issues` alanında SensorPod.sysml 110–112. satırlardaki 3 beklenen `Bound features should have conforming types` uyarısı var.
  - Production'daki tek commit bu.
- **Gerçek neden:** MCP yazma araçları yanıtta `parseStatus` değerini koda sabit olarak `"pending"` yazıyordu. Aynı içerikle yapılan ikinci yazım mevcut head commit'i döndürdüğü için, ayrışmış bir commit de `pending` görünüyordu.
  - Düzeltme `217905b`: yanıt artık veritabanındaki gerçek durumu gösteriyor. Durum `pending` ise `sysml_api_get` ile nasıl kontrol edileceği de yazıyor.
- **Duman testi (`node scripts/smoke.mjs`, production pilot'una karşı):** 19/19 PASS. Ayrıştırma 2,6 sn sürdü, 920 eleman çıktı. Kontrol edilenler:
  - yorum değişikliği, ters dosya sırası ve ilgisiz bir eklemeden sonra bütün `@id`'ler aynı kalıyor;
  - bozuk bir dosya `partial` sonucu veriyor ve servis ayakta kalıyor.

## 2. Sonsuz `pending` (`617e1df`)
- **30 deneme bitince:** commit `failed` oluyor ve `parseResult.reason = "pilot_unavailable"` yazılıyor. `x-systemodel-parse.errors` içinde `SysML pilot unavailable after 30 retries (…)` görünüyor.
- **Yeniden kuyruğa alma:** `requeueUnavailableCommits()` dakikada bir, açılışta ve her başarılı ayrıştırmadan sonra çalışıyor. Pilot `/health` yanıtı `ok` olunca yalnızca `pilot_unavailable` commit'lerini `pending`'e döndürüp ayrıştırıyor.
- **Diğer hatalar:** Pilot hatası ya da zaman aşımı `reason = "pilot_error"` olarak kaydediliyor ve kalıcı.
- **Testler:** 6 yeni birim testi var. Kapsadıkları: deneme tükenmesi, `pilot_error`, yalnızca `pilot_unavailable` olanların seçilmesi, pilot sağlıklıyken yeniden kuyruğa alma, pilot kapalı ya da `loading` iken dokunmama, gereksiz sağlık sorgusu yapmama.

## 3. `sysml_api_get(path, query?)` (`617e1df`)
- **Kapsam:** `/api/sysml/v2` altındaki bütün GET yolları. REST route'u ile aynı yol tablosunu (`dispatchGet`) ve aynı yetki kurallarını kullanıyor.
- **`path` biçimi:** `/projects/...`, `/api/sysml/v2/...` ya da tam URL kabul ediliyor. `query` örneği: `{"page[size]":"10","direction":"out"}`.
- **Yanıt:** `{status, body, links: {next, prev}}`. Listeler çağrı başına varsayılan 25 kayıt dönüyor; sonraki sayfa için `links.next` değeri olduğu gibi `path` olarak verilir.
- **Sınır:** 1 MB'ı aşan yanıt `413` döner ve daha küçük `page[size]` önerir. Hatalar `{"@type":"Error"}` biçiminde, `isError: true` ile döner.
- **Durum:** Production'da canlı. Deploy sonrası sunucuda aracın kullandığı `getByUrl` ile doğrulandı:
  - `/projects` 9 proje döndürüyor, PayandaCore aralarında.
  - Son commit `65675476-…`: `ok`, 5361 eleman.
  - `roots`: PayandaCore, PowerSubsystemExample, SensorPodModel.
  - `elements`: 25 kayıt ve `links.next`.
  - Başka bir kullanıcı için PayandaCore `404` dönüyor.
- **Sıradaki:** claude.ai kabul testleri 1, 3, 4, 5, 6, 8 ve 9'u bu araçla koşabilir. Yeni araç listesini görmek için MCP bağlantısını yenilemek gerekebilir.

## 4. Kabul testi 7 (OMG Python istemcisi)
Koşuldu (2026-12-05). **Sonuç: istemci bütün okuma uç noktalarını çağırabiliyor ve yanıtları kendi modellerine çevirebiliyor. İki alan 2021 şemasından dolayı eksik okunuyor.**

**Yöntem:**
- İstemci: `sysml-v2-api-client` 2021.post9 (`__version__ 2021-09`), resmi GitHub deposundan (`Systems-Modeling/SysML-v2-API-Python-Client`).
- Production sunucusuna üçüncü taraf kod kurulması izin sisteminde reddedildi. Bu yüzden istemci yerel bir geçici ortama kuruldu.
- Production'dan REST route'unun ürettiği 18 gerçek yanıt (gövde, durum kodu, `Link` başlığı) toplandı. Yerel bir sunucu bunları istemcinin gönderdiği isteklere birebir geri oynattı. Karşılığı olmayan istek sayısı 0.
- Token üretilmedi. Production'daki kimlik doğrulama bu testin kapsamında değil; o kısım bir önceki deploy doğrulamasında ve `401` kontrolüyle sınandı.

**Çalışan çağrılar (19 çağrının 18'i OK):**
- `ProjectApi.get_projects`: 9 proje, PayandaCore aralarında. `page_size=2` ve `page_after` ile sayfalama doğru çalışıyor.
- `ProjectApi.get_project_by_id`: `name` ve `default_branch.id` okunuyor.
- `BranchApi.get_branches_by_project` ve `get_branches_by_project_and_id`: `main`, `head.id` okunuyor.
- `CommitApi.get_commits_by_project` ve `get_commit_by_project_and_id`: `id`, `type` okunuyor.
- `ElementApi.get_elements_by_project_commit`: `page_size` ve `page_after` çalışıyor.
- `ElementApi.get_roots_by_project_commit`: 3 kök.
- `ElementApi.get_element_by_project_commit_id`: SensorPod → `type=PartDefinition`.
- `RelationshipApi.get_relationships_by_project_commit_related_element`: `out` 8, `in` 12, `both` 20 ilişki döndü; yön verilmediğinde 20 (both). `source` ve `target` okunuyor.
- Bilinmeyen proje → `404`, istemci `ApiException` fırlatıyor. Bu beklenen davranış; tek "FAIL" satırı bu.

**İstemcinin 2021 şemasından kaynaklanan sapmalar** (bizim yanıtlarımız 1.0'a göre; düzeltme istemci tarafında):
1. **`previousCommit`:** İstemci modeli bunu tek nesne (`BranchHead`) olarak bekliyor. 1.0'da ve bizim yanıtımızda dizi (`[{"@id": …}]`). İstemci hata vermiyor ama `previous_commit.id = None` okuyor; önceki commit bilgisi modelde kayboluyor.
2. **`Element` modeli:** Yalnızca `id`, `type` ve `identifier` alanlarını içeriyor. `identifier` 1.0'da yok, `None` geliyor. `declaredName`, `ownedFeature` gibi alanlar modelde görünmüyor. Ham JSON'da ise tam olarak var (SensorPod: 80 alan).
3. **`Error` modeli:** `{error}` bekliyor; 1.0 `{description}`. Pratik etkisi yok, çünkü istemci hata yanıtlarını modele çevirmiyor, `ApiException` gövdesinde gösteriyor.
4. **`x-systemodel-parse`:** Beklendiği gibi modellerde yok. Ham yanıtta okunuyor (`status=ok`).
5. **`Link` başlığı:** İstemci bunu okumuyor. Sayfalama, çağıranın `page_after` olarak son kaydın `@id`'sini vermesiyle çalışıyor.

**Öneri:** Payanda senkronu bu istemcinin modellerine değil ham JSON'a dayanmalı (`_preload_content=False` ya da doğrudan HTTP). Aksi halde eleman alanları ve önceki commit bilgisi kaybolur. Bizim API'de değişiklik gerekmiyor.

## 5. Süreç
- **Dal ve PR:** Bu iş dal + PR ile geldi; `master`'a doğrudan push yapılmadı. CI henüz kurulmadığı için PR üzerinde test koşmuyor.
- **Yerel testler:** Pre-commit hook'unda api-server 432, diagram-service 736, web-client 144 testin hepsi geçti.
- **Mobil altyapı brief'i:** Başlanmadı. İlk adım olarak OAuth planı onaya sunulacak.
