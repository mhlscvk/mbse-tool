# Faz 0 Keşif Raporu — Systemodel standart SysML v2 API

Tarih: 2026-12-04 · Hazırlayan: Claude Code · Brief: `systemodel-sysmlv2-api-brief.md`

Durum işaretleri: **[doğrulandı]** = kaynak koddan ya da resmi yayından okundu. **[ölçülmedi]** = çalıştırma izni olmadığı için ölçülemedi (bkz. §7). **[tahmin]** = deneyime dayalı, ölçümle teyit edilmeli.

## 1. Pilot sürümü ve lisans
- Son sürüm: **2026-10** (yayın tarihi 2026-12-02) [doğrulandı, GitHub `Systems-Modeling/SysML-v2-Pilot-Implementation`]. Önceki sürümler: 2026-09.1, 2026-09.
- Başsız kullanım için hazır paket: conda-forge `jupyter-sysml-kernel` **0.63.1** (2026-10-28, 2026-09.1 ile eş). İçinde tek parça `jupyter-sysml-kernel-0.63.1-all.jar` (133 MB, tüm bağımlılıklar dahil) ve `sysml.library/` var [doğrulandı, indirildi]. 2026-10 karşılığı conda paketi henüz yok.
- Lisans: pilot deposu **EPL-2.0**, ikincil lisans GPL (`LICENSE`, `LICENSE-GPL`) [doğrulandı]. Eski Release deposu (2025-06) LGPL-3.0 diyordu; güncel kod EPL-2.0.
- Ticari değerlendirme (hukuki görüş değildir):
  - Pilot ayrı bir süreç olarak çalıştırılıp yalnızca sunucuda kullanılırsa (SaaS, dağıtım yok) EPL-2.0 ek bir yükümlülük getirmez.
  - Pilot'un kendi dosyaları değiştirilip dağıtılırsa yalnızca o dosyaların kaynağı açılmalıdır (dosya bazında copyleft).
  - Öneri: pilot jar'ını **değiştirmeden** kullanmak. Kendi sarmalayıcı sınıflarımızı ayrı dosyalarda tutmak. Systemodel kodu etkilenmez.

## 2. Başsız çalıştırma ve `%publish` serileştirmesi [doğrulandı, kaynak]
- Giriş noktası: `org.omg.sysml.interactive.SysMLInteractive`.
  - `getInstance()` / `createInstance()`
  - `loadLibrary(path)`
  - `process(text)` → `SysMLInteractiveResult`; sözdizimi ve doğrulama hataları `getIssues()` içinde döner.
  - `getRootElement()`
- `%publish` iki parçadan oluşur:
  1. `JsonElementProcessingFacade`: `Traversal` ile elemanları gezer ve standart API eleman JSON'unu `APIModel` içine üretir.
  2. `ApiElementProcessingFacade`: bu modeli uzak bir API sunucusuna commit olarak gönderir.
- Bizim için doğru parça **`JsonElementProcessingFacade` + `Traversal`** (`%export` ve `%show --style=JSON` de bunu kullanıyor). Sınıf yorumu: "equivalent to the ones that the API server returns when serialized". JSON'u elle üretmeye gerek yok.
- Önerilen sarmalayıcı: küçük bir Java HTTP servisi (JDK'nın yerleşik `com.sun.net.httpserver`'ı; ek bağımlılık yok).
  - `POST /parse {files:[{name,content}]}` alır; `{elements:[...], issues:[{file,line,column,severity,message}]}` döndürür.
  - Kütüphane bir kez yüklenir; her istekte yeni bir model kaynak kümesi açılır.
  - Yalnızca loopback'te dinler; `x-internal-token` ister (diagram-service'teki desenle aynı).

