# Session Handover — System2Product Landing: Content + Go-Live

> **Date:** 2026-05-24
> **For:** Next Claude Code session (Systemodel monorepo)
> **Subject:** `packages/landing` — Services + Home copy finalized, **site deployed live**
> **Previous handover:** `System2product/md_files/landing_session_handover_2026-05-23.md`
> **Memory:** `~/.claude/projects/C--SysteModel/memory/project_landing_site.md` (updated this session)

---

## TL;DR — where we are

**system2product.com is LIVE in production** (HTTPS, valid cert). Services and Home
pages have **final production copy**. Everything is pushed, deployed, and documented.
Remaining landing pages (vizyon, systemodel, platform, blog) still have **placeholder
copy** — owner will provide content piecemeal, **not urgent**.

- **Branch:** `master` — **pushed** (HEAD `3301417`).
- **Live:** https://system2product.com + https://www.system2product.com (HTTP→HTTPS redirect).
- **Build:** green, 25 pages + sitemap. Pre-commit hook runs full suite (~1131 tests, all pass).
- **No other Systemodel services were touched** (api/diagram/lsp/web-client untouched).

---

## What got done this session

### 1. Services page final copy — commit `d32c9d8`
`/danismanlik` (TR) + `/en/services` (EN). Source: `System2product/md_files/system2product_hizmetler_icerik_final.md`.
Structure: Hero → "Tanıdık geliyor mu?" (4 problem cards 2x2) → 4 service cards
(desc + ✓ list + format tag) → "Nasıl çalışıyoruz?" (4-step process) → FAQ (10 Q)
→ closing CTA (email link + trust line). A later fix centered the FAQ heading and
hardened the mobile process-arrow rotation.

### 2. Home page final copy + 7-section restructure — commit `3301417`
`/` (TR) + `/en/` (EN). Source: `System2product/md_files/system2product_anasayfa_icerik_final.md`.
Restructured 4 → 7 sections: Hero (paired headline) → Problem framing (NEW, 2 centered
paragraphs) → Flow (3 rich steps) → Services teaser (4 short cards) → Platforms (2 big
cards) → Bottom CTA → Email capture (NEW).

### 3. Go-live deployment
Pushed master, deployed landing-only to the VPS, added nginx vhost, issued Let's Encrypt
cert via certbot. See "Production / deployment facts" below.

---

## Reusable component inventory (all in `src/components/`)

These were built/extended this session and are ready for the remaining pages:

- **`ServiceCard`** — `icon`, `title`, `description`, optional `items[]` (✓ checklist),
  optional `formatTag` (mono bottom line). Omit `items`/`formatTag` for a short teaser card.
