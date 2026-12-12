# Brief: Monitoring MVP — Systemodel Platform

## 1. Bağlam

Systemodel platformu şu anda production'da çalışıyor (Hetzner VPS, PM2 ile yönetilen 3 backend servisi: api-server :3003, diagram-service :3002, lsp-server :3001). Ancak hiçbir monitoring altyapısı yok.

**Risk:** Bir servis crash olsa, AI provider down olsa, DB connection pool tükense, SSL süresi dolsa — kullanıcı haber verene kadar bilmiyoruz. Bu kabul edilemez bir production risk.

**Hedef:** Minimum viable monitoring kurulumu — sistem patladığında 5 dakika içinde haber alabileceğimiz bir setup.

## 2. Kapsam

### In scope
- Her backend servise (`api-server`, `diagram-service`, `lsp-server`) `/health` ve `/ready` endpoint'leri
- External uptime monitoring (UptimeRobot veya benzeri — free tier)
- Email alert (sistem sahibine — Platform Owner)
- SSL sertifikası expiry uyarısı (Let's Encrypt auto-renew durumu kontrolü dahil)

### Out of scope (bu sprint'te değil)
- Sentry / error tracking → bir sonraki iterasyon
- Structured logging refactor → bir sonraki iterasyon
- Analytics (kullanıcı davranışı) → planlı, ayrı iş
- Grafana / Prometheus / self-hosted observability stack → şimdilik fazla overhead

## 3. Fonksiyonel Gereksinimler

### FR-MON-01: Health endpoint
Her backend servis (`api-server`, `diagram-service`, `lsp-server`), authentication gerektirmeyen `GET /health` endpoint'i sağlamalıdır.

**Response (200 OK):**
```json
{
  "status": "ok",
  "service": "api-server",
  "version": "<package.json version>",
  "uptime_seconds": <process uptime>
}
```

### FR-MON-02: Readiness endpoint
Her backend servis, kritik downstream bağımlılıklarını kontrol eden `GET /ready` endpoint'i sağlamalıdır.

**api-server için:**
- PostgreSQL bağlantısı (Prisma `$queryRaw\`SELECT 1\``)

**diagram-service için:**
- Parser self-test (basit bir SysML snippet'i parse edebiliyor mu)

**lsp-server için:**
- LSP runtime hazır mı (worker initialized)

**Response 200 OK** tüm bağımlılıklar erişilebilirse, **503 Service Unavailable** herhangi biri başarısız olursa. Body:
```json
{
  "status": "ok" | "degraded",
  "checks": {
    "database": "ok" | "fail",
    "..." : "..."
  }
}
```

### FR-MON-03: External uptime probing
UptimeRobot (veya eşdeğer free tier servisi) kurulumu:
- Probe interval: 5 dakika
- Targets:
  - `https://systemodel.com/` (frontend SPA)
  - `https://systemodel.com/api/health` (via Nginx → api-server)
  - `https://systemodel.com/api/ready` (deep health)
  - WebSocket endpoint için TCP probe (diagram-service ve lsp-server, Nginx üzerinden)
- Alert hedefi: Platform Owner email
- Alert eşiği: 2 ardışık başarısızlık (false positive azaltmak için)

### FR-MON-04: SSL expiry monitoring
- Let's Encrypt sertifikasının auto-renew durumu kontrol edilmeli (`certbot renew --dry-run` cron'da varsa logla, yoksa kur)
- Sertifika süresinin 14 gün veya daha azı kalırsa email alert
- UptimeRobot zaten SSL expiry monitoring sunuyor (free tier'da var) — kullan

## 4. Non-Functional Gereksinimler

### NFR-MON-01: Performance
Health endpoint'leri **100ms altında** cevap vermeli (DB check dahil). Hot path'i bloklamamalı.

### NFR-MON-02: Maliyet
Toplam aylık maliyet **$0** olmalı. UptimeRobot free tier (50 monitor, 5 dk interval) yeterli.

### NFR-MON-03: Güvenlik
- Health endpoint'leri **rate limit'siz** olabilir (probe çağrıları için)
- Ama `version`, `uptime_seconds` dışında sistem internals expose edilmemeli
- `/ready` çıktısı detay vermeli ama secret içermemeli (DB host adı vs. yok)

### NFR-MON-04: Observability
Probe başarısızlıkları PM2 log'larında görülebilmeli (`/ready` 503 dönüyorsa neden döndüğü log'a yazılmalı).

## 5. Kabul Kriterleri

Bu iş "tamamlandı" sayılır eğer:

- [ ] `curl https://systemodel.com/api/health` → 200, JSON formatında
- [ ] `curl https://systemodel.com/api/ready` → 200 (sistem sağlıklıyken)
- [ ] PostgreSQL'i kasten durdurup `/ready` çağrılırsa → 503 + hangi check fail olduğu görülür
- [ ] `diagram-service` ve `lsp-server` için aynı endpoint'ler erişilebilir (Nginx upstream'leri eklenmiş)
- [ ] UptimeRobot dashboard'unda 4+ monitor "up" durumunda
- [ ] Test: bir servisi durdurup 10 dakika içinde email geldi mi
- [ ] SSL expiry alert eşiği test edildi (kurulu olduğu doğrulandı)
- [ ] Yeni endpoint'ler için 2-3 satırlık README güncellemesi yapıldı

## 6. Kısıtlar (Existing System)

- **Tech stack değişmeyecek:** Node.js + Express 4, mevcut routing pattern'i (thin handlers + services) takip edilmeli
- **Yeni dependency minimum tutulmalı** — sadece gerekirse ekle
- **Mevcut Nginx config** güncellenebilir ama backward compatible kalmalı
- **PM2 ecosystem.config.cjs** dokunulmadan kalsın ideal olarak
- **Mevcut test suite (1006 test, 41 suite) bozulmamalı** — yeni endpoint'ler için en az birer happy-path testi eklensin

## 7. Deliverable Listesi

1. `packages/api-server/src/routes/health.ts` (veya benzer)
2. `packages/diagram-service/src/health.ts`
3. `packages/lsp-server/src/health.ts`
4. Nginx config güncellemesi (yeni endpoint'ler için routing)
5. UptimeRobot kurulum dokümantasyonu (`docs/monitoring-setup.md`)
6. Test'ler (her health endpoint için)
7. README güncellemesi

## 8. Sıra Önerisi

1. Önce `api-server` health/ready endpoint'leri (en kolay, DB var)
2. Sonra `diagram-service` ve `lsp-server` (paralel olabilir)
3. Nginx config + Hetzner deploy
4. UptimeRobot setup + alert testi
5. SSL expiry doğrulama

## 9. Sorular (Antigravity Claude'a)

Aşağıdaki noktalar üzerinde karar vermesi gerekecek — eğer netleştirmesi gerekirse sana sorsun:

- `/health` ve `/ready` ayrımını korumak istiyor muyuz, yoksa tek endpoint mi? *(Öneri: ayır — k8s konvansiyonu)*
- Alert kanalı email mi, Telegram bot mı, ikisi mi?
- Health endpoint'leri public mi, internal-only mi? *(Öneri: public — probe için)*
