import { useCallback, useEffect, useRef, useState } from 'react';
import type { PartNumberReport } from '@systemodel/shared-types';
import { api } from '../services/api-client.js';

/**
 * Part number warnings of the open file. `check` is called when the file is opened and after each save; it
 * returns at once, so nothing waits for the answer. Only the newest answer counts, and once the server says
 * the check does not apply to the project it is not asked again for this file.
 */
export function usePartNumberCheck(projectId?: string, fileId?: string) {
  const [report, setReport] = useState<PartNumberReport | null>(null);
  const latest = useRef(0);
  const applies = useRef(true);

  const check = useCallback(() => {
    if (!projectId || !fileId || !applies.current) return;
    const mine = ++latest.current;
    const answer = (r: PartNumberReport) => {
      if (mine !== latest.current) return;
      applies.current = r.applies;
      setReport(r);
    };
    // No answer from our own server: say it is unchecked only where the check is known to apply.
    api.files.partNumbers(projectId, fileId).then(answer, () => {
      if (mine === latest.current) setReport((r) => (r?.applies ? { ...r, unchecked: 'unavailable', issues: [] } : r));
    });
  }, [projectId, fileId]);

  useEffect(() => {
    applies.current = true;
    setReport(null);
    check();
    return () => { latest.current++; };
  }, [check]);

  return { report, check };
}
