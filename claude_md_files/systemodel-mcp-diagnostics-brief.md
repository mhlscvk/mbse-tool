# Brief: Systemodel MCP sunucusuna diagnostik ve dosya oluşturma araçları

## Amaç
Systemodel MCP sunucusunu kullanan ajanlar (claude.ai) SysML dosyalarını yazabiliyor ama hata göremiyor. SysML LSP sunucusunun ürettiği diagnostikleri MCP üzerinden döndür; ayrıca proje/dosya oluşturmayı ekle.

## Önce keşfet (kod yazmadan)
1. MCP sunucusunun kodunu bul: mevcut araçlar `list_projects`, `list_files`, `read_file`, `update_file`, `apply_edit`, `search_files`. Kimlik doğrulama ve sahiplik kontrolünün nasıl yapıldığını not et.
2. Editördeki "SysML LSP Server"ın nerede çalıştığını bul (tarayıcıda mı, sunucuda mı) ve diagnostiklerin nasıl üretildiğini çıkar.
3. Bu MCP sunucusunun hangi ortama (yerel / production Hetzner, PM2 `diagram` :3002) bağlandığını belirle.
4. Bulduklarını kısa bir planla bana yaz, onaydan sonra uygula.

## Eklenecek araçlar

### 1. `get_diagnostics`
- Girdi: `{ fileId: string }`
- Çıktı:
  ```json
  {
    "fileId": "…", "fileName": "…",
    "summary": { "errors": 0, "warnings": 0, "infos": 0 },
    "diagnostics": [
      { "severity": "error", "line": 81, "column": 17, "endLine": 81, "endColumn": 33,
        "message": "Name resolution error: …", "code": "…", "source": "SysML LSP Server" }
    ],
    "truncated": false
  }
  ```
- Satır/sütun 1 tabanlı olmalı (`apply_edit` ile aynı). LSP severity 1–4 → error / warning / info / hint.
- **Projedeki tüm dosyalar birlikte çözümlenmeli.** `PayandaCore_Ornek.sysml`, `private import PayandaCore::*;` ile diğer dosyayı içe aktarıyor; tek dosya çözümlenirse sahte hatalar çıkar.
- Standart kütüphane (ScalarValues, ISQ, SI, SysML::… metasınıfları) editördekiyle aynı şekilde yüklenmeli.
- En fazla 200 diagnostik; fazlası için `truncated: true`. Zaman aşımı 15 sn.

### 2. `validate_content` (kaydetmeden kontrol)
- Girdi: `{ projectId: string, fileName: string, content: string }`
- Projenin diğer dosyalarıyla birlikte, verilen içeriği o dosyanın yerine koyarak çözümler; hiçbir şey kaydetmez.
- Çıktı: `get_diagnostics` ile aynı.

### 3. Yazma araçları diagnostik özeti döndürsün
- `update_file` ve `apply_edit` yanıtına, yazımdan sonraki `summary` ve ilk 20 diagnostik eklensin.

### 4. `create_project` ve `create_file`
- `create_project({ name, description? })` → `{ id, name }`
- `create_file({ projectId, name, content })` → `{ id, name, size }` + diagnostik özeti
- Ad `.sysml` ile bitmeli; aynı projede aynı ad varsa hata.

## Kurallar
- Mevcut kimlik doğrulama ve sahiplik kontrolü aynen uygulanır (yalnızca kendi projeleri).
- Mevcut araçların davranışı bozulmaz; yalnızca yanıtlarına alan eklenir.

## Kabul testleri (PayandaCore projesi)
1. `get_diagnostics` her iki dosya için `errors: 0` döner.
2. `validate_content` ile `PayandaCore_Ornek.sysml` içinde 81. satır `satisfy OutputVoltageReq by psu;` yapılırsa, 81. satırda "cannot be cast to <Feature>" içeren bir error döner. Dosya değişmez.
3. `PayandaCore.sysml` içinde bir metadata adı bozulursa (ör. `PayandaItem` → `PayandaItm`), `validate_content` diğer dosyadaki kullanımları da hata olarak gösterebilmeli (çapraz dosya çözümleme).
4. `create_project` + `create_file` ile yeni proje açılır ve `list_projects`'te görünür.
5. Diğer projelerdeki dosyalar hiçbir testte değişmez.

## Teslim
- Değişiklik özeti, eklenen araçların gerçek örnek yanıtları, kabul testlerinin sonuçları.
- Production'a alınacaksa PM2 yeniden başlatma adımı.
