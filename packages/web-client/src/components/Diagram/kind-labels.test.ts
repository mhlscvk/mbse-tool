import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import en from '../../i18n/en.json';
import tr from '../../i18n/tr.json';
import { KIND_LABEL_KEYS } from './ElementPanel';

it('every kind of element has a name in both languages', () => {
  const source = readFileSync(resolve(process.cwd(), '../shared-types/src/ast.ts'), 'utf8');
  const kinds = [...source.split('export type SysMLNodeKind =')[1].split(';')[0].matchAll(/'(\w+)'/g)].map((m) => m[1].toLowerCase());
  expect(kinds.length).toBeGreaterThan(80);
  const nameless = kinds.filter((kind) => {
    const key = KIND_LABEL_KEYS[kind]?.replace('element_panel.', '');
    return !(tr.element_panel as Record<string, string>)[key] || !(en.element_panel as Record<string, string>)[key];
  });
  expect(nameless).toEqual([]);
});
