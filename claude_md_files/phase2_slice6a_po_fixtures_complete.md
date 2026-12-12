# Slice 6a — PO Fixture Eksiksiz Paket + Push Talimatı

**Tarih:** 2026-05-27
**Author:** Architect Claude
**Devralan:** AG (Claude Code)
**Önceki mesaj:** `phase2_slice6a_push_po_fixtures.md` (kısmi — sadece `flows.sysml`)
**Bu mesaj:** 3 PO fixture'ı tam içerikleriyle teslim + tek commit talimatı (önceki "iki commit böl" planı **iptal** — hepsi geldi)

---

## 1. Plan Değişikliği — TEK Commit

Önceki mesajda iki commit önerisi vardı (önce 2 fixture, sonra conjuge gelince 3.). **Platform Owner 3'ünü de pasladı, tek commit yeterli.** Daha temiz master geçmişi.

---

## 2. Sıra

```
[1] git push origin master  (commit 8b002dc — Slice 6a CP-2 close-out)
[2] PO fixture commit  (3 model + golden + FIXTURES extension)
[3] git push  (yeni commit)
```

---

## 3. PO Fixture İçerikleri (3 dosya)

Bunları `packages/diagram-service/tests/fixtures/interconnection/` altına şu klasör isimleriyle koy:

### 3.1 `po-conjuge/model.sysml`

```sysml
package conjuge {

    part part1 {
        port port1;
        port port2;
        port port3 {
            out ref1;
        }
        port portDef1 : portDef1;
    }
    part part2 {
        port port1;
        port port2;
        port port3 {
            in ref1;
        }
        port portDef1 : ~portDef1;
    }
    connection connect part1.port1 to part2.port1;
    interface connect part1.port2 to part2.port2;
    flow from part1.port3.ref1 to part2.port3.ref1;
    binding bind part1.portDef1 = part2.portDef1;
    port def portDef1;
}
```

### 3.2 `po-flows/model.sysml`

```sysml
package Flows {
    package Definitions {
        port def Outlet {
            out item fuelOut : Fuel;
            in item fuelIn : Fuel;
        }
        interface def 'Fuel Interface' {
            end : Outlet;
            end : ~Outlet;
            ref flow fuelSupply of Fuel from source.fuelOut to target.fuelOut;
            ref flow fuelReturn of Fuel from target.fuelOut to source.fuelOut;
        }
        item def Fuel;
        view definitions : DS_Views::SymbolicViews::gv;
    }
    part vehicle {
        part fuelTank {
            item fuel : Definitions::Fuel;
            port outlet : Definitions::Outlet;
            ref binding bind fuel = outlet.fuelOut;
        }
        part engine {
            item fuel : Definitions::Fuel;
            port outlet : ~Definitions::Outlet;
            ref binding bind fuel = outlet.fuelOut;
        }
        interface fuel_interface : Definitions::'Fuel Interface' connect fuelTank.outlet to engine.outlet;
        view 'interconnectivity of vehicle' : DS_Views::SymbolicViews::gv;
    }
    view flows : DS_Views::SymbolicViews::gv;
}
```

### 3.3 `po-interfaces/model.sysml`

```sysml
package Interfaces {
    interface def TypeA_to_TypeC {
        part converter {
            port a1;
            port a12;
            port b1;
            port b12;
            port pin1;
            port pin3;
            port pin2;
            port pin4;
            port a4;
            port b4;
            port a9;
            port b9;
            interface connect a1 to pin4;
            interface connect a12 to pin4;
            interface connect b1 to pin4;
            interface connect b12 to pin4;
            interface connect a4 to pin1;
            interface connect b4 to pin1;
            port a6;
            port a7;
            interface connect a6 to pin3;
            interface connect a7 to pin2;
        }
        end usbA : USB_A;
        end usbC : USB_C;
        interface connect converter.pin4 to usbA.pin4;
        interface connect converter.pin1 to usbA.pin1;
        interface connect converter.pin3 to usbA.pin3;
        interface connect converter.pin2 to usbA.pin2;

        interface connect usbC.a1 to converter.a1;
        interface connect usbC.a12 to converter.a12;
        interface connect usbC.b1 to converter.b1;
        interface connect usbC.b12 to converter.b12;
        interface connect usbC.a4 to converter.a4;
        interface connect usbC.b4 to converter.b4;
        interface connect usbC.a9 to converter.a9;
        interface connect usbC.b9 to converter.b9;
        interface connect usbC.a6 to converter.a6;
        interface connect usbC.a7 to converter.a7;
    }
    part system {
        part power_adapter {
            port usbA : USB_A;
        }
        part device {
            port usbC : USB_C;
        }
        interface : TypeA_to_TypeC connect power_adapter.usbA to device.usbC;
    }
    port def USB_A {
        port pin4;
        port pin1;
        port pin2;
        port pin3;
    }
    port def USB_C {
        port a1;
        port a12;
        port b1;
        port b12;
        port a4;
        port b4;
        port a9;
        port b9;
        port a6;
        port a7;
    }
}
```

