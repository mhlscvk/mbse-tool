# Durum Brief'i · etkilesim.systemodel.com

**Tarih:** 2026-11-01 · **Hazirlayan:** Claude (Sonnet 5) · **Sahibi:** Muhlis Cevik

Bu dosya, `etkilesim` projesini devam ettirecek baska bir Claude konusmasina (veya ileride kendime) hizli baglam vermek icin yazildi. Orijinal spec: `C:\SysteModel\etkilesim\BRIEF_etkilesim_systemodel.md`.

## Ne yapildi (ozet)

Brief'teki MVP sifirdan insa edildi, Docker'a alindi, GitHub'a push edildi ve Hetzner VPS'de canliya cikti.

- **Kod:** `C:\SysteModel\etkilesim` — **kendi ayri git repo'su** (mbse-tool/systemodel repo'suyla hicbir iliskisi yok, ayri `.git`).
- **GitHub:** `https://github.com/mhlscvk/etkilesim` (private).
- **Production:** `https://etkilesim.systemodel.com` — Hetzner VPS (65.109.134.254), Docker container, Nginx reverse proxy + Let's Encrypt TLS (certbot, otomatik yenileme kurulu, sertifika 2027-01-30'da bitiyor).
- **Yerel test:** Docker Desktop ile `docker compose up -d`, `http://localhost:3010`.

## Mimari (tek bakista)

- Node 22 + Express + `better-sqlite3` (WAL) + `zod` + `helmet` + `express-rate-limit`. Framework'suz vanilla JS frontend (build adimi yok), 2s polling.
- 6 soru turu (`src/types/*.js`): `single`, `wordcloud`, `multi_item`, `open`, `dots`, `quiz` — her biri `validate/score/aggregate` export eder, `src/types/index.js` registry'si dispatch eder. Yeni tur eklemek = yeni dosya + registry'ye 1 satir.
- 3 ekran: `/` (katilimci, mobil), `/ekran` (projeksiyon, admin oturumu gerekir), `/admin` (yonetici paneli). Hepsi `public/` altinda, ortak `public/dom.js` ile (innerHTML YOK, hepsi textContent/CSSOM).
- DB semasi: `training` → `session` → `question` → `response`, `participant`. Element degil **soru bazli** faz akisi: `session.phase` = `waiting | answering | closed | reveal`.
- Admin oturumu **bellek ici** (in-memory Map, `src/lib/admin-sessions.js`) — container/process restart olunca admin yeniden login olmali. Bu kasitli bir basitlik, kalici bir oturum tablosu yok.

## Brief'ten sapmalar (onemli, neden)

1. **Node 20 LTS yerine Node 22 LTS.** `better-sqlite3@13.x` Node ≥22 gerektiriyor (Node 20'de prebuilt binary segfault veriyordu — hem bu makinede hem Docker'da dogrulandi). `package.json` `engines` ve `Dockerfile` (`node:22-alpine`) buna gore ayarlandi.
2. **PM2 yerine Docker (hem yerel hem prod).** Kullanici tercihiyle: `Dockerfile` (multi-stage, non-root user icinde calisir) + `docker-compose.yml`. Prod'da `/opt/etkilesim/docker-compose.yml`, named volume `etkilesim-data:/data` ile SQLite kalici. Mevcut `ecosystem.config.cjs`'e (api/diagram/lsp) **dokunulmadi**, etkilesim onun disinda.
3. **CSP `upgrade-insecure-requests` gotcha'si.** `PUBLIC_URL` https degilken (yerel/Docker testi, TLS onde proxy yok) bu direktif + HSTS kapatiliyor (`src/app.js`, `isHttps` kontrolu) — aksi halde gercek tarayicida ayni-origin fetch'ler olmayan bir https port'a yukseltilip uygulama tamamen calismaz hale geliyordu. Curl ile bu hic fark edilmiyordu (CSP sadece tarayicida uygulanir).
4. **Admin panel UX duzeltmeleri:** Oturum "Ac" (PIN uret) ile soru bazinda "Soruyu ac" farkli islemler — ilk kullanimda kullanici bunu karistirdi (soru hic acilmiyordu cunku kontrol paneline girip soru secilmemisti). Kontrol paneli ilk acildiginda artik otomatik ilk soruyu seciyor; aksiyon butonlari artik SADECE o faza gecildikten SONRA mavi oluyor (tiklanabilir oldugu icin degil); tum admin mutasyonlari artik `action()` sarmalayicisindan geciyor ve basarisiz istekler (orn. adres cubugunda `localhost` yerine `127.0.0.1` kullanimi → CSRF Origin 403) artik sessiz kalmiyor, panelin ustunde hata metni olarak gosteriliyor.

