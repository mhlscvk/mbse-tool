# SysML v2 API (Faz 1) — production kabul testi sonuçları

Tarih: 2026-12-05 · Ortam: production, MCP `sysml_api_get` · Koşan: claude.ai
Proje: PayandaCore (`23e9761d-03ff-53b5-a604-cea0e738764a`)

| # | Test | Sonuç | Kanıt |
| --- | --- | --- | --- |
| 1 | `GET /projects` | **Geçti** | 9 proje, PayandaCore dahil; her kayıt `@type: Project`, `defaultBranch` var. `branches` → tek dal `main`, head = son commit |
| 2 | MCP yazımı → commit, `ok` | **Geçti** | Yorum eklemesi → commit `4fc684a2-…`, ~18 sn'de `ok`, 3/3 dosya `ok`, `previousCommit` = `65675476-…`. MCP yanıtı artık gerçek durumu ve kontrol yolunu veriyor |
| 3 | SensorPod, çokluk, `partNumber`, satisfy/allocate | **Kısmen doğrulandı** | `SensorPod` (`e10d484b-…`) ve `connector`, `housing`, `psu`, `sensorBoard`, `screw`, `massBudget` üyeleri var; `@PayandaItem` MetadataUsage'ı `partNumber`, `revision`, `lifecycle` özelliklerini taşıyor. Paket altında 11 isimsiz üyelik var (4 satisfy + 3 allocate + 4 yorum ile tutarlı). Literal değerler (`"PYD-SPD-0001"`, `3`) 2 adım daha derinde; Faz 0 yerel ölçümünde aynı serileştiriciyle görülmüştü, Payanda senkronu yazılırken uçtan uca okunacak |
| 4 | `roots` | **Geçti** | Tam olarak 3 kök: `PayandaCore` (LibraryPackage), `PowerSubsystemExample`, `SensorPodModel`; dosya başı yorumları kök olarak çıkmıyor |
| 5 | `relationships` | **Geçti** | SensorPod `direction=out`: 6 FeatureMembership (`housing`, `psu`, `sensorBoard`, `connector`, `screw`, `massBudget`), 1 OwningMembership (metadata), 1 örtük Subclassification |
| 6 | Kimlik kararlılığı | **Geçti** | `PayandaCore_Ornek.sysml`'e yorum eklendi. İki commit'in kök elemanlarında referans verilen **11.892 kimliğin tamamı aynı**; kök eleman JSON'ları birebir eşit; değişen dosyanın paketi (`PowerSubsystemExample`) dahil. SensorPodModel'in 39 ilişkisi aynı |
| 7 | OMG Python istemcisi | Bekliyor | Antigravity koşuyor |
| 8 | Bozuk dosya | **Geçti** | Test projesine sözdizimi hatalı `Broken.sysml` eklendi → commit `partial`; `Broken.sysml` `failed` (2 sözdizimi hatası, satır/sütunla), diğer dosyalar `ok`; servis ayakta, PayandaCore commit'leri çalışmaya devam etti |
| 9 | Başka kullanıcının projeleri | Antigravity'nin kanıtıyla kabul | Tek hesapla dışarıdan test edilemiyor; birim testi + sunucuda başka kullanıcı için `404` doğrulaması rapor edildi |

## Bulgular

1. **Systemodel editörü bozuk dosyada 0 hata gösteriyor.** `Broken.sysml` (`part b : ;` ve kapanmayan `}`) için MCP `create_file` yanıtında diagnostik özeti `0/0/0`; pilot aynı dosyada 2 sözdizimi hatası buldu. Ayrıca `User.sysml`'de pilot 2 hata buldu (`Missing` çözülemiyor), editör yalnızca uyarı veriyordu. Pilot hatalarının `get_diagnostics`'e `source: "SysML Pilot"` ile eklenmesi artık öncelikli.
2. **Eleman yanıtları çok büyük.** Tek bir `ActionUsage` ~40 KB; kök paketler 440 KB. Nedeni türetilmiş alanlar (`member`, `inheritedMembership`, `inheritedFeature`…): kütüphaneden gelen yüzlerce referans. Standart açısından doğru. Payanda senkronu sunucu tarafında REST'i doğrudan okuyacağı için engel değil; MCP ile keşif yaparken `relationships` uç noktası çok daha hafif. İleride isteğe bağlı bir alan seçimi uzantısı (`x-fields`) düşünülebilir — düşük öncelik.
3. **`errors` ve `issues` aynı hataları tekrarlıyor.** `issues` tüm bulguları, `errors` yalnızca hataları içeriyor gibi; belgede açıkça yazılsın (küçük).
4. **Modeldeki 3 uyarı** (SensorPod.sysml 110–112, `Bound features should have conforming types`) her commit'te `issues`'ta görünüyor; model düzeltmesi bekliyor.

## Geride kalan test verisi
"MCP Kabul Testi" projesine `Broken.sysml` eklendi (proje zaten silinecek). `PayandaCore_Ornek.sysml`'in dosya başı yorumuna bir satır eklendi (`API kimlik kararlılığı testi`); zararsız, istenirse silinebilir.
