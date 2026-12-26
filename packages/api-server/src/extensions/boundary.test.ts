/**
 * Sınır bekçisi: Payanda'ya özel kod `extensions/payanda/` içinde durur. Onun dışında "payanda"
 * geçen her dosya aşağıdaki listede, nedeniyle yazılıdır. Yeni bir dosya listede yoksa test kırılır:
 * kodu modüle koyun; çekirdek ona `extensions/index.ts` üzerinden ulaşır. Listedeki bir dosyada artık
 * "payanda" geçmiyorsa satırı silin (liste yalnızca küçülür).
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const SCAN = ['packages', 'scripts'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-next', 'build', 'coverage', 'migrations', 'out', 'target']);
const SOURCE = /\.(ts|tsx|js|mjs|cjs|java|prisma|sysml|sh|css|html)$/;
const TEST = /\.test\.tsx?$/;
const MODULE = 'packages/api-server/src/extensions/payanda/';

const ALLOWED: string[] = [
  'packages/api-server/prisma/oauth-client.ts',
  'packages/api-server/prisma/schema.prisma',
  'packages/api-server/prisma/scoped-token.ts',
  'packages/api-server/src/config/constants.ts',
  'packages/api-server/src/index.ts',
  'packages/api-server/src/lib/auth-helpers.ts',
  'packages/api-server/src/lib/request-auth.ts',
  'packages/api-server/src/mcp/payanda-guide.ts',
  'packages/api-server/src/mcp/resources.ts',
  'packages/api-server/src/mcp/server.ts',
  'packages/api-server/src/mcp/tools.ts',
  'packages/api-server/src/routes/oauth.ts',
  'packages/api-server/src/routes/payanda.ts',
  'packages/api-server/src/routes/projects.ts',
  'packages/api-server/src/services/common-errors.ts',
  'packages/api-server/src/services/diagnostics-ops.ts',
  'packages/api-server/src/services/engineering-view.ts',
  'packages/api-server/src/services/oauth-ops.ts',
  'packages/api-server/src/services/payanda-checks.ts',
  'packages/api-server/src/services/payanda-numbers.ts',
  'packages/api-server/src/services/payanda-projects.ts',
  'packages/api-server/src/services/payanda-verification.ts',
  'packages/api-server/src/services/payanda-writeback.ts',
  'packages/api-server/src/services/pilot-diagnostics.ts',
  'packages/api-server/src/services/project-ref.ts',
  'packages/api-server/src/services/project-share-ops.ts',
  'packages/api-server/src/services/service-identity.ts',
  'packages/api-server/src/services/structural-ops.ts',
  'packages/api-server/src/services/sysml-api.ts',
  'packages/api-server/src/services/sysml-commits.ts',
  'packages/api-server/src/services/view-model.ts',
  'packages/api-server/src/services/view-warnings.ts',
  'packages/api-server/src/services/write-gate.ts',
  'packages/diagram-service/src/parser/payanda-core-library.ts',
  'packages/diagram-service/src/parser/sysml-text-parser.ts',
  'packages/shared-types/payanda/PayandaCore.sysml',
  'packages/shared-types/src/api.ts',
  'packages/shared-types/src/engineering-view.ts',
  'packages/shared-types/src/index.ts',
  'packages/shared-types/src/payanda-core.generated.ts',
  'packages/shared-types/src/payanda-core.ts',
  'packages/sysml-pilot/scripts/smoke.mjs',
  'packages/sysml-pilot/src/com/systemodel/pilot/FlowReader.java',
  'packages/sysml-pilot/src/com/systemodel/pilot/ViewExporter.java',
  'packages/web-client/src/components/landing/BirthStory.tsx',
  'packages/web-client/src/config/payanda.ts',
  'packages/web-client/src/pages/LandingPage.tsx',
  'packages/web-client/src/pages/ProjectsPage.tsx',
  'packages/web-client/src/pages/SettingsPage.tsx',
  'packages/web-client/src/services/api-client.ts',
  'scripts/generate-payanda-core.mjs',
];

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full, out);
    } else if (SOURCE.test(name) && !TEST.test(name)) out.push(full);
  }
  return out;
}

describe('Payanda boundary', () => {
  const mentioning = SCAN.flatMap(d => walk(path.join(ROOT, d), []))
    .filter(f => /payanda/i.test(readFileSync(f, 'utf8')))
    .map(f => path.relative(ROOT, f).split(path.sep).join('/'))
    .filter(f => !f.startsWith(MODULE))
    .sort();

  it('keeps Payanda code inside its module', () => {
    expect(mentioning.filter(f => !ALLOWED.includes(f))).toEqual([]);
  });

  it('has no stale entries', () => {
    expect(ALLOWED.filter(f => !mentioning.includes(f))).toEqual([]);
  });
});
