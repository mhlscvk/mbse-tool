# Antigravity brief'i: Payanda GitHub uygulaması ve küçük sunucu temizliği

Tarih: 2026-12-12 · Hazırlayan: claude.ai (mobil) · Uygulayan: Antigravity Claude · Sunucu: Systemodel/Payanda sunucusu · Depo: `mhlscvk/payanda-platform`

## Bağlam

elektronik.payandalab.com'da kart ve yazılım depoları Git bağlantısıyla okunuyor; şimdiye kadar yalnızca herkese açık depolar destekleniyordu. PR #53 özel depo desteğini ekliyor:

- Sunucu tasarım ajanı (`payanda-cad-agent`) bir **GitHub App** ile, depo başına kısa ömürlü, salt okuma kurulum token'ı alıyor.
- Kod hazır. Eksik olan elle yapılacak işler: uygulamayı GitHub'da oluşturmak, özel anahtarı sunucuya yerleştirmek ve iki sır olmayan değeri env dosyasına yazmak.
- Ayrıntılı tasarım: depoda `docs/sunucu-kurulumu.md` → "GitHub uygulaması".

## Değişmez kurallar

- **Hiçbir sır yazılmaz:** özel anahtar (`.pem`), anahtar içeriği, istemci sırrı ya da token. Sohbete, rapora, commit'e, PR'a, log'a ya da başka bir dosyaya girmez. Anahtar yalnızca aşağıdaki tek konumda durur.
- **Muhlis'ten token, parola ya da anahtar istenmez.** GitHub girişi gerekiyorsa Muhlis kendi tarayıcısında giriş yapar; değerleri kimse okumaz, yazmaz.
- **Sır olmayanlar raporlanabilir:** App ID (sayı) ve kısa ad (slug) sır değildir.
- Depoda değişiklik gerekmez. Gerekirse dal + PR açılır; `main`'e doğrudan push yapılmaz.

## 1. GitHub App'i oluştur

GitHub'da `mhlscvk` hesabıyla: Settings → Developer settings → GitHub Apps → New GitHub App.

| Alan | Değer |
| --- | --- |
| GitHub App name | `Payanda Lab` (alınmışsa `Payanda Lab Git`; kısa adı not et) |
| Homepage URL | `https://payandalab.com` |
| Callback URL | boş; "Request user authorization (OAuth) during installation" kapalı |
| Setup URL | `https://elektronik.payandalab.com/kartlar/bagla` ("Redirect on update" kapalı) |
| Webhook | **Active kutusu kapalı** (webhook yok) |
| Repository permissions | **Contents: Read-only**, **Metadata: Read-only** (zorunlu). Başka hiçbir izin yok |
| Organization / Account permissions | hiçbiri |
| Where can this GitHub App be installed? | **Any account** (müşteriler kendi hesaplarına kuracak) |

Oluşturduktan sonra:

- **App ID** ve kısa adı (adres çubuğundaki `github.com/apps/<kısa ad>`) not et.
- "Generate a private key" ile bir `.pem` indir.

## 2. Özel anahtarı sunucuya yerleştir

1. `.pem` dosyasını sunucuya `/etc/payanda/github-app.pem` olarak kopyala (scp; aracı dosya bırakmadan).
2. İzinler: `chown root:root`, `chmod 600`. `/etc/payanda` dizininin izinleri değişmez (750 `root:payanda`).
3. İndirilen yerel `.pem`'i ve varsa geçici kopyaları **güvenli biçimde sil**: İndirilenler, çöp kutusu ve sunucudaki `/tmp`. Başka yerde yedek tutulmaz; anahtar kaybolursa GitHub'da yenisi üretilir.

## 3. Sır olmayan değerleri env dosyasına yaz

`/etc/payanda/plm-web.env` dosyasına (sahibi `payanda-web`, 0600; izinler korunur) iki satır ekle:

```
PAYANDA_GITHUB_APP_ID=<App ID>
PAYANDA_GITHUB_APP_SLUG=<kısa ad>
```

Dosyadaki diğer satırlara dokunma; dosyanın içeriğini rapora yazma.

## 4. Servisleri yeniden başlat ve doğrula

PR #53 `main`'e birleştirilmiş olmalı; deploy yeni birim dosyasını kurar. Birleştirilmemişse dur ve raporla.

```
systemctl restart payanda-cad-agent payanda-plm-web
journalctl -u payanda-cad-agent -n 30 --no-pager | grep "GitHub uygulaması"
ls -l /etc/payanda/github-app.pem /run/payanda-cad-agent/github-app.pem
```

Beklenen:

- Log satırı: `GitHub uygulaması: yapılandırıldı; özel depolar okunabilir`.
- Anahtar dosyaları:
  - `/etc/payanda/github-app.pem`: 0600 `root`.
  - `/run/payanda-cad-agent/github-app.pem`: 0600 `payanda-web`.
- `curl -sI https://plm.payandalab.com/` 200 ya da 302 döner.

## 5. Uçtan uca deneme (Muhlis onayıyla)

Örnek kart deposu `mhlscvk/sensorpod-elektronik` şu an herkese açık ve Payanda'da DA-0009'a bağlı. Gerçek bir özel depo denemesi için:

1. Uygulamayı `mhlscvk` hesabına kur: Install → "Only select repositories" → yalnızca `sensorpod-elektronik`.
2. **Muhlis onaylarsa** depoyu özel yap (Settings → Change visibility → Private). Bu adım geri alınabilir; onay yoksa atla ve raporda belirt.
3. 2–3 dakika bekle, sonra kontrol et:
   - `journalctl -u payanda-cad-agent --since "-5 min" --no-pager | grep -i "git bağlantısı\|GitHub uygulaması"` erişim hatası göstermiyor.
   - https://elektronik.payandalab.com/kartlar sayfasında SensorBoardPCB bağlantısında hata yok.

## 6. Küçük temizlik

- `/root/live-sync.env.bak` dosyasını sil (içeriğini okuma, kopyalama).

## Teslim raporu

`altyapi/github-app-kurulum-teslim-raporu.md` olarak, sır içermeden:

- App ID, kısa ad, kurulabilirlik (Any account) ve verilen izinlerin listesi.
- `ls -l` çıktıları (iki `.pem` yolu; içerik yok) ve journal satırı.
- Uygulamanın hangi hesaba ve hangi depolara kurulduğu; `sensorpod-elektronik`'in son görünürlüğü.
- `/root/live-sync.env.bak` silindi mi.
- Yerel `.pem` kopyalarının silindiğinin teyidi.
- Sorunlar ve sapmalar.
