# Brief: Systemodel'e standart SysML v2 API (Systems Modeling API and Services 1.0)

Tarih: 2026-12-04 · Yazan: claude.ai (mimari) · Uygulayan: Antigravity

## Amaç
Payanda platformu Systemodel'i "sistem" uygulaması olarak kullanacak. Şu an Payanda senkron servisi `.sysml` metnini kendi sınırlı ayrıştırıcısıyla okuyor. Hedef: Systemodel'in modeli OMG standardı **Systems Modeling API and Services 1.0** REST arayüzünden (formal/2025-09-04) sunması ve Payanda'nın modeli oradan okuması.

Bu iş için Systemodel'in ana akışı değişmez: model metin olarak yazılmaya devam eder, editör ve mevcut regex parser aynı kalır. API **salt okunur** bir yayın katmanıdır.

## Temel sorun
Mevcut diagram-service parser'ı regex tabanlı ve semantik model (metasınıflar, sahiplik ağacı, ilişkiler) üretmiyor. Standart API ise her elemanı SysML/KerML metasınıfıyla (`@type: PartDefinition`, `FeatureMembership`, `MetadataUsage` …) döndürmek zorunda. Bu yüzden API'nin arkasında gerçek bir SysML v2 semantik ayrıştırıcısı gerekiyor.

**Önerilen motor:** OMG SysML v2 Pilot Implementation (Java, aktif bakımda). Pilot, metin gösterimini tam semantik modele çevirir ve Jupyter'deki `%publish` komutuyla bu modeli zaten standart API JSON'una dönüştürüp yayımlar. Bu dönüşüm kodu yeniden kullanılmalı; JSON'u elle üretmeye çalışma.

## Faz 0 — Keşif (kod yazmadan, önce bunu raporla)
1. Pilot implementation'ın güncel sürümünü ve lisansını belirle. Ticari bir platformda ayrı süreç olarak çalıştırmanın lisans açısından uygun olup olmadığını not et.
2. Pilot'u başsız (headless) çalıştırmanın en basit yolunu bul: metin dosyalarını alıp eleman JSON listesi üreten küçük bir Java servisi ya da CLI. `%publish`'in kullandığı serileştirme sınıflarını tespit et.
3. Production sunucusunda (Hetzner, PM2) Java çalıştırma koşullarını ve bellek/CPU payını değerlendir. Ölçüm: PayandaCore projesindeki 3 dosyanın dönüşüm süresi ve bellek kullanımı.
4. Pilot'un sözdizimi sürümü ile editörün desteklediği sözdiziminin uyumunu kontrol et. PayandaCore projesindeki üç dosya (`PayandaCore.sysml`, `PayandaCore_Ornek.sysml`, `SensorPod.sysml`) pilot'ta hatasız ayrıştırılmalı; hata varsa listele.
5. Eleman kimliklerinin (`@id`) pilot'ta nasıl üretildiğini ve iki ayrıştırma arasında değişip değişmediğini ölç.
6. Bulguları ve önerilen mimariyi kısa bir raporla gönder; onaydan sonra Faz 1'e geç.

## Faz 1 — Salt okunur API (kapsam)

### Uç noktalar
Taban adres: `https://systemodel.com/api/sysml/v2`. Yanıt şekilleri OMG OpenAPI tanımıyla aynı olmalı.

| Uç nokta | Not |
| --- | --- |
| `GET /projects` | Kullanıcının erişebildiği projeler |
| `GET /projects/{projectId}` | `defaultBranch` dahil |
| `GET /projects/{projectId}/branches` | Tek dal: `main` |
| `GET /projects/{projectId}/commits` | Kaydetme anlık görüntüleri, yeniden eskiye |
| `GET /projects/{projectId}/commits/{commitId}` | Ayrıştırma durumu dahil (aşağıda) |
| `GET /projects/{projectId}/commits/{commitId}/elements` | Sayfalama standarttaki gibi |
| `GET /projects/{projectId}/commits/{commitId}/elements/{elementId}` | |
| `GET /projects/{projectId}/commits/{commitId}/roots` | Kök paketler |
| `GET /projects/{projectId}/commits/{commitId}/elements/{relatedElementId}/relationships` | `direction` parametresiyle |

