import { beforeEach, expect, it, vi } from 'vitest';
const findMany = vi.hoisted(() => vi.fn());
vi.mock('../db.js', () => ({ prisma: { sysMLFile: { findMany } } }));
import { DIAGRAM_CONTEXT_MAX_BYTES, DIAGRAM_CONTEXT_MAX_FILES } from '../config/constants.js';
import { siblingContents } from './file-ops.js';

beforeEach(() => { findMany.mockReset(); });

it('reads the other files in two queries, only as many as the diagram service takes', async () => {
  findMany.mockResolvedValueOnce([{ id: 'a', size: 10 }, { id: 'b', size: DIAGRAM_CONTEXT_MAX_BYTES - 10 }, { id: 'c', size: 1 }])
    .mockResolvedValueOnce([{ name: 'A.sysml', content: 'a' }, { name: 'B.sysml', content: 'b' }]);
  expect(await siblingContents('p', 'f')).toHaveLength(2);
  expect(findMany).toHaveBeenCalledTimes(2);
  expect(findMany.mock.calls[0][0]).toMatchObject({ where: { projectId: 'p', id: { not: 'f' } }, take: DIAGRAM_CONTEXT_MAX_FILES });
  expect(findMany.mock.calls[1][0]).toMatchObject({ where: { id: { in: ['a', 'b'] } }, select: { name: true, content: true } });
});
