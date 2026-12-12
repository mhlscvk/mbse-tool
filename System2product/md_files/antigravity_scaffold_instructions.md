# Instructions for Antigravity Claude — packages/landing Scaffold

> **For:** Antigravity Claude working on the SysteModel monorepo
> **From:** Muhlis (via claude.ai planning session)
> **Date:** 23 May 2026 (evening update — brand renamed)

## Context

We're adding a public landing site for **System2Product** — an umbrella
brand that also represents the bridge platform Muhlis's team is building.
Systemodel (existing) is positioned as a sibling platform.

You analyzed the codebase earlier and recommended Astro as a separate
`packages/landing`. We're proceeding with that recommendation.

**IMPORTANT — Brand name change:** Earlier planning used the name
"Payanda Lab". That name has been retired. The current brand is
**System2Product**. The domain is **system2product.com** (already owned
by Muhlis). Never use "Payanda Lab" anywhere in code, copy, or comments.

## Brand and Content Decisions (do not deviate)

- **Brand name:** System2Product (camelCase in code, no space in display)
- **Domain:** system2product.com (root)
- **Tagline (TR):** "Mühendisliği uçtan uca düşünen atölye"
- **Tagline (EN, subordinate):** "From model to product, end to end"
- **Vision (TR):** Mühendisin SysML v2'de modellediği sistemi, AI destekli
  bir zincirle mekanik, yazılım ve donanım üretim dokümanlarına dönüştüren
  uçtan uca mühendislik atölyesi.
- **Vision (EN):** An engineering atelier that turns SysML v2 system models
  into mechanical, software, and hardware production documents through an
  AI-powered chain.
- **Two-platform structure:**
  - **Systemodel** — sibling modeling platform, active, links to `systemodel.com`
  - **System2Product Platform** — the bridge platform (model→product), in
    development; this brand site doubles as its landing page
- **Primary business goal:** Generate inbound requests from KOBİ
  (Turkish SME) technical leaders for **training and consulting services**.
  The services page must be prominent and conversion-optimized.
- **Forbidden:** Never use the old names "Sistemdenge" or "Payanda Lab"
  anywhere.

## Scaffold Requirements

### Tech stack
- Astro 4+ (latest stable)
- TypeScript strict mode
- MDX content collections
- Astro built-in i18n routing
- Vanilla CSS with CSS variables (no Tailwind, no styled-components)
- pnpm workspaces (matches existing monorepo)
- Package name: `@systemodel/landing` (kept under existing monorepo scope)

### Directory structure
```
packages/landing/
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── README.md
├── public/
│   ├── favicon.svg
│   ├── og-image.png         (placeholder, 1200x630)
│   └── robots.txt
├── src/
│   ├── pages/
│   │   ├── index.astro                  → /
│   │   ├── vizyon.astro                 → /vizyon
│   │   ├── systemodel.astro             → /systemodel
│   │   ├── platform.astro               → /platform
│   │   ├── danismanlik.astro            → /danismanlik   ← SERVICES PAGE
│   │   ├── iletisim.astro               → /iletisim
│   │   ├── gizlilik.astro               → /gizlilik
│   │   ├── kosullar.astro               → /kosullar
│   │   ├── blog/
│   │   │   ├── index.astro              → /blog
│   │   │   └── [...slug].astro          → /blog/yazi-basligi
│   │   └── en/
│   │       ├── index.astro              → /en/
│   │       ├── vision.astro
│   │       ├── systemodel.astro
│   │       ├── platform.astro
│   │       ├── services.astro
│   │       ├── contact.astro
│   │       ├── privacy.astro
│   │       ├── terms.astro
│   │       └── blog/
│   │           ├── index.astro
│   │           └── [...slug].astro
│   ├── components/
│   │   ├── Header.astro
│   │   ├── Footer.astro
│   │   ├── LanguageSwitcher.astro
│   │   ├── PlatformCard.astro
│   │   ├── ServiceCard.astro            ← for services page
│   │   ├── FlowDiagram.astro            (Modelle → Köprüle → Üret)
│   │   ├── EmailCapture.astro
│   │   ├── CTASection.astro
│   │   ├── FAQ.astro                    ← for services page
│   │   └── BlogCard.astro
│   ├── layouts/
│   │   ├── BaseLayout.astro             (HTML shell, SEO meta, fonts)
│   │   ├── PageLayout.astro             (standard page with header+footer)
│   │   └── BlogLayout.astro             (blog post layout)
│   ├── content/
│   │   ├── config.ts                    (Astro content collections schema)
│   │   ├── blog-tr/
│   │   │   ├── system2product-neden-var.mdx
│   │   │   ├── modelden-urune-tam-zincir.mdx
│   │   │   └── systemodel-mcp-entegrasyonu.mdx
│   │   └── blog-en/
│   │       ├── why-system2product.mdx
│   │       ├── model-to-product-full-chain.mdx
│   │       └── systemodel-mcp-integration.mdx
│   ├── i18n/
│   │   ├── tr.json                      (UI strings, TR)
│   │   ├── en.json                      (UI strings, EN)
│   │   └── utils.ts                     (translation helper)
│   ├── styles/
│   │   ├── tokens.css                   (CSS variables)
│   │   ├── global.css                   (resets + base styles)
│   │   └── typography.css               (heading + body styles)
│   └── assets/
│       └── (illustrations, icons — placeholders)
```

