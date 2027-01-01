/**
 * The project behind a permanent address: /projects/by-api-id/<SysML v2 API project id> (docs/sysml-v2-api.md,
 * "Address of a project"). Other tools know a project only by that id.
 */
import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { NotFound } from '../lib/errors.js';
import { projectUuid, UUID_RE } from '../lib/sysml-uuid.js';
import { SHARED_LIBRARY_FILE_NAME } from '../extensions/library.js';

/** Letters and digits only, without case or accents: "Kapı Zili" and "KapiZili.sysml" are the same name. */
const plain = (name: string) => name.normalize('NFD').toLowerCase().replace(/ı/g, 'i').replace(/[^\p{L}\p{N}]/gu, '');

/** The name up to the first dot: a copy of X.library.sysml is usually X.sysml. */
const stem = (name: string) => name.split('.')[0].toLowerCase();

/**
 * The file to open for a project: its only file, or else the only one named like the project. A project's own copy
 * of the shared library does not count. Null: undecided, the user picks.
 */
export function mainFile<F extends { name: string }>(projectName: string, files: F[]): F | null {
  const own = files.filter(f => stem(f.name) !== stem(SHARED_LIBRARY_FILE_NAME));
  if (own.length === 1) return own[0];
  const wanted = plain(projectName);
  const named = wanted ? own.filter(f => plain(f.name.replace(/\.[^.]+$/, '')) === wanted) : [];
  return named.length === 1 ? named[0] : null;
}

async function projectIdOf(apiId: string): Promise<string | undefined> {
  const stored = await prisma.project.findUnique({ where: { sysmlUuid: apiId }, select: { id: true } });
  if (stored) return stored.id;
  // The id is stored when the API first lists the project; until then it is only computed.
  const rest = await prisma.project.findMany({ where: { sysmlUuid: null }, select: { id: true } });
  return rest.find(p => projectUuid(p.id) === apiId)?.id;
}

/** A malformed id, an unknown one and a project the user cannot read all get the same answer. */
export async function findByApiId(apiId: string, userId: string, userRole?: string): Promise<{ projectId: string; fileId: string | null }> {
  const id = UUID_RE.test(apiId) ? await projectIdOf(apiId.toLowerCase()) : undefined;
  if (!id || !(await assertProjectAccess(id, userId, userRole)).allowed) throw NotFound('Project');
  const project = await prisma.project.findUnique({
    where: { id },
    select: { name: true, files: { select: { id: true, name: true } } },
  });
  if (!project) throw NotFound('Project');
  return { projectId: id, fileId: mainFile(project.name, project.files)?.id ?? null };
}
