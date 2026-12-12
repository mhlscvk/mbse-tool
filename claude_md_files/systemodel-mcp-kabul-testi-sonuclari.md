# Systemodel MCP — production kabul testi sonuçları ve hata brief'i

Tarih: 2026-12-04 · Ortam: production (systemodel.com/mcp) · Test eden: claude.ai

## 1. Kabul testleri

| # | Test | Sonuç | Not |
| --- | --- | --- | --- |
| 1 | `get_diagnostics` iki dosya | Kısmen | `PayandaCore.sysml`: 0/0/0. "not a recognized standard library package" mesajı yok. `PayandaCore_Ornek.sysml`: 3 yanlış uyarı (bkz. hata 2 ve 3) |
| 2 | `PowerSupplyUnitt` (79. satır) | Kısmen | Hata bulundu, ancak 64. satır 70. sütunda raporlandı (bkz. hata 1) |
| 3 | Çapraz dosya | Geçti | Kayıtlı PayandaCore ile `LifecycleState` çözüldü; `overrides` ile `LifecycleStat` yapılınca `Unknown type: 'LifecycleState'` döndü ve doğru öneri geldi |
| 4 | `create_project` + `create_file` | Geçti | Proje ve dosya listelerde göründü; aynı adlı ikinci dosya "already exists" ile reddedildi |
| 5 | SYSTEM projesine yazma | Geçti | "Examples" projesindeki dosyaya içerik değiştirmeyen `apply_edit` → "MCP can only write to your own personal projects" |
| 6 | Diğer projeler değişmedi | Geçti | Tüm projelerin `updatedAt` değerleri testten önceki gibi |

Geride kalan: "MCP Kabul Testi" projesi (`cmx990q48000133kcjpwm1jn8`). MCP silemediği için arayüzden silinmeli.

## 2. Bulunan hatalar (öncelik sırasıyla)

Her biri `validate_content` ile yeniden üretildi; hiçbiri dosya yazmıyor.

### Hata 1 — Çok satırlı blok yorumdan sonra konumlar kayıyor (yüksek)
Diagnostik satır/sütunları gerçek konumu göstermiyor. Bu konumlar `apply_edit`'e verilirse dosyanın yanlış yeri değiştirilir. Aynı parser editörde de kullanıldığı için editördeki işaretler de büyük olasılıkla kayıyor; kontrol edilmeli.

```
package P {
    /* a
     * b
     */
    part x : Nope;
}
```
Beklenen: satır 5, sütun 14–18. Dönen: **satır 4, sütun 2–6.**
Gerçek dosyada (`PayandaCore_Ornek.sysml`) kayma 10–15 satıra ve 6+ sütuna çıkıyor. Satır içi `@Metadata { … }` blokları kaymaya yol açmıyor (doğru konum döndü).

### Hata 2 — Kısa ad (short name) sözdizimi tanınmıyor (yüksek)
`<'…'>` kısa adı olan tanımlar tanımsız sayılıyor. Gereksinim kimlikleri (`<'PWR-001'>`) için çok yaygın bir sözdizimi.

```
package P {
    part def <'X-1'> Foo;
    part f : Foo;
}
```
Beklenen: diagnostik yok. Dönen: `Unknown type: 'Foo' is not defined` (öneri: "Change to 'f'").
Ayrıca kısa adın kendisiyle (`'X-1'`) yapılan referanslar da çözümlenmeli.

### Hata 3 — `ISQ::*` alt paketlerin yeniden dışa aktardığı tipleri vermiyor (orta)
```
package P {
    private import ISQ::*;
    attribute v : ElectricPotentialValue;
    attribute m : MassValue;
}
```
Beklenen: diagnostik yok. Dönen: iki `Unknown type`.
Standart kütüphanede `ISQ` paketi `ISQBase`, `ISQSpaceTime`, `ISQMechanics`, `ISQElectromagnetism` vb. alt paketleri public import ile dışa aktarır. `STDLIB_PACKAGES` tablosu bu yeniden dışa aktarımları içermeli. `SI` için de aynı kontrol yapılmalı.

### Hata 4 — `otherFiles` değişiklikten bağımsız mevcut uyarıları da listeliyor (düşük)
Araç açıklaması "bu değişiklikle hata alan kardeş dosyalar" diyor. Ancak kardeş dosyanın kayıtlı halinde zaten var olan uyarılar da dönüyor (Ornek'teki 3 uyarı her çağrıda geliyor). Beklenen: yalnızca değişiklikle **yeni ortaya çıkan** diagnostikler (kayıtlı duruma göre fark). Mevcutları istenirse ayrı bir alanda (`preexisting` sayısı) verilebilir.

## 3. Kabul kriteri (düzeltmeler için)
1. Yukarıdaki dört yeniden üretim beklenen sonucu verir.
2. `PayandaCore_Ornek.sysml` için `get_diagnostics` → 0 uyarı.
3. Test 2 tekrarında `PowerSupplyUnitt` 79. satır 20. sütunda raporlanır.
4. Editörde aynı dosyalar açıldığında işaretler doğru satırda görünür.
5. Mevcut test takımları (api-server, diagram-service) geçer; her hata için yeni birim testi eklenir.