## 3. Eleman kimlikleri (`@id`) [doğrulandı, kaynak]
- `ElementAdapter.createElementId()`:
  - Kullanıcı modeli elemanları **`UUID.randomUUID()`** alır. Yani pilot olduğu gibi kullanılırsa **her ayrıştırmada tüm kimlikler değişir**. Kabul testi 6 bu haliyle kesin başarısız olur.
  - Standart kütüphane elemanları ise isim tabanlı UUIDv5 alır: `ElementUtil.constructNameUUID(kütüphaneNamespaceUUID, element.path())`. Bu kimlikler her ortamda aynıdır; Payanda tarafındaki kütüphane referansları kararlı kalır.
- **Öneri (brief'teki kuraldan daha iyi):** pilot'un kütüphane için kullandığı mekanizmayı kullanıcı elemanlarına da uygulamak.
  - Ayrıştırmadan sonra, export'tan önce her kullanıcı elemanına `ElementUtil.setElementIdOf(el, UUIDv5(projeUUID, el.path()))` atanır.
  - `path()` KerML'in standart `Element::path` işlemidir: adlı elemanlar için nitelikli ad, isimsiz elemanlar (ilişkiler, metadata kullanımları, membership'ler) için sahibinin yolu ve sahiplik içindeki sıra.
  - Brief'in önerdiği "nitelikli ad + metasınıf, isimsizlerde sahip + sıra" kuralının standarda dayanan karşılığıdır; ayrı bir isimlendirme kodu yazılmaz.
  - Metasınıf da hash girdisine eklenebilir. Böylece `part def X` → `item def X` değişikliği yeni kimlik üretir.
- Belgelenecek davranışlar:
  - Yeniden adlandırma ve paket taşıma yeni kimlik üretir.
  - İsimsiz elemanların kimliği, aynı sahip altında **önüne** yeni bir isimsiz kardeş eklenirse kayar (sıra numarası değişir).
  - Başka dosyadaki değişiklikler ve yorum değişiklikleri kimlikleri etkilemez. Kabul testi 6 bu kuralla geçmelidir.
- Not: yukarıdaki tespit kaynak koda dayanıyor; iki ayrıştırma arası değişim **ölçülmedi** (§7).

## 4. Sözdizimi uyumu (PayandaCore)
- **[ölçülmedi]** Bunun iki sebebi var:
  - PayandaCore'un üç dosyası yalnızca production veritabanında duruyor; yerelde kopyası yok.
  - Pilot jar'ını yerelde çalıştırma izni alınamadı.
- Hazırlık tamam: deneme programı (`Probe.java`) ve PayandaCore'a benzeyen örnek modeller yazıldı. İçerik: `SensorPod`, `connector[3]`, `@PayandaItem { partNumber = ... }`, `satisfy`, `allocate`, kısa adlı gereksinim.
- Beklenen risk: editörün regex parser'ı pilot'tan daha hoşgörülü. Editörde temiz görünen dosyalar pilot'ta hata verebilir. Tipik örnekler:
  - eksik import;
  - kütüphanede olmayan isimler;
  - `cannot be cast to <Feature>` türü semantik hatalar.
- Bu yüzden brief'teki `partial`/`failed` durumu ve hata listesi gerçekten gerekli.

## 5. Production kaynakları
- **[ölçülmedi]** Sunucunun RAM, CPU ve Java durumu kontrol edilmedi.
- Mevcut PM2 süreçleri: `api`, `diagram`, `lsp`. lsp-server ölü kod; kaldırılırsa bellek açılır.
- **[tahmin]** Kaynak beklentisi:
  - Pilot JVM'i, standart kütüphane yüklüyken genellikle 0,5–1 GB heap ister.
  - İlk kütüphane yüklemesi on saniyeler mertebesinde sürer.
  - Bu yüzden servis sürekli açık durmalı; dosya başına yeni JVM başlatılmamalı.
  - Küçük bir projenin (3 dosya) sonraki ayrıştırmaları muhtemelen saniyenin altında ya da birkaç saniye sürer.
