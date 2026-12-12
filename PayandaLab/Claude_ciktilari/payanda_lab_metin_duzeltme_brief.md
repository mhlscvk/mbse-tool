# Payanda Lab — Metin Düzeltmesi Brief'i

> **Tarih:** 30 Ağustos 2026
> **Amaç:** Canlı sitede (payandalab.com) tespit edilen bir dil hatasının düzeltilmesi + benzer hatalar için genel bir tarama.

---

## 1. Kesinleşen Düzeltme

**Sorun:** "Yaşamak" fiili Türkçede bir **durumu/olayı** alır ("böyle bir kriz yaşadınız mı?"), ama doğrudan bir **kişiyi/müşteriyi** doğal şekilde almaz. Mevcut cümle bu yüzden bozuk duruyor.

**Değişecek metin (Vaka 2 — "Bilgi Neden Kasıtlı Paylaşılmıyor?"):**

| Eski | Yeni |
|---|---|
| `"Biz bunu istemedik" diyen bir müşteri yaşadınız mı?` | `"Biz bunu istememiştik" diyen bir müşteri ile karşılaştınız mı?` |

**Bu metin kaynak kodda muhtemelen tek bir yerde** (vaka verisinin "hook" / kısa özet alanı) tanımlı, ama **üç farklı yerde** görüntüleniyor — kaynağı düzeltmek üçünü de otomatik çözmeli:

1. `/vakalar` sayfasındaki Vaka 02 kartının özet metni
2. `/vakalar/02-bilgi-neden-kasitli-paylasilmiyor` sayfasının `<meta name="description">`, `og:description`, `twitter:description` etiketleri
3. (Kontrol edilmeli) Aynı sayfanın gövde metninde bu ifadenin tekrar geçtiği bir yer varsa (mevcut kontrolümüzde gövdede farklı, sorunsuz bir cümle vardı: *"müşterinin 'biz bunu istemedik' dediği bir şeye mi dönüşüyor?"* — bu zaten doğru, dokunmaya gerek yok)

**Kaynak dosya referansı:** Bu içerik `vaka_2_gelistirilmis.md` dosyasından geliyor olabilir (Claude.ai sohbetinde üretilen orijinal vaka dosyası) — o dosyada da aynı hata varsa, tutarlılık için orada da düzeltilmeli.

---

## 2. Genel Tarama Talebi

Sitede **6 vaka detay sayfası** var:
- `/vakalar/01-uretim-akisi-gorunmuyor` ✓ kontrol edildi, temiz
- `/vakalar/02-bilgi-neden-kasitli-paylasilmiyor` ✓ kontrol edildi, 1 hata bulundu (yukarıda)
- `/vakalar/03-kapasitenizin-bir-kismi-kayboluyor` — **tam metni kontrol edilmedi**
- `/vakalar/04-anlasmazligi-uzatmak` — **tam metni kontrol edilmedi**
- `/vakalar/05-arge-gectik-ama-yontemimiz-yok` — **tam metni kontrol edilmedi**
- `/vakalar/06-iyi-muhendislik-neden-yetmiyor` — **tam metni kontrol edilmedi**

**Lütfen bu 4 sayfanın tam metnini oku ve şu paternlere dikkat et:**

- `"[nesne] yaşadınız/yaşıyor musunuz"` gibi, fiilin doğal olarak almayacağı bir nesneyle kurulmuş cümleler (yukarıdaki hatayla aynı aile)
- Türkçe karakter eksiklikleri (ı/i, ş/s, ğ, ç, ö/o, ü/u karışıklığı)
- Anlamı bulanıklaştıran çift olumsuzluk veya devrik cümleler
- Meta description / OG / Twitter etiketlerinde de aynı kaynak metin kullanıldığı için, gövdede bulunan bir hata muhtemelen oralarda da tekrar ediyor — kaynağı düzelt, hepsi düzelsin

**Bulduğun her hatayı** aynı formatta (eski/yeni tablo) bir liste halinde raporla, ben onaylayınca uygula — otomatik toplu değişiklik yapma, çünkü bazı "hata gibi görünen" ifadeler bilinçli üslup tercihi olabilir (örn. kısa, emir kipli CTA cümleleri kasıtlı olarak sade tutuldu, "hata" değil).

---

## 3. Değerlendirilip Ertelenen İki Öneri (henüz uygulama, onay bekliyor)

Sahibi tarafından önerilen iki değişiklik daha vardı, ama bunlar **dil hatası değil, üslup tercihi** — ve mevcut halin daha güçlü olduğu değerlendirildi. **Onay gelene kadar dokunma:**

1. Ana sayfa: `"...durumunuzu anlamaya çalışırız."` — değiştirilmesi önerilen `"...durumunuz hakkında çalışma yapabiliriz."` daha soyut/bürokratik bulundu, orijinal tercih edildi.
2. `/vakalar`: `"...üzerine tıklayın."` — değiştirilmesi önerilen `"...tıklayıp ilerleyebilirsiniz."` daha uzun ve tekrarlı bulundu (tıklamak zaten ilerlemek demek), orijinal tercih edildi.

Sahibi bu ikisinde fikrini değiştirirse ayrı bir talimatla gelecek.

---

**Özet:** Sadece Bölüm 1'deki değişikliği uygula. Bölüm 2'yi tara ve rapor et (uygulama, sadece raporla). Bölüm 3'e dokunma.
