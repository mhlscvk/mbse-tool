# plm işlemleri: sunucu kurulumu, devam brief'i (yeni oturum)

Tarih: 2026-12-06 akşam · Asıl brief: `plm-islemleri-yayin-brief.md` (önce onu oku) · Depo: `mhlscvk/payanda-platform` · Sunucu: 65.109.134.254 (`ssh root@…`)

## Nerede kaldık
**Depo tarafı bitti, sunucu kurulumu yapılmadı.**

- **PR #13** (plm işlemleri, uygulama): birleşti ve yayında. `thread-db/05_plm_actions.sql` yayında uygulandı. `payanda_plm` rolü olmadığı için yalnızca `payanda_web`'in okuma yetkileri tazelendi.
- **PR #14** (yazma bağlantısı, pgpass, sağlık): birleşti, deploy yeşil, sunucu `510bcb3`'ü çalıştırıyor.
  - `/health`, `DSN_WRITE` tanımlıysa yazma bağlantısını da açar: işlem salt okuma, yalnızca `SELECT 1`. Yanıt `{"status":"ok","write":"ok"}`, bağlantı açılamazsa 500.
  - `ops/payanda-plm-web.service`'te `LoadCredential=pgpass:/etc/payanda/plm-web.pgpass` ve `Environment=PGPASSFILE=%d/pgpass` var. **Bu birim dosyası sunucuya henüz kurulmadı**; sunucudaki kopyada bu iki satır yok.
  - Sunucuda env'de `PAYANDA_DSN_WRITE` yok; uygulama salt okuma çalışıyor, plm web sağlıklı.
- **Hesaplar:** Muhlis'in iki hesabı da Systemodel'de var ve doğrulanmış: `mhlscvk@hotmail.com`, `muhliscevik@outlook.com`.
- **İzin listesi:** `PAYANDA_PLM_ALLOWED` şu an yalnızca `mhlscvk@gmail.com`. Bu adres yeni iki hesaptan biri değil; brief'e göre korunur, iki yeni adres eklenir. Gmail hesabı rol almaz, yani yalnızca görüntüleyebilir.
- **Engel:** Sunucu kurulum betiği otomatik izin denetimince engellendi. Muhlis onayını yeni oturumda yeniden vermeli; onay olmadan sunucuya yazma.

## Pgpass seçimi (karar verildi, #14'te)
- İki rolün parolası `/etc/payanda/plm-web.pgpass`'ta (0600, `root:root`). systemd dosyayı `LoadCredential` ile yalnızca servisin görebildiği kimlik bilgisi dizinine verir; servis `PGPASSFILE=%d/pgpass` ile okur.
- `~/.pgpass` seçilmedi: `payanda-web`'in ev dizini yok, `ProtectHome=yes` da ev dizinlerini kapatıyor.
- Dosya `payanda-web`'e ait değil: bu kullanıcı `/etc/payanda`'ya (750 `root:payanda`) giremiyor.
- **Env'den `PGPASSWORD` kaldırılmalı.** libpq onu pgpass'tan önce kullanır ve iki bağlantıya da aynı parolayı verir.

## Yapılacaklar (sırayla)
Hazır betik: `C:\Users\mhlsc\AppData\Local\Temp\claude\s\160772063165\scratchpad\plm-writer-setup.sh`. Scratchpad silinmiş olabilir; öyleyse aşağıdaki adımlardan yeniden yaz. Betiği `scp` ile gönder ve uzakta `sed -i 's/\r$//'` uygula (Windows CRLF). Sonra `bash … </dev/null` ile çalıştır ve `shred -u` ile sil. Kurulacak birim dosyası main'deki `ops/payanda-plm-web.service`.

1. **Rol** `payanda_plm`: `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`.
   - Parola `openssl rand -hex 32` ile üretilir ve SQL'e yalnızca stdin'den verilir: `docker exec -i systemodel-db psql -U postgres`.
   - Önce rolün var olmadığını kontrol et; hata satırları log'a parola düşürebilir.
2. **`pg_hba`** (konteynerde `$PGDATA/pg_hba.conf`): `payanda_web` reject satırının arkasına ekle, sonra `select pg_reload_conf()`. Dosyayı önce yedekle.
   ```
   host    payanda         payanda_plm     all                     scram-sha-256
   host    all             payanda_plm     all                     reject
   ```
