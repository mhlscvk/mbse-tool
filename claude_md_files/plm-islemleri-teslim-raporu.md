# plm işlemleri: teslim raporu

Tarih: 2026-12-07 · Brief'ler: `plm-islemleri-yayin-brief.md`, `plm-islemleri-devam-brief.md` · Depo: `mhlscvk/payanda-platform` · Sunucu: 65.109.134.254

## PR'lar
| PR | İçerik | Durum |
| --- | --- | --- |
| #13 | plm işlemleri (uygulama, `thread-db/05_plm_actions.sql`) | birleşti, yayında |
| #14 | yazma bağlantısı, pgpass, `/health`'te yazma kontrolü | birleşti, yayında (`510bcb3`) |
| #15 | pgpass servisin çalışma dizinine 0600 kopyalanır (LoadCredential yerine); docs, test | birleşti, yayında (`6f1aa5e`); birim dosyası birleştirmeden önce sunucuya kuruldu |
| #16 | sunucuda `PAYANDA_TENANT` zorunlu (yoksa servis başlamaz); docs, test | birleşti, yayında (`7f4be42`); env birleştirmeden önce sunucuda düzeltildi |

## Kurulumda çıkan üç eksik
1. **`CONNECT` yetkisi:** `payanda` veritabanında `REVOKE CONNECT … FROM PUBLIC` var. `05` yalnızca şema ve tablo yetkilerini veriyor, `payanda_plm` de bağlanamıyordu. Düzeltme: `payanda_sync` olarak `GRANT CONNECT ON DATABASE payanda TO payanda_plm` (`payanda_web`'in yetkisi de `ops/payanda-web-grants.sql` ile elle verilmişti). Bu adım #15'te docs'a eklendi.
2. **`LoadCredential` çalışmadı:** systemd kimlik bilgisini 0440 veriyor; libpq grup erişimi olan pgpass'ı yok sayıyor (`WARNING: password file … has group or world access`). Sonuçta iki bağlantı da parolasız kaldı, `/health` 500 döndü. Bu durum kurulum sırasında birkaç dakika sürdü. Düzeltme #15'te.
3. **`PAYANDA_TENANT` yoktu:** `plm-web.env`'de kiracı tanımlı değildi, kod `demo` varsayılanını kullandı.
   - Listeler türe göre sorgulandığı için Item'lar ekranda göründü.
   - İlk ECO `pyd:demo:Change:ECO-0001` olarak açılıp onaylandı.
   - Uygulamada "PYD-ADC-0200 Item'ı yok" hatası verdi (Item'lar `pyd:payandalab:…`).
   - Düzeltme: env'e `PAYANDA_TENANT="payandalab"`, servis yeniden başlatıldı; #16 tanımsız kiracıyla başlamayı engelliyor.
   - Yanlış kiracıdaki ECO, Muhlis'in kararıyla silindi: `change_ref`, `object_version` (1), `thread_object`, `event_outbox` (1); tek işlemde, `session_replication_role=replica` ile.
   - Denetim kaydındaki iki satır (`eco-create` 04:44 UTC hotmail, `eco-approve` 05:48 UTC outlook; konu `pyd:demo:Change:ECO-0001`) olanın kaydı olarak duruyor.
   - Bu denemede dört göz kuralı çalıştı: aynı hesapla onay reddedildi.

## Pgpass seçimi
- Parolalar `/etc/payanda/plm-web.pgpass` dosyasında: 0600, `root:root`, iki satır (`payanda_web`, `payanda_plm`). `/etc/payanda` 750 `root:payanda` olduğu için `payanda-web` dosyaya doğrudan erişemiyor.
- Servis başlarken `ExecStartPre=+/usr/bin/install -m 600 -o payanda-web …` dosyayı `/run/payanda-plm-web/pgpass`'a kopyalar (`RuntimeDirectory`, tmpfs, dizin 0700). `PGPASSFILE` bu dosyayı gösterir. Servis durunca dizin silinir.
- `~/.pgpass` seçilmedi: `payanda-web`'in ev dizini yok ve `ProtectHome=yes` ev dizinlerini kapatıyor.
- `LoadCredential` seçilmedi: dosya 0440 geliyor (yukarıda).
- `PGPASSWORD` env'den kaldırıldı. Süreç ortamında `PGPASSWORD` yok (`/proc/<pid>/environ`: 0).

## Sunucuda yapılanlar
1. `payanda_plm` rolü: `rolsuper=f, rolcreatedb=f, rolcreaterole=f, rolinherit=f, rolcanlogin=t`, `NOREPLICATION`. Parola sunucuda `openssl rand -hex 32` ile üretildi ve SQL'e stdin'den verildi.
2. `pg_hba` (yedek: `$PGDATA/pg_hba.conf.bak-payanda-plm`), satır 132–133:
   ```
   host    payanda         payanda_plm     all                     scram-sha-256
   host    all             payanda_plm     all                     reject
   ```
3. `05_plm_actions.sql` `payanda_sync` olarak uygulandı. `CONNECT` elle verildi.
4. Env (`/etc/payanda/plm-web.env`, 0600 `payanda-web`): `PGPASSWORD` silindi, `PAYANDA_DSN_WRITE="host=127.0.0.1 port=5432 user=payanda_plm dbname=payanda"` eklendi. Eski hâli `/root/plm-web.env.bak`'a yedeklendi, kabulden sonra `shred -u` ile silindi. Sonradan `PAYANDA_TENANT="payandalab"` eklendi.
5. Birim dosyası: #15'in `ops/payanda-plm-web.service` hâli kuruldu, `systemd-analyze verify` geçti.

## İzin listesi ve roller (son hâl)
`PAYANDA_PLM_ALLOWED="mhlscvk@gmail.com,mhlscvk@hotmail.com,muhliscevik@outlook.com"`

`mhlscvk@gmail.com` önceki değerdi, korundu. Rolü yok, yalnızca görüntüleyebilir.

`roles list`:
```
mhlscvk@hotmail.com      cm        kurulum  2026-12-07
mhlscvk@hotmail.com      engineer  kurulum  2026-12-07
muhliscevik@outlook.com  cm        kurulum  2026-12-07
muhliscevik@outlook.com  engineer  kurulum  2026-12-07
```
Başka kullanıcı eklenmedi; `ecoSelfApproval`'a dokunulmadı (`false`, dört göz açık).

## Kabul
| # | Kabul | Sonuç |
| --- | --- | --- |
| 1 | Şema, `sync-status` | ✅ `05` uygulandı. sync-status yeşil ([run 47743778128](https://github.com/mhlscvk/payanda-platform/actions/runs/47743778128)); log: `plm web /health: {"status":"ok","write":"ok"}` |
| 2 | Yazıcı rolün sınırları | ✅ aşağıda |
| 3 | Menüde ECO'lar, Denetim, Yeni ECO | ✅ Muhlis telefondan doğruladı |
| 4 | İlk serbest bırakma ECO'su, dört göz, 10 Item `Rev A released` | ✅ aşağıda |
| 5 | Denetim kaydında `eco-create`, `eco-approve`, `eco-apply` | ✅ aşağıda |
| 6 | Sırlar | ✅ aşağıda |

### 2. Yazıcı rolün sınırları
`payanda_plm` olarak `PGPASSFILE` ile denendi. Her deneme `BEGIN … ROLLBACK` içinde ve `WHERE false` ile; hiçbir satır değişmedi. `search_path=thread,public`.

| Deneme | Sonuç |
| --- | --- |
| `UPDATE plm_user_role` / `DELETE` / `INSERT` | `permission denied for table plm_user_role` |
| `UPDATE sync_source` / `DELETE` | `permission denied for table sync_source` |
| `UPDATE audit_log` / `DELETE` | `permission denied for table audit_log` (yetkiler: yalnızca `INSERT, SELECT`) |
| `UPDATE object_version` | `permission denied for table object_version` |
| `SELECT count(*) FROM object_version` | 38 (okuma açık, beklenen) |
| `systemodel`, `sanalsinif`, `postgres` bağlantısı | `pg_hba.conf rejects connection … user "payanda_plm"` |

Sağlık: `curl http://127.0.0.1:8090/health` → `{"status":"ok","write":"ok"}`.

### 4–5. İlk ECO ve denetim kaydı
`pyd:payandalab:Change:ECO-0001`, 10 Item'ın hepsi:
- hotmail hesabıyla açıldı;
- aynı hesapla onay düğmesi çıkmadı, "diğer hesapla onaylayın" uyarısı göründü (dört göz kuralı);
- outlook hesabıyla onaylandı ve uygulandı. `change_ref`: `status=applied`, `created_by=mhlscvk@hotmail.com`, `decided_by=applied_by=muhliscevik@outlook.com`.

Item'lar: 10'u da `revision=A`, `lifecycle=released`, `version=2`. Liste: ADC-0200, CON-0007, FST-0003, HSG-0010, HSK-0300, MCU-0210, PSU-0042, SEA-0011, SNB-0100, SPD-0001.

Denetim kaydı (UTC):
```
2026-12-07 06:48:51  mhlscvk@hotmail.com      eco-create   pyd:payandalab:Change:ECO-0001
2026-12-07 06:49:17  muhliscevik@outlook.com  eco-approve  pyd:payandalab:Change:ECO-0001
2026-12-07 06:49:25  muhliscevik@outlook.com  eco-apply    pyd:payandalab:Change:ECO-0001
```
Yanlış kiracıdaki ilk denemenin iki satırı (04:44 `eco-create`, 05:48 `eco-approve`, `pyd:demo:…`) da olduğu gibi duruyor.

### 6. Sırlar
Değerler hiç yazdırılmadı; yalnızca eşleşme sayıları. Taranan yerler:
- iki deponun son 19 iş log'u (18.796 satır);
- PostgreSQL konteyner log'u, journald (`payanda-plm-web`, `payanda-live-sync`, `payanda-backup`);
- `payanda-deploy.log`, `systemodel-deploy.log`, `syslog`, `auth.log`, nginx (4), PM2 (22), `/root/.bash_history`.

| Sır | Eşleşme |
| --- | --- |
| `payanda_web` parolası | 0 |
| `payanda_plm` parolası | 0 |
| `PAYANDA_PLM_SECRET` | 0 |
| `PAYANDA_AUTH_CLIENT_SECRET` | 0 |

Kabul 3–5'ten sonra journald, PostgreSQL, `payanda-deploy.log`, `syslog` ve `auth.log` yeniden tarandı: dört sır için de 0 eşleşme.

## Sırların adları ve konumları
| Sır | Konum |
| --- | --- |
| `payanda_web` parolası | `/etc/payanda/plm-web.pgpass` (0600 root); çalışırken `/run/payanda-plm-web/pgpass` (0600 payanda-web, tmpfs) |
| `payanda_plm` parolası | aynı iki dosya |
| `PAYANDA_PLM_SECRET`, `PAYANDA_AUTH_CLIENT_SECRET` | `/etc/payanda/plm-web.env` (0600 payanda-web) |
| eski env yedeği | yok (`shred -u` ile silindi) |
| `payanda_sync` bağlantısı | `/etc/payanda/live-sync.env` (değişmedi) |

Kurulum ve tarama betikleri çalıştıktan sonra sunucuda `shred -u` ile silindi; iş log'u arşivi tarama sonunda silindi.
