import { useEffect, useState } from 'react';
import type { SysMLFile } from '@systemodel/shared-types';
import { api } from '../services/api-client.js';
import { useRecentFilesStore } from '../store/recent-files.js';

export interface RecentFile { projectId: string; projectName: string; fileId: string; fileName: string }

/**
 * The last files opened in this browser that the user can still open, newest first. `projectName`: of a project in the
 * user's list, or undefined. The names come from the server, so a file that is gone or no longer shared is not named.
 */
export function useRecentFiles(projectName: (id: string) => string | undefined, most = 3) {
  const entries = useRecentFilesStore((s) => s.entries);
  const removeEntry = useRecentFilesStore((s) => s.removeEntry);
  const [lists, setLists] = useState<Record<string, SysMLFile[]>>({});

  const open = entries.filter((e) => projectName(e.projectId) !== undefined).slice(0, most);
  const missing = [...new Set(open.map((e) => e.projectId))].filter((id) => !lists[id]).join(' ');
  useEffect(() => {
    for (const id of missing.split(' ').filter(Boolean)) {
      api.files.list(id).then((files) => {
        setLists((prev) => ({ ...prev, [id]: files }));
        for (const e of useRecentFilesStore.getState().entries) {
          if (e.projectId === id && !files.some((f) => f.id === e.fileId)) removeEntry(e.fileId);
        }
      }).catch(() => setLists((prev) => ({ ...prev, [id]: [] })));
    }
  }, [missing, removeEntry]);

  const files = open.flatMap((e): RecentFile[] => {
    const file = lists[e.projectId]?.find((f) => f.id === e.fileId);
    return file ? [{ projectId: e.projectId, projectName: projectName(e.projectId)!, fileId: file.id, fileName: file.name }] : [];
  });
  /** A file of this project was renamed, moved or deleted here: ask again. */
  const refresh = (projectId: string) => setLists(({ [projectId]: _, ...rest }) => rest);
  return { files, loading: missing !== '', refresh };
}
