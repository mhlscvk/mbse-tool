# Systemodel CI/CD: teslim raporu (mobil altyapı brief'i §2–§6 ve ekler)

Tarih: 2026-12-05, son güncelleme 2026-12-06 · Production: `dee8ec9` · Depolar: `mhlscvk/mbse-tool`, `mhlscvk/payanda-platform`

## Özet
- `master`'a birleştirilen her değişiklik test edilip derleniyor, ardından otomatik deploy ediliyor.
- Sağlık kontrolü başarısız olursa sunucu kendiliğinden önceki sürüme dönüyor ve iş kırmızı bitiyor. Bildirim telefona düşüyor.
- Geri alma tatbikatla kanıtlandı. Tatbikat boyunca site kesilmedi.

## İş akışları
| Dosya | Tetikleyici | Ne yapar |
|---|---|---|
| `.github/workflows/ci.yml` → `test` | PR + master push | api, diagram, lsp, web için `tsc --noEmit`; api, diagram, web testleri |
| `ci.yml` → `build` | PR + master push | Bütün paketleri production'daki gibi derler (landing ve payanda-lab dahil); deploy betiklerinin sözdizimini kontrol eder |
| `ci.yml` → `pilot` | PR + master push | Sabitlenmiş pilotu sha256 doğrulamasıyla indirir, sarmalayıcıyı derler, pilotu başlatıp `smoke.mjs`'i koşar |
| `ci.yml` → `secrets` | PR + master push | Yeni commit'lerin eklenen satırlarında sır taraması (`scripts/secret-scan.mjs`, PR #15) |
| `ci.yml` → `deploy` | Yalnızca master push, dört kontrol yeşilse | `production` ortamında SSH ile deploy |
| `.github/workflows/rollback.yml` | Elle (`workflow_dispatch`, commit parametresi) | Production'ı master'daki herhangi bir commit'e taşır |

- **CI'de hata yutulmuyor:** Önceden api-server tip hatalarını gizleyen `npx tsc || true` kaldırıldı.
- **Sunucu tarafı akış:**
  - Deploy anahtarı `command="/usr/local/sbin/systemodel-deploy",restrict` ile kısıtlı.
  - Sarmalayıcı yalnızca üç komut kabul ediyor: `deploy <sha>`, `rollback <sha>` ve `status`. Bir kilit alıyor ve commit'in master'da olduğunu doğruluyor.
  - Ardından `scripts/ci/server-deploy.sh`'ı origin/master'dan çalıştırıyor.
- **`server-deploy.sh`:**
  - Yalnızca değişen paketleri derleyip yeniden yüklüyor.
  - Web istemcisi yan klasörde derlenip yerine konuyor, bu yüzden site kesilmiyor.
  - Ardından `/ready` uç noktalarını ve `scripts/health-check.sh`'ı çalıştırıyor. Hata olursa önceki commit'e dönüyor.
  - Log: `/var/log/systemodel-deploy.log`.
- **Dal koruması (`master`):**
  - PR zorunlu; `test`, `build`, `pilot` ve `secrets` yeşil olmadan birleştirme yok.
  - Force push ve dal silme yok.
  - Kurallar yöneticilere de uygulanıyor.
- **PR şablonu:** `.github/pull_request_template.md` (özet, testler, deploy etkisi, geri alma).

## Sırlar (yalnızca ad ve konum)
- GitHub ortamı `production` (yalnızca `master` dalından kullanılabilir): `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_HOST`.
- Sunucu: `/root/.ssh/authorized_keys` → `systemodel-ci-deploy` anahtarı (komut kısıtlı). Eklemeden önce yedek alındı.
- Gizli anahtarın yerel kopyası silindi.
- `INTERNAL_API_TOKEN` gibi değerler sunucudaki `.env` dosyalarında kalıyor.

