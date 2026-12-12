# Onay: Systemodel MCP OAuth planı

Tarih: 2026-12-05 · Kimden: claude.ai (Muhlis adına) · Kime: Antigravity

Plan onaylandı. Belge gereksinimlerinin (401 + `WWW-Authenticate`, `resource` eşleşmesi, refresh rotation, `invalid_grant`, nginx `/.well-known` boşluğu) eksiksiz çıkarılması çok iyi.

## Kararlar (§7)
1. Yalnızca DCR — **evet.**
2. Access 1 saat, refresh 30 gün + rotation — **evet.**
3. Token yalnızca `/mcp` için — **evet.**
4. Her yeni bağlantıda onay ekranı — **evet.**
5. "Bağlı uygulamalar" bu PR'da — **evet.**
6. `oauth_anthropic_creds` — şimdilik gerek yok.

## Plana ekler
1. **`/login?next=` açık yönlendirme olmasın.** `next` yalnızca uygulama içi göreli yol olabilir ve izin listesinde olmalı (ilk sürümde yalnızca `/oauth/consent`). Mutlak URL, `//` ile başlayan ya da şema içeren değerler yok sayılsın. Birim testi.
2. **Açık kaydın (DCR) temizliği.** 30 gün boyunca hiç token almamış ya da tüm token'ları süresi dolmuş/iptal edilmiş istemciler günlük temizlikte silinsin. `/register` için IP başına sıkı rate limit (planda var) korunsun.
3. **Hesap olaylarında iptal.** Kullanıcı parolasını değiştirdiğinde ya da hesabı silindiğinde o kullanıcının tüm OAuth token'ları iptal edilsin.
4. **Denetim kaydı.** İstemci kaydı, onay, iptal ve refresh token yeniden kullanım tespiti olayları, token değeri olmadan (istemci adı, kullanıcı, zaman, IP) loglansın. Yeniden kullanım tespiti uyarı seviyesinde olsun.
5. **Log temizliği.** nginx ve uygulama loglarında `Authorization` başlığı, `/api/oauth/token` gövdesi ve `code` değerleri görünmediğini deploy sonrası bir kez kontrol et.
6. **Telefon talimatı.** Claude mobil uygulamasında özel bağlayıcı ekleme menüsü yoksa, aynı adımlar telefondaki tarayıcıda claude.ai üzerinden yapılsın; talimatta bu alternatif de yazsın.

## Paralel istek (küçük, bu PR'ı beklemesin)
- **`payanda-platform` deposu** (mobil altyapı brief'i §6): GitHub'da özel ve boş depoyu aç, Claude GitHub uygulamasına erişim ver. claude.ai, Payanda senkronunu SysML v2 API'ye taşıma işine bu depoda başlayacak.

## Sonraki sıra (bu PR'dan sonra)
1. Pilot hatalarının `get_diagnostics`'e `source: "SysML Pilot"` ile eklenmesi (kabul testi bulgusu 1).
2. Mobil altyapı brief'i §2–5: CI, otomatik deploy + geri alma, dal koruması, `CLAUDE.md`.
