import { act, cleanup, render } from '@testing-library/react';
import * as monaco from 'monaco-editor';
import { MenuId, MenuRegistry } from 'monaco-editor/esm/vs/platform/actions/common/actions.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import en from '../../i18n/en.json';
import tr from '../../i18n/tr.json';
import MonacoEditor from './MonacoEditor';

// What Monaco asks of the browser and jsdom does not have; before Monaco loads.
vi.hoisted(() => {
  document.queryCommandSupported ??= () => true;
  // Any drawing call does nothing; measured text has a width.
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
    get: (_t, k) => (k === 'measureText' ? () => ({ width: 8 }) : String(k).endsWith('PixelRatio') ? 1
      : /ImageData$/.test(String(k)) ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * (w || 1) * (h || 1)) }) : () => {}),
    set: () => true,
  })) as never;
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});
beforeEach(() => i18n.changeLanguage('tr'));
afterEach(cleanup);

const menu = () => Object.fromEntries(MenuRegistry.getMenuItems(MenuId.EditorContext)
  .flatMap((i) => (i.command ? [[i.command.id.replace(/^.*:(?=[a-z]+\.)/, ''), i.command.title]] : [])));
const hunk = { id: 'h', type: 'added', newStartLine: 2, newEndLine: 2, oldStartLine: 1, oldEndLine: 0, oldLines: [], newLines: ['part a;'] };
const open = (props: Record<string, unknown> = {}) => {
  render(<MonacoEditor value={'part def Motor {\n  part a;\n}\n'} onChange={vi.fn()} aiChangeHunks={[hunk] as never} {...props} />);
  const editor = monaco.editor.getEditors().at(-1)!;
  editor.updateOptions({ occurrencesHighlight: 'off' }); // its delayed work is rejected when the editor closes
  return editor;
};
const at = (editor: monaco.editor.ICodeEditor, lineNumber: number) => act(() => editor.setPosition({ lineNumber, column: 12 }));

describe('right-click menu of the editor', () => {
  it('is in Turkish, and turns to English in the open editor when the language changes', async () => {
    const editor = open();
    at(editor, 1);
    const t = tr.editor_menu;
    expect(menu()).toMatchObject({
      'sysml.checkOut': 'Al: Motor', 'sysml.checkIn': t.check_in_not_yours, 'sysml.showOnly': 'Yalnızca Bunu Göster: Motor',
      'sysml.findReplaceElement': t.find_replace, 'sysml.selectAllOccurrences': t.select_all,
      'ai.acceptAll': t.ai_accept_all, 'ai.revertAll': t.ai_revert_all, 'ai.acceptThis': t.ai_accept_this, 'ai.revertThis': t.ai_revert_this,
      'editor.action.changeAll': t.change_all, 'editor.action.clipboardCopyAction': t.copy, 'editor.action.quickCommand': t.command_palette,
    });
    const count = Object.keys(menu()).length;
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(menu()).toMatchObject({
      'sysml.checkOut': 'Check Out: Motor', 'sysml.checkIn': en.editor_menu.check_in_not_yours, 'ai.revertAll': 'Revert All AI Changes',
      'editor.action.changeAll': 'Change All Occurrences', 'editor.action.clipboardCopyAction': 'Copy', 'editor.action.quickCommand': 'Command Palette',
    });
    expect(Object.keys(menu())).toHaveLength(count);
  });

  it('the commands do the same in both languages', async () => {
    const calls = { onCheckOut: vi.fn(), onCheckIn: vi.fn(), onShowOnly: vi.fn(), onAcceptAiChange: vi.fn(), onRevertAiChange: vi.fn() };
    const editor = open({ ...calls, myLockedElements: new Set<string>() });
    for (const language of ['tr', 'en']) {
      await act(async () => { await i18n.changeLanguage(language); });
      at(editor, 1);
      await editor.getAction('sysml.checkOut')!.run();
      await editor.getAction('sysml.showOnly')!.run();
      await editor.getAction('ai.acceptAll')!.run();
      at(editor, 2);
      await editor.getAction('ai.revertThis')!.run();
    }
    expect(calls.onCheckOut.mock.calls).toEqual([['Motor'], ['Motor']]);
    expect(calls.onShowOnly.mock.calls).toEqual([['Motor'], ['Motor']]);
    expect(calls.onAcceptAiChange.mock.calls).toEqual([['all'], ['all']]);
    expect(calls.onRevertAiChange.mock.calls).toEqual([['h'], ['h']]);
  });
});
