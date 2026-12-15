import { SubmitSelection } from '../components/SubmitSelection';
import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, Check, ExternalLink, FileDown, ShieldCheck } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { atsLabel, draftReady, markSubmissionOutcome, markSubmissionSent, markUploadUploaded, prepareApplicationDraft, retryAllowed, timelineEvent } from '../lib/applicationAssistant';
import { copyText, downloadDataUrl } from '../lib/export';
import { buildApplyBookmarklet } from '../lib/bookmarklet';
import { buildAtsAutofillBookmarklet } from '../lib/atsAutofill';
import { shouldRepointDraftCv } from '../lib/draftRepair';
import type { ApplicationAnswer, ApplicationCheck } from '../types';
import { toast } from '../components/Toast';

export function ApplicationAssistant() {
  const { id = '' } = useParams();
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const cvs = useStore((state) => state.cvs);
  const rules = useStore((state) => state.applicationRules);
  const applicationAssetConfig = useStore((state) => state.applicationAssetConfig);
  const settings = useStore((state) => state.settings);
  const drafts = useStore((state) => state.applicationDrafts);
  const createDraft = useStore((state) => state.createApplicationDraft);
  const updateDraft = useStore((state) => state.updateApplicationDraft);
  const markJobApplied = useStore((state) => state.markJobApplied);
  const updateJob = useStore((state) => state.updateJob);
  const draft = job ? drafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
  const selectedCv = cvs.find((cv) => cv.id === draft?.cvAssetId);

  const timelineMarked = useRef<string | null>(null);
  useEffect(() => {
    if (!job || draft) return;
    createDraft(prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs, settings));
    if (timelineMarked.current !== job.id && !job.timeline.some((event) => event.label === 'Application draft prepared')) {
      timelineMarked.current = job.id;
      updateJob(job.id, { timeline: [...job.timeline, timelineEvent(`draft:${job.id}`, 'Application draft prepared')] });
    }
  }, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, settings, createDraft, updateJob]);

  // Self-heal drafts created before CV hydration: if the draft points at a CV
  // that does not exist yet (cold start raced the workspace sync) and the user
  // has not touched the draft, re-point it with the same selection logic.
  useEffect(() => {
    if (!job || !draft) return;
    const fresh = prepareApplicationDraft(job, profile, cvs, rules, draft, applicationAssetConfig, jobs, settings);
    if (!shouldRepointDraftCv(draft, cvs, fresh.cvAssetId)) return;
    updateDraft(draft.id, { cvAssetId: fresh.cvAssetId });
  }, [job, draft, cvs, profile, rules, applicationAssetConfig, jobs, settings, updateDraft]);

  const currentDraft = useMemo(() => job ? (draft ?? prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs, settings)) : undefined, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, settings]);

  if (!job || !currentDraft) return <div className="page"><p className="hint">This job is no longer available.</p><Link className="btn btn-ghost mt-16" to="/feed"><ArrowLeft size={14} /> Back to feed</Link></div>;
  const locked = !!currentDraft.sendAttempt && currentDraft.sendAttempt.status !== 'blocked';
  const activeJob = job;
  const activeDraft = currentDraft;

  function saveAnswers(answers: ApplicationAnswer[]) {
    const nextState = answers.every((answer) => !answer.requiresApproval || answer.approved) && activeDraft.checks.every((item) => item.status === 'pass' || !item.required) && activeDraft.blockers.length === 0 ? 'ready-for-approval' : 'needs-user-input';
    updateDraft(activeDraft.id, { answers, state: nextState });
  }

  function approveAnswer(answerId: string, approved: boolean) {
    saveAnswers(activeDraft.answers.map((answer) => answer.id === answerId ? { ...answer, approved } : answer));
  }

  function updateCheck(check: ApplicationCheck, status: ApplicationCheck['status']) {
    const checks = activeDraft.checks.map((item) => item.key === check.key ? { ...item, status } : item);
    const blockers = checks.filter((item) => item.status === 'blocker').map((item) => item.detail);
    const answers = activeDraft.answers;
    const nextState = answers.every((answer) => !answer.requiresApproval || answer.approved) && checks.every((item) => item.status === 'pass' || !item.required) && blockers.length === 0 ? 'ready-for-approval' : 'needs-user-input';
    updateDraft(activeDraft.id, { checks, blockers, state: nextState });
  }

  function openPreview() {
    if (!activeJob.url) return;
    if (activeDraft.blockers.length) {
      toast('ATS preparation is blocked until the application configuration is corrected.');
      return;
    }
    updateDraft(activeDraft.id, { state: 'prepared', evidence: [...activeDraft.evidence, { id: `browser:${Date.now()}`, kind: 'browser', label: 'ATS form opened for manual preparation', value: activeJob.url, source: 'browser', confidence: 'medium', capturedAt: new Date().toISOString() }] });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent('browser-open', 'ATS form opened for manual preparation', activeJob.url)] });
    window.open(activeJob.url, '_blank', 'noopener,noreferrer');
    toast('ATS form opened. No submission was made.');
  }

  function approve() {
    if (!draftReady(activeDraft)) return;
    updateDraft(activeDraft.id, { state: 'approved', evidence: [...activeDraft.evidence, { id: `approval:${Date.now()}`, kind: 'decision', label: 'User approved this application draft', source: 'user-entered', confidence: 'high', capturedAt: new Date().toISOString() }] });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent('draft-approved', 'Application preparation approved')] });
    window.open(activeJob.url, '_blank', 'noopener,noreferrer');
    toast('Draft approved. Click “Prepare in Edge” — the runner fills the form and you click Submit yourself in the Edge window.');
  }

  async function copyAll() {
    const lines = [
      `Name: ${activeDraft.answers.find(a=>a.id==='name')?.value ?? ''}`,
      `Email: ${activeDraft.answers.find(a=>a.id==='email')?.value ?? ''}`,
      `Phone: ${activeDraft.answers.find(a=>a.id==='phone')?.value ?? ''}`,
      `Location: ${activeDraft.answers.find(a=>a.id==='location')?.value ?? ''}`,
      `LinkedIn: ${activeDraft.answers.find(a=>a.id==='linkedin')?.value ?? ''}`,
      `Portfolio: ${activeDraft.answers.find(a=>a.id==='portfolio')?.value ?? ''}`,
      '',
      'Cover letter:',
      activeDraft.coverLetter ?? ''
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      toast('Copied all fields');
    } catch {
      toast('Could not copy automatically');
    }
  }

  async function copyAtsAutofill() {
    if (!selectedCv?.localDataUrl) return;
    try {
      const base64 = selectedCv.localDataUrl.split(',')[1] ?? '';
      const script = buildAtsAutofillBookmarklet(activeJob.id, profile, {
        cv: { fileName: selectedCv.fileName ?? selectedCv.label, base64 },
        portfolio: profile.portfolio
      });
      await copyText(script);
      toast('ATS autofill + CV copied — open the form page, paste into the address bar or console, run it');
    } catch {
      toast('Could not copy automatically');
    }
  }

  async function copyTracker() {
    try {
      await copyText(buildApplyBookmarklet(activeJob.id, profile));
      toast('Autofill + tracker bookmarklet copied — click it on the form');
    } catch {
      toast('Could not copy the bookmarklet');
    }
  }

  function markUploadDone(uploadId: string) {
    const next = markUploadUploaded(activeDraft, uploadId);
    if (next === activeDraft) return;
    updateDraft(next.id, { uploads: next.uploads, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent('upload', 'Upload marked complete')] });
    toast('Upload recorded');
  }

  function recordSubmissionOutcome(outcome: 'confirmed' | 'uncertain') {
    const next = markSubmissionOutcome(activeDraft, outcome, activeJob.url);
    if (next === activeDraft) return;
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation detected' : 'Submission uncertain: no confirmation detected')] });
    toast(outcome === 'confirmed' ? 'Submission confirmed' : 'Submission marked uncertain · no automatic retry');
  }

  function downloadSelectedCv() {
    if (!selectedCv?.localDataUrl) {
      toast('The selected CV original is not available in this browser');
      return;
    }
    downloadDataUrl(selectedCv.fileName ?? selectedCv.label, selectedCv.localDataUrl);
    toast('Original CV downloaded for the ATS upload');
  }

  function markApplied() {
    if (activeJob.status === 'applied') {
      toast('Already in your pipeline as applied');
      return;
    }
    const ok = window.confirm(
      `Mark “${activeJob.title}” at ${activeJob.company} as applied?\n\nIt will move to your Pipeline with a 14-day follow-up. No email or form is sent by JobPilot.`
    );
    if (!ok) return;
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
    toast('Application recorded · moved to Pipeline · confirm the ATS message below');
  }

  return <div className="page">
    <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="mono row" style={{ gap: 6, marginBottom: 20 }}><ArrowLeft size={12} /> Back to job</Link>
    <header className="page-head"><div><div className="eyebrow">Application Assistant · approval required</div><h1 className="page-title">Review before <em>anything is sent.</em></h1><p className="page-lede">Rules select the documents. Checks surface uncertainty. Evidence records what JobPilot decided. You approve this application, not a blanket automation policy.</p></div></header>

    <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
    <div className="card card-pad mb-24"><div className="row-between"><div className="row"><span className="section-num">01</span><strong>Select assets</strong></div><span className="tag">{activeDraft.decision.fallback ? 'Fallback selection' : `Rule: ${activeDraft.decision.matchedRuleId}`}</span></div><div className="split-even mt-16"><div><h2 className="card-title">{job.title}</h2><p className="detail-company mt-8">{job.company} · {job.location}</p><div className="tags mt-16"><span className="tag">{atsLabel(activeDraft.ats)}</span><span className="tag">{activeDraft.state}</span><span className="tag">{Math.round(activeDraft.decision.ruleScore * 100)}% rule confidence</span></div><div className="row mt-16 wrap"><button className="btn btn-ghost btn-sm" onClick={copyAll}>Copy all fields</button><button className="btn btn-ghost btn-sm" onClick={copyTracker}>Copy autofill + track</button><button className="btn btn-ghost btn-sm" onClick={copyAtsAutofill} disabled={!selectedCv?.localDataUrl} title={selectedCv?.localDataUrl ? 'ATS-aware autofill with CV file attached' : 'Needs the CV bytes on this device'}>Copy ATS autofill + CV</button>{job.url ? <button className="btn btn-ghost btn-sm" onClick={openPreview}><ExternalLink size={14} /> Open form</button> : null}</div></div><div><div className="row-between"><span className="muted">CV</span><strong>{selectedCv?.label ?? 'Not selected'}</strong></div><p className="hint mt-8">{activeDraft.selectedReason}</p><p className="small mt-8">{activeDraft.decision.reasons.join(' · ')}</p>{selectedCv?.localDataUrl ? <button className="btn btn-ghost btn-sm mt-8" onClick={downloadSelectedCv}><FileDown size={12} /> Download exact original</button> : null}<label className="field mt-16"><span>Cover letter draft</span><textarea className="textarea" rows={7} value={activeDraft.coverLetter ?? ''} onChange={(event) => updateDraft(activeDraft.id, { coverLetter: event.target.value })} /></label></div></div></div>

    <section className="section"><div className="section-head"><span className="section-num">02</span><h2 className="section-title">Review answers and checks</h2><span className="section-rule" /></div><div className="split-even"><div className="card card-pad"><h3 className="card-title">Candidate fields</h3><p className="hint mt-8">Every value has a source and must be confirmed before approval.</p><div className="stack-sm mt-16">{activeDraft.answers.map((answer) => <div key={answer.id} className="row-between small"><span><strong>{answer.label}</strong><br /><span className="hint">{answer.source} · {answer.confidence}{answer.sensitive ? ' · sensitive' : ''}</span></span><span className="row"><span>{answer.value || 'Not provided'}</span><button className={`btn btn-sm ${answer.approved ? 'btn-ghost' : ''}`} onClick={() => approveAnswer(answer.id, !answer.approved)}><Check size={12} /> {answer.approved ? 'Confirmed' : 'Confirm'}</button></span></div>)}</div></div><div className="card card-pad"><h3 className="card-title">Required checks</h3><p className="hint mt-8">JobPilot never infers authorisation, availability, or salary acceptance.</p><div className="stack-sm mt-16">{activeDraft.checks.map((item) => <div key={item.key} className="small"><div className="row-between"><strong>{item.label}</strong><select className="select" value={item.status} onChange={(event) => updateCheck(item, event.target.value as ApplicationCheck['status'])}><option value="pass">Pass</option><option value="needs-user-input">Needs input</option><option value="blocker">Blocker</option><option value="warning">Warning</option></select></div><p className="hint mt-8">{item.detail}</p></div>)}</div></div></div></section>

    <section className="section"><div className="section-head"><span className="section-num">03</span><h2 className="section-title">Evidence and approval</h2><span className="section-rule" /></div><div className="card card-pad"><div className="row-between"><div><strong>{activeDraft.evidence.length} evidence records</strong><p className="hint mt-8">Decision, field, browser, upload, and approval events are kept in the local draft.</p></div><span className="tag">{activeDraft.uploads.filter((upload) => upload.status === 'uploaded').length}/{activeDraft.uploads.length} upload{activeDraft.uploads.length === 1 ? '' : 's'} confirmed</span></div><p className="hint mt-8">Attach the selected CV in the employer form. The runner checks the filename before sending.</p>{activeDraft.uploads.length > 0 ? <div className="stack-sm mt-16">{activeDraft.uploads.map((upload) => <div className="row-between small" key={upload.id}><span><strong>{upload.label}</strong><br /><span className="hint">{upload.mimeType ?? 'file'}{upload.assetId ? ` · ${upload.assetId}` : ''}</span></span><span className="row"><span className="tag">{upload.status === 'uploaded' ? 'Uploaded' : upload.status === 'ready' ? 'Ready to upload' : upload.status}</span>{upload.status === 'uploaded' ? null : <button className="btn btn-ghost btn-sm" onClick={() => markUploadDone(upload.id)}><Check size={12} /> Mark uploaded</button>}</span></div>)}</div> : null}{activeDraft.blockers.length ? <div className="card card-pad mt-16" style={{ borderColor: 'var(--red)' }}><strong>Blocked until resolved</strong><ul className="stack-sm mt-8">{activeDraft.blockers.map((item) => <li key={item} className="small">{item}</li>)}</ul></div> : null}{activeDraft.warnings.map((item) => <p key={item} className="hint mt-8">Warning: {item}</p>)}{activeDraft.state === 'submitted' ? <div className="card card-pad mt-16"><strong>Awaiting submission confirmation</strong><p className="hint mt-8">Check the ATS page or the confirmation email. Without confirmation the submission becomes uncertain and is never retried automatically.</p><div className="row mt-16"><button className="btn btn-ghost btn-sm" onClick={() => recordSubmissionOutcome('confirmed')}><Check size={12} /> Confirmation seen</button><button className="btn btn-ghost btn-sm" onClick={() => recordSubmissionOutcome('uncertain')}>No confirmation</button></div></div> : null}{activeDraft.state === 'submission-uncertain' ? <div className="card card-pad mt-16" style={{ borderColor: 'var(--red)' }}><strong>Submission uncertain</strong><p className="hint mt-8">No confirmation was detected. Verify the ATS or your email before doing anything else; JobPilot will not retry this application automatically.</p><span className="tag mt-8">{retryAllowed(activeDraft) ? 'Retry review allowed' : 'Automatic retry disabled'}</span></div> : null}<div className="row-between mt-24"><span className="row small"><ShieldCheck size={15} /> Preparation alone never sends an application.</span><span className="row"><button className="btn btn-ghost" onClick={openPreview} disabled={!job.url}><ExternalLink size={14} /> Open ATS form</button><button className="btn btn-ghost" onClick={markApplied} disabled={job.status === 'applied'}><Check size={14} /> {job.status === 'applied' ? 'Applied' : 'Mark applied'}</button><button className="btn" disabled={!draftReady(activeDraft)} onClick={approve}>Approve preparation</button></span></div></div></section>
    </fieldset>
    <div className="card card-pad mt-24"><strong>What happens after “Prepare in Edge”</strong><p className="hint mt-8">JobPilot opens its own Edge window, fills the employer form and runs the pre-send checks. It then highlights the final Submit button green and brings the window to the front, and the runner stops — JobPilot never clicks it. You review the filled form and click Submit yourself. The job becomes Applied only after the employer's confirmation is detected. Closing the window cancels cleanly and re-arms the button, so nothing is sent and nothing is locked.</p></div>
    <SubmitSelection key={job.id} job={job} draft={activeDraft} cv={selectedCv} />
  </div>;
}