- Gereken: Java 21 (Temurin JRE; yerelde 21.0.7 kurulu) ve PM2 süreci:
  ```js
  { name: 'sysml-pilot', script: 'java', interpreter: 'none',
    args: '-Xms256m -Xmx1g -jar /opt/systemodel/packages/sysml-pilot/sysml-pilot.jar',
    env: { PILOT_PORT: 3004, INTERNAL_API_TOKEN: '…' }, max_memory_restart: '1400M' }
  ```

## 6. Önerilen mimari
```
web / MCP / AI kaydetme ──► file-ops.ts (değişmez akış) ──► commit kuyruğu (async, kaydetmeyi bloklamaz)
                                                              │
                                     api-server worker ──► sysml-pilot :3004 /parse (loopback + token)
                                                              │
                     Postgres: SysmlCommit (proje anlık görüntüsü + x-systemodel-parse)
                               SysmlCommitElement (commitId, elementId, @type, JSONB)
                                                              │
   GET /api/sysml/v2/...  ◄── api-server router (JWT / mcp_ token, read_file ile aynı rol kuralı)
```
- **Commit tetikleme:** `file-ops.ts` içindeki create/update/applyEdit/rename noktaları tek bir `enqueueCommit(projectId)` çağırır. Kısa aralıklı kayıtlar birleştirilir (debounce, ör. 2 sn), böylece her tuş kaydı ayrı commit olmaz.
  - Brief'teki "her kayıt bir commit" kuralını birebir istiyorsanız debounce kapatılabilir. Karar sizin.
- **Değişmezlik:** commit satırları yalnızca eklenir; güncelleme yalnızca kendi `x-systemodel-parse` durumunu `pending` → `ok`/`partial`/`failed` yapar. Silme yoktur.
- **Depolama:** kararlı kimlik sayesinde aynı içerik farklı commit'lerde tekrar eder. İlk sürümde commit başına tam kopya basit ve yeterli. Hacim artarsa içerik hash'iyle tekilleştirilir (Faz 2).
- **Sayfalama:** standarttaki `page[size]`, `page[after]`, `page[before]` ve `Link` başlığı.
- **Kökler:** `owner` alanı boş olan elemanlar (her dosyanın kök paketi).
- **Uyum riski:** OMG Python istemcisi eski bir OpenAPI tanımından üretilmiş olabilir. Kabul testi 7 için istemci sürümü ile 1.0 resmi şemanın farkları Faz 1'in başında kontrol edilmeli.

## 7. Engel: ölçüm için gereken izinler
İzin sistemi iki işlemi reddetti; atlatmaya çalışmadım:
1. **İndirilen pilot jar'ını yerelde çalıştırmak.** conda-forge'dan indirilen resmi `jupyter-sysml-kernel-0.63.1-all.jar` dosyası scratchpad'de duruyor.
2. **Production veritabanından PayandaCore dosyalarını okumak.**

Ölçümleri (madde 3, 4, 5) tamamlamak için iki yol var:
- **Yol A:**
  - Siz `! java -Xmx1g -cp "<jar>;." Probe <lib> <dosyalar>` komutunu kendiniz çalıştırırsınız ya da bu tür çalıştırmaya izin verirsiniz.
  - PayandaCore'un üç dosyasını yerele kopyalarsınız (web arayüzünden indirme ya da MCP `read_file`).
- **Yol B:** Ölçümü Faz 1'in ilk adımı yaparız. Mimari kararlar ölçüme bağlı değil; yalnızca bellek ayarı (`-Xmx`) ve sunucu kapasitesi ona bağlı.

Ayrıca sunucu için `free -m; nproc; java -version` bilgisi gerekiyor (SSH ile salt okuma).

## 7a. Ek: `payanda-mvp-v0.2.zip` incelemesi
Zip'te `SensorPod_v1/v2/v3.sysml` (v1 = Systemodel'deki `PayandaCore/SensorPod.sysml`), Payanda'nın alt küme ayrıştırıcısı ve senkronu, `thread-db` şeması var. `PayandaCore.sysml` (PayandaItem, LifecycleState tanımları) ve `PayandaCore_Ornek.sysml` **yok**; pilot ölçümü için yine gerekli. Payanda'nın API'den okuyacakları ve tasarıma etkileri:

