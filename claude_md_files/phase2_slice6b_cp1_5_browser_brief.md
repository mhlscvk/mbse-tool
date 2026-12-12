# Slice 6b CP-1.5 — Tarayıcı Ara Re-Probe Brief

**Slice:** Phase 2 Slice 6b — W3' (K2.2 port dağıtımı) fix sonrası ara ölçüm
**Brief türü:** Browser re-probe (Brief v1.6 §5.1, §5.2.1, §5.5)
**Tarih:** 2026-05-27
**Devralan:** Tarayıcı Claude
**Önkoşul:** ✅ W3' deploy edilmiş (commit `[deploy commit hash gelecek]`), production'da canlı
**CP-1.5 durumu:** Bloklayıcı — bu raporun sonucu W2' kapsamını belirler

---

## 1. Görev Özeti

Slice 6b'nin W3' fix'i deploy edildi. Bu fix:
- **K2.2 (port konum bug):** Aynı parent+kenardaki port'ları min-gap ile dağıtır
- **K1 (edge çakışma):** Adım 0'da K2.2'nin downstream'i olduğu kanıtlandı → K2.2 fix sonrası beklenen büyük ölçüde çözülmesi

Senin görevin: **fix-öncesi baseline (önceki browser observation turu) ile fix-sonrası canlı render karşılaştırması**. Ölçülebilir, sayısal sıfır delta hedefli değil — bu sefer **net iyileşme** bekliyoruz (K2.2 ve K1 metrikleri düşmeli, diğerleri **değişmemeli**).

---

## 2. Test Edilecek View'lar (Kritik)

W3' fix **dört view'ı etkileyebilir** (cross-view risk, Adım 0 §Q4):

| View | Risk Profili | Kontrol Modeli (önerilen) |
|---|---|---|
| **IV (interconnection)** | Ana hedef — fix beklenen etki | `conjuge.sysml`, `flows.sysml`, `interfaces.sysml` |
| **AFV (action-flow)** | En riskli — pinCssClasses = `{actionin, actionout, actioninout, portusage}` | Slice 5 fixture'larından bir AFV modeli |
| **state-machine (STV)** | Slice 5 ürünü — byte-identical kalmalı | `sensor-systems`, `multi-root-part-states` |
| **general (GV)** | pinCssClasses = `{actionin, actionout, actioninout}` | Herhangi bir genel model |

Bu modellere systemodel.com'da nasıl erişeceğini Platform Owner sana söyleyecek.

---

## 3. Ölçüm Protokolü