Kapsam dışı (Faz 2): `POST /projects/{id}/commits` (API'den yazma), query, tag, diff/merge.

### Commit modeli
- Bir projedeki herhangi bir dosya kaydedildiğinde (web arayüzü, MCP `update_file` / `apply_edit` / `create_file`), projenin **tüm dosyalarının** o anki hali bir commit olarak dondurulur.
- Commit'in eleman listesi pilot ile arka planda üretilir. Kaydetme akışını bloklamaz.
- Ayrıştırma başarısızsa commit yine kaydedilir; hata listesi commit kaydında bir uzantı alanında döner (`x-systemodel-parse` → `{status: ok|partial|failed, errors: [...]}`). Elemanları üretilemeyen dosyalar commit'te yer almaz.
- Commit'ler değiştirilmez ve silinmez.

### Kimlik kararlılığı (kritik)
Payanda thread'i SysML eleman kimliğini global kimlik olarak kullanıyor. Bu yüzden:
- **Aynı eleman ardışık commit'lerde aynı `@id`'yi taşımalı.** Örneğin `SensorPod` part def'i, başka bir dosyadaki ilgisiz değişiklikten sonra da aynı kimlikte kalmalı.
- Önerilen kural: kimlik = UUIDv5(proje kimliği + nitelikli ad + metasınıf). İsimsiz elemanlar (ilişkiler, metadata kullanımları) için sahibinin kimliği + sahiplik içindeki sırası. Keşifte daha iyi bir yol çıkarsa öner.
- Yeniden adlandırma yeni kimlik üretebilir; bu kabul edilebilir ama belgelensin.

### Yetki
- Mevcut kimlik doğrulama (JWT ve `mcp_…` token) kullanılır. MCP'deki rol bazlı okuma kuralı aynen geçerlidir.
- API salt okunur olduğu için yazma yetkisi yok.

## Kabul testleri (PayandaCore projesi, production)
1. `GET /projects` PayandaCore'u döndürür; yanıt OMG OpenAPI şemasına uyar.
2. Bir dosya MCP ile değiştirildiğinde 1 yeni commit oluşur ve `x-systemodel-parse.status = ok` olur.
3. Son commit'in elemanları arasında:
   - `@type: PartDefinition`, `declaredName: SensorPod` var;
   - SensorPod'un sahip olduğu `PartUsage` `connector`'ın çokluğu (3) okunabilir;
   - `MetadataUsage` `PayandaItem`'ın `partNumber = "PYD-SPD-0001"` değeri okunabilir;
   - `SatisfyRequirementUsage` ve `AllocationUsage` elemanları var; ilgili gereksinim ve parça kullanımına çözülebilir.
4. `roots` üç kök paketi döndürür: `PayandaCore`, `PowerSubsystemExample`, `SensorPodModel`.
5. SensorPod için `relationships` uç noktası alt parçalarına giden sahiplik ilişkilerini döndürür.
6. **Kimlik kararlılığı:** `PayandaCore_Ornek.sysml`'de yalnızca bir yorum değiştirilip yeni commit alınır; `SensorPodModel` içindeki tüm elemanların `@id`'leri önceki commit'tekilerle aynıdır.
7. **Birlikte çalışabilirlik:** OMG'nin resmi Python istemcisi (`sysml-v2-api-python-client`) bu API'ye bağlanıp projeleri, commit'leri ve elemanları listeleyebilir.
8. Bozuk bir dosya içeren commit `failed` ya da `partial` durumuyla kaydedilir ve hatalar okunabilir; servis çökmez.
9. Diğer kullanıcıların projeleri listelenmez.

## Teslim
- Keşif raporu (Faz 0), ardından değişiklik özeti, örnek yanıtlar (SensorPod elemanı, bir commit kaydı), kabul testi sonuçları.
- Pilot servisinin deploy ve kaynak gereksinimleri; PM2 süreç tanımı.

## Sonraki adımlar (bu işin kapsamında değil, bilgi için)
- **Derin doğrulama:** Pilot zaten çalışıyor olacağı için ayrıştırma hataları MCP `get_diagnostics` sonucuna ayrı bir `source: "SysML Pilot"` ile eklenebilir. Böylece editörün regex kontrollerinin yakalamadığı semantik hatalar da görünür olur (ör. "cannot be cast to <Feature>").
- **Tag'ler:** Payanda'da dondurulan baseline'lar API'de tag olarak işaretlenebilir.
- **Payanda tarafı:** Senkron servisi kendi ayrıştırıcısı yerine bu API'yi okuyacak şekilde değiştirilecek (claude.ai tarafında yapılacak).
