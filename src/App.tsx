import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useEffect } from 'react';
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
import { Onboarding } from './pages/Onboarding';
import { ApplicationAssistant } from './pages/ApplicationAssistant';
import { useStore } from './store/useStore';

function Gate() {
  const complete = useStore((state) => state.settings.onboardingComplete);
  if (!complete) return <Navigate to="/onboarding" replace />;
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
        <Route path="/onboarding" element={<Onboarding />} />
        <Route element={<Gate />}>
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
