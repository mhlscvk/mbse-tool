# Systemodel — Tanıtım

> Bu doküman, **systemodel.com** sitesini ve ürününü Claude'a (veya başka bir AI asistanına) tanıtmak amacıyla hazırlanmıştır. Ürünü doğru temsil etmek, soruları yanıtlamak veya pazarlama/içerik üretimi için referans olarak kullanılabilir.

## Tek cümlede

**Systemodel**, SysML v2 sistem modellerini doğrudan web tarayıcısında yazmayı, görselleştirmeyi ve AI desteğiyle düzenlemeyi sağlayan, kuruluma ihtiyaç duymayan bir modelleme platformudur.

- **Canlı adres:** https://systemodel.com
- **Marka konumu:** [System2Product](system2product_tanitim.md) ailesinin **aktif** kardeş platformu — "modelden ürüne" zincirinin modelleme katmanı.
- **Spec referansı:** OMG SysML v2.0 (formal/2025-09-03)

## Çözdüğü problem

Sistem mühendisliği araçları (Cameo, Capella, vb.) genelde ağır masaüstü lisansları, karmaşık kurulum ve yüksek maliyet gerektirir. Systemodel bu engeli kaldırır: bir tarayıcı sekmesi açıp SysML v2 metnini yazmaya başlamak yeterlidir — model anında ayrıştırılır, AST'ye dönüştürülür ve standart SysML görünümlerine (diyagramlara) yerleşir.

## Öne çıkan özellikler

- **Tam OMG SysML v2.0 uyumluluğu** — 93/93 metaclass, spesifikasyondaki tüm dil öğeleri (occurrence, individual/snapshot/timeslice, mesajlaşma, akış/karar/döngü aksiyonları, use case'ler, kısıtlar, vb.) destekleniyor.
- **8 standart görünüm türü:**
  - GV (General View), IV (Interconnection View), AFV (Action Flow View), STV (State Transition View)
  - SEQ (Sequence — özel SVG render, mesaj tipleri, aktivasyon çubukları, "Go to Code")
  - GRD (Grid — ilişki matrisi), BRW (Browser — ağaç görünümü, arama/filtre), GEO
- **Monaco tabanlı kod editörü** + gerçek zamanlı, otomatik yerleşimli (ELK layout) diyagram görüntüleyici — kod ile diyagram senkronize çalışır.
- **AI destekli sohbet ile düzenleme** — Claude, GPT ve Gemini sağlayıcıları desteklenir; ücretsiz katmanda Claude Haiku (aylık 50 istek), ücretli katmanda kullanıcının kendi API anahtarıyla sınırsız kullanım.
- **MCP (Model Context Protocol) sunucusu** — Claude Desktop, Cursor gibi MCP istemcileri projelere doğrudan bağlanıp dosya okuyup güncelleyebilir; değişiklikler uygulamada gerçek zamanlı (SSE) olarak görünür, diff/highlight/undo-redo ile.
- **Çoklu çalışma alanı modeli** — Sistem (salt-okunur örnek kütüphaneleri), Startup/Kurumsal (izole takım alanları), Kişisel projeler.
- **Element seviyesinde kilitleme** — takım çalışmasında birden fazla mühendis aynı dosya üzerinde çakışmadan, tek tek elementleri check-out/check-in ederek çalışabilir; tüm işlemler denetim kaydına (audit log) yazılır.
- **Bildirimler** — bir element üzerinde kilit talep edildiğinde ilgili kullanıcıya bildirim gider.
- **Rol tabanlı erişim** — Viewer / Editor / Admin ve kurumsal roller (Site Admin, Startup Admin, Startup User).
- **İki dilli arayüz** — Türkçe / İngilizce (runtime dil değişimi).
- **Eğitim modu** — SysML v2 ve MBSE prensiplerini adım adım öğreten, örnek projelerle desteklenen bir eğitim sayfası (Training).
- **Dışa aktarma** — diyagramları PNG/SVG olarak dışa aktarma.

## Kim için

- Sistem mühendisleri, MBSE (Model-Based Systems Engineering) uygulayan ekipler
- SysML v2'yi denemek/öğrenmek isteyen bireysel kullanıcılar ve öğrenciler
- Ağır masaüstü lisanslarına yatırım yapmadan önce modellemeyi denemek isteyen KOBİ'ler
- Claude Desktop / Cursor gibi AI araçlarıyla model üzerinde birlikte çalışmak isteyen ekipler

## Teknik özet (isteğe bağlı, geliştirici bağlamı için)

pnpm monorepo, 5 paket: `shared-types`, `diagram-service` (parser → AST → ELK layout), `lsp-server`, `api-server` (REST + auth + AI chat + MCP sunucusu), `web-client` (React + Monaco + SVG diyagram görüntüleyici). PostgreSQL + Prisma. JWT + Google OAuth ile kimlik doğrulama, AES-256-GCM ile şifrelenmiş API anahtarları. 1150+ otomatik test (birim + entegrasyon), production'da Hetzner VPS üzerinde Nginx + PM2 ile servis ediliyor.

## Durum

Production'da aktif olarak kullanılıyor (systemodel.com), sürekli geliştirme altında. Şu anda System2Product markası altında "aktif" platform statüsünde konumlandırılıyor; köprü platform (System2Product Platform) henüz geliştirme aşamasında.

## İlgili doküman

- [System2Product tanıtım dokümanı](system2product_tanitim.md) — çatı marka, vizyon ve hizmetler
