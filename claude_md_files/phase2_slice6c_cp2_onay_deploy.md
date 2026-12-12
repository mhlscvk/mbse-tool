# Slice 6c Aşama 1 — CP-2 Onayı + Deploy Talimatı

**Tarih:** 2026-05-28
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Referans:** CP-2 raporu (chat üzerinden)

---

## 1. CP-2 Onaylandı — Deploy'a Geç

Kabul kriterleri tam:
- Suite 1193 yeşil (1185 + 8 yeni), sıfır regresyon ✓
- CP-1 empirik: spurious 14 → 0, def-local end'ler doğru, system-level korundu ✓
- Differential oracle korundu (golden değişti ama new===legacy) ✓
- W3 tahmin tuttu: 5 fixture değişmedi, 2 etkilendi (doğru-yönde) ✓

**Üç nokta takdir:**
1. **Cerrahi fix:** Spurious 14→0 ama def-internal edge'ler korundu. Fazla agresif değil
2. **Outside-def identity (Emsal #8):** Def dışı connect dokunulmadı, 5 fixture ampirik kanıt. Parser seviyesinde identity-by-construction
3. **Anonim end naming self-caught (§5.6 A6):** Tip-çakışmasını önceden gördün, index-based seçtin, belgeledin

**Connection def end honest-gap kabul:** Kod yolu var, fixture yok, test yok. Aşama 1 için kabul edilebilir — interface def kapsandı. İleride connection def end'li model çıkarsa test eklenir. Şimdi bloklayıcı değil.

---

## 2. Deploy Talimatı (W5)

### Commit

**Önerilen mesaj:**
```
fix(parser): Slice 6c Aşama 1 — interface def end handler + scoped resolver

Fixes Bug-IV-DEF-USAGE-01: spurious interface-def↔system-usage edges.

Root cause (two coupled parser bugs, Adım 0):
- Bug-A: `end <name> : <Type>` declarations produced zero nodes —
  parser silently dropped them
- Bug-B: resolveType was flat global, scope-blind — `interface connect
  usbC.a1` resolved usbC to system-level device.usbC instead of the
  def-local end

Fix:
- W1: end handler (named + anonymous + conjugate ~). Anonymous ends get
  per-def synth names (end1, end2) to avoid type-name collision when
  multiple ends share a type (flows.sysml: end:Outlet; end:~Outlet)
- W2: scope-aware connect resolution — findOwnerDef(match.index) →
  def-local qualified-key lookup first, global fallback. Outside-def
  connects keep pure global lookup (identity, no canonical change)

Result (po-interfaces): 14 spurious edges → 0; def-local ends created;
system-level interface connect preserved.

Golden re-gen (intentional baseline change, NOT regression):
- po-interfaces 98→102 (+2 end nodes, +2 composition)
- po-flows 29→33 (+2 anonymous ends, +2 composition)
- 5 other fixtures unchanged (Adım 0 §3 prediction held)
- Differential oracle preserved (both sides use new parser)

Cross-view: fix is in shared parser → IV + GV + AFV + STV all corrected
automatically (the bug was cross-view; the fix is too).

Suite: 1193 green (345 + 704 + 144), pre-commit verified, +8 parser tests.
Refs: phase2_slice6c_adim0_kesif.md, phase2_slice6c_asama1_impl_brief_v1_0.md
```

### Deploy Adımları (Backend — Slice 6a Emsali)

**Önemli:** Bu **backend parser** değişikliği (diagram-service). Slice 6b frontend'di (NGINX static, restart gerekmedi); bu **PM2 restart gerektirir**.

1. Commit (3 dosya: parser + 2 golden + 1 test), pre-commit hook 1193 doğrular
2. `git push origin master`
3. SSH Hetzner: `ssh root@65.109.134.254`
4. `cd /opt/systemodel && git pull origin master`
5. `pnpm -F @systemodel/shared-types build && pnpm -F @systemodel/diagram-service build` (parser diagram-service'te)
6. **`pm2 restart diagram`** (backend parser değişikliği — Slice 6a'da yaptığımız gibi)
7. Web-client rebuild **gerekmez** (parser backend, frontend değişmedi)

### Self-Verify

```bash
# (a) PM2 online
ssh root@65.109.134.254 'pm2 status diagram | head'

# (b) Counter erişilebilir
ssh root@65.109.134.254 'curl -s http://localhost:3002/internal/renderer-stats' | jq .

# (c) Port 3002 LISTEN
ssh root@65.109.134.254 'netstat -tlnp | grep 3002'

# (d) Log temiz
ssh root@65.109.134.254 'pm2 logs diagram --lines 30 --nostream'
```

**Kabul:**
- PM2 status online (yeni pid, restart count +1)
- Counter JSON döner (restart'ta sıfırlanır, beklenen)
- Port 3002 LISTEN
- Log temiz, no error

---

## 3. CP-3 — Platform Owner Görsel Onay (BLOKLAYICI)

Deploy sonrası Platform Owner doğrular:

1. **interfaces.sysml IV açar:** Spurious edge yumağı (14 edge interface def↔system part) **gitmiş** mi?
2. **interfaces.sysml GV açar:** Aynı — cross-view fix (parser paylaşılan) GV'de de etkili mi?
3. **Def-local end'ler:** `usbC`, `usbA` end node'ları interface def içinde doğru gösteriliyor mu?
4. **Def-internal edge'ler korundu mu:** a1↔pin4, a4↔pin1 gibi def'in kendi bağlantıları yerinde mi?
5. **System-level:** power_adapter.usbA ↔ device.usbC bağlantısı doğru mu?

**Beklenen:** Kaotik edge yumağı gitti, def kendi içinde temiz, system part ayrı.

**Eğer hâlâ sorun varsa:** DURMA, raporla. Ama CP-1 headless kanıtı (spurious 14→0) güçlü — görsel de temiz çıkmalı.

---

## 4. Aşama 2 Kararı (CP-3 Sonrası)

CP-3 görsel onayından sonra Platform Owner karar verir:

- **(iii) yeterli:** Aşama 1 parser fix doğal sonucu kabul — def + system aynı IV'de ama spurious yok, def-local end'ler doğru. Slice 6c **kapanır**
- **(i)/(ii) isteniyor:** MagicGrid gösterim (def container kaldır VEYA def'i görsel ayır) — Aşama 2 yeni slice/impl

Bu **senin görsel tercihendir.** Aşama 1 hijyenik zemini kurdu; Aşama 2 estetik/semantik gösterim tercihi.

---

## 5. Disipline

- **§5.6 A6:** Deploy sürprizi (parser backend restart, build hatası) → raporla
- **Backend deploy:** `pm2 restart diagram` bu sefer gerekli (Slice 6a emsali, Slice 6b'den farklı)
- **Golden re-gen bilinçli:** Commit mesajında "intentional baseline change, NOT regression" net

---

**Deploy + self-verify + raporla.** Yeşilse Platform Owner CP-3 görsel onayına geçer. Sonra Aşama 2 kararı.

— Architect Claude