3. **Yetkiler:** `bash /opt/payanda-platform/ops/live-sync.sh psql -f /opt/payanda-platform/thread-db/05_plm_actions.sql` (`payanda_sync` olarak).
4. **Pgpass:** `127.0.0.1:5432:payanda:payanda_web:<env'deki PGPASSWORD>` ve `127.0.0.1:5432:payanda:payanda_plm:<yeni>`.
5. **Env** (`/etc/payanda/plm-web.env`, 0600 `payanda-web`):
   - `PGPASSWORD` satırını sil.
   - `PAYANDA_DSN_WRITE="host=127.0.0.1 port=5432 user=payanda_plm dbname=payanda"` ekle.
   - `PAYANDA_PLM_ALLOWED="mhlscvk@gmail.com,mhlscvk@hotmail.com,muhliscevik@outlook.com"`.
   - Eski hâlini `/root`'a yedekle (0600) ve kabulden sonra `shred` et.
6. **Birim dosyası:**
   ```
   install -m 644 ops/payanda-plm-web.service /etc/systemd/system/
   systemctl daemon-reload
   systemctl restart payanda-plm-web
   ```
   Ardından `curl http://127.0.0.1:8090/health` → `{"status":"ok","write":"ok"}`. Süreç ortamında `PGPASSWORD` olmamalı (`/proc/<pid>/environ`).
7. **Roller** (`payanda_sync` ile; her atama denetim kaydına yazılır): iki hesaba `cm` ve `engineer`, `--by kurulum`. Başka kullanıcı ekleme; `ecoSelfApproval`'a dokunma.
   ```
   runuser -u payanda -- bash -c 'set -a; . /etc/payanda/live-sync.env; set +a; cd /opt/payanda-platform/mvp; exec /opt/payanda/venv/bin/python -m payanda_mvp.plm_web.roles "$@"' _ grant <e-posta> <cm|engineer> --by kurulum
   … roles list
   ```
8. **2. kabul, yazıcı rolün sınırları:** `PGPASSFILE=/etc/payanda/plm-web.pgpass` ile `payanda_plm` olarak dene. Her deneme `BEGIN … ROLLBACK` içinde olsun; `search_path=thread,public`.
   - `plm_user_role`, `sync_source`, `audit_log` üzerinde `UPDATE` ve `DELETE` → reddedilmeli. `plm_user_role`'a `INSERT` de denenebilir.
   - `UPDATE object_version` → reddedilmeli.
   - `systemodel`, `sanalsinif`, `postgres` veritabanlarına bağlantı → `pg_hba` reddi.
9. **1. kabul:** `gh workflow run sync-status.yml --repo mhlscvk/payanda-platform` yeşil olmalı.
10. **3.–5. kabul, Muhlis'le birlikte (telefondan):**
    - Menüde "ECO'lar" ve "Denetim" görünmeli; "Yeni ECO" düğmesi olmalı.
    - İlk serbest bırakma ECO'su, 10 Item'ın hepsi seçili. Bir hesapla açılır; aynı hesapla onay dört göz kuralına takılır; öbür hesapla onaylanıp uygulanır.
    - Sonuç: Item listesinde 10 Item `Rev A released`. Denetim kaydında `eco-create`, `eco-approve`, `eco-apply` gerçek e-postalarla görünmeli.
11. **6. kabul, sırlar:** `payanda_plm` parolası ve `payanda_web` parolası (pgpass'taki değerler) için tarama yap. Bakılacak yerler: iki deponun son iş akışı log'ları (yerelde `gh run view --log` ile indir, sunucuya `scp` et), journald, PostgreSQL konteyner log'u, `payanda-deploy.log`, `syslog`, `auth.log`, nginx, PM2. Değerler hiç yazdırılmasın; önceki teslimdeki `plm-scan.sh` yöntemi.
12. **Teslim raporu:** `claude_md_files/plm-islemleri-teslim-raporu.md`. İçeriği:
    - PR'lar (#13, #14);
    - pgpass seçimi;
    - izin listesinin ve `roles list`'in son hâli;
    - kabul sonuçları ve kanıtları;
    - sırların yalnızca adları ve konumları.

## Kurallar (değişmedi)
- **Çalışma düzeni:** PR ile çalış, `main`'e push yok, PR'ı kendin birleştirme. Commit'e dosyaları adıyla ekle. Sunucuya yazmak için Muhlis'in açık onayı gerekir.
- **Sırlar:** Hiçbir parola ya da token sohbete, log'a, commit'e, PR'a veya rapora yazılmaz. Muhlis'ten token istenmez.
- **Birim dosyası:** Bir PR birim dosyası gerektiriyorsa, dosya birleştirmeden **önce** sunucuya kurulur.
- **Yerel ortam:** Bu makinede `psql` yok; payanda-platform testleri CI'da Postgres ile koşuyor. Yerel klon: `…\scratchpad\payanda-platform`. Scratchpad silindiyse yeniden klonla.

## İlgili belgeler
- `claude_md_files/plm-web-yayin-teslim-raporu.md`: plm web yayını (OAuth, servis, nginx, sunucu tarafı oturumlar #12).
- payanda-platform `docs/sunucu-kurulumu.md` → plm web.
