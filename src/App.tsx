import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { Toaster, toast } from './components/Toast';
import { Dashboard } from './pages/Dashboard';
import { Feed } from './pages/Feed';
import { SignIn } from './pages/SignIn';
import { ProfileConnection } from './components/ProfileConnection';
import { observeFirebaseUser, readExtensionProfile } from './lib/firebaseSync';
import { AUTH_BOOTSTRAP_TIMEOUT_MS, watchFirstAuthState } from './lib/authBootstrap';
import { isOwner } from './lib/access';
import type { User } from 'firebase/auth';

const JobDetail = lazy(() => import('./pages/JobDetail').then(m => ({ default: m.JobDetail })));
const Applications = lazy(() => import('./pages/Applications').then(m => ({ default: m.Applications })));
const Pipeline = lazy(() => import('./pages/Pipeline').then(m => ({ default: m.Pipeline })));
const CVStudio = lazy(() => import('./pages/CVStudio').then(m => ({ default: m.CVStudio })));
const CoverLetter = lazy(() => import('./pages/CoverLetter').then(m => ({ default: m.CoverLetter })));
const Interview = lazy(() => import('./pages/Interview').then(m => ({ default: m.Interview })));
const Automation = lazy(() => import('./pages/Automation').then(m => ({ default: m.Automation })));
const Settings = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const ApplicationAssistant = lazy(() => import('./pages/ApplicationAssistant').then(m => ({ default: m.ApplicationAssistant })));
const BatchReview = lazy(() => import('./pages/BatchReview').then(m => ({ default: m.BatchReview })));

function RequireAuth() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => watchFirstAuthState(
    (onState, onError) => observeFirebaseUser(onState, onError),
    AUTH_BOOTSTRAP_TIMEOUT_MS,
    setUser
  ), []);
  if (user === undefined) return <div className="onboard" style={{ gridTemplateColumns: '1fr', placeItems: 'center' }}><p className="mono" style={{ color: 'var(--muted)' }}>Checking your session…</p></div>;
  if (new URLSearchParams(location.search).get('extension-profile')==='1'){
    if(!user || !isOwner(user.uid))return <div data-profile-sync="signed-out"><SignIn /></div>;
    return <ProfileConnection read={()=>readExtensionProfile(user)} />;
  }
  if (!user || !isOwner(user.uid)) return <SignIn />;
  return <Layout />;
}

function AppliedWatcher() {
  useEffect(() => {
    const onApplied = () => toast('Application recorded · moved to Pipeline');
    window.addEventListener('jobpilot:applied', onApplied as EventListener);
    return () => window.removeEventListener('jobpilot:applied', onApplied as EventListener);
  }, []);
  return null;
}

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AppliedWatcher />
      <Suspense fallback={<p role="status">Loading workspace…</p>}>
      <Routes>
        <Route element={<RequireAuth />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/feed" element={<Feed />} />
          <Route path="/freelance" element={<Feed />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
          <Route path="/apply/:id" element={<ApplicationAssistant />} />
          <Route path="/batch" element={<BatchReview />} />
          <Route path="/pipeline" element={<Pipeline />} />
          <Route path="/applications" element={<Applications />} />
          <Route path="/applications/settings" element={<Applications />} />
          <Route path="/cv" element={<CVStudio />} />
          <Route path="/cover-letter" element={<CoverLetter />} />
          <Route path="/interview" element={<Interview />} />
          <Route path="/automation" element={<Automation />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      <Toaster />
    </BrowserRouter>
  );
}

