import { describe, expect, it } from 'vitest';
import { readPlanLink } from './plan-link.js';

const read = (query: string) => readPlanLink(new URLSearchParams(query));

describe('readPlanLink', () => {
  it('reads the name and the draft id', () => {
    expect(read('name=Kap%C4%B1+Zili&plan_draft=pd_7-Ab')).toEqual({ name: 'Kapı Zili', planDraft: 'pd_7-Ab' });
    expect(read(`plan_draft=${'a'.repeat(64)}`)).toEqual({ name: '', planDraft: 'a'.repeat(64) });
  });
  it('refuses any other shape of id', () => {
    for (const id of ['', 'a b', 'a/b', 'ü', '<b>', 'a%0A', 'a'.repeat(65)]) expect(read(`name=x&plan_draft=${id}`).planDraft).toBeNull();
    expect(read('name=x').planDraft).toBeNull();
  });
  it('keeps the name one line, trimmed and within the limit', () => {
    expect(read('name=%20A%0D%0AB%09C%20').name).toBe('A B C');
    expect(read(`name=${'x'.repeat(300)}`).name).toHaveLength(200);
  });
});