### Design tokens (`src/styles/tokens.css`)
```css
:root {
  /* Colors */
  --color-ink: #1A2238;          /* primary, headlines, navbar */
  --color-amber: #D4A24C;        /* accent, CTA, links */
  --color-anthracite: #2A2D34;   /* body text */
  --color-cream: #F4F1EA;        /* background */
  --color-copper: #B47242;       /* hover, decorative */

  /* Surfaces */
  --bg-page: var(--color-cream);
  --bg-card: #FFFFFF;
  --bg-dark: var(--color-ink);
  --text-primary: var(--color-anthracite);
  --text-inverse: var(--color-cream);
  --text-accent: var(--color-amber);

  /* Typography */
  --font-display: 'Fraunces', Georgia, serif;
  --font-body: 'IBM Plex Sans', system-ui, sans-serif;
  --font-mono: 'JetBrains Mono', 'Courier New', monospace;

  /* Spacing scale */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 16px;
  --space-4: 24px;
  --space-5: 32px;
  --space-6: 48px;
  --space-7: 64px;
  --space-8: 96px;
  --space-9: 128px;

  /* Layout */
  --max-width: 1200px;
  --max-width-prose: 720px;

  /* Radii */
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 16px;

  /* Shadows */
  --shadow-sm: 0 1px 2px rgba(26, 34, 56, 0.08);
  --shadow-md: 0 4px 12px rgba(26, 34, 56, 0.10);
  --shadow-lg: 0 12px 32px rgba(26, 34, 56, 0.12);
}
```

### i18n config (`astro.config.mjs`)
```js
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://system2product.com',
  integrations: [mdx(), sitemap()],
  i18n: {
    defaultLocale: 'tr',
    locales: ['tr', 'en'],
    routing: {
      prefixDefaultLocale: false  // /vizyon (TR), /en/vision (EN)
    }
  },
  output: 'static',
  build: {
    inlineStylesheets: 'auto'
  }
});
```

### Content collection schema (`src/content/config.ts`)
```ts
import { defineCollection, z } from 'astro:content';

const blogSchema = z.object({
  title: z.string(),
  description: z.string(),
  publishedAt: z.date(),
  updatedAt: z.date().optional(),
  author: z.string().default('Muhlis Çevik'),
  tags: z.array(z.string()).default([]),
  draft: z.boolean().default(false),
  coverImage: z.string().optional(),
});

export const collections = {
  'blog-tr': defineCollection({ type: 'content', schema: blogSchema }),
  'blog-en': defineCollection({ type: 'content', schema: blogSchema }),
};
```

### Placeholder MDX files
Create the 6 MDX files listed in the directory structure with realistic
frontmatter and a single paragraph of placeholder content. Actual content
will be provided separately.

### Nginx server block (`packages/landing/nginx.conf.example`)
```nginx
server {
    listen 443 ssl http2;
    server_name system2product.com www.system2product.com;

    root /opt/systemodel/packages/landing/dist;
    index index.html;

    ssl_certificate /etc/letsencrypt/live/system2product.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/system2product.com/privkey.pem;

    # Security headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    # Static asset caching
    location ~* \.(jpg|jpeg|png|gif|ico|css|js|woff2|svg)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # HTML files — short cache
    location ~* \.html$ {
        expires 5m;
        add_header Cache-Control "public, must-revalidate";
    }

    location / {
        try_files $uri $uri.html $uri/ =404;
    }

    error_page 404 /404.html;
}

server {
    listen 80;
    server_name system2product.com www.system2product.com;
    return 301 https://$host$request_uri;
}
```

### Deploy integration (`scripts/deploy.sh` modification)
Add a build step after `web-client` build:
```bash
pnpm --filter @systemodel/landing build
```
Nginx server block points directly to `packages/landing/dist`, so no
file copying needed beyond the build.

### Additional notes
- All pages must include proper `<title>`, `<meta description>`, Open Graph
  tags, and Twitter Card tags via `BaseLayout.astro`.
- Add `<link rel="alternate" hreflang="...">` tags for TR/EN sibling pages.
- Generate `sitemap.xml` automatically.
- Headers and footers must include the language switcher with smart link
  resolution.
- **Services page is conversion-critical**: it should have prominent CTAs
  driving to the contact form with a pre-filled subject ("Consulting
  request" / "Training request").
- Email capture and contact forms: stub with `<form action="#">` and TODO
  comment — actual backend (Formspree) added later.
- Page copy can be placeholder Turkish — actual content provided separately.

## What to deliver

1. **Scaffolded `packages/landing/` directory** with all files above
2. **Updated root `package.json`** if workspaces config needs it
3. **Updated `scripts/deploy.sh`** with the new build step
4. **`packages/landing/nginx.conf.example`** for server use
5. **`packages/landing/README.md`** explaining:
   - How to run dev (`pnpm --filter @systemodel/landing dev`)
   - How to build (`pnpm --filter @systemodel/landing build`)
   - How to add a blog post
   - How to deploy
6. **First-launch instructions** in README:
   - DNS A record setup (`system2product.com` → 65.109.134.254)
   - Certbot command (`certbot --nginx -d system2product.com -d www.system2product.com`)
   - Nginx symlink command

## What NOT to do

- Don't touch `packages/web-client` — Systemodel SPA stays untouched
- Don't add Tailwind or any CSS framework
- Don't add React/Vue to landing — pure Astro
- Don't write actual content — leave placeholders, mark with TODO
- Don't set up analytics yet (Plausible decision pending)
- Don't create logo or branding assets
- Don't add SSO or dashboard — that's Phase 3

## After you finish

Reply with:
- Summary of what was created
- Exact pnpm commands for dev and build
- Any deviations from this spec (with reasoning)
- Open questions for me

I'll then provide actual page content (Turkish + English) for placeholders.
