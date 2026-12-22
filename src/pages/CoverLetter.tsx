import { useEffect, useMemo, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Check, Copy, FileDown, Wand2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import { generateCoverLetter, wordCount } from '../lib/coverLetter';
import { jobCompetencies, profileCompetencies } from '../lib/scoring';
import { matchReceipt } from '../lib/employerReceipt';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import { buildTailoredCv, canTailorPdf } from '../lib/tailoredCv';
import { downloadBlob, copyText, escapeHtml, paragraphsToHtml, savePdf } from '../lib/export';
import { toast } from '../components/Toast';
import type { Tone } from '../types';

const TONES: { value: Tone; label: string; note: string }[] = [
  { value: 'direct', label: 'Direct', note: 'Short sentences, clear evidence, no flourish.' },
  { value: 'warm', label: 'Warm', note: 'Learner-first, conversational, human.' },
  { value: 'formal', label: 'Formal', note: 'For universities, government and regulated sectors.' }
];

export function CoverLetter() {
  const [params] = useSearchParams();
  const mode = params.get('document');
  if (mode === 'letter' || mode === 'cv') return <ExtensionDocuments mode={mode} />;
  return <Editor />;
}

function ExtensionDocuments({mode}: {mode: 'letter' | 'cv'}) {
  const {hash} = useLocation();
  const [params] = useSearchParams();
  const jobs = useStore(s => s.jobs);
  const gate = useWorkspaceHydration(false);
  if (gate.state !== 'missing') return <div className="page" role="status">{gate.detail}</div>;
  const context = new URLSearchParams(hash.slice(1));
  const selected = params.get('job') ?? context.get('job');
  const job = selected !== null ? jobs.find(item => item.id === selected)
    : matchReceipt(jobs, context.get('posting') ?? '');
  return <Editor key={job?.id ?? ''} mode={mode} selectedId={job?.id ?? ''} />;
}

function Editor({mode,selectedId}: {mode?: 'letter' | 'cv'; selectedId?: string}) {
  const [params, setParams] = useSearchParams();
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const saveCoverLetter = useStore((state) => state.saveCoverLetter);
  const applicationDrafts = useStore((state) => state.applicationDrafts);

  const jobId = selectedId ?? params.get('job') ?? jobs[0]?.id ?? '';
  const job = jobs.find((item) => item.id === jobId);
  const cvs = useStore(s => s.cvs);
  const selectedCv = cvs.find(c => c.id === job?.selectedCvId);
  const cv = (canTailorPdf(selectedCv,cvs) ? selectedCv : undefined)
    ?? cvs.find(c => c.active && c.isMaster)
    ?? cvs.find(c => c.active && c.defaultForCategories.includes('lxd'))
    ?? cvs.find(c => c.active && c.category === 'lxd');
  const draft = job ? applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
  const savedLetter = draft?.coverLetter ?? job?.coverLetter ?? '';
  const [tone, setTone] = useState<Tone>(job?.coverLetterTone ?? 'direct');
  const [letter, setLetter] = useState(savedLetter);
  const [generated, setGenerated] = useState(Boolean(savedLetter));

  useEffect(() => {
    const automatic = mode && job && !savedLetter.trim()
      ? generateCoverLetter(job, profile, job.coverLetterTone ?? 'direct') : savedLetter;
    setLetter(automatic);
    setTone(job?.coverLetterTone ?? 'direct');
    setGenerated(Boolean(automatic));
  }, [jobId, savedLetter, job?.coverLetterTone]);

  const analysis = useMemo(() => {
    if (!job) return undefined;
    const owned = new Set(profileCompetencies(profile));
    const required = jobCompetencies(`${job.title}\n${job.description}`);
    return {
      matched: required.filter((item) => owned.has(item)),
      missing: required.filter((item) => !owned.has(item))
    };
  }, [job, profile]);

  function generate() {
    if (!job) return;
    setLetter(generateCoverLetter(job, profile, tone));
    setGenerated(true);
    toast('Letter drafted — edit before sending');
  }

  function downloadCv() {
    if (!job || !cv || !canTailorPdf(cv,cvs)) return;
    try {
      const pdf = buildTailoredCv(job, cv);
      downloadBlob(pdf.fileName, new Blob([new Uint8Array(pdf.bytes)], {type:'application/pdf'}));
    } catch {
      toast('Could not generate the tailored CV. Review the selected CV in CV studio.');
    }
  }

  function save() {
    if (!job) return;
    saveCoverLetter(job.id, letter);
    toast('Letter saved to this job');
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
          <div className="eyebrow">05 · Cover letters</div>
          <h1 className="page-title">
            {mode ? (job ? job.title : 'Application documents') : <>A letter that sounds <em>like a person.</em></>}
          </h1>
          <p className="page-lede">
            {mode ? (job ? job.company : 'Choose the exact role below. This page could not identify a unique posting.')
              : 'Draft a letter from your profile and the posting, then review and edit it before sending.'}
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => copyText(letter).then(() => toast('Letter copied'))} disabled={!letter}>
            <Copy size={14} /> Copy
          </button>
          <button className="btn btn-ghost" onClick={saveLetterPdf} disabled={!letter}>
            <FileDown size={14} /> Save letter PDF
          </button>
          <button className="btn" onClick={save} disabled={!letter}>
            <Check size={14} /> Save to job
          </button>
        </div>
      </header>

      <div className="filter-bar">
        <select className="select" value={jobId} onChange={(event) => setParams({ job: event.target.value, ...(mode ? {document: mode} : {}) })} aria-label="Select job">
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
        <button className="btn" onClick={generate} disabled={!job}>
          <Wand2 size={14} /> {generated ? 'Regenerate' : 'Generate letter'}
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
          <button type="button" className={mode === 'cv' ? 'btn btn-primary' : 'btn btn-ghost'} onClick={downloadCv} disabled={!canTailorPdf(cv,cvs)}>
            <FileDown size={14} /> Download tailored CV
          </button>
        </div>
      )}

      {!job ? (
        <div className="empty">
          <div className="empty-mark">05</div>
          <h3 className="empty-title">Pick a role to write for</h3>
          <p className="empty-text">A cover letter is only as good as its specificity. Choose a job from the feed first.</p>
        </div>
      ) : (
        <div className="split">
          <div>
            <div className="row-between mb-16">
              <div className="mono">
                {words} words · target 250–400
              </div>
              <div className="mono">{tone} tone</div>
            </div>
            <textarea
              className="textarea"
              rows={22}
              value={letter}
              onChange={(event) => setLetter(event.target.value)}
              placeholder="Generate a draft, then edit it until every sentence could only have been written by you."
              style={{ fontFamily: 'var(--font-body)', fontSize: 14.5, lineHeight: 1.7 }}
            />
            <p className="hint mt-8">
              {words > 400 ? 'Too long for most recruiters — cut the weakest paragraph.' : words && words < 250 ? 'A little short; add one concrete example.' : words ? 'Length is in range.' : ''}
            </p>
          </div>

          <aside className="detail-aside">
            <div className="card card-pad">
              <div className="mono mb-16">Why this letter can work</div>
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
                {analysis?.matched.slice(0, 8).map((label) => (
                  <span key={label} className="tag matched">
                    {label}
                  </span>
                ))}
              </div>
              {analysis?.missing.length ? (
                <>
                  <div className="hint mt-16">Named honestly in the letter</div>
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
                The generator uses only what is in your master CV: the online learning business, teaching practice,
                information design and multilingual work. Edit anything that does not ring true.
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
