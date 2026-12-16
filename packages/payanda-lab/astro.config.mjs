import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// Eski danışmanlık sayfaları kaldırıldı (16 Aralık 2026); daha önce paylaşılan bağlantılar
// ana sayfaya düşer.
const eskiVakalar = [
  '01-uretim-akisi-gorunmuyor',
  '02-bilgi-neden-kasitli-paylasilmiyor',
  '03-kapasitenizin-bir-kismi-kayboluyor',
  '04-anlasmazligi-uzatmak',
  '05-arge-gectik-ama-yontemimiz-yok',
  '06-iyi-muhendislik-neden-yetmiyor',
];
const eskiSayfalar = ['/vakalar', '/teshis', '/tesekkur', '/hakkimizda', '/randevu', '/iletisim'];

export default defineConfig({
  site: 'https://payandalab.com',
  integrations: [sitemap()],
  output: 'static',
  redirects: Object.fromEntries([
    ...eskiSayfalar.map((p) => [p, '/']),
    ...eskiVakalar.map((s) => [`/vakalar/${s}`, '/']),
  ]),
  build: {
    inlineStylesheets: 'auto',
  },
});
