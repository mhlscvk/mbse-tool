# Brief: Mobil yönetilebilir geliştirme altyapısı (tek seferlik kurulum)

Tarih: 2026-12-05 · Yazan: claude.ai (mimari) · Uygulayan: Antigravity

## Amaç
Systemodel ve Payanda geliştirmesi, masaüstü bilgisayar ve Antigravity açık olmadan, Muhlis'in telefonundaki Claude üzerinden yönetilebilsin. Hedef akış:

1. claude.ai bulut oturumu (Claude Code, GitHub erişimli) bir dalda değişikliği yapar, testleri koşar, PR açar.
2. GitHub Actions PR üzerinde testleri koşar.
3. Muhlis PR'ı telefondan (GitHub mobil) inceler ve birleştirir.
4. `master`'a birleşme production'a otomatik deploy edilir; sağlık kontrolü başarısızsa otomatik geri alınır.
5. claude.ai, Systemodel'e uzak bağlantı (custom connector) ile bağlanıp kabul testlerini koşar.

Antigravity bundan sonra yalnızca masaüstünde yapılması gereken işler için (yerel hata ayıklama, sunucu bakımı) kullanılacak.

## Temel kural: sırlar insanın eline geçmez
Muhlis hiçbir token, anahtar ya da parola kopyalamaz, yazmaz, sohbete yapıştırmaz. Bu kural bu brief'teki tüm işler ve sonraki işler için geçerlidir:
- Sırları (deploy SSH anahtarı, `INTERNAL_API_TOKEN`, OAuth istemci sırları vb.) Antigravity üretir ve doğrudan hedefe yazar: sunucudaki `.env` dosyaları, `gh secret set` ile GitHub Secrets.
- Sır değerleri sohbete, rapora, log'a, commit'e, PR açıklamasına yazılmaz; komut çıktılarında görünmeyecek şekilde (dosyadan ya da stdin'den) aktarılır. Raporda yalnızca "X sırrı Y konumuna yazıldı" denir.
- Muhlis'ten beklenen tek etkileşim, kendi hesabıyla normal giriş ekranları ve "Bağlan / Onayla" düğmeleridir.

## 1. Systemodel MCP'yi claude.ai uzak bağlantısı (custom connector) yap — en kritik adım
Şu an claude.ai, Systemodel MCP'ye masaüstü uygulaması üzerinden ulaşıyor; masaüstü kapanınca araçlar kayboluyor. Uzak bağlantı olarak eklenen bir MCP sunucusuna ise web, masaüstü, mobil ve bulut oturumları Anthropic'in bulutundan doğrudan bağlanır.

Yapılacaklar:
1. `https://systemodel.com/mcp` uç noktasının Streamable HTTP taşımasıyla internetten erişilebildiğini doğrula.
2. **Kimlik doğrulama: OAuth 2.0.** Statik token'lı başlık yöntemi kullanılmayacak, çünkü kullanıcının token'ı elle girmesini gerektiriyor.
   - Belge: https://claude.com/docs/connectors/building/authentication
   - Callback adresi: `https://claude.ai/api/mcp/auth_callback`. Token yenileme desteklenmeli.
   - Akış: Muhlis claude.ai'da bağlantıyı ekleyip "Bağlan"a basar → Systemodel'in normal giriş ekranı açılır (oturum açıksa doğrudan onay ekranı) → onaylar. Başka hiçbir şey girmez.
   - OAuth ile verilen erişim, MCP için mevcut kurallarla aynı yetkiye sahip olur (least-privilege politikası, kendi projelerine yazma).
   - Bağlantı adresinin ve istemci kaydının (dinamik istemci kaydı ya da önceden kayıtlı istemci) belgeye göre nasıl yapılacağını önce plan olarak sun, onaydan sonra uygula. Önceden kayıtlı istemci gerekiyorsa istemci kimliği/sırrı Muhlis'e verilmez; claude.ai'daki gelişmiş ayarlara girilmesi gerekiyorsa bunun alternatifini (dinamik istemci kaydı) tercih et.
3. Sunucuda bir güvenlik duvarı ya da nginx IP kısıtlaması varsa, Claude'un çıkış IP'lerinin erişebildiğinden emin ol (belgedeki IP listesi).
4. Bağlantı hazır olduğunda Muhlis'e telefondan yapılabilecek kısa bir ekleme talimatı ver: claude.ai'da hangi menü, hangi URL, "Bağlan". Talimatta sır değeri olmamalı.
5. **Yeni MCP aracı `sysml_api_get(path, query?)`:** Faz 1'deki `/api/sysml/v2/...` uç noktalarını salt okuma olarak MCP üzerinden döndürür. Aynı yetki kuralları uygulanır; yanıt 1 MB'ı aşarsa sayfalanır. Gerekçe: claude.ai'ın bulut çalışma alanı systemodel.com'a doğrudan istek atamıyor; REST kabul testleri ve Payanda senkronunun API'ye geçişi bu araçla yapılacak.

## 2. Systemodel deposunda CI (GitHub Actions)
- `pull_request` tetikleyicisi: `pnpm install` → `shared-types` derleme → `api-server` ve `diagram-service` testleri + `tsc --noEmit` (iki pakette de). Testler veritabanı istiyorsa GitHub Actions `services: postgres` kullan.
- Yeni pilot servisi (Faz 1) varsa onun derleme/test adımı da eklensin.
- `npx tsc || true` gibi hatayı yutan adımlar CI'da kullanılmasın; CI kırmızıysa birleştirme yapılamasın.

## 3. Otomatik deploy (CD) ve geri alma
- `master`'a push → GitHub Actions SSH ile sunucuya bağlanır → mevcut deploy adımlarını çalıştırır (`git pull`, `pnpm install`, paket derlemeleri, `pm2 reload ecosystem.config.cjs --update-env`).
- Deploy sonrası `scripts/health-check.sh` çalışır. Başarısızsa bir önceki commit'e döner, yeniden derler, `pm2 reload` yapar ve iş kırmızı biter.
- Elle tetiklenebilen bir `rollback` iş akışı (`workflow_dispatch`, hedef commit parametresiyle).
- Sırlar yalnızca GitHub Secrets'ta: deploy için ayrı bir SSH anahtar çifti (yalnızca deploy kullanıcısı, mümkünse komut kısıtlı). Anahtarı Antigravity üretir; açık anahtarı sunucuya ekler, gizli anahtarı `gh secret set` ile dosyadan aktarır ve yerel kopyayı siler. `INTERNAL_API_TOKEN` gibi değerler sunucudaki `.env` dosyalarında kalır, depoya girmez.
- Deploy sonucu GitHub bildirimiyle telefona düşer.

## 4. Dal koruması
- `master`: doğrudan push yok, PR zorunlu, CI geçmeden birleştirme yok, force push yok.
- PR şablonu: değişiklik özeti, test sonucu, deploy etkisi, geri alma notu.

## 5. Bulut oturumları için depo hazırlığı
claude.ai bulut oturumları depoyu klonlayıp çalışacak. Bunun için:
- Kök dizine bir `CLAUDE.md` (varsa güncelle): paket yapısı, kurulum ve test komutları, kodlama kuralları, MCP least-privilege politikası, deploy akışı, "commit/push yalnızca dalda, master'a PR ile" kuralı.
- Bulut ortamında testlerin çalışabilmesi için gereken her şey (`pnpm`, Postgres gereksinimi, ortam değişkenleri) `CLAUDE.md`'de yazılı olsun. Gerekirse `scripts/dev-setup.sh`.

## 6. Payanda için yeni depo
- GitHub'da **özel** bir depo oluştur: `mhlscvk/payanda-platform` (boş, yalnızca README ve `.gitignore`).
- Claude GitHub uygulamasının bu depoya erişimi olsun (Systemodel deposuna nasıl verildiyse aynı şekilde).
- İçeriği claude.ai bulut oturumu dolduracak (`ontoloji/`, `thread-db/`, `app-manifest/`, `mvp/` + CI). Antigravity'nin ayrıca dosya taşımasına gerek yok.

## Teslim
- Bağlantının nasıl ekleneceğine dair Muhlis için kısa talimat (adım adım, telefondan yapılabilir olmalı, sır değeri içermemeli).
- Hangi sırların nereye yazıldığının listesi (yalnızca ad ve konum, değer değil).
- Eklenen iş akışlarının listesi ve bir deneme PR'ının yeşil CI + başarılı deploy ekran çıktısı/özeti.
- Kasıtlı olarak bozulan bir sağlık kontrolüyle geri almanın çalıştığının kanıtı (staging yoksa, zararsız bir test değişikliğiyle; önce planı onaya sun).
- `payanda-platform` deposunun adresi.
- Faz 1 teslim raporu ayrı olarak; `sysml_api_get` eklendikten sonra REST kabul testlerini claude.ai koşacak.