| Payanda ihtiyacı | API'de nasıl okunur | Etki |
| --- | --- | --- |
| Gereksinim anahtarı = kısa ad (`SPD-001`) ya da ad | `RequirementUsage` → tanımı → `declaredShortName`; `doc` → `Documentation.body` | Payanda iş anahtarlarını (kısa ad, parça no) birincil tutup `@id`'yi SysML referansı olarak saklamalı |
| `@PayandaItem { partNumber; revision; lifecycle }` | `MetadataUsage` → sahip olunan `AttributeUsage` (redefine) → `FeatureValue` → `LiteralString` / enum `FeatureReferenceExpression` | Kabul testi 3'teki okuma 3–4 adımlık gezinti |
| `massBudget = 1.35 [kg]` | `FeatureValue` → `OperatorExpression '['` (`LiteralRational` + `SI::kg` referansı) | Sayı ve birimi ifade ağacından çıkarmak Payanda'nın işi. İstenirse Faz 2'de hesaplanmış değer için bir `x-systemodel-value` uzantısı eklenebilir |
| `part connector : MilConnector[3]` | `PartUsage.multiplicity` → `MultiplicityRange` → `LiteralInteger` | Doğrudan |
| `satisfy r by pod.psu`, `allocate f to pod.psu` | `SatisfyRequirementUsage.satisfyingFeature` / `AllocationUsage` uçları → feature chain → son `chainingFeature` (`psu`) → `partDefinition` | Doğrudan |

**Kimlik kuralına düzeltme (§3).** Geri yazım (plm → model) her serbest bırakmada `@PayandaItem` değerlerini değiştiriyor; yani en sık değişen elemanlar isimsiz metadata kullanımları. Saf `path()` isimsiz elemanları sahibindeki **sıra numarasıyla** adlandırır. `@PayandaItem`'dan önce bir üye eklenirse, örneğin üstüne bir `doc` ya da `attribute`, kimliği kayar. Bu yüzden isimsiz elemanlar için kimlik, mümkün olduğunda doğal bir anahtardan üretilmeli; sıra numarasına yalnızca son çare olarak düşülmeli:
- `MetadataUsage`: sahip + metadata tanımının nitelikli adı;
- `Satisfy` / `Allocation` / `Dependency` gibi ilişkiler: kaynak ve hedef yolları;
- `Membership`: sahip olunan elemanın kimliği;
- `FeatureValue` / ifade: sahip + rol.

Ayrıca satır bazlı geri yazım (writeback.py regex'i) model metnini değiştirdiği için her geri yazım yeni bir commit üretir. Bu beklenen bir durum; kimlik kuralı bunu taşıyabilmeli.

**Sözdizimi riski (ölçülmedi):** v3 modelinde pilot'un katı davranabileceği yerler:
- `require constraint { pod.massBudget <= 4.5 [kg] }` (birim karşılaştırması);
- metadata gövdesinde kısa atama (`partNumber = "…";`);
- `LifecycleState::released` enum referansı.

Üçü de SysML v2 dilbilgisine uygun görünüyor; doğrulama pilot çalıştırılınca yapılacak.

## 8. Karar bekleyen sorular
1. Kimlik kuralı: adlı elemanlar için `UUIDv5(projeUUID, metasınıf + path())`, isimsiz elemanlar için §7a'daki doğal anahtar (sıra numarası son çare) kuralı onaylanıyor mu?
2. Commit üretimi: debounce (önerilen) mi, her kayıt ayrı commit mi?
3. Pilot sürümü: hazır conda jar'ı (0.63.1) mi, yoksa 2026-10'u Maven ile kendimiz mi derleyelim? Öneri: 0.63.1 ile başlamak.
4. Ölçüm yolu: A mı, B mi (§7)?
