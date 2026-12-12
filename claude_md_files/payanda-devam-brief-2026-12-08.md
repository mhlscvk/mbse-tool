# Payanda / Systemodel: devam brief'i (yeni oturum)

Tarih: 2026-12-08 · Önceki oturum: 2026-12-07 · Sunucu: 65.109.134.254 (`ssh root@…`) · Depolar: `mhlscvk/mbse-tool` (yerel `C:\SysteModel`), `mhlscvk/payanda-platform` (yerel klon `C:\Users\mhlsc\AppData\Local\Temp\claude\s\160772063165\scratchpad\payanda-platform`; silinmişse yeniden klonla)

## Önce oku
- `claude_md_files/plm-islemleri-teslim-raporu.md`: plm işlemleri. **Tamam**; kabul 1–6 yeşil.
- `claude_md_files/model-geri-yazim-teslim-raporu.md`: plm → model geri yazımı. Kabul 1, 2, 3, 5 ve 6 yeşil; **4 bekliyor**.
- `claude_md_files/model-geri-yazim-brief.md`: geri yazımın asıl brief'i.

## Nerede kaldık
**plm işlemleri (bitti):**
- payanda-platform #13–#16 birleşti ve yayında; sunucu `7f4be42` ve sonrası.
- İlk ECO (`pyd:payandalab:Change:ECO-0001`) uygulandı; 10 Item `Rev A released`.
- `/root/plm-web.env.bak` shred edildi.

**plm → model geri yazımı:**
- mbse-tool #30 birleşti ve yayında (`8f75cf4`).
  - Uç nokta: `POST /api/payanda/v1/projects/{id}/metadata`. Pilot `/parse` artık `locate` seçeneğini de alıyor.
  - Token kapsamı `payanda:metadata-write`.
  - Belgeler: `docs/payanda-writeback.md`, ayrıca CLAUDE.md → "Payanda metadata write-back".
- payanda-platform #18 yayında.
- Token: `payanda-writeback`, kimlik `cmxd0z6ib00019k4p2xb5ah0v`, Muhlis'in gmail hesabında, bitişi 2027-12-07. Sunucuda `/etc/payanda/live-sync.env` içinde, `PAYANDA_WRITEBACK_URL` ve `PAYANDA_WRITEBACK_TOKEN` olarak.
- İlk geri yazım commit'i `e049d3c6`: `SensorPod.sysml` satır 53 ve 69, `revision "B"` → `"A"`. Model plm ile 10/10 tutarlı.

## Yapılacaklar
1. **Kabul 4 (çakışma).** Testi claude.ai yapacak:
   - MCP ile bir `@PayandaItem` satırını değiştirecek;
   - ardından plm'de o Item'ı etkileyen bir ECO uygulayacak.

   Senin işin sonucu doğrulamak (sunucuda yalnızca okuma):
   - `model_writeback`'te `status = conflict` satırı ve mesajında 409 olmalı.
   - Aynı hedef üç kez başarısız olursa geri yazım durur ve `sync-status` kırmızıya döner; bu beklenen davranış.
   - Sorgu:
     ```
     docker exec systemodel-db psql -U postgres -d payanda -c "select * from thread.model_writeback order by id"
     ```
   - Systemodel'in o isteğe verdiği yanıt: `journalctl -u payanda-live-sync`.

   Kabulden sonra durum belirsiz kalabilir (model elle değiştirildi, plm başka değer istiyor). Nasıl kapatılacağını Muhlis'e sor; kendi kararınla modele ya da plm'e yazma.
2. **Yedeği sil.** Kabul 4'ten sonra `/root/live-sync.env.bak`'ı `shred -u` ile sil.
3. **Raporu bitir.** `claude_md_files/model-geri-yazim-teslim-raporu.md`'de 4. kabul satırını kanıtla doldur, "eski env yedeği" satırını güncelle.
4. **İsteğe bağlı, Muhlis'e öner:** payanda-platform'da ayna boşsa senkron baş commit değişmese de onu doldursun.
   - Bu oturumda `sync_source.last_commit` elle boşaltılarak çözüldü.
   - Kalıcı düzeltme küçük bir PR olur.

## Bu oturumda öğrenilenler (tekrar etme)
- **Kiracı:** `plm-web.env`'de `PAYANDA_TENANT="payandalab"` şart. Yoksa kod `demo`'ya düşer; #16'dan beri servis tanımsız kiracıyla başlamıyor.
- **pgpass:** systemd `LoadCredential` dosyayı 0440 verir ve libpq onu yok sayar. pgpass, `ExecStartPre=+` ile `/run/payanda-plm-web/pgpass`'a 0600 kopyalanıyor (#15).
- **`CONNECT` yetkisi:** `payanda_plm`'in `CONNECT` yetkisi elle verildi; `05` bunu vermiyor.
- **Ayna:** yalnızca yeni commit'te yenileniyor.
- **Log:** `payanda-live-sync` yalnızca sonuç değişince log yazar; turların çalıştığını `thread.sync_source.checked_at` gösterir.
- **Uzun bekleme:** uzun `ssh … sleep` bağlantısı kopuyor (bağlantı sıfırlandı). Bekleme gerekiyorsa yerelde bekle, sonra kısa bir sorgu at.
- **İzin denetimi:** otomatik izin denetimi zaman zaman karar vermiyor. Böyle olunca Write/Edit ile devam et ve komutu bir kez daha dene.

## Kurallar (değişmedi)
- **Çalışma düzeni:** PR ile çalış; `master`/`main`'e push yok, PR'ı kendin birleştirme. Commit'e dosyaları adıyla ekle.
- **Sunucu:** sunucuya yazmak için Muhlis'in açık onayı gerekir. Bir PR birim dosyası gerektiriyorsa, dosya birleştirmeden önce sunucuya kurulur.
- **Sırlar:** hiçbir parola ya da token sohbete, log'a, commit'e, PR'a veya rapora yazılmaz. Muhlis'ten token istenmez.
- **Tarama:** sır taraması değer yazdırmadan, yalnızca eşleşme sayısıyla yapılır (rapordaki yöntem).
