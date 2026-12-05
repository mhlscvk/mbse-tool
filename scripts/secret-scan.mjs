#!/usr/bin/env node
/**
 * Secret scan for added lines and added files. No dependencies (Node >= 18).
 *
 *   node scripts/secret-scan.mjs --staged            pre-commit: what is about to be committed
 *   node scripts/secret-scan.mjs --range BASE..HEAD  CI: every commit in the range (a secret added
 *                                                    and removed again inside a PR still counts,
 *                                                    because it stays in history)
 *   node scripts/secret-scan.mjs --files             every tracked file in the working tree (audit)
 *
 * Exits 1 when something is found. Findings show the file, line, rule and a
 * masked prefix only; the secret itself is never printed.
 *
 * GitHub push protection only knows provider token formats (GitHub, AWS, ...);
 * this also covers Systemodel's own tokens and files that must never be
 * committed. A line containing `secret-scan:allow` is skipped (for test
 * fixtures that look like secrets; say why next to it).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const RULES = [
  ['Systemodel MCP / OAuth token', /\b(?:mcp|smo_at|smo_rt|smo_ac)_[A-Za-z0-9_-]{40,}/],
  ['Private key block', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{30,}/],
  ['OpenAI API key', /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['Stripe secret key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/],
  ['Database URL with password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s:/@'"]+:(?!\*{3}@|password@|postgres@|pass@|\$\{)[^\s@'"]{6,}@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/])/],
];

/** Files that must never be committed, whatever their content. */
const BLOCKED_PATHS = [
  ['env file', /(?:^|\/)\.env(?:\.(?!example$|sample$|template$)[^/]*)?$/],
  ['local Claude settings', /(?:^|\/)\.claude\/settings\.local\.json$/],
  ['key/certificate file', /\.(?:pem|p12|pfx|key)$/],
  ['SSH private key', /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/],
];

const ALLOW = 'secret-scan:allow';

const git = (...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
  encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024,
});

const mask = (s) => `${s.slice(0, Math.min(8, Math.floor(s.length / 3)))}…(${s.length} chars)`;

const findings = [];

function scanLine(where, text) {
  if (text.includes(ALLOW)) return;
  for (const [rule, re] of RULES) {
    const m = text.match(re);
    if (m) findings.push(`${where}  ${rule}: ${mask(m[0])}`);
  }
}

function checkPath(where, path) {
  for (const [rule, re] of BLOCKED_PATHS) {
    if (re.test(path)) findings.push(`${where}  ${rule} must not be committed`);
  }
}

/** Parse `git diff/log -p -U0` output: scan added lines and added/modified paths. */
function scanPatch(patch) {
  let commit = '';
  let path = null;
  let line = 0;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('__COMMIT__')) { commit = raw.slice(10, 17) + ' '; path = null; continue; }
    if (raw.startsWith('diff --git ')) {
      const m = raw.match(/^diff --git a\/.* b\/(.*)$/);
      path = m ? m[1] : null;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      if (raw === '+++ /dev/null') { path = null; continue; } // deleted file
      path = raw.startsWith('+++ b/') ? raw.slice(6) : path;
      if (path) checkPath(`${commit}${path}`, path);
      continue;
    }
    if (raw.startsWith('Binary files ') && path && !raw.includes(' and /dev/null differ')) {
      checkPath(`${commit}${path}`, path);
      continue;
    }
    if (raw.startsWith('@@')) {
      const m = raw.match(/\+(\d+)/);
      line = m ? Number(m[1]) : 0;
      continue;
    }
    if (path && raw.startsWith('+')) {
      scanLine(`${commit}${path}:${line}`, raw.slice(1));
      line++;
    }
  }
}

const [mode, arg] = process.argv.slice(2);
if (mode === '--staged') {
  scanPatch(git('diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--diff-filter=ACMR'));
} else if (mode === '--range' && arg) {
  scanPatch(git('log', '-p', '-U0', '--no-color', '--no-ext-diff', '--format=__COMMIT__%H', '--diff-filter=ACMR', arg));
} else if (mode === '--files') {
  for (const path of git('ls-files', '-z').split('\0').filter(Boolean)) {
    checkPath(path, path);
    let text;
    try { text = readFileSync(path, 'utf8'); } catch { continue; } // working tree
    if (text.includes('\0')) continue; // binary
    text.split('\n').forEach((l, i) => scanLine(`${path}:${i + 1}`, l));
  }
} else {
  console.error('usage: secret-scan.mjs --staged | --range BASE..HEAD | --files');
  process.exit(2);
}

if (findings.length) {
  console.error(`secret-scan: ${findings.length} finding(s); nothing was printed in full.`);
  for (const f of findings) console.error(`  ${f}`);
  console.error('Remove the secret (and rotate it if it was ever pushed). For a harmless test fixture,'
    + ` add a "${ALLOW}" comment on that line explaining why.`);
  process.exit(1);
}
console.log('secret-scan: clean');
