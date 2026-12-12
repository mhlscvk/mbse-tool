# Antigravity için sunucu işleri yönergesi

Dec 17, 2026 · @Muhlis

Bu yönerge payandalab.com sunucusunda elle kalan işleri uygulanacak sırayla verir; her adımın sonunda nasıl doğrulanacağı yazılı. Durum 17 Aralık’ta depodan (`docs/devir/durum.md`, `docs/deneme-ortami.md`, `docs/yedek-ve-geri-yukleme.md`) ve GitHub Actions kayıtlarından okundu. Sunucuda hiçbir şey çalıştırılmadı.

## Bugünkü durum

- **Sunucu dışı yedek kurulmadı.** 17 Aralık 13:18 UTC sync-status: “sunucu dışı yedek: yapılandırılmadı (/etc/payanda/backup.env yok)”. Yerel veritabanı yedeği her gece alınıyor.
- **Deneme sitelerinin DNS kaydı yok.** 17 Aralık 16:35 UTC canlıya alma log’u: “plm.deneme.payandalab.com için DNS A kaydı bu sunucuyu göstermiyor; deneme.payandalab.https.conf kurulmadı”.
- **Deneme giriş adresi:** Systemodel `payanda-plm` istemcisine `https://plm.deneme.payandalab.com/auth/callback` eklendiğine dair kayıt yok. Açık sayıldı; 2. adım önce kontrol eder.
- Canlı sağlıklı (commit `2f52cfc`), deneme de sağlıklı geçiyor.
- Bitmiş olduğu için listede olmayanlar: GitHub uygulaması ve `/root/live-sync.env.bak` silme (12 Aralık teslim raporu), uretim DNS kaydı, FreeCAD/KiCad/koşucu araçları ve system2product yayını (bunlar yayınla kurulur).

## Kurallar

- Parola, anahtar ve token sohbete, depoya, PR’a ve log’a yazılmaz. `<...>` ile gösterilen yerler yer tutucudur.
- systemd ve nginx tanımları elle değiştirilmez; yayın depodan kurar. Bu yönergedeki elle adımlar yalnızca sır ya da dış hesap gerektirenlerdir.
- “Muhlis’in kararı” yazan adımda Muhlis evet demeden ilerlenmez.
- Her adımdan sonra doğrulamasını çalıştır ve sonucunu sırsız not et.

## 0. Başlangıç (salt okuma)

1. Yerel klonda `git pull`; `CLAUDE.md` ve `docs/devir/durum.md` okunur.
2. Sunucuda `payanda-deploy status` çalıştırılır, çıktı saklanır.

**Doğrulama:** son satır `SAĞLIKLI`; “sunucu dışı yedek: yapılandırılmadı” satırı görünür.

## 1. Deneme siteleri için DNS kaydı

**Ne:** `*.deneme.payandalab.com` için sunucunun IPv4 adresine A kaydı. Joker kayıt yerine altı ada ayrı ayrı da girilebilir: `plm`, `cad`, `elektronik`, `yazilim`, `dogrulama`, `uretim` `.deneme.payandalab.com`. Adres, `plm.payandalab.com`’un gösterdiği adresle aynıdır.

**Kim:** payandalab.com’un DNS panelinde. Antigravity’nin o panele erişimi yoksa kaydı Muhlis girer.

**Doğrulama (sunucuda):**

```
hostname -I
for s in plm cad elektronik yazilim dogrulama uretim; do getent ahostsv4 $s.deneme.payandalab.com | head -1; done
```

Altı satırın her biri `hostname -I`’daki adreslerden birini göstermeli; yayın betiği de aynı denetimi yapar. Sertifika bu adımda alınmaz, 4. adımdaki yayın alır.

## 2. Systemodel girişine deneme dönüş adresi

**Ne:** `payanda-plm` istemcisinin izinli dönüş adreslerine `https://plm.deneme.payandalab.com/auth/callback` eklenir. Var olan `https://plm.payandalab.com/auth/callback` yerinde kalır.

**Nasıl:**

1. **Kontrol et:** mbse-tool `docs/mcp-oauth.md` → “Sign-in clients” bölümündeki yolla istemcinin kayıtlı dönüş adreslerini oku. Deneme adresi zaten varsa bu adımı atla.
2. Aynı bölümdeki komutla (`prisma/oauth-client.ts`) deneme adresini ekle.
3. Komut istemci anahtarını da yeniliyorsa yeni anahtar aynı anda `/etc/payanda/plm-web.env`’e yazılır ve `systemctl restart payanda-plm-web` yapılır. Deneme kendi ortam dosyasını bir sonraki yayında canlınınkinden üretir. Anahtar hiçbir yere yazılmaz.

