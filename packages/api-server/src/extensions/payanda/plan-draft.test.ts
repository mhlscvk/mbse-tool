import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Two tables in memory with the unique key; a transaction that fails takes its rows with it. */
const db = vi.hoisted(() => ({ projects: new Map<string, any>(), drafts: [] as any[], next: 1, beforeInsert: null as null | (() => void) }));
vi.mock('../../db.js', () => {
  const client = {
    project: {
      create: async ({ data }: any) => { const row = { id: `p${db.next++}`, payandaLinked: false, ...data }; db.projects.set(row.id, row); return row; },
      findUnique: async ({ where }: any) => db.projects.get(where.id) ?? null,
      update: async ({ where, data }: any) => Object.assign(db.projects.get(where.id), data),
    },
    projectPlanDraft: {
      findUnique: async ({ where: { userId_draftId: k } }: any) => db.drafts.find(d => d.userId === k.userId && d.draftId === k.draftId) ?? null,
      create: async ({ data }: any) => {
        db.beforeInsert?.();
        if (db.drafts.some(d => d.userId === data.userId && d.draftId === data.draftId)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        db.drafts.push(data);
        return data;
      },
    },
  };
  return {
    prisma: {
      ...client,
      $transaction: async (run: any) => {
        const projects = new Map(db.projects); const drafts = [...db.drafts];
        try { return await run(client); } catch (e) {
          const mine = [...db.projects.keys()].filter(id => !projects.has(id) && !db.drafts.some(d => d.projectId === id));
          for (const id of mine) db.projects.delete(id);
          if (!mine.length) db.drafts = drafts;
          throw e;
        }
      },
    },
  };
});

import { createProjectFromPlan } from './plan-draft.js';

beforeEach(() => { db.projects.clear(); db.drafts = []; db.next = 1; db.beforeInsert = null; });

describe('createProjectFromPlan', () => {
  it('creates a personal project, linked and carrying the draft', async () => {
    expect(await createProjectFromPlan('user-a', 'Zil', 'pd-1')).toEqual({ id: 'p1', created: true });
    expect(db.projects.get('p1')).toMatchObject({ name: 'Zil', ownerId: 'user-a', projectType: 'USER', isSystem: false, depth: 0, payandaLinked: true });
    expect(db.drafts).toEqual([{ projectId: 'p1', userId: 'user-a', draftId: 'pd-1' }]);
  });

  it('answers the same project, unchanged, for the same draft', async () => {
    await createProjectFromPlan('user-a', 'Zil', 'pd-1');
    db.projects.get('p1').payandaLinked = false; // unlinked by its owner meanwhile
    expect(await createProjectFromPlan('user-a', 'Başka ad', 'pd-1')).toEqual({ id: 'p1', created: false });
    expect(db.projects.size).toBe(1);
    expect(db.projects.get('p1')).toMatchObject({ name: 'Zil', payandaLinked: false });
  });

  it('gives another user a project of their own', async () => {
    await createProjectFromPlan('user-a', 'Zil', 'pd-1');
    expect(await createProjectFromPlan('user-b', 'Zil', 'pd-1')).toEqual({ id: 'p2', created: true });
  });

  it('a request that loses the race answers the winner\'s project and leaves none of its own', async () => {
    db.beforeInsert = () => {
      db.beforeInsert = null;
      db.projects.set('winner', { id: 'winner' });
      db.drafts.push({ projectId: 'winner', userId: 'user-a', draftId: 'pd-1' });
    };
    expect(await createProjectFromPlan('user-a', 'Zil', 'pd-1')).toEqual({ id: 'winner', created: false });
    expect([...db.projects.keys()]).toEqual(['winner']);
  });

  it('passes any other failure on and leaves no project', async () => {
    db.beforeInsert = () => { throw new Error('db down'); };
    await expect(createProjectFromPlan('user-a', 'Zil', 'pd-1')).rejects.toThrow('db down');
    expect(db.projects.size).toBe(0);
  });
});
