import { useDocumentGuard } from '../hooks/useDocumentGuard';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Check, Copy, FileDown, Wand2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import { generateCoverLetter, wordCount } from '../lib/coverLetter';
import { useFeedJobs } from '../hooks/useFeedJobs';
import { fitOrder } from '../lib/fitOrder';
import { documentCv, hasPostingText } from '../lib/documentCv';
import { postingTerms, tailorCV } from '../lib/tailoring';
import { localSaveFailed, waitForLocalSave } from '../lib/localWorkspace';
import { letterTarget } from '../lib/autoDraft';
import { matchReceipt } from '../lib/employerReceipt';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import { buildTailoredCv, canTailorPdf } from '../lib/tailoredCv';
import { downloadBlob, copyText, escapeHtml, paragraphsToHtml, savePdf } from '../lib/export';
import { toast } from '../components/Toast';
import type { Job, Tone } from '../types';

const TONES: { value: Tone; label: string; note: string }[] = [
  { value: 'direct', label: 'Direct', note: 'Short sentences, clear evidence, no flourish.' },
  { value: 'warm', label: 'Warm', note: 'Conversational and personal.' },
  { value: 'formal', label: 'Formal', note: 'For universities, government and regulated sectors.' }
];

export function CoverLetter() {
  const [params] = useSearchParams();
  const mode = params.get('document');
  if (mode === 'letter' || mode === 'cv') return <ExtensionDocuments mode={mode} />;
  return <FeedEditor />;
}

function FeedEditor() {
  const [params] = useSearchParams();
  const candidates = useFeedJobs();
  const jobs = useMemo(() => [...candidates].sort(fitOrder), [candidates]);
  const gate = useWorkspaceHydration(false);
  // Keep the current edit pinned while the background scan reorders the feed
  // or an application leaves it. A removed row never reappears in the picker.
  const [editing, setEditing] = useState<Job>();
  if (!editing && gate.state === 'loading') return <div className="page" role="status">{gate.detail}</div>;
  if (!jobs.length && !editing) return (
    <div className="page">
      <div className="eyebrow">07 · Cover letters</div>
      <h1 className="page-title">Cover letters</h1>
      <div className="empty">
        <h2 className="empty-title">No jobs in your feed</h2>
        <p className="empty-text">New matches will appear here. Your saved letters stay with their job records.</p>
        <div className="row wrap mt-16" style={{ justifyContent: 'center' }}>
          <Link className="btn btn-primary" to="/feed">View Job Feed</Link>
          <Link className="btn btn-ghost" to="/applications">Application history</Link>
        </div>
      </div>
    </div>
  );
  const id = editing?.id ?? params.get('job') ?? jobs[0].id;
  return <Editor key={id} jobs={jobs} job={editing ?? jobs.find(item => item.id === id)} onEditing={setEditing} />;
}

function ExtensionDocuments({mode}: {mode: 'letter' | 'cv'}) {
  const {hash} = useLocation();
  const [params] = useSearchParams();
  const jobs = useStore(s => s.jobs);
  const feed = useFeedJobs();
  const gate = useWorkspaceHydration(false);
  if (gate.state !== 'missing') return <div className="page" role="status">{gate.detail}</div>;
  const context = new URLSearchParams(hash.slice(1));
  const selected = params.get('job') ?? context.get('job');
  const job = selected !== null ? jobs.find(item => item.id === selected)
    : matchReceipt(jobs, context.get('posting') ?? '');
  // The extension can open one exact record. Its selector still lists only
  // active vacancies. Never silently substitute the first job for a stale URL.
  return <Editor key={job?.id ?? ''} mode={mode} jobs={feed} job={job} />;
}

