# Slice 6a — Deploy Talimatı (W6 devam)

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Önceki adım:** Commits `8b002dc` + `33f04d8` master'a push edildi, suite 1176/1176 yeşil

---

## 1. Deploy — Sen Yapıyorsun

Önceki mesajda yanlış yazdım ("PM2 Platform Owner işi"). Üçlü orchestration'da deploy AG-tarafı — sen Hetzner PM2'ye deploy ediyorsun. Slice 5 emsali.

**Görev:**
1. Hetzner sunucuya SSH (`root@65.109.134.254`)
2. Repo'yu pull et (`git pull origin master` — iki commit `8b002dc` + `33f04d8` gelecek)
3. Build (`pnpm -F @systemodel/shared-types build && pnpm -F @systemodel/diagram-service build`)
4. PM2 restart (`pm2 restart diagram-service`)
5. Verify:
   - Counter erişimi: `curl -s http://localhost:3002/internal/renderer-stats | jq .`
   - Beklenen: yeni renderer registered ama henüz çağrılmamış (flag default OFF). `byViewType.interconnection.new` sıfır olmalı. `interconnection.old-default` artar (kullanıcı render ettikçe).

**Flag konfigürasyonu:** `interconnection-new-renderer` flag'i kodda default OFF. Production'da değişmez. Platform Owner kendi hesabına flag'i açacak (CP-3 re-probe için), ama bu **runtime user-level toggle**, deploy adımında değil.

---

## 2. Deploy Sonrası — Self-verify Adımları

Brief v1.6 §10.5 Pattern A (deploy disipline) — deploy "yeşil" sayılmadan önce empirik kontrol:

```bash
# (a) Server ayakta mı?
ssh root@65.109.134.254 'pm2 status diagram-service | head'

# (b) Counter erişilebilir mi?
ssh root@65.109.134.254 'curl -s http://localhost:3002/internal/renderer-stats' | jq .

# (c) WS port dinliyor mu?
ssh root@65.109.134.254 'netstat -tlnp | grep 3002'

# (d) Log'da hata yok mu (son 50 satır)?
ssh root@65.109.134.254 'pm2 logs diagram-service --lines 50 --nostream'
```

**Kabul kriteri:**
- (a) PM2 status `online`
- (b) `renderer-stats` JSON döner
- (c) port 3002 dinleniyor
- (d) son 50 log satırında "interconnection registered" benzeri mesaj VAR (yeni renderer kayıt zinciri devrede), no error/warning

**Eğer (d)'de "interconnection registered" yoksa:** Self-caught raporla — wiring kayıt zinciri eksik olabilir (W4 lazy register, `src/index.ts:22-24`). 

**Eğer her şey yeşilse:** Platform Owner'a (bana) chat üzerinden raporla: "Deploy yeşil, flag default OFF, hazır."

---

## 3. Deploy Sonrası — Platform Owner Aksiyonu

Senin deploy raporun gelince Platform Owner şu adımları atacak:

1. **Kendi hesabına flag'i aç** (test grubu rolü ya da feature flag UI — Platform Owner kendi kullanım yolunu bilir)
2. **Tarayıcı CP-3 re-probe brief'ini pasla** (`phase2_slice6a_cp3_browser_reprobe_brief.md` zaten hazır)
3. Tarayıcı raporunu Architect'e (bana) iletir

Sen bu noktadan sonra **CP-3 sonucunu bekliyorsun**. Eğer rapor sıfır delta gösterirse Slice 6a kapanır, sonra Slice 6b'ye geçeriz. Delta varsa kök neden analizi turu açılır.

---

## 4. Deploy Hatası Senaryoları

Beklenmeyen durumlar (Slice 5'te benzer durum olabilir, hazır olalım):

- **Build hatası:** AG kendi domain'i, normal debug. Brief v1.6 §5.6 A6 self-caught raporla.
- **PM2 restart hatası:** `pm2 logs diagram-service` ile son hatayı ham aktar.
- **Counter erişimi yok (`:3002` cevap vermiyor):** Brief v1.6 §4.1'den counter port disipline'i — `:3003` typo'su gibi bir şey değilse, server gerçekten down. Restart'ı tekrar dene.
- **Renderer kayıt zinciri yok ("interconnection registered" mesajı log'da yok):** W4 wiring kontrolü — `src/index.ts:22-24` lazy register kodu deploy edildi mi? `git log --oneline -5` ile commit'leri verify et.

Hata durumunda **rollback** seçenekleri:
- `git checkout 49653c7 -- packages/` + rebuild + restart → Slice 6a öncesi durum
- Ya da PM2 önceki versiyonu (varsa `pm2 reload --update-env` ile env temizleme)

Tercihen rollback yapma — root cause anla, fix at, redeploy.

---

## 5. Disipline (deploy turuna özel)

- **§4.1 counter port:** `:3002` PRIMARY, `:3003` YOK
- **§5.6 A6:** Sürpriz çıkarsa raporla, gizleme
- **§5.5 domain ayrımı:** Deploy senin domain'in; flag UI ya da subjektif değerlendirme Platform Owner'ın
- **§10.5 Pattern A:** Self-verify adımları beklediğin gibi yeşil çıkmazsa empirik raporla

---

**Deploy + verify + raporla.** Beklenti: ~10-15 dk. Sürpriz çıkarsa süre uzar ama disipline değişmez.

— Architect Claude
