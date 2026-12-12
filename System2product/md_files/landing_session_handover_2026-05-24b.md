# Session Handover — System2Product Landing: Contact-Form Hotfix + Next-Session Plan

> **Date:** 2026-05-24 (second session this day)
> **For:** Next Claude Code session (Systemodel monorepo)
> **Subject:** `packages/landing` — production 405 on contact form fixed (mailto interim); next session = Resend + remaining content + Cloudflare migration
> **Previous handover:** `System2product/md_files/landing_session_handover_2026-05-24.md` (content + go-live)
> **Memory:** `~/.claude/projects/C--SysteModel/memory/project_landing_site.md`

---

## TL;DR — where we are

The contact form was returning **405 Not Allowed** in production: `action="#"` is a
placeholder and the static Nginx host rejects the POST. **Fixed this session** with an
interim `mailto:` form (no backend needed). **Live and verified.** Everything pushed +
deployed. No other Systemodel services touched.

- **Branch:** `master` — **pushed**, HEAD `aa96c1d`. Local == origin (0/0).
- **Live & verified:** `/iletisim/` + `/en/contact/` return 200 with `action="mailto:..."`.
- **Build:** green locally (25 pages) and on the VPS (25 pages).
- **Dev server:** stopped (none was running).

---

## What got done this session — commit `aa96c1d`

**Bug:** `system2product.com/iletisim` (and `/en/contact`) → **405** on submit, because
`<form action="#">` posts to the static host, which has no POST handler.

**Fix (interim, no backend):** switched both contact forms to a `mailto:` form:

```html
<form action="mailto:info@system2product.com" method="post" enctype="text/plain">
```

`method="post"` + `enctype="text/plain"` → the browser opens the user's mail app with the
form fields pasted into the body as `field=value`, and the `subject` field maps to the
mail subject. No POST ever reaches Nginx, so the 405 is gone.

Also added a small muted note under each form (TR + EN) telling the user the mail app will
open, with a direct `mailto:` fallback link to `info@system2product.com`.

**Files changed (only these two):**
- `packages/landing/src/pages/iletisim.astro` (TR)
- `packages/landing/src/pages/en/contact.astro` (EN)
- Each: form `action`/`method`/`enctype`, a `.form-note` paragraph, and `.form-note` CSS
  (`font-size: 0.875rem; color: var(--color-anthracite); opacity: 0.7; max-width: 520px`).
  Note: tokens.css has **no** `--text-sm` font-size token — used a literal `0.875rem`.

**Deploy (landing-only, the safe path — followed exactly):**
1. `git push origin master` (`f32f334..aa96c1d`).
2. `ssh root@65.109.134.254`, `cd /opt/systemodel && git pull origin master`.
3. `pnpm install --frozen-lockfile && pnpm --filter @systemodel/landing build`.
4. No nginx reload (content-only change; Nginx already serves `dist/`).

**Production verification:**
- `GET /iletisim/` and `/en/contact/` → **200** (the bare `/iletisim` returns a 301
  trailing-slash redirect — expected Astro behavior).
- Both pages serve `action="mailto:info@system2product.com" ... enctype="text/plain"` and
  the helper notes.
- Regression: home `/` → 200.
- Note: the **actual mail-app launch** is OS/browser-driven and can't be asserted via curl;
  the deployed markup is correct and standard.

---

## Next session — priorities (owner-named)

### 1. Resend backend (replace the mailto interim)
The `mailto:` form is a stopgap. Once Resend is set up, **revert the interim and wire the
forms to a real POST endpoint.** Things to decide/do:
- Resend API key + a sending domain/identity (likely `system2product.com` — needs DNS
  records: SPF/DKIM. **This ties into the Cloudflare migration below** — do DNS once.)
- Where does the POST go? Static Nginx can't run server code, so options:
  - a small endpoint on the existing **api-server** (3003) behind nginx, or
  - a serverless function (e.g. Cloudflare Worker/Pages Function once on Cloudflare).
- Also wire the **EmailCapture** component on the home page (still a Formspree stub per the
  prior handover — note: prior handover said Formspree; owner has since chosen **Resend**).
- When wiring real POST: restore a proper `action` + `method`, drop `enctype="text/plain"`,
  remove/adjust the "mail app will open" note, and handle success/error UI.

### 2. Remaining content pages (owner-provided copy, piecemeal)
Still placeholder/TODO: **vizyon/vision, systemodel, platform, blog.** Reusable components
are ready (see the prior handover's "Reusable component inventory": `ServiceCard`,
`ProblemCard`, `ProcessSteps`, `FlowDiagram` (dual-mode — don't break the compact fallback
on `/platform` + `/vizyon`), `PlatformCard`, `EmailCapture`, `CTASection`).

### 3. Move other domains to Cloudflare
Migrate the other domains' DNS to Cloudflare. Coordinate with Resend DNS (item 1) so SPF/
DKIM/MX records are set correctly in the new DNS provider. Watch for:
- Proxy (orange-cloud) vs DNS-only — TLS already terminates at Nginx via Let's Encrypt on
  the VPS; if Cloudflare proxies, decide on SSL mode (Full/Full-strict) to avoid loops.
- Don't break the existing `system2product.com` cert/redirect setup mid-migration.

---

## Conventions / facts to carry forward (still true)

- **TR is primary** (root paths); **EN under `/en/`**. Keep parallel.
- `src/i18n/utils.ts` `routeMap` = single source of truth for nav/lang-switch/hreflang.
- No Tailwind, no React — pure **Astro + vanilla CSS** (`src/styles/tokens.css`).
- **Astro 4 pinned deliberately** (`astro@^4.16`, `@astrojs/sitemap@3.2.1`). Don't upgrade casually.
- Light theme only. Palette: ink/amber/copper/cream. tokens.css has **no font-size scale**.
- **FORBIDDEN names — never use:** "Payanda Lab", "Sistemdenge".
- Contact subject options live in `iletisim.astro` / `en/contact.astro`; keep CTA `?subject=`
  query values on the services/home pages in sync with these lists.
- **Deploy = landing-only safe path** (above). Do **NOT** use `scripts/deploy.sh` (stale
  REMOTE_BRANCH + `git add -A`). Static site: no pm2, no prisma.
- **SSL:** Let's Encrypt for `system2product.com` + `www`, **expires 2026-08-22**, certbot
  auto-renew. **HTTP/2 still NOT enabled** (HTTP/1.1) — optional one-liner, deferred.
- **nginx vhost:** `/etc/nginx/sites-enabled/system2product.conf` is a **regular file (not a
  symlink)**, `root /opt/systemodel/packages/landing/dist`.

---

## Git / repo state notes

- `master` HEAD = `aa96c1d`, pushed to `origin` (github.com/mhlscvk/mbse-tool). Local == origin.
- Pre-commit hook runs the full suite (web-client 128 tests passed this session; the full
  monorepo suite runs too). Keep builds/tests green.
- The landing content commits from the prior session (`3301417` home, `d32c9d8` services)
  **are in master's history** (verified ancestors); non-landing **renderer "Phase 1 Slice
  2d" work** is interleaved on the same linear master — that's expected, nothing lost.
- `System2product/` (content sources + handovers, incl. this file) is **untracked by
  design** — leave it untracked unless the owner says otherwise.

---

## How to run / verify locally

```bash
pnpm --filter @systemodel/landing dev      # http://localhost:4321
pnpm --filter @systemodel/landing build    # static -> dist/, must stay green (25 pages)
```
When touching `FlowDiagram`: confirm `/platform` and `/vizyon` still render the **compact**
flow (they pass `lang`, not `steps`).
