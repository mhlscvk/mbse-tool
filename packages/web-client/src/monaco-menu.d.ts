/** The part of Monaco's internal menu registry that components/Editor/built-in-menu.ts uses. */
declare module 'monaco-editor/esm/vs/platform/actions/common/actions.js' {
  export const MenuId: { readonly EditorContext: unknown };
  export const MenuRegistry: {
    getMenuItems(id: unknown): { command?: { id: string; title: string | { value: string } } }[];
  };
}
