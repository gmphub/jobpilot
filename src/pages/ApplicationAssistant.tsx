import { useEffect, useMemo } from 'react';
import { ArrowLeft, ExternalLink, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { atsLabel, draftReady, prepareApplicationDraft } from '../lib/applicationAssistant';
import { toast } from '../components/Toast';

export function ApplicationAssistant() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const profile = useStore((state) => state.profile);
  const cvs = useStore((state) => state.cvs);
  const drafts = useStore((state) => state.applicationDrafts);
  const createDraft = useStore((state) => state.createApplicationDraft);
  const updateDraft = useStore((state) => state.updateApplicationDraft);
  const draft = job ? drafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
  const selectedCv = cvs.find((cv) => cv.id === draft?.cvAssetId);

  useEffect(() => {
    if (job && !draft) createDraft(prepareApplicationDraft(job, profile, cvs));
  }, [job, draft, profile, cvs, createDraft]);

  const currentDraft = useMemo(() => job ? (draft ?? prepareApplicationDraft(job, profile, cvs)) : undefined, [job, draft, profile, cvs]);

  if (!job || !currentDraft) return <div className="page"><p className="hint">This job is no longer available.</p><Link className="btn btn-ghost mt-16" to="/feed"><ArrowLeft size={14} /> Back to feed</Link></div>;
  const activeJob = job;
  const activeDraft = currentDraft;

  function openPreview() {
    if (!activeJob.url) return;
    updateDraft(activeDraft.id, { state: 'prepared' });
    window.open(activeJob.url, '_blank', 'noopener,noreferrer');
    toast('Form opened in a separate tab. No submission was made.');
  }

  function approve() {
    if (!draftReady(activeDraft)) return;
    updateDraft(activeDraft.id, { state: 'approved' });
    window.open(activeJob.url, '_blank', 'noopener,noreferrer');
    toast('Application approved. The ATS form is open for the final human send step.');
  }

  return <div className="page">
    <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="mono row" style={{ gap: 6, marginBottom: 20 }}><ArrowLeft size={12} /> Back to job</Link>
    <header className="page-head"><div><div className="eyebrow">Application Assistant · approval required</div><h1 className="page-title">Review before <em>anything is sent.</em></h1><p className="page-lede">Playwright preparation can map the visible ATS form, but JobPilot will not submit without your explicit approval.</p></div></header>
    <div className="split-even">
      <section className="card card-pad">
        <div className="section-head"><span className="section-num">01</span><h2 className="section-title">Job and ATS</h2><span className="section-rule" /></div>
        <h2 className="card-title">{job.title}</h2><p className="detail-company mt-8">{job.company} · {job.location}</p>
        <div className="tags mt-16"><span className="tag">{atsLabel(currentDraft.ats)}</span><span className="tag">{currentDraft.state}</span></div>
        <p className="small muted mt-16">{job.url}</p>
        <div className="row mt-24"><button className="btn" onClick={openPreview} disabled={!job.url}><ExternalLink size={14} /> Prepare / open form</button><Link className="btn btn-ghost" to={`/cv?job=${encodeURIComponent(job.id)}`}>Edit CV</Link></div>
      </section>
      <section className="card card-pad">
        <div className="section-head"><span className="section-num">02</span><h2 className="section-title">Selected documents</h2><span className="section-rule" /></div>
        <div className="row-between"><span className="muted">Master CV</span><strong>{selectedCv?.label ?? 'Not selected'}</strong></div>
        <p className="hint mt-8">{currentDraft.selectedReason}</p>
        <label className="field mt-16"><span>Cover letter</span><textarea className="textarea" rows={10} value={currentDraft.coverLetter ?? ''} onChange={(event) => updateDraft(currentDraft.id, { coverLetter: event.target.value })} /></label>
      </section>
    </div>
    <section className="section">
      <div className="section-head"><span className="section-num">03</span><h2 className="section-title">Answers and safety checks</h2><span className="section-rule" /></div>
      <div className="card card-pad">
        {currentDraft.blockers.length ? <div className="card card-pad mb-16" style={{ borderColor: 'var(--red)' }}><strong>Blocked until resolved</strong><ul className="stack-sm mt-8">{currentDraft.blockers.map((item) => <li key={item} className="small">{item}</li>)}</ul></div> : null}
        {currentDraft.warnings.map((item) => <p key={item} className="hint mb-8">Warning: {item}</p>)}
        <div className="stack-sm">{currentDraft.answers.map((answer) => <div key={answer.id} className="row-between small"><span><strong>{answer.label}</strong><br /><span className="hint">{answer.source} · {answer.confidence}{answer.sensitive ? ' · sensitive' : ''}</span></span><span>{answer.value || 'Not provided'}</span></div>)}</div>
        <div className="row-between mt-24"><span className="row small"><ShieldCheck size={15} /> Final submission remains manual and approval-gated.</span><button className="btn" disabled={!draftReady(currentDraft)} onClick={approve}>Approve and open ATS form</button></div>
      </div>
    </section>
  </div>;
}
