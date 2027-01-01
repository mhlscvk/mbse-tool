import { MenuId, MenuRegistry } from 'monaco-editor/esm/vs/platform/actions/common/actions.js';

/** Monaco's own entries of the editor's right-click menu, and our texts for them. */
const TEXTS: Record<string, string> = {
  'editor.action.changeAll': 'editor_menu.change_all',
  'editor.action.clipboardCutAction': 'editor_menu.cut',
  'editor.action.clipboardCopyAction': 'editor_menu.copy',
  'editor.action.clipboardPasteAction': 'editor_menu.paste',
  'editor.action.quickCommand': 'editor_menu.command_palette',
};

/**
 * Monaco takes its language once, when it loads, and has no public way to rename a menu entry. The menu reads the
 * title each time it opens, so a new title shows at once. An entry we do not find keeps Monaco's English title.
 */
export function translateBuiltInMenu(tr: (key: string) => string): void {
  for (const item of MenuRegistry.getMenuItems(MenuId.EditorContext)) {
    const key = item.command && TEXTS[item.command.id];
    if (item.command && key) item.command.title = tr(key);
  }
}