## Erisim bilgileri (degerler burada YOK — konumlari)

- **Production ADMIN_TOKEN:** `/opt/etkilesim/.env` (sunucuda, `chmod 600`). Yerel test token'i `C:\SysteModel\etkilesim\.env` icinde (gitignore'lu, repoya hic girmedi).
- **SSH:** `root@65.109.134.254` (ayni Hetzner VPS, systemodel.com ile paylasimli — ama tamamen ayri process/port/DB).
- **DNS:** Cloudflare (`systemodel.com` zone), `etkilesim` A kaydi → `65.109.134.254`, proxy kapali (DNS-only).

## Test durumu

- 11 `node:test` birim testi (`npm test`, soru turu modulleri + CSV escape + token guvenligi) — hepsi geciyor.
- Brief §11 kabul testlerinin tamami curl ile manuel dogrulandi (PIN brute-force 100 deneme, XSS payload, quiz sure dolumu + `/api/state` sizdirmama, reveal-oncesi gizlilik, CSV formul-injection, 20 esanli katilimci/ayni IP, import siralamasi) — hem yerelde hem prod'da tekrarlandi.
- **Yapilmayan:** Gercek tarayicida gorsel/manuel QA (mobil + projeksiyon). Chrome uzantisi bu oturumlarda hic baglanmadi, bu nedenle hic denenmedi — iddia edilmiyor.

## Yedekleme ve veri saklama (kuruldu)

- `scripts/backup.sh`: `docker compose exec` ile container icine girip better-sqlite3'un `.backup()` API'siyle `/backups` (host bind mount `./backups:/backups`) altina tarihli kopya yazar, 90 gunden eskileri siler.
- `scripts/purge.sh`: container icinde `scripts/purge.js`'i calistirir, `purge_after` gecmis egitimleri siler (brief §7).
- Prod crontab (`root@65.109.134.254`): `0 23 * * *` backup, `0 2 * * *` purge; loglar `/var/log/etkilesim-backup.log` ve `/var/log/etkilesim-purge.log`.
- **Onemli kurulum notu:** native Linux host'ta `backups/` dizini container'daki non-root kullanicinin UID:GID'ine (`100:101`) `chown` edilmeli, aksi halde yedek yazma `SQLITE_CANTOPEN` ile patlar (prod'da bu sekilde duzeltildi). Docker Desktop (Windows/Mac) bind mount'larinda bu sorun cikmiyor.

## Duzeltme turu 1 (2026-11-01 akşam, canli prova bulgulari — `BRIEF_etkilesim_duzeltme_1.md`)