**Doğrulama:**

- Kayıtta iki dönüş adresi görünür.
- Canlı giriş bozulmadı: tarayıcıda https://plm.payandalab.com → Systemodel ile giriş → plm açılır.
- Deneme girişi 5. adımda denenir, çünkü DNS ve sertifika gerekir.

## 3. Sunucu dışı yedek (restic)

Bugün iki koruma var: aynı diskteki yerel `pg_dump` ve Muhlis’in 16 Aralık’ta açtığı Hetzner sunucu yedeği. Hetzner sunucu yedeği disk ya da sunucu arızasına karşı korur, ama aynı hesaptadır ve sunucu silinince onunla gider. restic kopyası bunların yanında ikinci katmandır: hesap dışında ve şifreli. Ayrıntı: `docs/yedek-ve-geri-yukleme.md`.

### 3a. Hedef seçimi (Muhlis’in kararı, ücretli)

- **Önerilen:** Hetzner Storage Box, sunucudan farklı konumda; en küçük paket yeter.
- **Diğer seçenekler:** S3 uyumlu depo (Backblaze B2 AB bölgesi, Hetzner Object Storage, Cloudflare R2); anahtar yalnızca o kovaya yetkili olmalı.
- Satın alma ve ödeme Muhlis’in kararıdır. Muhlis seçip kutuyu açmadan sonraki adımlara geçilmez.
- Storage Box seçilirse Hetzner Console’da kutunun SSH desteği ve otomatik anlık görüntüleri (snapshot) açılır. Böylece sunucu ele geçirilip restic deposu silinse bile önceki gün kalır.

**Doğrulama:** Muhlis kutunun adını (`<kutu>`) verir; ad sır değildir.

### 3b. SSH anahtarı ve bağlantı (Storage Box hedefinde)

```
ssh-keygen -t ed25519 -N "" -f /root/.ssh/payanda_yedek -C payanda-yedek
chmod 600 /root/.ssh/payanda_yedek
ssh-keyscan -p 23 <kutu>.your-storagebox.de >> /root/.ssh/known_hosts
```

Taranan anahtarın parmak izi Hetzner’in yayımladığıyla karşılaştırılır. Servis ev dizinine yazamadığı için `known_hosts` önceden dolu olmalı. `/root/.ssh/config`’e eklenir:

```
Host payanda-yedek
  HostName <kutu>.your-storagebox.de
  User <kutu>
  Port 23
  IdentityFile /root/.ssh/payanda_yedek
  StrictHostKeyChecking yes
```

Açık anahtar (`payanda_yedek.pub`) kutuya Hetzner’in Storage Box `install-ssh-key` komutuyla ya da Console’dan eklenir. Kutunun parolası gerekirse Muhlis kendisi girer; parola yazılmaz.

**Doğrulama:** `echo ls | sftp -b - payanda-yedek` parola sormadan bağlanır.

### 3c. Ortam dosyası

Parola sunucuda üretilir, ekrana basılmaz:

```
umask 077
P=$(openssl rand -base64 32)
cat > /etc/payanda/backup.env <<EOF
RESTIC_REPOSITORY="sftp:payanda-yedek:/payanda"
RESTIC_PASSWORD="$P"
EOF
unset P
chown root:root /etc/payanda/backup.env && chmod 600 /etc/payanda/backup.env
```

S3 hedefinde depo satırı `s3:https://<uç nokta>/<kova>/payanda` olur, `AWS_ACCESS_KEY_ID` ve `AWS_SECRET_ACCESS_KEY` satırları eklenir (değerler sunucuda girilir).

**Doğrulama:** `stat -c '%U %a' /etc/payanda/backup.env` → `root 600`; `grep -c '^RESTIC_' /etc/payanda/backup.env` → `2`. Dosyanın içeriği ekrana basılmaz.

### 3d. Parolanın ikinci kopyası (Muhlis)

Sunucu kaybolursa yedekler yalnızca bu parolayla açılır. Muhlis kendi SSH oturumunda `sudo grep RESTIC_PASSWORD /etc/payanda/backup.env` ile okuyup parola yöneticisine kaydeder. Antigravity bu komutu çalıştırmaz ve çıktıyı görmez.

**Doğrulama:** Muhlis kaydettiğini söyler.

### 3e. İlk yedek

```
systemctl start payanda-offsite-backup
journalctl -u payanda-offsite-backup -n 30 --no-pager
cat /var/lib/payanda-offsite-backup/son.txt
```

