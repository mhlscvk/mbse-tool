# Teslim raporu: Payanda GitHub uygulaması ve küçük sunucu temizliği

Tarih: 2026-12-12 · Uygulayan: Claude Code (Muhlis'in bilgisayarından) · Brief: `altyapi/github-app-kurulum-brief.md` · Sunucu commit'i: `469f8df` (#53)

Bu raporda sır yok: özel anahtar, istemci sırrı ve token hiçbir yere yazılmadı.

## Özet

| Adım | Sonuç |
| --- | --- |
| 1. GitHub App oluşturma | Tamam (manifest akışıyla; aşağıya bakın) |
| 2. Özel anahtar sunucuda | Tamam: `/etc/payanda/github-app.pem` root 0600 |
| 3. env değerleri | Tamam: `PAYANDA_GITHUB_APP_ID`, `PAYANDA_GITHUB_APP_SLUG` |
| 4. Yeniden başlatma ve doğrulama | Tamam |
| 5. Uçtan uca deneme | Tamam: depo özel, DA-0009 bağlantısı hatasız sürüyor |
| 6. `/root/live-sync.env.bak` | Silindi (`shred -u`, içeriği okunmadan) |

## 1. GitHub uygulaması

- **App ID:** `6179776`
- **Kısa ad:** `payanda-lab` (https://github.com/apps/payanda-lab), görünen ad `Payanda Lab`
- **Sahibi:** `mhlscvk`
- **Kurulabilirlik:** Any account (`public: true`)
- **Depo izinleri:** Contents: Read-only, Metadata: Read-only. Başka izin yok; Organization/Account izni yok.
- **Webhook:** kapalı (`active: false`), olay aboneliği yok.
- **Setup URL:** `https://elektronik.payandalab.com/kartlar/bagla`; "Redirect on update" kapalı. Kurulumda OAuth istenmiyor, callback URL yok.

**Yöntem (sapma):** Chrome eklentisi bağlı olmadığı için uygulama elle form doldurularak değil, GitHub'ın **App manifest** akışıyla oluşturuldu:
1. Yerelde çalışan küçük bir betik, yukarıdaki ayarlarla manifest formunu tarayıcıya gönderdi. Muhlis yalnızca "Create GitHub App" ve "Install" düğmelerine bastı.
2. GitHub'ın döndürdüğü tek kullanımlık kod `POST /app-manifests/{code}/conversions` ile değiştirildi.
3. Yanıttaki özel anahtar bellekten doğrudan `ssh` girdisine verildi ve sunucuda `umask 077` ile yazılıp yerine taşındı.
4. Anahtar yerel diske, İndirilenler'e ya da sunucunun `/tmp`'sine hiç düşmedi; ekrana basılmadı.

Yanıttaki istemci sırrı ve webhook sırrı hiçbir yere kaydedilmedi (kod bunları kullanmıyor).

## 2–4. Sunucu

```
-rw------- 1 root        root        1679 Dec 12 08:01 /etc/payanda/github-app.pem
-rw------- 1 payanda-web payanda-web 1679 Dec 12 08:01 /run/payanda-cad-agent/github-app.pem
```

- `/etc/payanda`: 750 `root:payanda`, değişmedi.
- `/etc/payanda/plm-web.env`: `payanda-web` 0600 korundu. Yalnızca iki satır eklendi; diğer satırlara dokunulmadı.
- `systemctl restart payanda-cad-agent payanda-plm-web`: ikisi de `active`.
- journal:
  ```
  Dec 12 07:59:59 … GitHub uygulaması: yok; yalnızca herkese açık depolar        (deploy sonrası, anahtar yokken)
  Dec 12 08:01:27 … GitHub uygulaması: yapılandırıldı; özel depolar okunabilir  (yeniden başlatma sonrası)
  ```
- `curl -sI https://plm.payandalab.com/`: `HTTP/1.1 302 FOUND`.
- Payanda MCP `get_status` → `"github_app": {"app_id": true, "install_url": "https://github.com/apps/payanda-lab/installations/new"}`.

## 5. Uçtan uca deneme

- **Kurulum:** kurulum kimliği `191955321`, hesap `mhlscvk`, izinler `contents: read`, `metadata: read`.
  - **Sapma:** kurulum "All repositories" seçimiyle yapıldı. Brief "yalnızca `sensorpod-elektronik`" diyordu; ekran `sensorpod-elektronik` seçili açılmıştı.
  - Etkisi sınırlı: ajan token'ı her seferinde yalnızca bağlı depo için ve salt okuma olarak ister.
  - En az yetki için önerilen: https://github.com/settings/installations/191955321 → "Only select repositories" → `sensorpod-elektronik`.
- **Görünürlük:** Muhlis onayıyla `mhlscvk/sensorpod-elektronik` **özel** yapıldı (`gh api -X PATCH … visibility=private`). Sunucudan kimliksiz `git ls-remote` artık reddediliyor (`could not read Username`).
- **Bağlantı:** `thread.git_link` #1 (`sensorpod-elektronik` / `SensorBoardPCB`) depo özel olduktan sonraki iki denetimde de sorunsuz: `state = active`, `last_commit = 76cf7e0`, `last_error` boş (08:02:32 ve 08:04:33 UTC).
- **journal:** 08:01'den beri erişim hatası yok.

## 6. Temizlik

- `/root/live-sync.env.bak`: `shred -u` ile silindi; içeriği okunmadı ya da kopyalanmadı. Asıl `/etc/payanda/live-sync.env` yerinde.
- Yerel `.pem` kopyası yok: İndirilenler, Masaüstü ve geçici dizinlerde arandı, 0 sonuç. Sunucunun `/tmp`'sinde de `.pem` yok.

## Sorunlar ve sapmalar

1. Uygulama, elle form doldurularak değil manifest akışıyla oluşturuldu. Sonuç brief'teki ayarlarla aynı; anahtar hiç indirilmediği için silinecek yerel kopya oluşmadı.
2. Kurulum "All repositories" yapıldı (yukarıda). İsteğe bağlı olarak "Only select repositories"e çevrilebilir.
3. Elektronik kart sayfası tarayıcıda açılarak bakılmadı (Chrome eklentisi bağlı değildi). Sayfadaki bağlantı hatası `git_link.last_error`'dan gelir; o alan boş.
