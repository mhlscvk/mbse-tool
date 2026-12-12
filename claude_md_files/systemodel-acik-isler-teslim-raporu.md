# Systemodel: açık işler teslim raporu

Tarih: 2026-12-06 (son güncelleme: production `59d9ecf`) · Brief: `systemodel-acik-isler-brief.md` · Depo: `mhlscvk/mbse-tool`

| # | İş | PR | Durum |
|---|---|---|---|
| 1 | Kütüphane elemanları API'den okunamıyor | #18 | Birleştirildi (f2026b9), deploy yeşil. Kabul 1 geçti. Kabul 2'deki `W` referansı modelde yok; `SI::watt` kimliği ayrıca çözüldü |
| 2 | OMG Python istemcisi (kabul testi 7) | — | Production'da geçti; kod değişikliği gerekmedi. Üç şema farkı istemcinin eski (2021) sürümünden kaynaklanıyor |
| 3 | `updatedAt` sistem yazımlarıyla değişiyor | #19, #21 | İkisi de birleştirildi (70b4b72, 0b678ef); deploy ve migration'lar tamam, değerler production'da doğrulandı |
| 4 | Diagnostik tekrarı | #20 | Birleştirildi (ccb40e0), deploy yeşil, production'da doğrulandı |
| 5 | `satisfy … by pod` ad çözümü | #23 | Görüş aşağıda; Muhlis'in isteğiyle Systemodel diagnostiklerine uyarı eklendi; birleştirildi (7c7070d), production'da doğrulandı |
| 6 | Örneklerdeki pilot hataları ve pilot dizin bozulması | #24, #25, #26 | Birleştirildi (1300e91, 61567bb, 59d9ecf), deploy yeşil. Örneklerde 182 hata → 0; production veritabanındaki 31 örnek dosya yerinde güncellendi; Standard Libraries kopyaları depodan ve production'dan kaldırıldı (yedekli) |

## 1. Kütüphane elemanları (PR #18)
- **Seçilen yol:** (b).
  - Commit'te bulunmayan bir kimlik, pilotun bellekte tuttuğu standart kütüphanede aranıyor.
  - `GET …/elements/{id}` şu alanları dönüyor: `@id`, `@type`, `elementId`, `declaredName`, `declaredShortName`, `name`, `shortName`, `qualifiedName`, `isLibraryElement: true`.
- **Neden (a) değil:** (a), kütüphanenin tamamını (94 dosya, ~108.000 eleman) her pilot sürümünde ayrı bir proje olarak serileştirip saklamayı ve kimlikleri eşitlemeyi gerektiriyor. (b) aynı kimlikleri, zaten yüklü olan kütüphaneden doğrudan çözüyor.
- **Uygulama:**
  - Pilot:
    - `LibraryIndex` ve `POST /library/elements` (yalnızca loopback, `x-internal-token`, parse kilidi altında).
    - İndeks yükleme bitince arka planda ısıtılıyor. Yerelde ~14 sn ve ~40 MB yığın (188/512 MB); production'da 12 sn, yığın 342–390/512 MB.
  - api-server:
    - `services/sysml-library.ts`: LRU önbellek, yeni pilot sürümünde boşalıyor.
    - Pilot erişilemezse 404 yerine 503 dönüyor.
    - MCP `sysml_api_get` aynı yolu kullanıyor.