restic yoksa birim ilk çalışmada Ubuntu deposundan kurar; depo ilk çalışmada oluşur. İlk yedek kasanın boyutuna göre uzun sürebilir.

**Doğrulama:**

- `son.txt` içinde `durum=tamam`.
- `( set -a; . /etc/payanda/backup.env; set +a; restic snapshots --host payanda )` → `db` ve `kasa` etiketli iki görüntü.
- `systemctl list-timers payanda-offsite-backup.timer` → sonraki çalışma 04:15 UTC.
- `payanda-deploy status` → “sunucu dışı yedek” satırı artık “yapılandırılmadı” demez.

## 4. Devir belgesini güncelle ve yayını tetikle

`docs/devir/durum.md`’de “Sıradaki adımlar” altındaki sunucu dışı yedek ve deneme ortamı maddelerinin “Elle kalan” kısmı yapılanlarla güncellenir (hedefin türü yazılabilir, sır yazılmaz). Dal, PR, CI yeşilse birleştirme (`CLAUDE.md`). Birleştirme önce denemeye, sonra kendiliğinden canlıya gider. Canlıya almada `provision.sh` DNS’i görür, deneme sertifikasını certbot ile alır ve `deneme.payandalab.https.conf`’u kurar.

**Doğrulama:**

- CI’ın `canli` işinin log’unda “DNS A kaydı bu sunucuyu göstermiyor” UYARI satırı yok.
- Sunucuda `certbot certificates --cert-name plm.deneme.payandalab.com` altı adı listeler.
- `curl -sS -o /dev/null -w '%{http_code}\n' https://plm.deneme.payandalab.com/` → `302` (giriş sayfasına) ya da `200`.

## 5. Deneme sitelerine giriş

Tarayıcıda https://plm.deneme.payandalab.com → Systemodel ile giriş.

**Doğrulama:** dönüş adresi (redirect\_uri) hatası çıkmaz, plm.deneme açılır ve kullanıcı adı görünür; cad.deneme aynı oturumla açılır. Deneme verisi her birleştirmede canlının kopyasıyla yeniden kurulur ve geri yazım kapalıdır; burada yapılan değişiklik kalıcı değildir.

## 6. Geri yükleme denemesi

Actions → restore-test → Run workflow (ya da `gh workflow run restore-test.yml -R mhlscvk/payanda-platform`). Canlıya dokunmaz.

**Doğrulama:** iş yeşil biter, log’da `BAŞARILI` satırı; sunucuda `/var/log/payanda-restore-test.log`.

## 7. Salt okuma kontrolleri (yalnızca raporla, değiştirme)

1. **Systemodel şifre sıfırlama maili:** düzeltme 16 Aralık’ta yayına çıktı (mbse-tool #44), mailin geldiği doğrulanmadı. Muhlis maili aldıysa atla. Almadıysa Systemodel’in uygulama log’unda 16 Aralık’tan beri “Failed to send reset email” satırını ara (Systemodel nasıl çalışıyorsa: `docker logs` ya da `journalctl`). Satır var mı ve hata metni raporlanır; e-posta adresleri ve sırlar çıkarılır. Ayar değişikliği gerekirse önce Muhlis’e sorulur.
2. **Systemodel nginx istek boyutu:** iş ağında diyagram HTTPS’e düşüyor (mbse-tool #45, `POST /api/diagram/render`). `nginx -T 2>/dev/null | grep -n -E 'server_name|client_max_body_size'` ile systemodel.com bloğunda `/api/` için sınır okunur; yazılmamışsa nginx varsayılanı 1 MB’dir. Değer raporlanır, değiştirilmez (gerekirse mbse-tool PR’ı).
3. **Hetzner sunucu yedeği:** Hetzner Console → sunucu → Backups etkin ve en az bir yedek var. Antigravity’nin Console erişimi yoksa Muhlis bakar.

## Muhlis’in kararına kalanlar (bu yönergede yapılmaz)

- **Yedek hedefinin satın alınması:** 3a.
- **`canliya-al` dalı:** artık hiçbir şey tetiklemiyor; GitHub → Branches’tan silinebilir.
- **Senkron için ayrı hizmet token’ı:** bugün senkron Muhlis’in `sysml-api:read` token’ıyla okuyor ve sağlıklı. Yalnızca gerekirse; yeni token öncesi Muhlis’e sorulur.
- **Denemeye ayrı okuma belirteci:** isteğe bağlı; önce `deneme.sh` için PR gerekir.

## Teslim

Bitince Muhlis’e sırsız kısa rapor: her adımın doğrulama sonucu, atlanan ve yarım kalan adımlar.
