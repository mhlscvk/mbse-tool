# Payanda uygulamaları — yeni sohbette devam brief'i (12 Aralık 2026, 11:30)

Bu brief, önceki sohbette kalınan yeri yeni bir Claude sohbetine aktarır. Yeni sohbette önce bunu oku, sonra buradan devam et.

## Çalışma düzeni

- **Geliştirme yalnızca telefondan yönetilir.** Muhlis mobil Claude kullanır; masaüstü bilgisayar kullanılmıyor.
- **Depolar ve PR'lar:**
  - Kod `mhlscvk/payanda-platform` deposunda dallar ve PR'larla yazılır. `main`'e Muhlis birleştirir; doğrudan push yok.
  - Systemodel değişiklikleri `mhlscvk/mbse-tool` deposunda, `master`'a PR ile yapılır.
  - Örnek elektronik depo `mhlscvk/sensorpod-elektronik` (12 Aralık'tan beri **özel**, korumasız `main`; Payanda onu GitHub uygulamasıyla okur). Örnek kart dosyaları buraya doğrudan commit edilir.
- **Depodaki `CLAUDE.md` bağlayıcıdır:** Türkçe metinler, yalnızca ilgili dosyaları adıyla commit'leme, şema dosyalarının tekrar çalıştırılabilir olması, sır kuralı.
- **Sır kuralı (tartışmasız):** Muhlis'ten hiçbir zaman token, parola ya da anahtar istenmez. Bunlar sohbete yazılmaz.
- **Antigravity'ye iş bırakılmaz.** Sunucu tanımları (systemd, nginx, TLS, FreeCAD ve KiCad kurulumu) her yayında depodan otomatik kurulur. Elle kalan tek iş yeni alan adı için DNS A kaydıdır.
- **Tutarlılık ilkesi:** Her bilginin tek kaynağı vardır, diğer taraf onun aynasıdır.
  - Modelden plm'e ve tasarım dosyasına akanlar: yapı (montaj içeriği dâhil), tasarım parametreleri, zarf, malzeme, disiplin.
  - plm'den modele akanlar: revizyon ve yaşam döngüsü.
  - Tasarım dosyası kaydının kaynağı cad'dir (elektronikte Git bağlantısı ve commit).
  - Geometrinin ve kullanımların montajdaki yerinin kaynağı dosyadır.
  - Kütle, dış ölçüler ve kart çıktıları sonuçtur.
  - Zarf değişikliği ve montaja ekleme cad'den ya da elektronik kart sayfasından MDE ile önerilir. Uygulanınca modele yazılır; model kaynak kalır.
- **Yayın:** `main`'e birleştirme yayındır. CI `test` + `manifest` yeşilse `deploy` çalışır. Sunucu tasarım ajanı, cad çekirdeği ve canlı senkron da yeniden başlar.
- **Claude'un erişimi (mobil sohbetten):**
  - **GitHub:** Depo `add_repo` (push) ile oturuma eklenir, sonra `gh api` (REST) kullanılır. GraphQL kapalı: `gh pr create` çalışmaz.
    - PR'lar `gh api repos/<owner>/<repo>/pulls -f title=… -f head=… -f base=main -F body=@dosya` ile açılır.
    - CI durumu: `gh api repos/<owner>/<repo>/commits/<sha>/check-runs`.
    - Yalnızca okumak için herkese açık depo `add_repo` (read) sonrası `git clone --depth 1` ile alınır; `gh api` bu durumda çalışmaz.
    - `sensorpod-elektronik` artık özel. Anonim `git clone` çalışmaz; okumak ya da commit'lemek için `add_repo` (push) ile oturuma eklenir.
  - **Systemodel MCP:** model okuma ve yazma. PayandaCore projesi `cmx960nu60026mmcbf8ikj5t8`, `SensorPod.sysml` dosyası `cmx9a3eq0000510m7i186czux`. Senkronun SysML v2 API proje kimliği: `23e9761d-…`.
  - **Payanda MCP** (`https://plm.payandalab.com/mcp`):
    - Okuma: durum (cad çekirdeği, `server_freecad`, `server_kicad` dâhil), parça, şüpheli bağ, MDE, temel konfigürasyon, tasarım dosyası (montaj kullanımları `props.assembly`), ajan, denetim.
    - Yazma: `register_design_file`, `request_param_push`, `cancel_param_push`.
    - Şüpheli bağ kapatma ve MDE açma aracı yok; bunlar plm ekranından yapılır.
    - Elektronik tasarım dosyasında MCP zarf karşılaştırması `nobox` gösterir; kart dış hattı ve PN eşleşmesi elektronik kart sayfasında (`/kartlar/<DA>`) görülür.
  - **plm ekranı (yerleşik tarayıcı, Muhlis'in bilgisayarındaki Claude masaüstü uygulaması açıkken):**
    - Giriş Systemodel OAuth onayıyla; onay ekranını Muhlis kendisi geçer (her yeni oturumda yeniden çıkabiliyor).
    - Şüpheli bağ kapatma: `/suspects/<id>/review` formu; `decision=still_valid` (ya da `invalid`) + `reason` (en az 5 karakter) → "Kararı kaydet". Karar geri alınamaz, denetime yazılır.
  - **Yerel test:**
    - PostgreSQL `/tmp/pg`; oturum yenilenince `/home/claude/scripts/pg.sh` ile başlat (gerekirse `postmaster.pid` silinir, `su postgres` ile başlatılır).
    - Yerel FreeCAD: `/opt/fctest/freecad/bin/freecadcmd`.
    - Yerel KiCad: Ubuntu deposundan 7.0.11 (`apt-get install --no-install-recommends kicad`). KiCad 9 deposu bu oturumdan erişilemiyor; ERC/DRC yerelde sınanamaz.
    - Ekransız Chrome + Playwright: `--use-gl=swiftshader`, `--host-resolver-rules=MAP *.payandalab.test 127.0.0.1`. Ekran görüntüsü betiği `/home/claude/scripts/shots.py`.
    - Eğitim konu sayfaları `/home/claude/scripts/egitim_sayfalari.py` ile üretilir (oturum değişince betik kaybolabilir; şablonlar depoda).
  - **Systemodel'e yazma:** Uzun içerik `update_file` / `validate_content` aracına `sha256:<özet>:<mutlak yol>` biçiminde dosyadan verilir. Dosya `/home/claude` altında olmalı.
  - **mbse-tool testleri:** Prisma motoru indirilemediği için iki test paketi yerelde yüklenemiyor. Testler elle çalıştırılır, commit `--no-verify` ile yapılır, `scripts/secret-scan.mjs` çalıştırılır ve durum PR'da belirtilir.

## Büyük karar (9 Aralık): tarayıcıda katı modelleme

- Katı model tarayıcıda, kendi modelleme ekranımızla yapılır; çekirdek sunucudaki FreeCAD'dir. Plan: proje belgesi `systemodel/tarayici-kati-model-brief.md`.
- En üst kabuk sistem modelidir. Montaj kurgusu modelden gelir, cad'den ekleme önerilir.

## Şu an yayında olanlar

- **1–2. aşama:** zarf ve malzeme (#34), başlangıç parçası ve malzeme eşleme (#35), 3B görüntüleyici GLB + STEP (#36).
- **3. aşama — tarayıcıda modelleme:** cad çekirdeği (#37), modelleme ekranı (#38), zarf MDE'si ve modele zarf geri yazımı (#39 + mbse-tool#31), ham blok zarf hücresinden ayrıldı (#40).
- **4. aşama — montaj (yukarıdan aşağı):**
  - **#41:** Alt parçası olan her parça için `<pn>-montaj.FCStd` (kullanım başına App::Link, çokluk [n] → `ad[1..n]`, dosyası olmayana zarf boyutunda yer tutucu, parçanın kendi dosyası "kendi geometrisi"). cad montaj sayfası 3B.
  - **#42:** Yerleşim: seç, x/y/z, Z çevresinde ±90° → `assembly_place_request` → ajan dosyaya uygular.
  - **#43:** "Alt parça ekle" → MDE (`assembly_add`); parça no otomatik (`PYD-XXX-0001`); öneriler mavi kesikli kutu.
  - **#44 + mbse-tool#32:** Uygulanan öneri Systemodel'e `addPart` olarak yazılır (dar izin: yalnızca `@PayandaItem` part def'e `part kullanım[n] : Tip;` ve yeni part def).
  - 11 Aralık'ta MDE-0007 (MontajBraketi, PYD-MON-0001) ile uçtan uca doğrulandı.
- **Terimler ve eğitim:**
  - **#45:** Ekranlar Türkçe (Parça, Ürün ağacı, MDE, Şüpheli bağ, Temel konfigürasyon); İngilizcesi `title`'da; tek kaynak `plm_web/terimler.py`. `/egitim`: konu sayfaları ve terimler sözlüğü.
  - **#46:** Eski ECO kayıtları ekranda ve MCP'de MDE olarak görünür (kimlik değişmez, iki anahtar aynı kayda çözülür). Veritabanı mesajları ve denetim işlem adları Türkçe. Yeni emirler MDE-0008'den devam eder.
- **Disiplin ayrımı (#47):** PayandaCore 1.1.0-taslak'ta `MekanikParca`, `ElektronikKart`, `YazilimBileseni`. Senkron disiplini türetme zincirinden okur, sistem elemanı yüküne yazar. Elektronik ve yazılıma FreeCAD dosyası üretilmez.
- **SensorPod modeli (11 Aralık):** SensorBoard ikiye ayrıldı: PYD-PCB-0001 SensorBoardPCB (`:> ElektronikKart`, 100 × 70 × 12 mm; ADC ve MCU altında) ve PYD-SWC-0001 SensorFirmware (`:> YazilimBileseni`). `allocate firmware to pcb.mcu` modelde var, senkronda izlenmiyor.
- **Elektronik uygulaması (`elektronik.payandalab.com`, plan: proje belgesi `elektronik/elektronik-uygulamasi-brief.md`):**
  - **#48 (B):** Git bağlantısı (şema `18`, `payanda_mvp.git_link`). Herkese açık GitHub depoları, #53'ten beri GitHub uygulaması kurulu özel depolar da; ajan dakikada bir okur; klasörü değişen commit yeni taslak sürüm açar.
  - **#49 (C/D):** Kart çıktıları (şema `19` `board_output`, `payanda_mvp.kicad`): şema/kart SVG'si, STEP, üretim zip'i, KiCad 8+ ise ERC/DRC; STEP'ten GLB. Kart sayfası `/kartlar/<DA>` modelle karşılaştırır.
  - **#50:** KiCad kurulumundaki `HOME` hatası düzeltildi. Sunucuda KiCad 9.0.9 kurulu (`server_kicad.state = installed`).
  - **#51 (F):** Kart dış hattı/kalınlığı zarfı aşarsa zarf MDE'si (açan depoyu bağlayan kişi). KiCad'de PN'si olup modelde olmayan bileşen için "Modele ekle" / "Yeni parça öner" (`assembly.propose_for`). Montaj görünümünde kartın 3B modeli yer tutucunun yerini alır.
  - **Yayında doğrulandı:** DA-0009 SensorBoardPCB, PYD-PCB-0001'e bağlı; v2 (commit 76cf7e0, U1 ADS1115 PN PYD-ADC-0200 ve U2 STM32G071 PN PYD-MCU-0210) `git:sensorpod-elektronik` adına açıldı; 3B görünüm hazır (yalnızca kart; bileşen 3B modelleri sunucuda kurulu değil); zarf MDE'si yok. Kart sayfası (12 Aralık): dış hat 100 × 70 mm, kalınlık 1,6 mm, 2 bakır katman, zarf içinde; ERC hata yok/0 uyarı; DRC hata yok/8 uyarı; bileşen sayısı "şemada 0, kartta 2" (örnek şemada sembol yok).
  - **#52 (E + G) — yayında (12 Aralık):**
    - E: `payanda_mvp.kicad_iskelet` (yalnızca standart kütüphane). Kart listesinde "Tasarım dosyası olmayan kartlar" paneli; "Modelden iskelet" → `GET /kartlar/iskelet/<pn>.zip` (KiCad projesi: zarf X/Y dış hattı, alt parçalar `PN` ve `Kullanim` alanlı yer tutucu). Hiçbir şey kaydedilmez.
    - G: `/egitim/disiplinler` sayfası; `SOZLUK`'ta "Elektronik" grubu (şema, kart yerleşimi, BDK, ayak izi, netlist, ERC, DRC, Gerber, dizgi dosyası).
  - **#53 + #54 — özel depolar (GitHub App), yayında ve kurulu (12 Aralık):**
    - Kod (#53): `payanda_mvp.github_app`. JWT openssl ile imzalanır; depo başına 1 saatlik salt okuma kurulum token'ı alınır ve git'e `http.extraheader` ortam değişkeniyle verilir. Uygulama yoksa davranış eskisiyle aynı.
    - Kurulum: Claude Code yaptı (Antigravity değil). Rapor: `docs/altyapi/github-app-kurulum-teslim-raporu.md` (#54).
    - Uygulama `payanda-lab`, ID 6179776: Contents/Metadata salt okuma, webhook yok, Any account. Kurulum adresi: https://github.com/apps/payanda-lab/installations/new.
    - Sunucu: anahtar `/etc/payanda/github-app.pem` (root 0600); `plm-web.env`'de `PAYANDA_GITHUB_APP_ID` ve `PAYANDA_GITHUB_APP_SLUG`. Log satırı: "GitHub uygulaması: yapılandırıldı; özel depolar okunabilir".
    - MCP `get_status` → `github_app.app_id = true`.
    - `mhlscvk` hesabındaki kurulumun kimliği 191955321 ve kapsamı **"All repositories"**. İsteğe bağlı: "Only select repositories"e çevrilebilir (aşağıda).
    - `sensorpod-elektronik` özel yapıldı; DA-0009 bağlantısı hatasız sürüyor (`git_link` #1 `active`, `last_error` boş).
    - `/root/live-sync.env.bak` silindi.
- **system2product.com/demo (mbse-tool #33, yayında, 12 Aralık):** `dilim1b/showcase/index.html` → `packages/landing/public/demo/index.html`. Ana sayfanın platform kartından ve alt bilgiden bağlı; üst menüde yok.
  - Yayındaki kopyada bir düzeltme var: dar ekranda `.grid{grid-template-columns:minmax(0,1fr)}`. Önceki `1fr` yüzünden tablolar telefonda sayfayı genişletiyordu.
  - Proje dosyasına da aynı düzeltme yazılmalı.
- **Tasarım dosyaları:**
  - DA-0001: masaüstü vida. DA-0002: M3 vida (sunucu). DA-0003: Housing gövdesi (66 mm).
  - DA-0004..0007: montajlar (Housing, PSU, SensorBoard, SensorPod). DA-0008: MontajBraketi.
  - DA-0009: SensorBoardPCB (KiCad, Git: `sensorpod-elektronik/SensorBoardPCB`).

## plm durumu (12 Aralık, 11:05'te `get_status` ile doğrulandı)

- 13 parça: 10 serbest, 2 "revizyon gerekli" (SensorPod ve SensorBoard; ürün ağacı değişti).
- **Açık şüpheli bağ yok.** 11 Aralık gecesi #9–#39 arası 18 bağ, 12 Aralık sabahı #40 (DA-0009 v2 → PYD-PCB-0001; dış hat zarfta, PN'ler modelle aynı, ERC/DRC hata yok) "Bağ geçerli" olarak kapatıldı; gerekçeler denetimde.
- MDE-0001..0007 hepsi uygulandı. Açık MDE yok.
- Senkron `ok`, son model commit'i `8381a44c`.

## Sıradaki adımlar

1. **Özel depolar (GitHub App): tamam.** Ayrıntılar yukarıda (#53 + #54). Açık kalan iki küçük iş:
   - (İsteğe bağlı, Muhlis) En az yetki için kurulum kapsamını daraltmak: https://github.com/settings/installations/191955321 → "Only select repositories" → `sensorpod-elektronik`. API ile yapılamıyor, ekrandan yapılır.
   - (İsteğe bağlı) Elektronik kart sayfasındaki bağlantı durumuna tarayıcıdan bakılmadı; veritabanında hata yok.
2. **Muhlis (plm'den):** Tek serbest bırakma MDE'si: SensorPod ve SensorBoard A→B; MontajBraketi, SensorBoardPCB ve SensorFirmware serbest. Açık şüpheli bağ da gözden geçirilip kapatılır.
3. **Sonraki uygulama — 12 Aralık'ta önerilen sıra (Muhlis henüz seçmedi):**
   - **Yazılım (`yazilim.payandalab.com`) — öneri.** Elektroniğin aynı Git altyapısı (`git_link` `software` alanını destekliyor): Firmware parçası depoya bağlanır, commit'ler taslak sürüm olur, derleme/test sonucu görünür; isteğe bağlı yazılım → işlemci tahsis kontrolü. Elle iş: yalnızca DNS. Seçilirse önce brief yazılır.
   - KiCanvas ile etkileşimli şema ve kart (küçük iş).
   - Üretim takibi (`uretim.payandalab.com`): temel konfigürasyondan iş emri, seri no, "üretildiği gibi" konfigürasyon (büyük iş).
   - Simülasyon.
4. **Montaj geliştirmeleri** (istenirse): kutuyu doğrudan çizme (sürükle), kullanım silme önerisi (MDE), montajın STEP'i.
5. **Küçük açık işler:**
   - `muhliscevik@outlook.com` hesabına yedek yönetici rolü önerildi (Muhlis plm → Kullanıcılar'dan kendisi verebilir; Antigravity gerekmez).
   - Malzeme eşleme tablosu için düzenleme ekranı.
   - Bileşen 3B modelleri (KiCad kütüphanesi) sunucuda yok; kart 3B'si yalnızca kartı gösteriyor. İstenirse `kicad-packages3d` kurulabilir (büyük paket).
   - Örnek kartın şemasına U1/U2 sembolleri eklenebilir (şimdi "şemada 0, kartta 2"); DRC'deki 8 uyarı gözden geçirilebilir.
   - (İsteğe bağlı) Parametre aktarımı, ajan ve Git sürümlerinin açtığı "tanımlar" şüpheli bağı, dosya modelle tamamen aynıysa otomatik kapatılabilir; karar Muhlis'te.

## Alınmış kararlar (yeniden tartışmaya gerek yok)

- **Tarayıcıda katı modelleme**, sunucu çekirdekli (FreeCAD). Geometri çekirdeğini biz yazmıyoruz. SolidWorks kullanıcıları STEP ile gelir.
- **Ajan ve revizyon:** Ajan, dosya değişince yeni taslak sürüm açar; revizyon MDE ile değişir.
- **Zarf kuralları:** X = boy, Y = en, Z = yükseklik. Zarf üst sınırdır; ham blok zarfa bağlı değildir. `Payanda_` önekli FreeCAD nesneleri ölçüme ve görünüme girmez.
- **(10 Aralık) Modelleme ve aşım:** Zarf aşımı uyarıyla uygulanır, plm'de MDE açılır, uygulanınca modele yazılır. Telefonda tam modelleme. Kaydette ya da 10 dk hareketsizlikte yeni taslak sürüm. Kütle bütçesi aşımı yalnızca uyarı. Dosya başına tek modelleyen.
- **(10–11 Aralık) Systemodel geri yazımları** mevcut anahtarla ve dar izin listeleriyle yapılır; yeni anahtar yok.
- **(11 Aralık) Terimler:** Ekranda Türkçe, İngilizcesi `title`'da ve eğitimde. ECO → MDE. Veritabanı ve MCP tanımlayıcıları değişmez.
- **(11 Aralık) Disiplin ayrımı ve elektronik:**
  - Ayrım gerçekleştiren alt parçada, PayandaCore'daki soyut tanımlardan türetmeyle yapılır; soyut tanımlarda öznitelik yok.
  - Disiplinin kaynağı model; sistem elemanı yükündeki `discipline` alanında durur. Item yükü plm'in, değişmez.
  - Elektronikte ilk araç KiCad. Düzenleme masaüstünde, kasa Git; depolar müşteride kalır.
  - Kart çıktıları ve modelle karşılaştırma türetilmiştir, yalnızca gösterilir; model kaynak kalır.
  - Zarf Z'si, bileşen yükseklikleri gelene kadar kart kalınlığıyla karşılaştırılır.
  - Modelden iskelet yalnızca indirilir, kaydedilmez; kayıt Git bağlantısıyla başlar.
- **(11 Aralık) Montaj:** İçerik modelin aynasıdır (part usage = ürün ağacı satırı). Yer montaj dosyasında tutulur. Ekleme MDE ile yapılır. Alt parçası olan parçaya montaj üretilir.

## Teknik notlar

- **Yerel test:** `cd mvp && python -m pytest -q tests` (198 test geçiyor, 1 atlanıyor; `main` `66c60bb`). Demo çıktısı `mvp/demo_cikti.txt` ile aynı olmalı.
- **CI:** `ajan` → `freecad` işi gerçek FreeCAD ile dener (`ajan/freecad_dene.py`): okuyucu, yazıcı, başlangıç parçası, montaj ve yerleşim, görünüm (STEP girdisi dâhil), çekirdek.
- **Belgeler:** `docs/sunucu-kurulumu.md`, mbse-tool `docs/payanda-writeback.md`, proje belgeleri.
