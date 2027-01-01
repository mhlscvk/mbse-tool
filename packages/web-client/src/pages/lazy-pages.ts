// Editor, training, settings and consent pages load on demand, so the landing page, login and project list
// don't download Monaco, the diagram engine or the training content. The loaders live here (not in App) so
// ProjectsPage can fetch the editor ahead of time without importing App.
export const loadEditor = () => import('./EditorPage.js');
export const loadTraining = () => import('./TrainingPage.js');
export const loadSettings = () => import('./SettingsPage.js');
export const loadOAuthConsent = () => import('./OAuthConsentPage.js');
export const loadNewPlanProject = () => import('./NewPlanProjectPage.js');
export const loadOpenByApiId = () => import('./OpenByApiIdPage.js');

/** Fetch the editor while the browser is idle; skipped when the user asked to save data. */
export function preloadEditorWhenIdle(): () => void {
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return () => {};
  const run = () => { loadEditor().catch(() => { /* opening the file retries and reports */ }); };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run);
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 1500); // Safari
  return () => window.clearTimeout(id);
}