---

## 4. Görev Listesi

1. **3 model.sysml dosyasını yukarıdaki içeriklerle oluştur:**
   - `packages/diagram-service/tests/fixtures/interconnection/po-conjuge/model.sysml`
   - `packages/diagram-service/tests/fixtures/interconnection/po-flows/model.sysml`
   - `packages/diagram-service/tests/fixtures/interconnection/po-interfaces/model.sysml`

2. **3 `expected-smodel.json` golden'ı üret** (kendi gen script'inle, legacy ground truth — CP-2'de kullandığın aynı yöntem):
   - `po-conjuge/expected-smodel.json`
   - `po-flows/expected-smodel.json`
   - `po-interfaces/expected-smodel.json`

3. **FIXTURES dizisini extend et** (`end-to-end.test.ts`):
   - `'po-conjuge'`, `'po-flows'`, `'po-interfaces'` ekle
   - Differential oracle her birinde otomatik çalışacak

4. **Test suite çalıştır:** 1170 + 3 yeni differential test = 1173 yeşil olmalı

5. **Commit:**
   ```
   test(diagram-service): add Platform Owner interconnection fixtures
   
   - tests/fixtures/interconnection/po-{conjuge,flows,interfaces}/
     model.sysml + expected-smodel.json
   - end-to-end.test.ts: FIXTURES extended with PO models
   - Differential oracle byte-identical on all 3 PO models
   
   These are the same models used in the Slice 6 browser observation
   round and will be reused for Slice 6a CP-3 Tarayıcı re-probe.
   
   Refs: Slice 6a CP-2 post-approval
   ```

6. **`git push origin master`** (commit 8b002dc + bu yeni commit beraber).

---

## 5. Beklenti

Differential oracle 3 PO modelinde de **byte-identical** geçmeli (CP-2'de zaten 3 repo örneğinde geçmişti, PO modelleri aynı transformer/renderer'a aynı şekilde davranır). Eğer bir model'de unexpected delta çıkarsa:
- **DURMA, raporla.** Brief v1.6 §5.6 A6 self-caught.
- Olası kök neden: PO modellerinde IV yüzeyinin yeni bir köşesi var (örn. `interface def`'in içindeki `interface connect` `po-interfaces`'da iç içe — daha önce karşılaşmadığımız bir nesting). Self-author fixture'larında bunu yakalayamamış olabiliriz.

Geçerse: push at, Slice 6a AG-tarafı kapanır. Platform Owner deploy + CP-3 zincirine geçer.

---

## 6. Sırada (push sonrası)

- Platform Owner PM2 deploy (flag default OFF)
- Platform Owner kendi hesabına flag'i açar
- Tarayıcı Claude'a CP-3 re-probe brief'i paslar (`phase2_slice6a_cp3_browser_reprobe_brief.md` zaten hazır)
- Tarayıcı 3 model × 2 aşama (flag açık/kapalı) ölçüm → sıfır delta hedefi
- Platform Owner görsel onay
- CP-3 ✓ → Slice 6a kapalı → Brief v1.6 revizyonu → Slice 6b başlar

---

**Hepsini yap.** Tek commit, push, bitir.

— Architect Claude
