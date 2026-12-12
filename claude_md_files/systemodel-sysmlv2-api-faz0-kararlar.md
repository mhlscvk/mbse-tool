# Kararlar: SysML v2 API — Faz 0 keşif raporuna yanıt

Tarih: 2026-12-04. Rapor çok iyi; özellikle kimlik üretimi (`UUID.randomUUID()`) ve geri yazımın isimsiz metadata kimliklerini kaydıracağı tespiti kritik.

## 1. Kimlik kuralı — onaylandı, üç ekle
- Adlı elemanlar: `UUIDv5(projeUUID, metasınıf + path())`.
- İsimsiz elemanlar, raporun §7a'daki doğal anahtarlarıyla:
  - `MetadataUsage`: sahip + metadata tanımının nitelikli adı;
  - `Satisfy` / `Allocation` / `Dependency` vb.: kaynak ve hedef yolları;
  - `Membership`: sahip olunan elemanın kimliği;
  - `FeatureValue` / ifade: sahip + rol.
  - Sıra numarası yalnızca son çare.
- **Ek 1 — çakışma:** Aynı commit'te iki eleman aynı kimliği üretirse (ör. aynı sahipte aynı metadata iki kez), ikincisine sıra numarası eklenir ve commit'in `x-systemodel-parse` alanına uyarı yazılır. Commit asla iki aynı `@id` içermez.
- **Ek 2 — kural sürümü:** Kimlik kuralının bir sürüm numarası olsun (`idScheme: 1`) ve proje kaydında saklansın. Kural ileride değişirse eski commit'lerin kimlikleri yeniden hesaplanmaz.
- **Ek 3 — belge:** Yeniden adlandırma, paket taşıma ve metasınıf değişikliğinin yeni kimlik ürettiği API belgesine yazılsın. Payanda tarafında iş anahtarları (gereksinim kısa adı, parça numarası) birincil kalacak; `@id` thread'de SysML referansı olarak tutulacak (`object_version.sysml_element`). Bu raporun önerisiyle aynı.

## 2. Commit üretimi — debounce, ama otomasyon için anında
- Web editöründen gelen kayıtlar: 2 sn debounce (önerildiği gibi).
- MCP ve API üzerinden gelen yazımlar (`update_file`, `apply_edit`, `create_file`): **debounce yok**, her çağrı kendi commit'ini üretir.
  - Gerekçe: Payanda geri yazımı yapıp hemen o commit'i okuyacak; hangi commit'in kendi yazımına ait olduğunu kesin bilmesi gerekiyor.
- MCP yazma araçlarının yanıtına `commitId` (durum `pending` olabilir) eklensin.

## 3. Pilot sürümü — 0.63.1 ile başla, sabitle
- conda-forge `jupyter-sysml-kernel` 0.63.1 jar'ı, **değiştirilmeden** kullanılır.
- Sürüm, kendi sarmalayıcı servisimizde açıkça sabitlenir ve `GET /api/sysml/v2/...` yanıtlarında değil, servis sağlık uç noktasında raporlanır.
- 2026-10 sürümüne geçiş ayrı bir iş; geçişte kimlik kuralı ve kabul testi 6 yeniden koşulur.

## 4. Ölçüm — Yol A, kullanıcı çalıştıracak
- İndirilen jar'ın çalıştırılması hem Antigravity'de hem claude.ai tarafında izin sisteminde reddedildi. Bunu atlatmaya çalışmayın.
- Muhlis ölçümü kendi makinesinde koşacak. Bunun için claude.ai bir paket hazırladı (`pilot-olcum-paketi.zip`): `Probe.java` + PayandaCore'un üç dosyasının güncel hali + komutlar. Senin `Probe.java`'n varsa onu da kullanabilir; yeter ki çıktılar aynı bilgileri versin.
- Sunucu bilgisi (`free -m; nproc; java -version`) Muhlis tarafından SSH ile alınacak.
- **Faz 1'e başlamak için ölçüm sonuçlarını bekle.** Mimari karar ölçüme bağlı değil, ama iki risk ölçümle kapanmalı:
  - PayandaCore dosyalarının pilot'ta hatasız ayrışması (özellikle `require constraint` içindeki birim karşılaştırması, metadata kısa atamaları, enum referansları).
  - Sunucunun 1 GB'lık ek JVM'i kaldırması. Kaldırmıyorsa önce ölü `lsp` süreci kaldırılsın.

## Diğer notlar
- §6 mimarisi onaylandı (loopback + token'lı `sysml-pilot` servisi, async commit kuyruğu, ekleme-only commit tabloları).
- Uyum riski (OMG Python istemcisinin eski OpenAPI'ye göre üretilmiş olması): Faz 1'in başında kontrol edilsin. İstemci resmi 1.0 şemadan sapıyorsa kabul testi 7, istemcinin uyumlu kısımlarıyla sınırlandırılır ve sapmalar raporlanır.
- `massBudget` gibi değerler için `x-systemodel-value` uzantısı: şimdilik gerek yok. Payanda ifade ağacını kendisi çözecek; ihtiyaç doğarsa Faz 2'de konuşulur.
