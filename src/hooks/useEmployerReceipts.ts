import { useEffect } from 'react';
import { useStore } from '../store/useStore';
import { matchReceipt } from '../lib/employerReceipt';

export function useEmployerReceipts() {
  const jobs = useStore(s => s.jobs);
  useEffect(() => {
    function receive(event: Event) {
      if (!window.__jobPilotWorkspaceHydrated) return;
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
      let receipt;
      try { receipt = JSON.parse(event.detail); } catch { return; }
      if (typeof receipt?.url !== 'string' || !Number.isFinite(receipt.at) ||
          receipt.at > Date.now() || Date.now() - receipt.at > 7 * 86400000) return;
      const state = useStore.getState();
      const job = matchReceipt(state.jobs, receipt.url);
      if (!job) return;
      if (['new','saved','tailoring'].includes(job.status)) {
        state.markJobApplied(job.id, {at:new Date(receipt.at).toISOString()});
        window.dispatchEvent(new CustomEvent('jobpilot:applied',{detail:job.id}));
      }
      event.preventDefault();
    }
    window.addEventListener('jobpilot:employer-confirmed', receive);
    const ready = () => window.dispatchEvent(new Event('jobpilot:receipts-ready'));
    window.addEventListener('jobpilot:workspace-hydrated', ready);
    ready();
    return () => {
      window.removeEventListener('jobpilot:workspace-hydrated', ready);
      window.removeEventListener('jobpilot:employer-confirmed', receive);
    };
  }, [jobs]);
}
