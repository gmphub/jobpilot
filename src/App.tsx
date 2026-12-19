import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { Toaster, toast } from './components/Toast';
import { Dashboard } from './pages/Dashboard';
import { Feed } from './pages/Feed';
import { JobDetail } from './pages/JobDetail';
import { Pipeline } from './pages/Pipeline';
import { CVStudio } from './pages/CVStudio';
import { CoverLetter } from './pages/CoverLetter';
import { Interview } from './pages/Interview';
import { Automation } from './pages/Automation';
import { Settings } from './pages/Settings';
import { SignIn } from './pages/SignIn';
import { observeFirebaseUser } from './lib/firebaseSync';
import { isOwner } from './lib/access';
import type { User } from 'firebase/auth';
import { ApplicationAssistant } from './pages/ApplicationAssistant';

function RequireAuth() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => {
    const stop = observeFirebaseUser(setUser);
    // Fail closed: if the Firebase bootstrap never reports (hung init, blocked
    // storage, offline SDK), show the sign-in screen instead of hanging forever
    // on "Checking your session…". A later real callback still overrides it.
    const timer = setTimeout(() => setUser((current) => (current === undefined ? null : current)), 8000);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);
  if (user === undefined) return <div className="onboard" style={{ gridTemplateColumns: '1fr', placeItems: 'center' }}><p className="mono" style={{ color: 'var(--muted)' }}>Checking your session…</p></div>;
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
      <Routes>
        <Route element={<RequireAuth />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/feed" element={<Feed />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
          <Route path="/apply/:id" element={<ApplicationAssistant />} />
          <Route path="/pipeline" element={<Pipeline />} />
          <Route path="/cv" element={<CVStudio />} />
          <Route path="/cover-letter" element={<CoverLetter />} />
          <Route path="/interview" element={<Interview />} />
          <Route path="/automation" element={<Automation />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </BrowserRouter>
  );
}
