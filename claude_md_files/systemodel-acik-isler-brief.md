# Systemodel: açık işler brief'i (SysML v2 API ve MCP)

Tarih: 2026-12-06 · Hazırlayan: claude.ai · Uygulayan: Antigravity Claude · Depo: `mhlscvk/mbse-tool`

## Bağlam
Payanda senkronu artık modeli SysML v2 API'den okuyor (`payanda-platform` PR #3). SensorPod v3 commit'inden (`4fc684a2-…`) çıkarılan model, metin ayrıştırıcının sonucuyla birim adları dışında birebir aynı. Aşağıdaki işler o çalışmada ve kabul testlerinde ortaya çıktı. Öncelik sırasıyla yazıldı.

Genel kurallar her iş için geçerli: PR ile çalış, migration'lar eklemeli olsun, her düzeltme birim testiyle gelsin, commit'e yalnızca ilgili dosyaları adıyla ekle, hiçbir token'ı sohbete, log'a ya da depoya yazma.

## 1. Kütüphane elemanları API'den okunamıyor (yüksek)
**Belirti:** Model elemanları standart kütüphane elemanlarına `@id` ile referans veriyor (ör. `massBudget = 0.9 [kg]` içindeki `kg`). Bu kimlikler hiçbir commit'te yok; `GET /projects/{p}/commits/{c}/elements/{id}` 404 dönüyor. Payanda birim adını çözemiyor; değer alınıyor, birim boş kalıyor.

**İstenen (birini seç, keşifte daha iyisi çıkarsa öner):**
- (a) Standart kütüphaneyi, aynı v5 kimlikleriyle salt okunur bir API projesi olarak yayınla (ör. `SysML Standard Library`, her kullanıcıya görünür). İstemci bilinmeyen kimliği bu projede arar.
- (b) Proje commit'i altındaki `elements/{id}` uç noktası, kütüphane kimlikleri için en azından `@id`, `@type`, `declaredName`, `declaredShortName`, `qualifiedName` alanlarını dönsün.

**Kabul:**
1. SensorPod commit'inde `SensorPod.massBudget` niteliğinin birim referansı (`OperatorExpression "["` içindeki `FeatureReferenceExpression.referent`) API üzerinden `kg` adına çözülür.
2. Aynı şey `PowerSupplyUnit` içindeki `W` için de geçerlidir.
3. Seçilen yol API belgesinde (ve `CLAUDE.md`'de) anlatılır. Kimliklerin kütüphane sürümleri arasında nasıl davrandığı yazılır.

## 2. Kabul testi 7: OMG Python istemcisi (orta)
SysML v2 API brief'indeki test 7 hâlâ açık: OMG'nin resmi Python istemcisi (`sysml-v2-api-python-client`) API'ye bağlanıp projeleri, commit'leri ve elemanları listeleyebilmeli.

**Kabul:** İstemciyle PayandaCore için `projects`, `commits`, bir commit'in ilk eleman sayfası ve `SensorPod` (`e10d484b-c12a-520c-8708-f9e352ba2b80`) okunur. Çıktının kısaltılmış hali ve uyumsuzluk varsa listesi (hangi alan, hangi şema farkı) rapora eklenir. Kimlik doğrulama token'ı yalnızca ortam değişkeninden okunur, rapora yazılmaz.

## 3. Migration projelerin `updatedAt` alanını güncelledi (orta)
**Belirti:** 2026-12-05 08:14 civarında, içeriği değişmeyen projelerin hepsinin `updatedAt` değeri aynı ana çekildi. Muhtemel neden: SysML v2 API migration'ı ya da Prisma `@updatedAt`'in toplu bir `update` ile tetiklenmesi.

**İstenen:** Nedeni bul. `updatedAt` yalnızca kullanıcı içeriği (dosya, proje adı vb.) değişince güncellensin. Sistem alanlarını dolduran migration'lar ve arka plan işleri bu alana dokunmasın. Bozulan değerler, mümkünse en son dosya değişikliği zamanından geri kurulsun.

**Kabul:** Hiçbir dosyası değişmeyen bir projede commit ya da indeks yeniden kurma işi çalışınca `updatedAt` değişmez (birim testi).

## 4. `get_diagnostics` yanıtında `errors` ve `issues` tekrarı (düşük)
**Belirti:** Aynı diagnostik hem `errors` hem `issues` listesinde geliyor. Yanıt büyüyor ve sayımlar yanlış okunabiliyor.

**İstenen:** Tek bir kaynak listesi olsun (ör. `issues`, her kayıtta `severity` ve `source`). Geriye uyumluluk gerekiyorsa `errors` özet sayıya dönüşsün ya da araç açıklamasında kullanımdan kalkacağı yazılsın.

**Kabul:** PayandaCore dosyalarında her diagnostik yanıtta bir kez görünür. Editör ve pilot kaynakları `source` alanıyla ayrılır.

## 5. İnceleme: `satisfy … by pod` adının çözümü (düşük, önce görüş)
**Gözlem:** `SensorPod_v3.sysml`'de paket düzeyinde `part pod : SensorPod;` ve `satisfy totalMass by pod;` var. `totalMass` gereksiniminin subject'i de `pod` adında. Pilot, `satisfyingFeature`'ı paketteki `pod` parçası yerine isimsiz bir `ReferenceUsage`'a (gereksinimin subject parametresi) çözüyor. `satisfy powerInput by pod.psu` ise doğrudan `PartUsage psu`'ya çözülüyor.

**İstenen:** Bunun SysML v2 ad çözümleme kurallarına göre doğru davranış mı (miras alınan subject'in paket üyesini gölgelemesi), yoksa pilot ya da serileştirici hatası mı olduğunu değerlendir. Kod değişikliği yapma; kısa bir görüş yaz. Doğruysa Payanda modelde subject'e farklı ad verecek.

## Teslim
Her iş için PR numarası, değişiklik özeti, test sonucu ve production'da kanıt. 5. madde için yalnızca görüş.
