/**
 * Project-change hook: file-ops calls `projectChanged()` after every write.
 *
 * The SysML v2 API registers its commit recorder here at startup (index.ts),
 * which keeps file-ops free of that dependency (and its tests unaffected).
 * The handler returns the new commit id for immediate commits (MCP / AI chat
 * writes) and null for debounced ones (web editor saves).
 */
export type ChangeSource = 'mcp' | 'ai_chat' | 'rest' | undefined;

export type ProjectChangeHandler = (
  projectId: string,
  change: { source: ChangeSource; userId?: string; note?: string },
) => Promise<string | null>;

let handler: ProjectChangeHandler | null = null;

export function setProjectChangeHandler(h: ProjectChangeHandler | null): void {
  handler = h;
}

/** Never throws: a failed commit must not fail the write that triggered it. */
export async function projectChanged(
  projectId: string,
  change: { source: ChangeSource; userId?: string; note?: string },
): Promise<string | null> {
  if (!handler) return null;
  try {
    return await handler(projectId, change);
  } catch (err) {
    console.error('[sysml-api] commit hook failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