- **`ProblemCard`** — `quote` + `body`. Copper left rail (distinct from ServiceCard's amber top).
- **`ProcessSteps`** — `steps: {num,title,tag,body}[]`. Arrow-connected; stacks vertically
  **≤1023px** with 90°-rotated arrows (4 dense cards need the wider breakpoint).
- **`FlowDiagram`** — **dual-mode**:
  - Rich: `steps: {icon,num,title,description,tag}[]` (home page). Stacks **≤767px**.
  - Compact: `lang` only → original 3-box Model→Bridge→Produce (platform/vision pages). **Do not break this fallback.**
- **`PlatformCard`** — `title`, `description`, optional `subtitle`, `features[]` (✓ list),
  `statusVariant` (`active`=green / `dev`=amber), `ctaVariant` (`primary` amber button /
  `secondary` outline / `link` text link), `status`, `href`, `ctaLabel`, `external`.
- **`EmailCapture`** — `heading`, `buttonLabel`, `placeholder`, `hideLabel` (visually hides
  the label for a11y when the section already has a visible heading). Form is a Formspree stub.
- **`CTASection`** — `title`, `text`, `ctaLabel`, `ctaHref`, optional `secondaryLabel`/
  `secondaryHref` (button), `email`+`emailText` (small link below), `note` (trust line).

**Section header pattern** (used inline on the pages, scoped CSS): `.section-head` /
`.section-head-center` + `.section-sub`. Centered for problem/flow/FAQ-on-services;
left-aligned for services-list and platforms (matches site convention).

---

## Conventions to follow for the remaining pages

- **Primary CTA convention:** "Tanışma görüşmesi planlayın" / "Schedule an intro call"
  → `${routeMap.contact[lang]}?subject=Tanışma görüşmesi` (TR) / `?subject=Intro call` (EN).
  Those subject options **already exist** in `iletisim.astro` / `en/contact.astro` — keep
  CTA query values in sync with the option lists if you add new ones.
- TR is primary (root paths); EN under `/en/`. Keep TR + EN parallel.
- `src/i18n/utils.ts` `routeMap` is the single source of truth for nav/lang-switch/hreflang.
- No Tailwind, no React — pure Astro + vanilla CSS variables (`src/styles/tokens.css`).
- **Astro 4 pinned deliberately** (`astro@^4.16`, `@astrojs/sitemap@3.2.1` exact). Don't upgrade casually.
- Light theme only. Brand palette: ink/amber/copper/cream.
- **FORBIDDEN names — never use:** "Payanda Lab", "Sistemdenge" (both retired).

---

## Production / deployment facts (non-obvious)

- **nginx vhost:** `/etc/nginx/sites-enabled/system2product.conf` — a **regular file**, NOT
  a symlink (same convention as the `systemodel` file). `root /opt/systemodel/packages/landing/dist`.
  Separate vhost from systemodel.com (name-based); no `default_server`.
- **Deploy (landing-only, the safe path):**
  1. `git push origin master` locally
  2. On VPS: `ssh root@65.109.134.254`, `cd /opt/systemodel && git pull origin master`
  3. `pnpm install --frozen-lockfile && pnpm --filter @systemodel/landing build`
  4. nginx already serves `dist/` — no reload needed for content-only changes.
  - **Static site: no pm2, no prisma, no other services involved.** Do NOT use `scripts/deploy.sh`
    (stale REMOTE_BRANCH + `git add -A` — see `project_deployment` memory).
- **SSL:** Let's Encrypt cert for `system2product.com` + `www`, **expires 2026-08-22**,
  auto-renew scheduled (certbot). Issued non-interactively:
  `certbot --nginx -n --agree-tos --no-eff-email --email mhlscvk@gmail.com --redirect -d system2product.com -d www.system2product.com`.
- **HTTP/2:** NOT enabled (responses are HTTP/1.1, same as systemodel.com). Deferred by
  owner — optional one-line follow-up (`http2 on;` in the 443 block + reload) if desired.
- Verified live: apex + www return 200; HTTP 301→HTTPS; **systemodel.com regression check passed (200)**.

---

## Open items / next steps (priority order, none urgent)

1. **Remaining page copy (owner-provided, piecemeal):** vizyon/vision, systemodel,
   platform, blog. Still placeholder/TODO. Components above are ready to use.
2. **Formspree wiring:** contact + EmailCapture forms are stubs (`action="#"`,
   `TODO: wire up to Formspree`). Decision: use Formspree; needs the form ID/URL.
3. **Optional polish from Chrome Claude QA (non-blocking):** mobile email-section gap;
   heading-alignment consistency (may be an intentional design choice — confirm with owner).
4. **og-image / favicon / logo** — `public/og-image.png` is a generated placeholder; real
   branding pending.
5. **Analytics** — skipped (Plausible self-hosted likely, not decided).
6. **HTTP/2** — see above; deferred.

---

## Git / repo state notes

- `master` HEAD = `3301417`, pushed to `origin` (github.com/mhlscvk/mbse-tool).
- Note: the remote/master also carries non-landing **"Phase 1 Slice 2d.3" renderer work**
  (`6dfe853` and ancestors) authored elsewhere. The home commit cleanly fast-forwards on top
  of it. Those renderer changes are in the VPS working tree but their PM2 services were **not**
  rebuilt/restarted this session (intentional — landing-only deploy).
- Content source files + handovers live under **`System2product/`** which is **untracked**
  (deliberately excluded from commits — same as the previous handover). This handover doc is
  there too; leave `System2product/` untracked unless the owner says otherwise.
- Local dev server (was on :4321) is stopped.

---

## How to run / verify locally

```bash
pnpm --filter @systemodel/landing dev      # http://localhost:4321
pnpm --filter @systemodel/landing build     # static -> dist/, must stay green (25 pages)
```
Regression to watch when touching `FlowDiagram`: confirm `/platform` and `/vizyon` still
render the **compact** flow (they pass `lang`, not `steps`).
