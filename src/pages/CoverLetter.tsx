import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, FileDown, Wand2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import { generateCoverLetter, wordCount } from '../lib/coverLetter';
import { jobCompetencies, profileCompetencies } from '../lib/scoring';
import { copyText, escapeHtml, paragraphsToHtml, savePdf } from '../lib/export';
import { toast } from '../components/Toast';
import type { Tone } from '../types';

const TONES: { value: Tone; label: string; note: string }[] = [
  { value: 'direct', label: 'Direct', note: 'Short sentences, clear evidence, no flourish.' },
  { value: 'warm', label: 'Warm', note: 'Learner-first, conversational, human.' },
  { value: 'formal', label: 'Formal', note: 'For universities, government and regulated sectors.' }
];

export function CoverLetter() {
  const [params, setParams] = useSearchParams();
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const saveCoverLetter = useStore((state) => state.saveCoverLetter);
  const applicationDrafts = useStore((state) => state.applicationDrafts);

  const jobId = params.get('job') ?? jobs[0]?.id ?? '';
  const job = jobs.find((item) => item.id === jobId);
  const draft = job ? applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
  const savedLetter = draft?.coverLetter ?? job?.coverLetter ?? '';
  const [tone, setTone] = useState<Tone>(job?.coverLetterTone ?? 'direct');
  const [letter, setLetter] = useState(savedLetter);
  const [generated, setGenerated] = useState(Boolean(savedLetter));

  useEffect(() => {
    setLetter(savedLetter);
    setTone(job?.coverLetterTone ?? 'direct');
    setGenerated(Boolean(savedLetter));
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
            A letter that sounds <em>like a person.</em>
          </h1>
          <p className="page-lede">
            Drafted from your master CV and the actual posting, in three tones. It names the gap instead of hiding it,
            and it never claims a metric you cannot defend in the interview.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => copyText(letter).then(() => toast('Letter copied'))} disabled={!letter}>
            <Copy size={14} /> Copy
          </button>
          <button className="btn btn-ghost" onClick={saveLetterPdf} disabled={!letter}>
            <FileDown size={14} /> Save PDF
          </button>
          <button className="btn" onClick={save} disabled={!letter}>
            <Check size={14} /> Save to job
          </button>
        </div>
      </header>

      <div className="filter-bar">
        <select className="select" value={jobId} onChange={(event) => setParams({ job: event.target.value })} aria-label="Select job">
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