Gercek kullanimda (3 sekme, ayni IP) 4 kritik bug bulundu ve duzeltildi:
1. Katilimci formu her 2s yoklamada tamamen yeniden kuruluyordu, yazilan/secilen deger siliniyordu → artik yalniz `question.id`/`phase` degisince yeniden kuruluyor (`public/app.js`).
2. `adminLoginLimiter`, `app.use('/admin/api', limiter, router)` prefix eslesmesi yuzunden **TUM** admin isteklerine uygulaniyordu (router hangi path'i yanitlayacagindan ONCE calisiyordu) — 3 sekmeli normal kullanim 20/dk limitini hemen tuketip 429 veriyordu. Limiter artik sadece `/login` route'una bagli; `trust proxy` + token-bazli limitler eklendi.
3. Grup puani cevap verilir verilmez goruluyordu (dogru cevabi ele veriyordu) → artik sadece `question.revealed_at` set edilmis sorularin puani sayiliyor (migration 002).
4. Aciklanmis (revealed) bir soru sessizce yeniden acilabiliyordu → artik 409 ile reddediliyor, yeni `/reset` endpoint'i + admin panelinde onayli buton ile cevaplar silinip yeniden denenebiliyor.

Ayrica: quiz geri sayimi (`deadline` alani), moderasyon listesi otomatik yenileme, projeksiyon okunabilirligi (buyuk font + yuzde + kategoriye gruplu acik uclu cevaplar), tum soru turlerinde gonderim onayi, PIN/takma ad formlari Enter ile gonderiyor, takma ad tekilligi Turkce kucuk harfe gore (`nickname_normalized`, "Muhlis"≠"muhlis" sorunu cozuldu), tum arayuz metni duzgun Turkce aksanla, yedek saklama 30 gune cekildi.

**Deploy sirasinda cikan ayri bir sorun (kendi kendine cozulmedi, elle duzeltme gerekti):** migration 002'nin `ALTER TABLE`'lari prod'da basariyla calisti ama `CREATE UNIQUE INDEX`, rehearsal sirasinda kaydedilmis cakisan takma adlar ("Muhlis"/"muhlis") yuzunden basarisiz oldu; migration `_migrations` tablosuna hic yazilmadigi icin her restart'ta TUM dosya yeniden calisip "duplicate column" hatasiyla sonsuz crash-loop'a giriyordu. Kullanicinin onayiyla rehearsal test verisi tamamen silindi, migration elle tamamlanip kaydedildi. **Kalici duzeltme:** `db.js` artik her migration dosyasini `db.transaction()` icinde calistiriyor — bir ifade basarisiz olursa o dosyanin TUMU geri aliniyor, bir daha "yari uygulanmis" durumuna dusulmez.

## Duzeltme turu 2 (2026-11-01 21:25 prova, ince ayarlar — `BRIEF_etkilesim_duzeltme_2.md`)

1. tur duzeltmeleri gercek telefonla dogrulandi (taslak koruma, 429 yok, geri sayim, puan gizliligi, reveal re-open blok, moderasyon auto-refresh - hepsi calisiyor onaylandi). Bu turda 4 ince ayar:
1. Kelime bulutunda Enter gondermiyordu → `<form>` icine alindi (PIN/profil gibi), Enter ile gonderiyor.
2. Projeksiyon 1080px'e sigmiyordu: `multi_item` artik tek satirda yiginli (stacked) renkli bar + legend (eskiden 6 oge x 3 bar-row = 2290px); quiz sonucu + puan tablosu artik yan sutun (`.reveal-columns`); sayfa onceki sorudan kalan scrollY'yi koruyup basligi kesiyordu → her render'da `scrollTo(0,0)`; genel satir araliklari sikilastirildi (bar-label/value 36px validated boyutu korunarak sadece margin/track kucultuldu).
3. "Sure doldu" ile "...degistirebilirsiniz" metni celisiyordu → cevap verilmisse "Cevabınız kaydedildi." olarak guncelleniyor.
4. Moderasyon panelinde onayli cevabin kategori etiketi hep "(kategori yok)" gosteriyordu (dinamik `<option>` uzerinde `selected` attribute guvenilir degil) → select'in `.value`'su direkt atanıyor, duzeldi.

## Bilinen eksikler / sonraki adimlar

- Admin oturumu bellek ici oldugu icin container restart'ta herkes yeniden login olmali — kucuk bir sinif kullanimi icin kabul edilebilir, ama bilinmeli.
- Projeksiyonun yeni yerlesimi (stacked bar, yan sutun) henuz gercek 1920x1080 ekranda piksel olarak dogrulanmadi — bir sonraki provada kontrol edilmeli.
- Gercek cihazda (iOS Safari / Android Chrome) ve 1920x1080 projeksiyonda gorsel kontrol hic yapilmadi — Chrome uzantisi hic baglanmadi, bu nedenle hic denenmedi, iddia edilmiyor. Bir sonraki prova gercek telefonla tekrarlanmali (brief'in son maddesi).
- `ders1_sorular.json` disinda baska ders (D2...D12) soru seti henuz yok — gelecek derslerde aynı import formatiyla eklenecek.
- Production ADMIN_TOKEN bu tur sirasinda rotate edildi (eskisi sohbete yazilmisti) — yeni deger `/opt/etkilesim/.env`'de, chat'e tekrar yazilmamali.
