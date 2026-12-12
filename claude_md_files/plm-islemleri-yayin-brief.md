# plm işlemleri: yazıcı rol ve rol atamaları brief'i

Tarih: 2026-12-06 · Hazırlayan: claude.ai · Uygulayan: Antigravity Claude · Depo: `mhlscvk/payanda-platform` (PR #13)

## Amaç
plm.payandalab.com'da işlemleri açmak: ECO, serbest bırakma ve revizyon, suspect inceleme, baseline dondurma.

Uygulama hazır: PR #13. Uygulama `PAYANDA_DSN_WRITE` tanımlı olduğunda işlemleri açıyor; tanımlı değilse salt okuma kalıyor. Bu brief yalnızca sunucu tarafını kapsar.

Genel kurallar her iş için geçerli:
- PR ile çalış; commit'e dosyaları adıyla ekle.
- Sırlar yalnızca sunucuda durur. Hiçbir parola sohbete, log'a, commit'e ya da rapora yazılmaz.

## PR #13'ün sunucuya etkisi (bilgi için)
- **Şema:** `thread-db/05_plm_actions.sql` yayında otomatik uygulanır (`04`+ kuralı). İçeriği:
  - `plm_user_role` tablosu;
  - `change_ref`'e yeni sütunlar;
  - dört göz tetikleyicisi;
  - kiracı ayarı `ecoSelfApproval` (varsayılanı `false`).
- **Yetkiler:** Aynı dosya, roller varsa yetkileri verir:
  - `payanda_web`: `SELECT`;
  - `payanda_plm`: tablo bazında yazma.

  Dosya her yayında yeniden çalıştığı için yetkiler sonradan eklenen tablolar için de güncel kalır.
- **Yetkilerin testi:** `mvp/tests/test_plm_actions.py::test_writer_role_can_do_every_plm_action`, bütün işlemleri `SET ROLE payanda_plm` altında yapar. Aynı test, rolün roller tablosuna, `sync_source`'a, denetim kaydına ve geçmiş versiyonlara yazamadığını da doğrular. Sunucudaki rolün sözleşmesi budur.

## 1. Yazıcı rol `payanda_plm`
- **Rol:** `LOGIN` yetkili `payanda_plm` rolünü oluştur. Süper kullanıcı olmasın; veritabanı ya da rol oluşturamasın. Parolası sunucuda üretilsin.
- **`pg_hba`:** `payanda_web`'teki gibi yalnızca `payanda` veritabanına izin, diğerlerine `reject`.
- **Yetkiler:** Rol oluşturulduktan sonra `05_plm_actions.sql`'i `payanda_sync` olarak bir kez çalıştır. Yetkiler bundan sonra her yayında kendiliğinden tazelenir.
- **Varsayılan yetkiler:** `payanda_web` için kurduğun `ALTER DEFAULT PRIVILEGES` kalsın. `payanda_plm` için ek bir varsayılan yetki gerekmez; `05` her yayında yetkileri yeniden verir.
- **Deneyip rapora yaz:**
  - `payanda_plm` `plm_user_role`'a, `sync_source`'a ve `audit_log`'a yazamıyor (UPDATE/DELETE).
  - `payanda_plm` `object_version`'ı güncelleyemiyor.
  - `payanda_plm` diğer veritabanlarına bağlanamıyor.

## 2. Web servisine yazma bağlantısı
- **`/etc/payanda/plm-web.env`:** `PAYANDA_DSN_WRITE="host=127.0.0.1 port=5432 user=payanda_plm dbname=payanda"` ekle.
- **Parolalar:** İki rolün parolası tek bir `PGPASSWORD`'e sığmaz.
  - Tercih: `payanda-web` kullanıcısının `~/.pgpass`'ında (0600) iki satır, `PGPASSWORD` env'den kaldırılır.
  - Systemd ev dizini yoksa `PGPASSFILE` ile `/etc/payanda/plm-web.pgpass` (0600, `payanda-web`) kullan.
  - Seçimini rapora yaz.
- **Sağlık kontrolü:** Yayın sağlık kontrolüne yazma bağlantısının açılabildiğini ekle. Kontrol yalnızca `SELECT 1` atsın, hiçbir şey yazmasın.

## 3. Rol atamaları
Muhlis'in kararı: iki Systemodel hesabı, dört göz kuralı **açık kalır** (`ecoSelfApproval = false`, dokunma).

| Hesap | Roller |
| --- | --- |
| `mhlscvk@hotmail.com` | `cm`, `engineer` |
| `muhliscevik@outlook.com` | `cm`, `engineer` |

1. **İzin listesi:** İki adres de `/etc/payanda/plm-web.env`'deki `PAYANDA_PLM_ALLOWED`'da olsun (virgülle). Mevcut değer bunlardan biri değilse onu da koru ve rapora yaz.
2. **Hesaplar:** İki adresin de Systemodel'de hesabı olduğunu doğrula. Biri yoksa Muhlis'e hangisinin eksik olduğunu yaz; hesabı kendin açma.
3. **Rolleri ver** (`payanda_sync` bağlantısıyla; her atama denetim kaydına yazılır):
   ```
   python -m payanda_mvp.plm_web.roles grant mhlscvk@hotmail.com cm --by kurulum
   python -m payanda_mvp.plm_web.roles grant mhlscvk@hotmail.com engineer --by kurulum
   python -m payanda_mvp.plm_web.roles grant muhliscevik@outlook.com cm --by kurulum
   python -m payanda_mvp.plm_web.roles grant muhliscevik@outlook.com engineer --by kurulum
   python -m payanda_mvp.plm_web.roles list
   ```
4. Başka kullanıcı ekleme.

## Kabul
1. **Şema:** PR #13 yayında; `05` uygulandı, `sync-status` yeşil.
2. **Yazıcı rolün sınırları:** 1. maddedeki denemelerin sonuçları.
3. **İşlemler açık:** Telefondan girişte menüde "ECO'lar" ve "Denetim" var; "Yeni ECO" düğmesi görünüyor.
4. **İlk ECO, Muhlis'le birlikte:** ilk serbest bırakma ECO'su; 10 Item'ın hepsi seçili.
   - Bir hesapla açılır.
   - Aynı hesapla onaylama denemesi dört göz kuralına takılır.
   - Öbür hesapla onaylanır ve uygulanır.
   - Sonuç: Item listesinde 10 Item `Rev A released`.
5. **Denetim kaydı:** `eco-create`, `eco-approve`, `eco-apply` gerçek kullanıcı e-postalarıyla görünüyor.
6. **Sırlar:** Sır taraması yeşil; log'larda ve raporda parola yok.

## Teslim
- PR numaraları.
- `.pgpass` ya da `PGPASSFILE` seçimi.
- İzin listesinin ve rol listesinin son hâli.
- Kabul sonuçları ve kanıtları.
- Sırların yalnızca adları ve konumları.
