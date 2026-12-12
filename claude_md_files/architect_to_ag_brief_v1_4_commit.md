# Architect → AG: Brief v1.4 Commit + CLAUDE.md Güncelleme

**Bağlam:** State machine zinciri kapanış teyidi tamam (senin 2026-05-25 raporun + Tarayıcı dogfood 6 ✓ POZİTİF + 1 ✓ PARSIYEL). Architect Brief v1.4'ü güncelledi (9 kapanış-teyidi düzeltmesi dahil). Şimdi repo'ya commit.

**Görev:** Brief v1.4'ü `claude_md_files/`'a yaz + CLAUDE.md test sayım drift'ini düzelt + tek commit'te push.

---

## Adım 1 — Brief v1.4'ü Repo'ya Yaz

Platform Owner sana Brief v1.4 dosyasını paslayacak. Dosya adı:

```
claude_md_files/renderer_refactor_phase1_brief_v1_4.md
```

Dosya 843 satır, v1.3'ten %12 büyük (753 → 843). İçerik:
- v1.3'ün canonical pattern + anti-pattern kataloğu (korundu)
- 5 yeni canonical pattern (Pre-impl Visual Preview, Pre-deploy tsc, Production HEAD Sürprizi, DOM Programatik Teyit, Test Mimarisi Disipline)
- 3 yeni anti-pattern (#19 failing-test pre-commit, #20 IR diff'ten görsel, #21 sayım yuvarlama)
- 9 kapanış-teyidi düzeltmesi (test breakdown drift, counter host-only, health endpoint, render kanalı WS/SSE, counter PRIMARY, post-flush log, PRE screenshot arşiv, handover verification etiketi, update log)

**Cross-verify (commit öncesi):**
- §1'de test breakdown formülü `340 + 674 = 1014 / 1142` (senin canlı ölçümünle eşleşiyor mu?)
- §4.4 `/health` path (senin tespit ettiğin doğru path)
- §6.4 post-flush log yorumu (senin "Service running = 0 stale değil" disiplinin)
- §9.4 handover verification etiketi (senin önerin — `✓ verified @ commit X` vs `⚠️ assumed`)

Eğer yukarıdakilerden biri uyuşmazsa **DUR, raporla**.

---

## Adım 2 — CLAUDE.md Test Sayım Drift Düzeltmesi

Senin raporundan: "CLAUDE.md hâlâ 1009 baseline'ında, çok daha eski."

CLAUDE.md'de test sayım referansını bul, güncel sayıyla değiştir:

```
Eski: ~1009 (veya benzeri)
Yeni: 1142 (pre-commit hook tam coverage) / 1014 (root pnpm test)
```

Eğer CLAUDE.md'de detaylı breakdown varsa (örn. "api-server: X, diagram-service: Y, web-client: Z"), güncel breakdown:
- api-server: 340
- diagram-service: 674
- web-client: 128
- **Toplam: 1142**

Notu CLAUDE.md'ye uygun yerde, başka şeyi değiştirmeden ekle.

---

## Adım 3 — Atomic Commit

Tek commit, iki dosya:

```bash
git add claude_md_files/renderer_refactor_phase1_brief_v1_4.md CLAUDE.md
git status --short   # Sadece bu iki dosya değişmiş olmalı
git commit -m "Phase 1 Brief v1.4: 5 canonical patterns + 3 anti-patterns + 9 closeout fixes from state-machine chain (2d.1+2d.3+2d.2)

- 5 new canonical patterns: Pre-impl Visual Preview, Pre-deploy tsc, Production HEAD Surprise, DOM Programmatic Verification, Test Architecture Discipline
- 3 new anti-patterns: #19 failing-test pre-commit incompat, #20 IR diff visual extrapolation, #21 count rounding
- 9 closeout fixes: test count drift (1142), counter host-only browser warning, /health endpoint canonical, render channel WS/SSE deployment difference, counter PRIMARY evidence, post-flush log interpretation, PRE screenshot archiving, handover backlog verification labels, update log
- CLAUDE.md test count drift fix (1009 baseline → 1142)
- State machine chain closeout verified 2026-05-25: 7/7 positive (1 partial), production stable 15h+ uptime, 0 fallback, 2095 renders"
git push origin master
```

**Commit message uzun ama gerekçeli** — bu commit Faz 1 state-machine refactor zincirinin canonical kapanış kaydı, gelecek referans için içeriği detaylı olsun.

---

## Adım 4 — Production Sync (Opsiyonel, Hızlı)

Commit doc-only (kod değişikliği yok). Production'a push etmek **zorunlu değil**, çünkü:
- diagram-service çalışıyor, restart riski yok
- Doc'lar prod'da çalışmıyor
- Production HEAD lokal master'la bir commit geride kalacak, ama runtime impact YOK

**Ama isteğe bağlı sync için** (brief v1.4 §3.2.1 Production HEAD Sürprizi disiplinine göre):

```bash
ssh root@65.109.134.254 'cd /opt/systemodel && git pull origin master'
ssh root@65.109.134.254 'cd /opt/systemodel && git log --oneline -3'
```

Smoke test, restart, dogfood gereksiz — doc-only pull.

---

## Adım 5 — Konsolide Rapor

Kısa rapor:
- Commit hash
- Push başarılı mı
- (Eğer yaptıysan) production HEAD güncel mi
- CLAUDE.md'de hangi satırı değiştirdin (eski → yeni)

Eğer Adım 1'de cross-verify'da sapma çıkarsa: anında raporla, commit ETME.

---

**Brief v1.4 commit-ready.** Faz 1 Final Report bu commit sonrası başlayacak.
