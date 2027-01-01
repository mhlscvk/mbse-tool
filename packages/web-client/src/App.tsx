import React, { Suspense, lazy, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './store/auth.js';
import { useI18nStore } from './store/i18n.js';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from './i18n/index.js';
import ErrorBoundary from './components/ErrorBoundary.js';
import BugReportButton from './components/BugReportButton.js';
import { ConfirmDialogHost } from './components/ConfirmDialog.js';
import LoginPage from './pages/LoginPage.js';
import ProjectsPage from './pages/ProjectsPage.js';
import LandingPage from './pages/LandingPage.js';
import { loadEditor, loadNewPlanProject, loadOAuthConsent, loadOpenByApiId, loadSettings, loadTraining } from './pages/lazy-pages.js';

const EditorPage = lazy(loadEditor);
const TrainingPage = lazy(loadTraining);
const SettingsPage = lazy(loadSettings);
const OAuthConsentPage = lazy(loadOAuthConsent);
const NewPlanProjectPage = lazy(loadNewPlanProject);
const OpenByApiIdPage = lazy(loadOpenByApiId);

function PageLoading() {
  const { t } = useTranslation();
  return <div role="status" style={{ padding: 16, color: '#6b6b6b', fontSize: 13 }}>{t('projects.loading')}</div>;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.token);
  return token ? <>{children}</> : <Navigate to="/login" replace />;
}

function AuthenticatedBugButton() {
  const token = useAuthStore((s) => s.token);
  return token ? <BugReportButton /> : null;
}

function useSyncUserLanguage() {
  const user = useAuthStore((s) => s.user);
  const setLanguage = useI18nStore((s) => s.setLanguage);
  const currentLanguage = useI18nStore((s) => s.language);
  useEffect(() => {
    const pref = user?.preferredLanguage;
    if (!pref) return;
    if (!(SUPPORTED_LANGUAGES as readonly string[]).includes(pref)) return;
    if (pref !== currentLanguage) setLanguage(pref as SupportedLanguage);
  }, [user, currentLanguage, setLanguage]);
}

export default function App() {
  useSyncUserLanguage();
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<PageLoading />}>
        <Routes>
          {/* Tanıtım sayfası: herkese açık; girişli kullanıcıya "Projelerim" düğmesi gösterir */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/projects" element={<ProtectedRoute><ProjectsPage /></ProtectedRoute>} />
          {/* Form opened by a plan's link; handles its own sign-in redirect (keeps ?name=&plan_draft=) */}
          <Route path="/projects/new" element={<NewPlanProjectPage />} />
          {/* Permanent address other tools link to; handles its own sign-in redirect */}
          <Route path="/projects/by-api-id/:apiId" element={<OpenByApiIdPage />} />
          <Route path="/projects/:projectId/files/:fileId" element={<ProtectedRoute><EditorPage /></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
          <Route path="/training" element={<TrainingPage />} />
          {/* OAuth consent for remote MCP clients; handles its own sign-in redirect (keeps ?req=) */}
          <Route path="/oauth/consent" element={<OAuthConsentPage />} />
          <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
        </Suspense>
        <AuthenticatedBugButton />
        <ConfirmDialogHost />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
