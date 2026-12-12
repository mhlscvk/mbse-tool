# Kararlar: Systemodel MCP diagnostik araçları (keşif raporuna yanıt)

Tarih: 2026-12-04. Keşif raporu için teşekkürler. Brief'teki "SysML LSP Server" varsayımı yanlıştı; örnek hata başka bir editörden geliyordu. Aşağıdaki kararlarla uygulamaya geç.

## 1. Motor: A (editörün motoru)
- MCP'nin gördüğü hatalar editördekilerle aynı olmalı; derin semantik doğrulama bu işin kapsamı dışında.
- B (sysml-2ls / syside) yapılmayacak: arşivlenmiş proje, editörden farklı sonuç verir. Production'da syside kontrolüne gerek yok.
- Derin doğrulama ileride gerekirse ayrı bir iş olarak değerlendirilecek; o zaman bakımı süren OMG SysML v2 Pilot Implementation adayı olacak. Şimdi buna yönelik hiçbir hazırlık yapma.

## 2. `create_file`: yalnızca MCP için ve sınırlı olarak açılsın
- `CREATE_DELETE_BLOCKED_SOURCES` içinden yalnızca create, yalnızca `mcp` kaynağı için açılsın. `ai_chat` için create engelli kalır.
- `delete_file` her iki kaynak için de engelli kalır.
- Koşullar: yalnızca kullanıcının sahibi olduğu projelerde; aynı adda dosya varsa hata (üzerine yazma yok); ad `.sysml` ile biter; boyut sınırı `update_file` ile aynı.
- CLAUDE.md'deki politika metni ve ilgili testler bu istisnayı açıkça yazacak şekilde güncellensin.

## 3. `create_project`: evet, dar kapsamlı
- Yalnızca USER tipi, üst proje olmadan. Display ID üretimi REST'teki mantığı kullanmalı (kopyalama yerine ortak fonksiyona çıkar).

## 4. Sahiplik: MCP üzerinden yazmalar sahiple sınırlansın
- Brief'teki "davranış bozulmaz" kuralını bu nokta için kaldırıyorum; bu bir güvenlik düzeltmesi.
- MCP kaynağından gelen `update_file` ve `apply_edit` (ve yeni `create_file`) yalnızca `ownerId: userId` projelerinde çalışsın. SYSTEM ve STARTUP projelerine MCP ile yazılamasın.
- `read_file` şimdilik mevcut haliyle kalabilir (rol bazlı okuma).
- Web arayüzünün davranışı değişmez.

## 5. Çapraz dosya çözümleme
- Parser'a `externalSymbols` eklenmesi onaylandı. Projenin diğer dosyalarındaki paket ve tanım adları import'a açılmalı.
- Bunun sonucunda `Package 'PayandaCore' is not a recognized standard library package` bilgi mesajı PayandaCore projesinde kaybolmalı.

## Güncellenmiş kabul testleri (PayandaCore projesi)
1. `get_diagnostics` iki dosya için de `errors: 0` döner ve "not a recognized standard library package" mesajı artık yoktur.
2. (eski 2'nin yerine) `validate_content` ile `PayandaCore_Ornek.sysml` 79. satır `part psu : PowerSupplyUnitt;` yapılırsa, 79. satırda `Unknown type: PowerSupplyUnitt` döner. Dosya değişmez.
3. (çapraz dosya) `validate_content` ile `PayandaCore.sysml` içinde `enum def LifecycleState` → `enum def LifecycleStat` yapılır ve geçici olarak Ornek'e `attribute s : LifecycleState;` eklenmiş içerik ikinci bir `validate_content` ile kontrol edilir; `Unknown type: LifecycleState` döner. Parser metadata kullanımlarını (`@PayandaItem`) kontrol ediyorsa bunu da raporla; etmiyorsa sorun değil, yalnızca not düş.
4. `create_project` + `create_file` ile yeni bir proje ve dosya açılır, `list_projects` / `list_files`'ta görünür; aynı adla ikinci `create_file` hata verir.
5. MCP üzerinden bir SYSTEM projesindeki dosyaya `update_file` denemesi reddedilir.
6. Diğer projelerdeki dosyalar hiçbir testte değişmez.

## Teslim
- Değişiklik özeti, yeni araçların gerçek örnek yanıtları, kabul testlerinin sonuçları.
- Deploy sırası raporda yazdığın gibi; `api` ve `diagram` süreçlerinin ikisi de yeniden yüklenecek.