Her view × her model için **aynı 7 metrik** (Slice 6a CP-3 brief'inin tablo şablonu):

### 3.1 DOM count probe

```javascript
const nodeCount = document.querySelectorAll('[data-node-id]').length;
const edgeCount = document.querySelectorAll('g.sprotty-edge, [data-edge-id]').length;
console.log(`Nodes: ${nodeCount}, Edges: ${edgeCount}`);
```

### 3.2 Edge yol (`d` attribute) çakışması — K1 ölçümü

```javascript
const paths = Array.from(document.querySelectorAll('g.sprotty-edge path, [data-edge-id] path'))
  .map(p => p.getAttribute('d'))
  .filter(Boolean);
const unique = new Set(paths);
const dupes = paths.length - unique.size;
console.log(`Total paths: ${paths.length}, Unique: ${unique.size}, Duplicates: ${dupes}`);
```

### 3.3 Port konum sapması — K2.2 ana ölçümü

```javascript
const ports = Array.from(document.querySelectorAll('[class*="portusage"], [data-css-class*="portusage"]'));
const samples = ports.slice(0, 30).map(port => {
  const parent = port.closest('[class*="partusage"], [class*="partdefinition"]');
  if (!parent) return { port: port.id || '?', parent: 'NONE', offset: null };
  const portRect = port.getBoundingClientRect();
  const parentRect = parent.getBoundingClientRect();
  const portCx = (portRect.left + portRect.right) / 2;
  const portCy = (portRect.top + portRect.bottom) / 2;
  const dx = Math.min(Math.abs(portCx - parentRect.left), Math.abs(portCx - parentRect.right));
  const dy = Math.min(Math.abs(portCy - parentRect.top), Math.abs(portCy - parentRect.bottom));
  const distToEdge = Math.min(dx, dy);
  return { port: port.id || '?', distToEdge: Math.round(distToEdge) };
});
console.table(samples);
```

### 3.4 Çakışan port çifti — K2.2 ana ölçümü

```javascript
const ports = Array.from(document.querySelectorAll('[class*="portusage"]'));
const positions = ports.map(p => {
  const r = p.getBoundingClientRect();
  return { id: p.id || p.getAttribute('data-node-id'), cx: Math.round((r.left+r.right)/2), cy: Math.round((r.top+r.bottom)/2) };
});
const overlapping = [];
for (let i = 0; i < positions.length; i++) {
  for (let j = i + 1; j < positions.length; j++) {
    if (positions[i].cx === positions[j].cx && positions[i].cy === positions[j].cy) {
      overlapping.push([positions[i].id, positions[j].id, `(${positions[i].cx},${positions[i].cy})`]);
    }
  }
}
console.log(`Overlapping port pairs: ${overlapping.length}`);
console.table(overlapping);
```

### 3.5 Edge label çakışması (önceki probe, aynen)

Slice 6a CP-3 brief'inden Probe 2 — kopyala/yapıştır.

### 3.6 Screenshot

Her view × model için:
- Full view (zoom-out, kuş bakışı)
- Console probe çıktıları (4 probe sonuçları)

---

## 4. Karşılaştırma Tablosu (Per Model)

### IV: conjuge.sysml

| Metrik | Önceki baseline (browser_observation) | Fix sonrası (şimdi) | Delta | Hedef |
|---|---|---|---|---|
| Node count | 12 | ? | ? | **= (değişmez)** |
| Edge count | 4 | ? | ? | **= 4** |
| Duplicate `d` çifti | 3 | ? | ? | **0 (K1 → 0)** |
| Çakışan port çifti | 0 (saptanmadı) | ? | ? | **0** |
| Port sınır-sapma ort. | (browser_observation'da homojen değil) | ? | ? | **homojen** |
| Edge label çakışma | 2 | ? | ? | **azalmalı** |

### IV: flows.sysml

| Metrik | Önceki baseline | Fix sonrası | Delta | Hedef |
|---|---|---|---|---|
| Node count | 13 | ? | ? | **= (değişmez)** |
| Edge count | 2 | ? | ? | **= 2** (eksik edge K3.1 dışı, dokunulmaz) |
| fuelTank.outlet offset | -55 px (sola taşma) | ? | ? | **16-21 px aralığı** veya 🔍 hâlâ -55 (container-port bbox) |
| Edge label çakışma | 5 (1 kritik) | ? | ? | **azalmalı** |

### IV: interfaces.sysml

| Metrik | Önceki baseline | Fix sonrası | Delta | Hedef |
|---|---|---|---|---|
| Node count | 38 | ? | ? | **= (değişmez)** |
| Edge count | 23 | ? | ? | **= 23** |
| Duplicate `d` çifti | 14 (2 yolda) | ? | ? | **0 (K1 → 0)** |
| Çakışan port çifti | 6 | ? | ? | **0** |
| Port sınır-sapma | 30/30 port -16 ila -21 px | ? | ? | **= aynı (K2.1 tasarım, korunur)** |
| Edge label çakışma | 27 | ? | ? | **azalmalı (K1 yan etkisi)** |

### Cross-view regresyon kontrolü (kritik)

| View / Model | Metrik | Baseline | Fix sonrası | Hedef |
|---|---|---|---|---|
| State-machine: sensor-systems | Node + edge count | (Slice 5'ten) | ? | **= değişmez** |
| State-machine: sensor-systems | Çakışan port çifti | 0 | ? | **= 0** |
| State-machine: multi-root-part-states | Node + edge count | (Slice 5'ten) | ? | **= değişmez** |
| AFV: (model X) | Node + edge count | (browser observation veya Slice fixture'dan) | ? | **= değişmez** |
| AFV: (model X) | Port konum | (baseline) | ? | **= değişmez (çakışan port yoksa)** |
| General: (model X) | Node + edge count | (baseline) | ? | **= değişmez** |

**Cross-view kabul kriteri:** Tüm bu view'larda **node + edge count = baseline**. Identity property by construction garanti diyor, sen empirik doğrulayacaksın.

---

## 5. Karar Matrisleri (Architect İçin)

Bu tablo Architect olarak bana paslanacak rapor için. Sen sadece **ölçü**, karar verme. Aşağıdaki sınıflandırmaya göre verdict ata.

| Senaryo | Tarayıcı verdict | Architect aksiyonu |
|---|---|---|
| K2.2 ✓ (port çakışma = 0, sapma normal) + K1 ✓ (duplicate `d` = 0) + cross-view regresyon yok | **✓ İdeal** | W2' no-op, W4 jsdom test, sonra CP-3 |
| K2.2 ✓ + K1 küçük (1-3 duplicate) + regresyon yok | **🟡 Kısmi** | W2' minimal fan-offset, sonra W4 |
| K2.2 ✓ + K1 büyük (>5) + regresyon yok | **🔴 K1 ayrı sorun** | Kök neden yeniden incele, brief v1.1 olası |
| K2.2 ✗ (port çakışma kaldı) | **🔴 Fix tutmadı** | W3' geri al + kök neden |
| Cross-view regresyon var (state-machine/AFV/general count değişti) | **🚨 Identity ihlali** | DURMA, AG'ye hemen ilet, fix yan etkisi |
| 55 px taşma (flows fuelTank.outlet) hâlâ var | **🔍 Container-port artefaktı** | Ayrı küçük fix planlanır (Slice 6b kapsamı içinde) |

---

## 6. Çıktı Formatı

```
# Slice 6b CP-1.5 — Ara Re-Probe Raporu

## §1 — IV Ölçümleri
### Model: conjuge.sysml
[7-metrik tablo, before/after, delta]

### Model: flows.sysml
[aynı]

### Model: interfaces.sysml
[aynı]

## §2 — Cross-View Regresyon Kontrolü
### State-machine modelleri (Slice 5)
[node + edge + port çakışma kontrolü]

### AFV (varsa)
### General (varsa)

## §3 — Verdict (Karar Matrisi)
[Yukarıdaki tablonun hangi satırına denk geldiğini işaretle]

## §4 — Honest Gaps (🔍)
- 55 px hâlâ var mı?
- Diğer beklenmedik gözlemler

## §5 — Screenshot'lar
[Per view × model 1 full view + console output]
```

---

## 7. Süre + Disipline

- **Süre:** ~45-60 dk (4 view × 1-3 model × probe'lar)
- **Disipline (Slice 6a emsali tekrarı):**
  - §5.1: Ölçülebilir kriter
  - §5.2.1: "Görsel olarak aynı" yetersiz, DOM count + bbox
  - §10.5 Pattern A: Belirsizlik 🔍, hipotez yok
  - §5.5: "İyi/kötü" yorumu yok, sadece delta

---

**Ölçüm yap, karar matrisi tablosuna göre verdict ata, Platform Owner aracılığıyla Architect'e pasla.**

— Architect Claude
