# Session Handover — System2Product Landing Site

> **Date:** 2026-05-23
> **For:** Next Claude Code session (Systemodel monorepo)
> **Subject:** `packages/landing` — System2Product public marketing site
> **Source brief:** `System2product/md_files/antigravity_scaffold_instructions.md`
> **Memory:** `~/.claude/projects/C--SysteModel/memory/project_landing_site.md`

---

## TL;DR — where we are

The landing site is **scaffolded, mobile-responsive, builds green, and is committed**
(not pushed). Next step is **real TR/EN content** (currently placeholder with `TODO`
markers). The owner browses via `pnpm dev` + Chrome Claude for visual review.

- **Last commit:** `3af584a feat: scaffold System2Product landing site` (61 files, +5618/−24)
- **Branch:** `master` — **NOT pushed** (push decision deferred to owner)
- **Build:** green — 25 pages + sitemap. Pre-commit hook ran full suite (1131 tests, all pass).

---

## What this is

Public marketing site for **System2Product** — umbrella brand + bridge platform
(model→product). **Systemodel** is the sibling platform (links to systemodel.com).
Domain **system2product.com** (owned; DNS not yet pointed). Primary goal: inbound
**training/consulting** requests from KOBİ (Turkish SME) leaders → the services page
is conversion-critical.

**Hard rules:**
- **FORBIDDEN names — never use:** "Payanda Lab", "Sistemdenge" (both retired).
- TR is primary (root paths); EN under `/en/`.
- No Tailwind, no React/Vue — pure Astro + vanilla CSS variables.

## Stack & key decisions (don't re-litigate without reason)

- **Astro 4.16 pinned deliberately** (`astro@^4.16.18`). The content collections use the
  v4 API (`src/content/config.ts`, `type: 'content'`, `post.render()`). Astro 5 replaced
  this with the loader API → would break. Owner accepted the v4 pin for phase 1; a v5
  migration is explicitly out of scope until after v1 launch.
- **`@astrojs/sitemap` pinned to exact `3.2.1`.** 3.7.x relies on the Astro-5-only
  `astro:routes:resolved` hook and crashes the build under Astro 4 (`_routes.reduce` on
  undefined). `@astrojs/mdx` pinned `~3.1.9` (v3 = Astro 4 compatible).
- **Static output** (`output: 'static'`). This matters: `Astro.url.searchParams` is empty
  at build time, so any query-param logic must run client-side (see contact form below).

## Architecture map

```
packages/landing/
  astro.config.mjs        i18n (tr default/root, en under /en/), mdx + sitemap, static
  src/
    i18n/utils.ts          routeMap (SINGLE source of truth for nav/lang-switch/hreflang)
                           + t() helper backed by tr.json / en.json
    layouts/               BaseLayout (SEO/OG/Twitter/hreflang/fonts) > PageLayout, BlogLayout
    components/            Header (hamburger), Footer, LanguageSwitcher, PlatformCard,
                           ServiceCard, FlowDiagram, EmailCapture, CTASection, FAQ, BlogCard
    pages/                 10 TR (root) + 10 EN (/en/*); blog/[...slug] dynamic routes; 404
    content/               config.ts + blog-tr/ (3) + blog-en/ (3) MDX placeholders
    styles/                tokens.css (brand vars), global.css (reset/grids/buttons), typography.css
  public/                  favicon.svg, og-image.png (generated placeholder), robots.txt
  nginx.conf.example       prod server block (serves dist/ directly)
  README.md                dev/build/deploy + first-launch (DNS/certbot/nginx) steps
```

**Responsive design (mobile-first):** breakpoints mobile `<768`, tablet `768–1023`,
desktop `≥1024`. Header uses a **CSS-only hamburger** (checkbox hack, no JS) with a
slide-down overlay; scroll lock via `html:has(.nav-toggle:checked){overflow:hidden}` in
global.css. Grids: `.grid-2` = 1→2→2 cols, `.grid-3` = 1→2→3 cols. FlowDiagram stacks
vertically with 90°-rotated arrows on mobile. Typography uses `clamp()` (H1 ~35→56px).

**Contact form pre-fill (important pattern):** services page CTAs link to
`/iletisim?subject=...` (and `/en/contact?subject=...`). The subject field is a styled
`<select>`. Because the build is static, the matching option is selected by a small
**inline `<script>`** that reads `location.search` client-side (server-side `selected`
kept only as a dev/SSR fallback). Options must stay in sync with the CTA query values.

## How to run

```bash
pnpm install                                   # if deps missing
pnpm --filter @systemodel/landing dev          # http://localhost:4321
pnpm --filter @systemodel/landing build        # static site -> dist/
pnpm --filter @systemodel/landing preview       # serve built dist
```
(The dev server from the previous session is gone — it died when the session closed.
Just start a new one.)

## Open items / next steps (priority order)

1. **Real TR/EN page copy** — all pages have placeholder text marked `TODO` (and
   `(TODO: nihai metin)` / `(TODO: final copy)` in service cards). Owner will provide
   content; then replace placeholders. This is the immediate next task.
2. **Formspree** — contact + EmailCapture forms are stubs (`action="#"`,
   `TODO: wire up to Formspree`). Decision: use Formspree; update the action URL once the
   account exists. (Open question A-03: list management like ConvertKit considered later.)
3. **OG image / favicon / logo** — `public/og-image.png` is a generated placeholder; keep
   until real branding arrives (Open question A-01: logo design pending).
4. **Analytics** — skipped for phase 1 (Plausible self-hosted likely, not decided).
5. **Possible tablet nav tweak** — at exactly 768px the 6 nav links + lang switcher may
   wrap to two lines (graceful, not broken). If the owner dislikes it, lower the hamburger
   threshold to `<1024` in `Header.astro`.
6. **Push** — commit `3af584a` is local only. Push decision pending.

## Deploy (when ready — see README for full steps)

Nginx serves `packages/landing/dist` directly; `scripts/deploy.sh` step 8 already builds
landing alongside the other packages. First-launch is one-time: point DNS
(`system2product.com` + `www` → 65.109.134.254), `certbot --nginx -d system2product.com
-d www.system2product.com`, and drop `nginx.conf.example` into **sites-enabled** directly
(project convention — not sites-available + symlink).

## Git state notes

- Commit `3af584a` contains ONLY the landing work: 58 new `packages/landing/*` files +
  3 modified (`pnpm-workspace.yaml`, `scripts/deploy.sh`, `pnpm-lock.yaml`).
- Deliberately EXCLUDED (still untracked/modified in the working tree, unrelated to
  landing): `.claude/settings.local.json` (M), `System2product/`, `claude_md_files/*`,
  `monitoring_mvp_brief.md`. Leave these alone unless the owner asks.
- `packages/landing/.gitignore` added (Astro standard: `dist/`, `.astro/`, `node_modules/`).
- Committed directly to `master` (owner's established workflow; all recent commits are on
  master). If a feature branch is wanted later, cherry-pick `3af584a`.