- **Kimlikler:** Pilotun kendi, ada dayalı UUIDv5 kimlikleri. `SI::kilogram` = `bb1d79c2-1306-5b35-a807-93e46fc3431c`; production commit'inde, yerel pilotta ve CI'daki (Linux) pilotta aynı.
- **Kütüphane sürümleri arası:** Ad ve yeri değişmeyen eleman aynı kimliği korur. Yeni bir kütüphane sürümü elemanı yeniden adlandırır, taşır ya da kaldırırsa eski commit'lerdeki referans 404 döner. Commit'in `pilotVersion` alanı, hangi kütüphaneyle ayrıştırıldığını gösterir. `docs/sysml-v2-api.md` → "Standard library elements" ve `CLAUDE.md`'de yazılı.
- **Testler:**
  - Birim: `sysml-library.test.ts` (6), `sysml-api.test.ts` (+4).
  - `smoke.mjs` (CI'daki `pilot` işi):
    - `[kg]` referansı `SI::kilogram <kg>` olarak çözülüyor;
    - kimlik sabit;
    - 1000 dış referansın 1000'i çözüldü;
    - kullanıcı kimliği kütüphaneden yanıtlanmıyor.
- **Production kabulü (2026-12-06, `ccb40e0`):**
  - Yöntem: PayandaCore (`23e9761d-…`), commit `4fc684a2-…`, 5361 eleman. Elemanlar API'den sayfa sayfa okundu; her `OperatorExpression "["` içindeki `FeatureReferenceExpression.referent`, `GET …/elements/{id}` ile çözüldü.
  - **Kabul 1, geçti:** `SensorPodModel::SensorPod::massBudget` → `bb1d79c2-1306-5b35-a807-93e46fc3431c` → HTTP 200 (306 ms), `AttributeUsage SI::kilogram <kg>`, `isLibraryElement: true`. Housing, SensorBoard, PowerSupplyUnit ve PowerSubsystemExample'daki `massBudget`/`massComputed`/`massMeasured` referansları da aynı sonucu veriyor.
  - **Kabul 2, `W` modelde yok:**
    - Commit'in üç dosyasında (`PayandaCore.sysml`, `PayandaCore_Ornek.sysml`, `SensorPod.sysml`) da, projenin güncel dosyalarında da `[W]` geçmiyor.
    - Production'daki hiçbir commit'te `[W]` yok.
    - Commit'te dışarıya giden birim referansları yalnızca iki: `kg` ve `V` (`OutputVoltageReq`: `8ee063de-…` → `SI::volt <V>`, HTTP 200).
    - `PowerSupplyUnit`'te güç niteliği yok. `SensorPodModel::PowerSupplyUnit` yalnızca `massBudget` içeriyor; `PowerSubsystemExample::PowerSupplyUnit` ise kütle nitelikleri ve `outputVoltage` içeriyor.
  - **`W` yine de çözülüyor:**
    - `60 [W]` içeren küçük bir model yerel pilotta ayrıştırıldı; referansın kimliği `90b27337-d309-5374-a129-1a12995e4335`. Kütüphane kimlikleri pilotlar arasında aynı.
    - Production'da `GET …/commits/4fc684a2-…/elements/90b27337-…` → HTTP 200 (343 ms), `AttributeUsage SI::watt <W>`, `declaredName: watt`.
    - Payanda modele `[W]` eklediğinde bu kimlik commit'te de görünecek.
  - Bilinmeyen kimlik → 404 `Element not found` (değişmedi).
  - Pilot: `library index: 108004 elements in 12098 ms` (production logu). Heap, deploy'dan hemen sonra 390, birkaç dakika sonra 342 MB (en çok 512 MB).
  - #22 (`02c10e0`) ile yığın sınırı 768 MB oldu. Deploy sonrasında `/health` `heapMaxMb: 768` gösteriyor; indeks 10,6 sn'de kuruldu, RSS 581 MB. PM2'nin yeni eşiği (`max_memory_restart` 1200M) etkin. Kütüphane çözümü `kg` ve `W` için yeniden doğrulandı.

## 2. OMG Python istemcisi
- **Kurulum:**
  - Muhlis'in onayıyla, scratchpad'deki ayrı bir venv'e kuruldu: `pip install git+https://github.com/Systems-Modeling/SysML-v2-API-Python-Client.git`, Python 3.14.
  - Kurulan sürüm `sysml-v2-api-client 2021.post9`; GitHub'daki en güncel sürüm bu ve API 1.0'dan önceki taslağa göre üretilmiş.
- **Token:**
  - Sunucuda 10 dakikalık bir JWT üretildi ve doğrudan `SYSTEMODEL_API_TOKEN` ortam değişkenine aktarıldı.
  - Sohbete, log'a ya da bu rapora yazılmadı; çıktı ayrıca maskelendi.
  - Sunucuya kopyalanan geçici betik çalıştıktan sonra silindi.
- **İlk deneme:** İlk çalıştırma, adı eşleşen öbür PayandaCore'un (`c58318df-…`) sahibi adına yapıldı. O projede SensorPod commit'i yok; SensorPod isteği 404 döndü.
  - #19 deploy edilmeden önceki eski kod, bu listelemede o kullanıcının iki projesinin `updatedAt`'ini değiştirdi ve o PayandaCore'da ilk commit'i (`028afc16-…`) oluşturdu.
  - `updatedAt` değerleri #21 ile geri kuruldu (bkz. 3. madde). Commit, projenin dosyalarının değişmez bir anlık görüntüsü olarak duruyor.
- **Hedef:**
  - Production'da `PayandaCore` adlı iki ayrı USER projesi var; ikisi farklı kullanıcılara ait.
  - SensorPod commit'i `4fc684a2-…`, `@id` değeri `23e9761d-03ff-53b5-a604-cea0e738764a` olan projede. Test, o projenin sahibi adına çalıştırıldı.
- **Sonuç (kısaltılmış):** Dört okumanın dördü de istemcinin tipli API'siyle başarılı.

```
[projects] typed: 9 projects; PayandaCore @id=23e9761d-03ff-53b5-a604-cea0e738764a
[project]  typed: name='PayandaCore' type=Project defaultBranch={'id': 'a9e9fd13-…'}
[commits]  typed: 2 commits; 4fc684a2-… (previousCommit raw: [{"@id": "65675476-…"}]), 65675476-… (previousCommit raw: [])
[commit]   typed: 4fc684a2-… owningProject={'id': '23e9761d-…'}
[elements] typed first page (page_size=10): 10 elements (Redefinition, FeatureTyping, Subsetting, FeatureReferenceExpression, …)
           Link: <…/elements?page[after]=00883b3a-…&page[size]=10>; rel="next"; page_after → second page, 10 elements
[SensorPod] typed: e10d484b-c12a-520c-8708-f9e352ba2b80 PartDefinition
            raw: declaredName=SensorPod qualifiedName=SensorPodModel::SensorPod
```

- **Uyumsuzluklar:** Üçü de istemcinin API 1.0 öncesi modelinden kaynaklanıyor; Systemodel'in yanıtları API 1.0'a uygun. Sunucuda değişiklik yapılmadı.

| Alan | İstemci modeli (2021) | Systemodel (API 1.0) | Etki |
|---|---|---|---|
| `Commit.previousCommit` | Tek nesne (`BranchHead`) | Dizi: `[{"@id"}]`, ilk commit'te `[]` | Tipli nesnede `previous_commit.id` her zaman `None`. Ham JSON doğru; commit zinciri tipli API'den okunamıyor. |
| `Commit.change` | Commit içinde değişiklik listesi | Yok; API 1.0'da ayrı `/commits/{id}/changes` | Tipli nesnede `change` boş. |
| `Element.identifier` | `identifier` | `elementId` (ve `@id`) | Tipli nesnede `identifier` her zaman `None`. `@id` doğru geliyor. |

- **Yalnızca ham JSON'da kalan ek alanlar:** İstemcinin modellerinde karşılıkları olmadığından tipli nesnelere geçmiyorlar. Bir hata değiller.
  - Proje: `alias`, `created`.
  - Commit: `alias`, `created`, `description`, `name`, `x-systemodel-parse`.
  - Eleman: SysML metamodel nitelikleri, örneğin `declaredName` ve `qualifiedName`.
- **Değerlendirme:** Resmi istemci Systemodel'e bağlanıyor; projeleri, commit'leri, eleman sayfalarını (`page[size]`, `page[after]`, `Link` başlığı) ve tek elemanı okuyabiliyor. İstemcinin tipli modelleri yalnızca SysML v2'nin temel alanlarını taşıyor. Ayrıntılı okuma için `_preload_content=False` ile ham JSON kullanılmalı; yukarıdaki üç fark da istemcinin 2021 tarihli şemasından kaynaklanıyor.

## 3. `updatedAt` (PR #19, PR #21)
- **Neden:** SysML v2 API, projelerin API kimliğini ilk okumada (`listProjects`, `resolveProject`) ve ilk commit'te (`createCommit`) `prisma.project.update` ile yazıyor. Prisma'nın `@updatedAt` alanı bu yazımlarda `updatedAt` değerini o ana çekti.
  - 2026-12-05 08:14:59 UTC'deki ilk `GET /projects`, 7 projeyi etkiledi: AgenticSystems, VehicleExamples, States, Examples, Actions, Sequence, My Projects (hepsi .549–.560 ms arasında).
  - Migration'ın kendisi neden değil.
- **Düzeltme:** Bu sistem yazımları mevcut `updatedAt` değerini açıkça veriyor. Prisma bu değeri koruyor; yerel Postgres'te doğrulandı (düzeltmeyle korunuyor, eski kodla değişiyor). Parse sonuçları projeye hiç yazmıyor.
- **Onarım:** `20261206120000_restore_project_updated_at`, yalnızca veri değiştiren bir migration. O bir saniyelik penceredeki projelere `max(createdAt, son dosya değişikliği)` değerini geri veriyor. Başka veritabanlarında hiçbir satırı etkilemiyor.
- **Production (`70b4b72`):**
  - Migration 07:10:04'te uygulandı. 08:14:59 penceresinde hiç proje kalmadı.
  - Yedi projenin değerleri son dosya değişikliğine döndü; örneğin Examples 2026-04-16, AgenticSystems 2026-05-22, My Projects 2026-12-04.
- **Kabul testimin yol açtığı değişiklik (PR #21):**
  - #19 deploy edilmeden yaklaşık iki dakika önce (07:07:55), Python istemcisi testi eski kodla çalıştı. Bu, ilk PayandaCore sahibinin iki projesinin (`ASELSAN` ve kendi `PayandaCore`'u) `updatedAt` değerini aynı nedenle değiştirdi: API kimliğinin doldurulması ve ilk commit'in oluşturulması.
  - #21, yalnızca veri değiştiren aynı onarımı o bir saniyelik pencereye uyguluyor.
  - Hedef değerler: ASELSAN → 2026-06-27 08:40:15, PayandaCore → 2026-12-04 15:53:46.
  - #21 birleştirildi (`0b678ef`); migration 07:20:07'de uygulandı. Production'da ASELSAN = 2026-06-27T08:40:15.464Z, PayandaCore = 2026-12-04T15:53:46.973Z. Pencerede proje kalmadı ve bugün `updatedAt`'i değişen proje yok.
  - #19 deploy edildiğinden beri bu tür yazımlar `updatedAt`'e dokunmuyor.
- **Testler:** API kimliği doldurulurken `updatedAt` korunuyor; dosyası değişmeyen projede commit `updatedAt`'e dokunmuyor; parse sonucu projeye yazmıyor.
- **Not:** SensorPod'lu PayandaCore'un `updatedAt` değeri 2026-12-05 07:57:19.170. Bu değer, ilk commit'in (`65675476-…`, 07:57:19.174) oluşturulduğu anla aynı; büyük olasılıkla eski kodun ilk commit yazımından geliyor.
  - Projenin son dosya değişikliği (2026-12-05 15:29) bundan sonra olduğu için onarım formülü değeri ileri taşırdı; bu yüzden dokunulmadı.
  - Proje `updatedAt` değeri dosya yazımlarıyla zaten hiç güncellenmiyor.

## 4. Diagnostik tekrarı (PR #20)
- **Tekrarın yeri:** `get_diagnostics` değil, commit'lerin `x-systemodel-parse` alanı (`errors` = `issues` içindeki hataların kopyası).
- **`get_diagnostics`:** Production'da PayandaCore'un 5 dosyasında salt okunur olarak kontrol edildi. Tam tekrar 0; Systemodel ve SysML Pilot kaynakları `source` alanıyla ayrılıyor.
- **Düzeltme:**
  - Tek liste `issues`; her kayıtta `severity` ve `source` var (`"SysML Pilot"`, parse başarısızsa `"Systemodel"`).
  - `errors` artık hata sayısı; anahtar aynı kaldı.
  - Kayıtlı commit'ler okunurken dönüştürülüyor, migration gerekmiyor.
- **Test:** `sysml-api.test.ts` (+1).
- **Production (`ccb40e0`):** PayandaCore'un iki commit'inde `x-systemodel-parse` = `{status, errors: 0, issues: [3 uyarı], …}`. `errors` bir sayı, `issues` tek liste ve her kayıtta `source: "SysML Pilot"` var.

## 5. Görüş: `satisfy totalMass by pod`
**Pilotun davranışı SysML v2 ad çözümleme kurallarına uygun; pilot ya da serileştirici hatası değil. Ancak model niyet edilen şeyi söylemiyor.**

- `satisfy R by X` bir `SatisfyRequirementUsage` oluşturur. Bu kullanım `R`'yi referansla alt kümeler ve `R`'nin üyelerini, subject parametresi dahil, miras alır.
- `by X` ifadesi bu kullanımın kendi ad alanında çözülür. KerML'de bir ad önce ad alanının kendi üyelerinde aranır; miras alınan üyeler de buna dahildir. Ancak bulunamazsa çevreleyen ad alanlarına (pakete) çıkılır.
- Gereksinimin subject'i `pod` adını taşıdığından, `pod` paketteki `part pod` yerine satisfy kullanımının miras aldığı subject'e çözülüyor. Sonuç: subject kendine bağlanıyor ve `satisfy` fiilen hiçbir şeyi bağlamıyor.
- Yerel pilotta (0.63.1) küçük bir modelle tekrar üretildi:

| Varyant | `satisfyingFeature` |
|---|---|
| `satisfy totalMass by pod;` (subject adı `pod`) | Satisfy kullanımının kendi isimsiz subject'i (`ReferenceUsage`), uyarı yok |
| `satisfy totalMass by SatisfyTest::pod;` | `PartUsage SatisfyTest::pod` |
| Subject adı `target`, `satisfy totalMass by pod;` | `PartUsage SatisfyTest::pod` |
| `satisfy totalMass by pod.psu;` (subject `SensorPod`) | `PartUsage …::psu`, uyarı: "Bound features should have conforming types" |

- **Düzeltme, `pod.psu` için:** Önceki tahminim yanlıştı. `SensorPod.sysml`'deki dört gereksinimin (`totalMass`, `powerInput`, `environmentalSeal`, `sensing`) dördünün de subject'i `pod`. Zincirin ilk adı da subject'e çözülüyor; yani `pod.psu`, satisfy kullanımının kendi subject'inin `psu`'su.
  - Gerçek modelde bu görünmüyor, çünkü paketteki `pod` da `SensorPod` tipinde ve iki yol da `SensorPod::psu`'ya varıyor.
  - Pilotla ayırt eden test: subject `pod : SensorPod`, paketteki `part pod : OtherPod`. `by pod.psu` → `SensorPod::psu`, yani subject üzerinden. Subject adı `target` olduğunda → `OtherPod::psu`.
  - Pilot, PayandaCore'da bu üç satır (110–112) için "Bound features should have conforming types" uyarısı veriyor. Commit'teki 3 uyarı bunlar.
  - `PayandaCore_Ornek.sysml`'de de aynı durum var: `satisfy outputVoltage by psu` ve `satisfy mass by psu` (satır 82–83), subject `psu`. Pilotta ikisi de isimsiz `ReferenceUsage`'a bağlanıyor.
- **Öneri:** Payanda'nın planladığı gibi subject'e parçadan farklı bir ad verin (ör. `subject pod` yerine `subject target`). Alternatif olarak `satisfy totalMass by SensorPodModel::pod;` gibi nitelikli ad kullanın. Düz adla (`by pod`) gölgeleme pilotta hiç uyarı üretmiyor.
- **Uyarı (PR #23):** `parser/satisfy-subject-check.ts`.
  - `satisfy R by X` ifadesinde X ya da zincirin ilk adı, R'nin kendi ya da gereksinim tanımlarından miras aldığı subject'in adıysa Systemodel uyarısı veriyor. Editör, `get_diagnostics` ve `validate_content` bu uyarıyı gösteriyor.
  - Nitelikli adlar, iç bloklardaki subject'ler ve aynı adlı ama farklı subject'li gereksinimler atlanıyor.
  - Testler: 11 birim testi; diagram-service 747/747.
  - Depodaki 132 modelde 3 uyarı çıktı, üçü de gerçek: `Requirements_Advanced.sysml:46`, Türkçe kopyası ve pilotun `PodModel.sysml:40` test modeli. Üçü de düzeltildi: örnekler #24'te, `PodModel` #25'te (subject `target` oldu).
  - PayandaCore'da 6 uyarı: `SensorPod.sysml` 109–112 ve `PayandaCore_Ornek.sysml` 82–83.
  - **Production (`7c7070d`):** `get_diagnostics`'in kullandığı servis PayandaCore'un üç dosyasında salt okunur olarak çalıştırıldı.
    - `SensorPod.sysml`: 7 uyarı. 4'ü bu uyarı (`source: "Systemodel"`, 109:26, 110:27, 111:34, 112:24); 3'ü pilotun "Bound features should have conforming types" uyarısı.
    - `PayandaCore_Ornek.sysml`: 2 uyarı (82:34, 83:25).
    - `PayandaCore.sysml`: 0.
    - Hata yok; pilot `ok`. Deploy yalnızca diagram servisini yeniden yükledi.

## 6. Örnek dosyalar ve pilot dizini (PR #24, PR #25, PR #26)

- **Örnekler:** pilot 30 örnek dosyada (EN ve TR) 182 hata veriyordu; şimdi 0. Systemodel ayrıştırıcısı yeni SysML v2 yazımlarını da tanıyor; eski yazımlar da hâlâ ayrışıyor.
- **Pilot hatası:** üst düzey adı bir kütüphane paketiyle aynı olan bir dosya (Examples'taki "Standard Libraries" kopyaları, `package Connections`, `package UseCases`) ayrıştırılınca, istek sonrası temizlik kütüphanenin dizin kaydını da siliyordu. Sonraki her istek "Must directly or indirectly specialize Parts::Part" gibi hatalar alıyor, `/health` ise `ok` diyordu. Örneklerdeki allocation hataları da bundandı, pilotun kendi hatası değildi.
  - Düzeltme: böyle bir dosya dizine alınmıyor ve "yeniden adlandırın" hatasıyla reddediliyor. Sağlık kontrolü artık 15 kütüphane paketine bakıyor.
  - `smoke.mjs`: çakışan dosyanın reddedildiği, kütüphane kopyalarından sonra kütüphanenin sağlam kaldığı ve tüm örneklerin hatasız ayrıştığı kontrol ediliyor.
- **Production veritabanı (2026-12-06):** #24 ve #25'te değişen 31 örnek dosyanın içeriği yerinde güncellendi. Dosya kimlikleri değişmedi; diğer örneklere dokunulmadı.
  - Güncellemeden önce her dosyanın veritabanındaki içeriğinin depodaki eski haliyle birebir aynı olduğu doğrulandı (31/31, uyuşmazlık yok).
  - Örnek projelerinde SysML API commit'i yoktu, bu yüzden bayat commit kalmadı.
  - Sonra production pilotu veritabanındaki 16 örnek klasörünü ayrıştırdı: 0 hata, pilot sağlığı `ok`.
- **Standard Libraries kopyaları (PR #26):** Muhlis'in isteğiyle kaldırıldı. Pilot bu 39 kütüphane kopyasını reddediyordu, editörün ayrıştırıcısında ise kütüphane zaten yerleşik.
  - Depo: `examples/Standard Libraries/` silindi; `seed-examples.ts` artık bunları içe aktarmıyor ve önceki içe aktarmalardan kalan projeyi siliyor. `smoke.mjs` kütüphane kopyası kontrolünde pilotun kendi kütüphane dosyalarını kullanıyor.
  - Production (Muhlis'in onayıyla): üst düzey "Standard Libraries" projesi (3 alt proje, 39 dosya) ve Examples altındaki boş "Standard Libraries" alt projesi silindi. Kilit ve commit yoktu. Yedek: sunucuda `/var/backups/systemodel-standard-libraries-2026-12-06.json` (5 proje, 39 dosya).
  - Sonrası: üst düzey sistem projeleri yalnızca Examples ve Örnekler; ikisinde de 8 alt proje, 40 dosya.
  - Deploy (`59d9ecf`): CI ve deploy yeşil, tüm servisler `online`, sağlık kontrolleri `ok`. Deploy sonrası veritabanında "Standard Libraries" projesi yok; sunucudaki depoda klasör yok.

## Açık kalanlar
- **1. madde, kabul 2:** SensorPod modelinde `[W]` yok. Payanda modele güç değeri eklediğinde (ör. `attribute ratedPower : PowerValue = 60 [W];`), yeni commit'te aynı kabul yeniden çalıştırılabilir. Beklenen kimlik `90b27337-d309-5374-a129-1a12995e4335` (`SI::watt`).

## PR'lar
| PR | Konu | Birleştirme |
|---|---|---|
| #18 | Kütüphane elemanları (`GET …/elements/{id}`) | `f2026b9` |
| #19 | Sistem yazımları `updatedAt`'i korur ve 7 proje onarılır | `70b4b72` |
| #20 | Commit diagnostiklerinde tek `issues` listesi | `ccb40e0` |
| #21 | Kabul testimin değiştirdiği 2 projenin `updatedAt` onarımı | `0b678ef` |
| #22 | Pilot yığını 512 MB'tan 768 MB'a, `max_memory_restart` 800M'den 1200M'e | `02c10e0` |
| #23 | `satisfy` kendi subject'ine bağlanınca uyarı | `7c7070d` |
| #24 | Requirements_Advanced örneği (EN/TR) pilot için geçerli | `1300e91` |
| #25 | Tüm örnekler pilot için geçerli; kütüphane adlı dosyaların pilot dizinini bozması engellendi | `61567bb` |
| #26 | Standard Libraries kopyaları depodan kaldırıldı | `59d9ecf` |

Dokuz PR'ın da CI'ı (`test`, `build`, `pilot`, `secrets`) ve deploy'u yeşil.