function Editor({mode, jobs, job, onEditing}: {
  mode?: 'letter' | 'cv'; jobs: Job[]; job?: Job; onEditing?: (job?: Job) => void;
}) {
  const [, setParams] = useSearchParams();
  const profile = useStore(state => state.profile);
  const saveCoverLetter = useStore(state => state.saveCoverLetter);
  const cvs = useStore(s => s.cvs);
  const draft = useStore(s => job ? s.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined);
  const cv = job && documentCv(job, cvs, draft?.cvAssetId);
  const source = cv?.profile ?? profile;
  const canGenerate = !!job && hasPostingText(job);
  const immutable = !!draft && (['approved', 'submitted', 'confirmed', 'submission-uncertain'].includes(draft.state) ||
    (!!draft.sendAttempt && draft.sendAttempt.status !== 'blocked'));
  const savedLetter = immutable && job?.letterSavedFor ? job.coverLetter ?? '' : draft?.coverLetter ?? job?.coverLetter ?? '';
  const savedTone = job?.coverLetterTone ?? 'direct';
  const [tone, setTone] = useState<Tone>(savedTone);
  const [edit, setEdit] = useState<string>();
  const proposed = useMemo(() => job && canGenerate && !savedLetter
    ? generateCoverLetter(job, source, tone) : '', [job, source, tone, savedLetter, canGenerate]);
  const letter = edit ?? (savedLetter || proposed);
  const dirty = edit !== undefined && edit !== savedLetter;
  const analysis = useMemo(() => job && canGenerate ? tailorCV(job, source) : undefined, [job, source, canGenerate]);
  const keywords = useMemo(() => job && canGenerate ? postingTerms(job, source) : [], [job, source, canGenerate]);

  useEffect(() => { onEditing?.(dirty ? job : undefined); }, [dirty, job, onEditing]);

  useDocumentGuard(dirty, 'Discard unsaved changes to this letter?');

  function changeJob(id: string) {
    if (dirty && !window.confirm('Discard unsaved changes to this letter?')) return;
    onEditing?.(undefined);
    setEdit(undefined);
    setParams({ job: id, ...(mode ? {document: mode} : {}) });
  }

  function generate() {
    if (!job || !canGenerate || (dirty && !window.confirm('Replace your unsaved changes with a new draft?'))) return;
    setEdit(generateCoverLetter(job, source, tone));
  }

  function downloadCv() {
    if (!job || !cv || !canGenerate || !canTailorPdf(cv,cvs)) return;
    try {
      const pdf = buildTailoredCv(job, cv);
      downloadBlob(pdf.fileName, new Blob([new Uint8Array(pdf.bytes)], {type:'application/pdf'}));
    } catch {
      toast('Could not generate the tailored CV. Review the selected CV in CV studio.');
    }
  }

  async function save() {
    if (!job || !letter.trim()) return;
    const current = useStore.getState().jobs.find(item => item.id === job.id);
    if (!current || letterTarget(current) !== letterTarget(job)) {
      toast('This posting changed. Copy your text or save a PDF before leaving.');
      return;
    }
    saveCoverLetter(job.id, letter, 'Cover letter saved', false, tone);
    // Keep the same vacancy selected after saving even if a newer match arrived.
    if (!mode) setParams({ job: job.id }, { replace: true });
    onEditing?.(undefined);
    setEdit(undefined);
    await waitForLocalSave();
    toast(localSaveFailed() ? 'Local save failed. Export a backup from Settings.' : 'Letter saved to this job');
  }

  async function saveLetterPdf() {
    if (!job) return;
    const html = `<div class="letter">
      <h1>${escapeHtml(profile.name)}</h1>
      <div class="meta">${escapeHtml([profile.location, profile.email, profile.phone, profile.linkedin].filter(Boolean).join(' · '))}</div>
      <p>${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <p><strong>${escapeHtml(job.title)}</strong><br>${escapeHtml(job.company)}</p>
      ${paragraphsToHtml(letter)}
    </div>`;
    try {
      await savePdf(`Cover letter — ${job.company}`, html, `Cover letter — ${job.company}.pdf`);
      toast('Cover letter saved as PDF');
    } catch {
      toast('Could not create the PDF in this browser');
    }
  }

  const words = wordCount(letter);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">07 · Cover letters</div>
          <h1 className="page-title">
            {mode ? (job ? job.title : 'Application documents') : 'Cover letters'}
          </h1>
          <p className="page-lede">
            {mode ? (job ? job.company : 'Choose the exact role below. This page could not identify a unique posting.')
              : 'Choose a role from Job Feed. Edit the letter and save it with that vacancy.'}
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => copyText(letter).then(() => toast('Letter copied'))} disabled={!letter}>
            <Copy size={14} /> Copy
          </button>
          <button className="btn btn-ghost" onClick={saveLetterPdf} disabled={!letter}>
            <FileDown size={14} /> Save letter PDF
          </button>
          <button className="btn" onClick={() => void save()} disabled={!job || !letter.trim()}>
            <Check size={14} /> Save to job
          </button>
        </div>
      </header>

      <div className="filter-bar">
        <select className="select" value={jobs.some(item => item.id === job?.id) ? job?.id : ''} onChange={(event) => changeJob(event.target.value)} aria-label="Select job">
          <option value="">Select a role…</option>
          {jobs.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title} — {item.company}
            </option>
          ))}
        </select>
        <div className="row wrap">
          {TONES.map((option) => (
            <button key={option.value} className={`chip ${tone === option.value ? 'on' : ''}`} onClick={() => setTone(option.value)} title={option.note}>
              {option.label}
            </button>
          ))}
        </div>
        <button className="btn" onClick={generate} disabled={!canGenerate}>
          <Wand2 size={14} /> {letter ? 'Regenerate' : 'Generate letter'}
        </button>
      </div>

      {job && (
        <div className="card card-pad row-between wrap mb-16">
          <div>
            <strong>Tailored CV · {job.company}</strong>
            <p className="hint mt-8">{canTailorPdf(cv,cvs)
              ? `Based on ${cv?.label}. Downloading leaves your original and attached CV unchanged.`
              : 'Choose a verified master CV in CV studio to enable PDF tailoring.'}</p>
          </div>
          <div className="row wrap">
            <Link className="btn btn-ghost" to={`/cv?tailor=1&job=${encodeURIComponent(job.id)}`}>Edit tailored CV</Link>
          <button type="button" className={mode === 'cv' ? 'btn btn-primary' : 'btn btn-ghost'} onClick={downloadCv} disabled={!canGenerate || !canTailorPdf(cv,cvs)}>
            <FileDown size={14} /> Download tailored CV
          </button>
          </div>
        </div>
      )}

      {!job ? (
        <div className="empty">
          <div className="empty-mark">05</div>
          <h3 className="empty-title">Pick a role to write for</h3>
          <p className="empty-text">Choose a current vacancy from Job Feed to start a letter.</p>
        </div>
      ) : (
        <div className="split">
          <div>
            {!mode && !jobs.some(item => item.id === job.id) && (
              <p role="status">This job just left your feed. You can still save or copy the letter you’re editing.</p>
            )}
            <div className="row-between mb-16">
              <div className="mono">
                {words} words · {dirty ? 'Unsaved changes' : savedLetter ? 'Saved draft' : 'Draft for review'}
              </div>
              <div className="mono">{tone} tone</div>
            </div>
            <textarea
              className="textarea"
              rows={22}
              value={letter}
              aria-label="Cover letter text"
              onChange={(event) => setEdit(event.target.value)}
              placeholder="Write or edit your cover letter here."
              style={{ fontFamily: 'var(--font-body)', fontSize: 14.5, lineHeight: 1.7 }}
            />
            <p className="hint mt-8">
              {!canGenerate ? 'A full job description is needed before JobPilot can tailor your documents.' :
                words > 400 ? 'Consider shortening this letter to highlight your strongest example.' : 'Saving updates only this job. Your original CV stays unchanged.'}
            </p>
          </div>

          <aside className="detail-aside">
            <div className="card card-pad">
              <div className="mono mb-16">Posting and CV</div>
              <div className="stack-sm">
                <div className="row-between small">
                  <span className="muted">Match score</span>
                  <span className="mono">{job.score?.total ?? '—'}</span>
                </div>
                <div className="row-between small">
                  <span className="muted">Competencies matched</span>
                  <span className="mono">{analysis?.matched.length ?? 0}</span>
                </div>
                <div className="row-between small">
                  <span className="muted">Gaps to address</span>
                  <span className="mono">{analysis?.missing.length ?? 0}</span>
                </div>
              </div>
              <div className="tags mt-16">
                {[...new Set([...keywords, ...(analysis?.matched ?? [])])].slice(0, 8).map((label) => (
                  <span key={label} className="tag matched">
                    {label}
                  </span>
                ))}
              </div>
              {analysis?.missing.length ? (
                <>
                  <div className="hint mt-16">Requirements to verify</div>
                  <div className="tags mt-8">
                    {analysis.missing.slice(0, 6).map((label) => (
                      <span key={label} className="tag missing">
                        {label}
                      </span>
                    ))}
                  </div>
                </>
              ) : null}
            </div>

            <div className="card card-pad mt-16">
              <div className="mono mb-16">Tone notes</div>
              <p className="small muted">{TONES.find((option) => option.value === tone)?.note}</p>
              <hr className="hairline" style={{ margin: '14px 0' }} />
              <p className="hint">
                The draft draws on the selected CV. Check examples and wording against the posting before you use it.
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
