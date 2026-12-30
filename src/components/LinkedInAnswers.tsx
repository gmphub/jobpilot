import { useMemo, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { linkedInPrep } from '../lib/linkedInPrep';
import { useStore } from '../store/useStore';
import { toast } from './Toast';
import type { Job } from '../types';

// This is a private view of existing data. Never copy anything to the
// clipboard, generate a file or open a third-party page on link arrival.
export function LinkedInAnswers({ job, current }: { job: Job; current: () => Job | undefined }) {
  const profile = useStore(s => s.profile);
  const cvs = useStore(s => s.cvs);
  const settings = useStore(s => s.settings);
  const { fields, missing, cv, hasDescription } = useMemo(
    () => linkedInPrep(job, { profile, cvs, settings }), [job, profile, cvs, settings]);
  const tailored = hasDescription && settings.attachTailoredCv !== false;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  function fresh() {
    const latest = current();
    const state = useStore.getState();
    if (!latest || latest.description !== job.description || state.settings !== settings ||
        state.profile !== profile || state.cvs !== cvs || latest.url !== job.url) {
      setError('Check your connection and reopen this match. The saved details may have changed.');
      return;
    }
    return latest;
  }
  async function copy(label: string, value: string) {
    setError('');
    if (!fresh()) return;
    try {
      await navigator.clipboard.writeText(value);
      toast(label + ' copied.');
    } catch { setError('Select the answer and copy it manually. Clipboard access is unavailable.'); }
  }
  async function download() {
    setError('');
    if (!cv || !fresh()) return;
    try {
      const [{downloadBlob}, {buildCvPdf}, {buildTailoredCv}] = await Promise.all([
        import('../lib/export'), import('../lib/cvPdf'), import('../lib/tailoredCv')
      ]);
      const latest = fresh();
      if (!latest || linkedInPrep(latest, useStore.getState()).cv !== cv) return;
      if (tailored) {
        const pdf = buildTailoredCv(latest, cv);
        downloadBlob(pdf.fileName, new Blob([new Uint8Array(pdf.bytes)], { type:'application/pdf' }));
      } else {
        const filename = 'Profile-CV.pdf';
        downloadBlob(filename, buildCvPdf(cv.profile, {filename,layout:'ats'}).output('blob'));
      }
    } catch { setError('The PDF could not be created. Check your CV in JobPilot.'); }
  }
  return <details className="linkedin-answers" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Prepared answers · {fields.length} {missing.length ? '· Check missing details' : '· CV selected'}</summary>
    {open && <>
      {missing.length > 0 && <p className="small">Check your profile for {missing.join(', ')}.</p>}
      {cv && <div className="row-between wrap">
        <strong className="small">{cv.label || 'Selected CV'}</strong>
        <button className="btn btn-sm" onClick={download}><Download aria-hidden size={14}/>
          Download {tailored ? 'tailored' : 'profile'} CV
        </button>
      </div>}
      <p className="hint">Check the CV selected on LinkedIn. Copy only answers that match the question and country. New questions may need your input.</p>
      {error && <p role="alert">{error}</p>}
      <dl>{fields.map(({label,value}) => <div key={label}>
        <dt>{label}</dt>
        <dd><span>{value}</span>
          <button className="btn btn-ghost btn-sm" aria-label={'Copy '+label} onClick={() => copy(label,value)}>
            <Copy aria-hidden size={14}/> Copy
          </button>
        </dd>
      </div>)}</dl>
    </>}
  </details>;
}
