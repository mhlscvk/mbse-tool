# Faz 0 ölçüm sonuçları — SysML v2 Pilot (jupyter-sysml-kernel 0.63.1)

Tarih: 2026-12-04 · Ortam: claude.ai bulut çalışma alanı (Linux, 2 çekirdek, 8 GB RAM, OpenJDK 21.0.13) · Onay: Muhlis Çevik
Girdi: Systemodel PayandaCore projesindeki üç dosyanın güncel hali (`PayandaCore.sysml`, `PayandaCore_Ornek.sysml`, `SensorPod.sysml`).
Program: `Probe.java` — `SysMLInteractive.createInstance()` → `loadLibrary()` → dosya başına `process()` → `show(SensorPodModel, JSON)`.

## 1. Sözdizimi uyumu — geçti
| Dosya | Süre | Hata | Uyarı |
| --- | --- | --- | --- |
| PayandaCore.sysml | ~0,95 sn | 0 | 0 |
| PayandaCore_Ornek.sysml | ~1,2–1,4 sn | 0 | 0 |
| SensorPod.sysml | ~0,55 sn | 0 | 3 |

Raporda risk olarak işaretlenen yapıların (birimli `require constraint`, metadata kısa atamaları, `LifecycleState::released` enum referansı) hepsi hatasız ayrıştı.

**3 uyarı gerçek bir modelleme hatası:** `Bound features should have conforming types` — SensorPod.sysml satır 110–112:
```
satisfy powerInput by pod.psu;          // PowerInputReq'in subject'i SensorPod, karşılayan PowerSupplyUnit
satisfy environmentalSeal by pod.housing;
satisfy sensing by pod.sensorBoard;
```
Gereksinimlerin `subject`'i `SensorPod` tipinde tanımlı, ama alt parçalarla karşılanıyor. Systemodel editörü ve MCP diagnostikleri bunu yakalamıyor (0 uyarı); pilot yakalıyor. Bu, pilot'u MCP `get_diagnostics`'e ikinci kaynak olarak eklemenin değerini somut olarak gösteriyor.

## 2. Kaynak kullanımı
| Ayar | Kütüphane yükleme | Toplam süre | Tepe RSS | Son heap |
| --- | --- | --- | --- | --- |
| `-Xmx1g` (1. çalıştırma) | 8,4 sn | 17 sn | 705 MB | 137 MB |
| `-Xmx1g` (2. çalıştırma) | 5,0 sn | — | — | 136 MB |
| `-Xmx512m` | 6,3 sn | 10 sn | 393 MB | 137 MB |

- Kütüphane yüklendikten sonra canlı heap ~135 MB. **`-Xmx512m` yeterli**; PM2 `max_memory_restart` için 800 MB makul.
- Kütüphane yükleme 5–8 sn: servis sürekli açık kalmalı (raporun önerisiyle aynı).
- Bu ortam 2 çekirdek / 8 GB; production değerleri `free -m; nproc` ile ayrıca alınmalı.

## 3. Kimlik kararlılığı — beklenen sorun teyit edildi
- `SensorPodModel` için JSON: **946 kayıt**, her kayıt `{identity: {@id}, payload}`.
- UUID sürümleri: **932 tanesi v4 (rastgele)**, 14 tanesi v5 (kütüphane referansları).
- Aynı dosyalarla iki ayrı çalıştırmada ortak `@id` sayısı: **14 / 946**. Kullanıcı modelindeki her eleman her ayrıştırmada yeni kimlik alıyor.
- Örnek: `PartDefinition SensorPod` 1. çalıştırmada `6f626c88-…`, 2.'de farklı.
- Sonuç: Faz 0 kararındaki UUIDv5 kuralı zorunlu; kabul testi 6 bu kural olmadan geçemez.

## 4. Payanda'nın ihtiyaç duyduğu bilgiler JSON'da var
| İhtiyaç | Bulgu |
| --- | --- |
| `@PayandaItem` değerleri | 10 `MetadataUsage`; `LiteralString "PYD-SPD-0001"` bulundu |
| Çokluk (`connector[3]`) | `PartUsage.multiplicity` → `MultiplicityRange` → `LiteralInteger 3` |
| `satisfy` / `allocate` | 4 `SatisfyRequirementUsage`, 3 `AllocationUsage` |

Tip dağılımı (ilk sıralar): OwningMembership 166, FeatureMembership 88, FeatureTyping 79, ReferenceUsage 55, FeatureValue 51, Feature 48, AttributeUsage 38, Multiplicity 37.

## 5. Faz 1'e etkisi
1. Kimlik kuralı (UUIDv5 + doğal anahtarlar) onaylandığı gibi uygulanmalı.
2. Pilot servisi `-Xmx512m` ile başlatılabilir.
3. Pilot uyarıları commit'in `x-systemodel-parse.issues` alanına yazılmalı (uyarı varken durum `ok` kalır).
4. Bir sonraki iş olarak `get_diagnostics`'e `source: "SysML Pilot"` diagnostikleri eklenmeli; ilk somut kazanımı bu üç uyarı.
5. JSON hacmi: 3 küçük dosya için tek paket 7,5 MB (türetilmiş/örtük elemanlarla). Commit başına tam kopya Faz 1 için kabul edilebilir; büyüdükçe raporun §6'daki tekilleştirme planı devreye girer.
