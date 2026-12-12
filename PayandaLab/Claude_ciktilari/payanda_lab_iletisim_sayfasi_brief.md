# Payanda Lab — "Bize Ulaşın" Sayfası Brief'i

> **Tarih:** 31 Ağustos 2026
> **Amaç:** Siteye düşük taahhütlü bir iletişim kapısı eklemek — ana huniyi (vaka → randevu) bozmadan.

---

## 1. Ne ekleniyor

Yeni bir sayfa: **`/iletisim`** (veya benzer bir slug — mevcut URL yapısına uygun olsun).

**Bu sayfa ana navigasyona eklenmez.** Sadece **footer'da** (her sayfanın altında zaten var olan alanda) küçük bir link olarak yer alır — örneğin mevcut footer metninin (`Payanda Lab · Ankara`) yanına veya altına.

**Sebep:** Site şu an bilinçli olarak dar bir huni üzerine kurulu (vaka tanıma → randevu). İletişim sayfasını ana menüye koymak, ziyaretçiye asıl hedeften kolay bir kaçış yolu verir. Footer'da kalması, "erişilebilir ama öne çıkarılmayan" doğru dengeyi sağlıyor.

---

## 2. Sayfa İçeriği

Basit tutulmalı — form yok (backend/veritabanı olmadığı için randevu sayfasındaki "uygun değil" akışında yaptığımız gibi `mailto:` yaklaşımı burada da geçerli).

**İçerik taslağı:**

```
Başlık: Bize Ulaşın

Kısa metin:
"Vakalardan hiçbiri tam size uymadıysa, ya da farklı bir konuda 
yazmak isterseniz, bize doğrudan ulaşabilirsiniz."

İletişim seçenekleri:
1. E-posta: info@payandalab.com (mailto: link)
2. Geri yönlendirme: "Ya da doğrudan ücretsiz bir tanışma görüşmesi 
   ayarlayın" → /randevu sayfasına link
3. (opsiyonel) LinkedIn profili linki — kampanya zaten LinkedIn 
   üzerinden yürüdüğü için bazı ziyaretçiler oradan devam etmeyi 
   tercih edebilir
```

**Tasarım:** Mevcut tasarım sistemiyle birebir tutarlı olmalı — koyu zemin (`--bg: #0d0e0f`), amber vurgu (`--accent-bright: #f59e0b`), Fraunces/JetBrains Mono/Inter Tight font kombinasyonu. Diğer sayfalardaki (`Hakkımızda` gibi) sade, kart tabanlı düzenle uyumlu olsun — yeni bir görsel dil icat edilmesin.

---

## 3. Footer Güncellemesi

Mevcut footer'a (`Payanda Lab · Ankara · [diğer mevcut linkler]`) yeni bir link eklenir: **"İletişim"** veya **"Bize Ulaşın"** — sade metin link, buton değil, footer'ın mevcut sessiz/düşük vurgulu tonuna uygun.

---

**Özet:** Yeni sayfa + footer linki. Ana menüye dokunulmaz. Form/backend gerekmez, `mailto:` yeterli. Tasarım sistemine sadık kalınır.