## Kanıt
- **İlk otomatik deploy:** PR #3 → `cb3482a`, yeşil.
- **Elle geri alma iş akışı:** Production önce `e88858a`'ya, sonra yeniden `b4ff1a4`'e taşındı; ikisi de yeşil.
- **Otomatik geri alma (PR #9 → `849a35b`, sağlık kontrolü kasıtlı olarak bozuldu):**
  ```
  deploy: b4ff1a4 -> 849a35b
  Rollback drill ... FAIL (intentional)
  HEALTH CHECK FAILED
  FAILED at 849a35b: moving production back to b4ff1a4
  ALL CHECKS PASSED
  ROLLED BACK: production runs b4ff1a4 again and is healthy
  exit code 1   (iş kırmızı)
  ```
- **Tatbikatın kapanışı:** PR #10 → `c1fb859`, yeşil deploy. Sunucu `c1fb859`'da, çalışma ağacı temiz.
- **Erişilebilirlik:** İki tatbikat penceresinde 2 saniyede bir ölçüldü. Ana sayfa ve `/api/health`, 153 ölçümün hepsinde `200` döndü.

## Notlar
- **Arka arkaya birleştirme:** Kısa aralıkla birleştirilen PR'larda GitHub, bekleyen eski deploy koşusunu iptal eder; yalnızca son commit deploy edilir. İlk tatbikatta (#7) bu oldu.
- **İlk tatbikat kontrolü:** `302` döndüren bir adresi kontrol ediyordu ve `curl -f` bunu başarı saydı. Koşulsuz başarısız olan bir kontrolle (#9) tekrarlandı.
- **Migration'lar yalnızca ileri gider:** Geri alma şemayı geri çevirmez, bu yüzden migration'lar eklemeli olmalı. `CLAUDE.md` → Deployment → CI/CD bölümünde yazıyor.
- **Güvenlik olayı:** Tatbikat hazırlığında bir `git commit -a`, yerel `.claude/settings.local.json` dosyasını açık depoya push etti (kapatılan PR #4, dal silindi). Dosyada yerel geliştirme veritabanına ait bir `mcp_` token'ı vardı.
  - Token production'da yoktu. Yerel veritabanında iptal edildi.
  - Dosya artık depoda izlenmiyor (PR #6).
  - Bundan sonra commit'lere yalnızca belirli dosyalar ekleniyor.
- `scripts/deploy.sh` (eski elle deploy betiği) PR #17 ile depodan ve sunucudan kaldırıldı. Deploy yalnızca CI'dan yapılıyor.

## Brief durumu
Brief'in bütün maddeleri tamamlandı:
- §1: claude.ai uzak bağlantısı (OAuth) ve `sysml_api_get`.
- §2–§4: CI, otomatik deploy ve geri alma, dal koruması (bu rapor).
- §5: bulut oturumu hazırlığı (PR #14).
- §6: `payanda-platform` deposu.
- Kabul testinden: pilot hataları `get_diagnostics`'te (PR #11), pilot indeks bozulması düzeltildi (PR #12), TR örneklerindeki `paralel` hatası düzeltildi (PR #13).

## Ek: §5 ve §6 (2026-12-05)
- **§5, bulut oturumu hazırlığı (PR #14):**
  - `scripts/dev-setup.sh` temiz bir klonu Docker, veritabanı ya da `.env` olmadan hazırlıyor. `--check` typecheck'i ve testlerin hepsini de çalıştırıyor; `--pilot` pilotu indirip derliyor.
  - GitHub'dan yeni bir klonda denendi: 105 saniye, 1360 testin hepsi geçti.
  - CI'nın `test` işi artık bu betiği çalıştırıyor.
  - `CLAUDE.md`'ye "Working in this repo" bölümü eklendi: kurulum, testler, git ve PR kuralları, sır kuralı, kodlama kuralları.
- **§6, Payanda deposu:** https://github.com/mhlscvk/payanda-platform (özel, varsayılan dal `main`, yalnızca `README.md` ve `.gitignore`).
  - Claude GitHub uygulamasının erişimini Muhlis GitHub ayarlarından verdi. Bulut oturumu depoyu doldurmaya başladı (PR #1 birleşti).
  - Dal koruması ve depo kuralları (rulesets) ücretsiz planda özel depolarda kullanılamıyor ("Upgrade to GitHub Pro or make this repository public"). Karar: olduğu gibi bırakıldı; PR kuralı README'de yazılı.

## Ek: sır taraması (2026-12-05)
- **Neden:** GitHub push protection yalnızca bilinen sağlayıcıların token biçimlerini tanıyor; Systemodel'in `mcp_`/`smo_` token'larını tanımıyor. Özel `payanda-platform`'da ise ücretsiz planda hiç açılamıyor.
- **`scripts/secret-scan.mjs`** (bağımlılık yok):
  - Yakaladıkları: Systemodel `mcp_`/`smo_` token'ları, özel anahtarlar, GitHub/Anthropic/OpenAI/Google/AWS/Slack/Stripe anahtarları, şifre içeren veritabanı adresleri.
  - İçerikten bağımsız engellenen dosyalar: `.env`, `.claude/settings.local.json`, anahtar ve sertifika dosyaları.
  - Bulguları yalnızca maskelenmiş önekle yazıyor. Zararsız test fikstürleri `secret-scan:allow` ile işaretleniyor.
- **`mbse-tool` (PR #15):** pre-commit hook taramayı testlerden önce çalıştırıyor; CI `secrets` işi zorunlu kontrol ve deploy'un şartı.
- **`payanda-platform` (PR #2):** aynı tarayıcı; her PR'da ve `main`'e her push'ta çalışıyor. Dal koruması olmadığı için engellemez, uyarır: `main`'de kırmızı koşu, sırrın GitHub'a ulaştığı ve değiştirilmesi gerektiği anlamına gelir.
- **Kalibrasyon:** sızan `e803f07` commit'ini yakaladı; sahte token ve `.env` içeren commit'i durdurdu; bugünkü ağaç temiz.
- **Bulgu:** `.mcp.json` Mart'tan beri açık depoda bir `mcp_` token'ı içeriyordu. Token ne production'da ne yerel veritabanında var (ölü). Değer `${SYSTEMODEL_MCP_TOKEN}` ortam değişkeniyle değiştirildi.

## Ek: MCP oturumu yeniden başlatmadan sonra kopuyordu (PR #16, 2026-12-05)
- **Belirti:** Deploy ya da `pm2 reload` sonrasında claude.ai bağlantısı `400 Bad Request: Server not initialized (-32000)` ile kalıcı olarak kopuyordu.
- **Neden:** MCP oturumları api-server'ın belleğinde tutuluyor. Tanınmayan bir `Mcp-Session-Id` yeni, başlatılmamış bir oturuma düşüyor ve 400 alıyordu.
- **Düzeltme:** MCP Streamable HTTP spesifikasyonuna uygun olarak tanınmayan ya da süresi dolmuş oturum kimliği POST, GET ve DELETE'te `404` + `{"code":-32001,"message":"Session not found"}` alıyor. İstemci 404'te kendiliğinden yeni `initialize` yapıyor. 401 kontrolü hâlâ önce.
- **Birim testi:** `routes/mcp.session.test.ts` (5 test, gerçek HTTP ve SDK transport'u). Eski koda karşı "expected 400 to be 404" ile kırmızı.
- **Production senaryosu:** `https://systemodel.com/mcp` üzerinden oturum açıldı, `pm2 reload api` (pid değişti, 2 sn'de hazır), eski oturum `404`, yeni `initialize` sonrası `list_projects` `200`. Test token'ı yalnızca sunucuda üretildi (10 dk JWT), yazdırılmadı, geçici dosyalar silindi.
- **claude.ai:** reload sonrasında Muhlis bağlantıyı yeniden kurmadan projeleri listeletti; çalıştı.

## Ek: temizlik (2026-12-05)
- Tatbikat dalları ve birleşmiş PR dalları silindi (`mbse-tool` 14, `payanda-platform` 2). İki depoda da yalnızca varsayılan dal kaldı.
- "Automatically delete head branches" iki depoda da açık.
- Eski `claude/onedrive-local-integration-GtEz8` dalı (master'da olmayan commit yoktu) silindi; onu hedefleyen `scripts/deploy.sh` PR #17 ile kaldırıldı. Deploy yeşil (`dee8ec9`).
- Yerel `.claude/settings.local.json` diskte yok; yedeği tutan `drill/rollback-break` dalı silindi (Muhlis kararı Claude Code'a bıraktı; yedek iptal edilmiş token'ı da içeriyordu). Claude Code izinleri kullanırken yeniden birikecek.
