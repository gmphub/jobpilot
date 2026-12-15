// Application Assistant - One Apply button implementation
import { SubmitSelection } from '../components/SubmitSelection';
import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, Check, ExternalLink, FileDown, ShieldCheck } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { atsLabel, draftReady, markSubmissionOutcome, markSubmissionSent, markUploadUploaded, prepareApplicationDraft, retryAllowed, timelineEvent } from '../lib/applicationAssistant';
import { downloadDataUrl } from '../lib/export';
import { shouldRepointDraftCv } from '../lib/draftRepair';
import { toast } from '../components/Toast';

export function ApplicationAssistant() {
  const { id = '' } = useParams();
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const cvs = useStore((state) => state.cvs);
  const rules = useStore((state) => state.applicationRules);
  const applicationAssetConfig = useStore((state) => state.applicationAssetConfig);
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
    createDraft(prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs));
    if (timelineMarked.current !== job.id && !job.timeline.some((event) => event.label === 'Application draft prepared')) {
      timelineMarked.current = job.id;
      updateJob(job.id, { timeline: [...job.timeline, timelineEvent(`draft:${job.id}`, 'Application draft prepared')] });
    }
  }, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, createDraft, updateJob]);

  useEffect(() => {
    if (!job || !draft) return;
    const fresh = prepareApplicationDraft(job, profile, cvs, rules, draft, applicationAssetConfig, jobs);
    if (!shouldRepointDraftCv(draft, cvs, fresh.cvAssetId)) return;
    updateDraft(draft.id, { cvAssetId: fresh.cvAssetId });
  }, [job, draft, cvs, profile, rules, applicationAssetConfig, jobs, updateDraft]);

  const currentDraft = useMemo(() => job ? (draft ?? prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs)) : undefined, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs]);

  if (!job || !currentDraft) return <div className="page"><p className="hint">This job is no longer available.</p><Link className="btn btn-ghost mt-16" to="/feed"><ArrowLeft size={14} /> Back to feed</Link></div>;
  const locked = !!currentDraft.sendAttempt && currentDraft.sendAttempt.status !== 'blocked';
  const activeJob = job;
  const activeDraft = currentDraft;

  function updateCheck(check: { key: string; status: string }, status: string) {
    const checks = activeDraft.checks.map((item) => item.key === check.key ? { ...item, status } : item);
    const blockers = checks.filter((item) => item.status === 'blocker').map((item) => item.detail);
    const answers = activeDraft.answers;
    const nextState = answers.every((answer) => !answer.requiresApproval || answer.approved) && checks.every((item) => item.status === 'pass' || !item.required) && blockers.length === 0 ? 'ready-for-approval' : 'needs-user-input';
    updateDraft(activeDraft.id, { checks, blockers, state: nextState });
  }

  function downloadSelectedCv() {
    if (!selectedCv?.localDataUrl) {
      toast('The selected CV original is not available in this browser');
      return;
    }
    downloadDataUrl(selectedCv.fileName ?? selectedCv.label, selectedCv.localDataUrl);
    toast('Original CV downloaded for the ATS upload');
  }

  function recordSelfSubmission() {
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    if (sent !== activeDraft) updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')] });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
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
    toast('Draft approved — Apply will open the form in Edge.');
  }

  function markUploadDone(uploadId: string) {
    const next = markUploadUploaded(activeDraft, uploadId);
    if (next === activeDraft) return;
    updateDraft(next.id, { uploads: next.uploads, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent('upload', 'Upload marked complete')] });
    toast('Upload recorded');
  }

  function recordSelfSubmission() {
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    if (sent !== activeDraft) updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')] });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
  }

  async function triggerSend() {
    const btn = document.querySelector('[data-jobpilot-send]') as HTMLButtonElement;
    if (btn) btn.click();
  }

  const { id = '' } = useParams();
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const cvs = useStore((state) => state.cvs);
  const rules = useStore((state) => state.applicationRules);
  const applicationAssetConfig = useStore((state) => state.applicationAssetConfig);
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
    createDraft(prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs));
    if (timelineMarked.current !== job.id && !job.timeline.some((event) => event.label === 'Application draft prepared')) {
      timelineMarked.current = job.id;
      updateJob(job.id, { timeline: [...job.timeline, timelineEvent(`draft:${job.id}`, 'Application draft prepared')] });
    }
  }, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, createDraft, updateJob]);

  useEffect(() => {
    if (!job || !draft) return;
    const fresh = prepareApplicationDraft(job, profile, cvs, rules, draft, applicationAssetConfig, jobs);
    if (!shouldRepointDraftCv(draft, cvs, fresh.cvAssetId)) return;
    updateDraft(draft.id, { cvAssetId: fresh.cvAssetId });
  }, [job, draft, cvs, profile, rules, applicationAssetConfig, jobs, updateDraft]);

  const currentDraft = useMemo(() => job ? (draft ?? prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs)) : undefined, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs]);

  if (!job || !currentDraft) return <div className="page"><p className="hint">This job is no longer available.</p><Link className="btn btn-ghost mt-16" to="/feed"><ArrowLeft size={14} /> Back to feed</Link></div>;
  const locked = !!currentDraft.sendAttempt && currentDraft.sendAttempt.status !== 'blocked';
  const activeJob = job;
  const activeDraft = currentDraft;

  function updateCheck(check: { key: string; status: string }, status: string) {
    const checks = activeDraft.checks.map((item) => item.key === check.key ? { ...item, status } : item);
    const blockers = checks.filter((item) => item.status === 'blocker').map((item) => item.detail);
    const answers = activeDraft.answers;
    const nextState = answers.every((answer) => !answer.requiresApproval || answer.approved) && checks.every((item) => item.status === 'pass' || !item.required) && blockers.length === 0 ? 'ready-for-approval' : 'needs-user-input';
    updateDraft(activeDraft.id, { checks, blockers, state: nextState });
  }

  function downloadSelectedCv() {
    if (!selectedCv?.localDataUrl) {
      toast('The selected CV original is not available in this browser');
      return;
    }
    downloadDataUrl(selectedCv.fileName ?? selectedCv.label, selectedCv.localDataUrl);
    toast('Original CV downloaded for the ATS upload');
  }

  function recordSelfSubmission() {
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    if (sent !== activeDraft) updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')] });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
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
    toast('Draft approved — Apply will open the form in Edge.');
  }

  function markUploadDone(uploadId: string) {
    const next = markUploadUploaded(activeDraft, uploadId);
    if (next === activeDraft) return;
    updateDraft(next.id, { uploads: next.uploads, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent('upload', 'Upload marked complete')] });
    toast('Upload recorded');
  }

  function recordSelfSubmission() {
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    if (sent !== activeDraft) updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')] });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
  }

  async function triggerSend() {
    const btn = document.querySelector('[data-jobpilot-send]') as HTMLButtonElement;
    if (btn) btn.click();
  }

  const { id = '' } = useParams();
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const cvs = useStore((state) => state.cvs);
  const rules = useStore((state) => state.applicationRules);
  const applicationAssetConfig = useStore((state) => state.applicationAssetConfig);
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
    createDraft(prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs));
    if (timelineMarked.current !== job.id && !job.timeline.some((event) => event.label === 'Application draft prepared')) {
      timelineMarked.current = job.id;
      updateJob(job.id, { timeline: [...job.timeline, timelineEvent(`draft:${job.id}`, 'Application draft prepared')] });
    }
  }, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, createDraft, updateJob]);

  useEffect(() => {
    if (!job || !draft) return;
    const fresh = prepareApplicationDraft(job, profile, cvs, rules, draft, applicationAssetConfig, jobs);
    if (!shouldRepointDraftCv(draft, cvs, fresh.cvAssetId)) return;
    updateDraft(draft.id, { cvAssetId: fresh.cvAssetId });
  }, [job, draft, cvs, profile, rules, applicationAssetConfig, jobs, updateDraft]);

  const currentDraft = useMemo(() => job ? (draft ?? prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs)) : undefined, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs]);

  if (!job || !currentDraft) return <div className="page"><p className="hint">This job is no longer available.</p><Link className="btn btn-ghost mt-16" to="/feed"><ArrowLeft size={14} /> Back to feed</Link></div>;
  const locked = !!currentDraft.sendAttempt && currentDraft.sendAttempt.status !== 'blocked';
  const activeJob = job;
  const activeDraft = currentDraft;

  function updateCheck(check: { key: string; status: string }, status: string) {
    const checks = activeDraft.checks.map((item) => item.key === check.key ? { ...item, status } : item);
    const blockers = checks.filter((item) => item.status === 'blocker').map((item) => item.detail);
    const answers = activeDraft.answers;
    const nextState = answers.every((answer) => !answer.requiresApproval || answer.approved) && checks.every((item) => item.status === 'pass' || !item.required) && blockers.length === 0 ? 'ready-for-approval' : 'needs-user-input';
    updateDraft(activeDraft.id, { checks, blockers, state: nextState });
  }

  function downloadSelectedCv() {
    if (!selectedCv?.localDataUrl) {
      toast('The selected CV original is not available in this browser');
      return;
    }
    downloadDataUrl(selectedCv.fileName ?? selectedCv.label, selectedCv.localDataUrl);
    toast('Original CV downloaded for the ATS upload');
  }

  function recordSelfSubmission() {
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    if (sent !== activeDraft) updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')] });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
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
    toast('Draft approved — Apply will open the form in Edge.');
  }

  function markUploadDone(uploadId: string) {
    const next = markUploadUploaded(activeDraft, uploadId);
    if (next === activeDraft) return;
    updateDraft(next.id, { uploads: next.uploads, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent('upload', 'Upload marked complete')] });
    toast('Upload recorded');
  }

  function recordSelfSubmission() {
    markJobApplied(activeJob.id, { applicationUrl: activeJob.url });
    const sent = markSubmissionSent(activeDraft);
    if (sent !== activeDraft) updateDraft(sent.id, { state: sent.state, evidence: sent.evidence });
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, { timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')] });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
  }

  async function triggerSend() {
    const btn = document.querySelector('[data-jobpilot-send]') as HTMLButtonElement;
    if (btn) btn.click();
  }

  return <div className="page">
    <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="mono row" style={{ gap: 6, marginBottom: 20 }}><ArrowLeft size={12} /> Back to job</Link>
    <header className="page-head"><div><div className="eyebrow">Application Assistant</div><h1 className="page-title">Review before <em>anything is sent.</em></h1><p className="page-lede">You approve this application, not a blanket automation policy.</p></div></header>

    <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
    <div className="card card-pad mb-24"><div className="row-between"><div className="row"><span className="section-num">01</span><strong>Select assets</strong></div><span className="tag">{activeDraft.decision.fallback ? 'Fallback selection' : `Rule: ${activeDraft.decision.matchedRuleId}`}</span></div><div className="split-even mt-16"><div><h2 className="card-title">{job.title}</h2><p className="detail-company mt-8">{job.company} · {job.location}</p><div className="tags mt-16"><span className="tag">{atsLabel(activeDraft.ats)}</span><span className="tag">{activeDraft.state}</span><span className="tag">{Math.round(activeDraft.decision.ruleScore * 100)}% rule confidence</span></div></div><div><div className="row-between"><span className="muted">CV</span><strong>{selectedCv?.label ?? 'Not selected'}</strong></div><p className="hint mt-8">{activeDraft.selectedReason}</p><p className="small mt-8">{activeDraft.decision.reasons.join(' · ')}</p>{selectedCv?.localDataUrl ? <button className="btn btn-ghost btn-sm mt-8" onClick={downloadSelectedCv}><FileDown size={12} /> Download exact original</button> : null}<label className="field mt-16"><span>Cover letter draft</span><textarea className="textarea" rows={7} value={activeDraft.coverLetter ?? ''} onChange={(event) => updateDraft(activeDraft.id, { coverLetter: event.target.value })} /></label></div></div></div>

    <section className="section"><div className="section-head"><span className="section-num">02</span><h2 className="section-title">Review answers and checks</h2><span className="section-rule" /></div><div className="split-even"><div className="card card-pad"><h3 className="card-title">Candidate fields</h3><p className="hint mt-8">Your profile data — already confirmed. <a href="/settings#profile" className="link">Edit in Settings</a> if something changed.</p><div className="stack-sm mt-16">{activeDraft.answers.map((answer) => <div key={answer.id} className="row-between small"><span><strong>{answer.label}</strong><br /><span className="hint">{answer.source} · {answer.confidence}{answer.sensitive ? ' · sensitive' : ''}</span></span><span className="row"><span>{answer.value || 'Not provided'}</span><span className="tag">Confirmed from profile</span></span></div>)}</div></div><div className="card card-pad"><h3 className="card-title">Required checks</h3><p className="hint mt-8">Your standing answers apply automatically. Override if needed.</p><div className="stack-sm mt-16">{activeDraft.checks.map((item) => <div key={item.key} className="small"><div className="row-between"><strong>{item.label}</strong>{item.status === 'pass' ? <span className="tag">Resolved by your standing answer</span> : <select className="select" value={item.status} onChange={(event) => updateCheck(item, event.target.value)}><option value="pass">Pass</option><option value="needs-user-input">Needs input</option><option value="blocker">Blocker</option><option value="warning">Warning</option></select>}</div><p className="hint mt-8">{item.detail}</p></div>)}</div></div></div></section>

    <section className="section"><div className="section-head"><span className="section-num">03</span><h2 className="section-title">Evidence and approval</h2><span className="section-rule" /></div><div className="card card-pad"><div className="row-between"><div><strong>{activeDraft.evidence.length} evidence records</strong></div><span className="tag">{activeDraft.uploads.filter((upload) => upload.status === 'uploaded').length}/{activeDraft.uploads.length} upload{activeDraft.uploads.length === 1 ? '' : 's'} confirmed</span></div>{activeDraft.uploads.length > 0 ? <div className="stack-sm mt-16">{activeDraft.uploads.map((upload) => <div className="row-between small" key={upload.id}><span><strong>{upload.label}</strong><br /><span className="hint">{upload.mimeType ?? 'file'}{upload.assetId ? ` · ${upload.assetId}` : ''}</span></span><span className="row"><span className="tag">{upload.status === 'uploaded' ? 'Uploaded' : upload.status === 'ready' ? 'Ready to upload' : upload.status}</span>{upload.status === 'uploaded' ? null : <button className="btn btn-ghost btn-sm" onClick={() => markUploadDone(upload.id)}><Check size={12} /> Mark uploaded</button>}</span></div>)}</div> : null}{activeDraft.blockers.length ? <div className="card card-pad mt-16" style={{ borderColor: 'var(--red)' }}><strong>Blocked until resolved</strong><ul className="stack-sm mt-8">{activeDraft.blockers.map((item) => <li key={item} className="small">{item}</li>)}</ul></div> : null}{activeDraft.warnings.map((item) => <p key={item} className="hint mt-8">Warning: {item}</p>)}{activeDraft.state === 'submitted' ? <div className="card card-pad mt-16"><strong>Did the employer confirm it?</strong><div className="row mt-16"><button className="btn btn-ghost btn-sm" onClick={() => answerOutcome('confirmed')}><Check size={12} /> Confirmation seen</button><button className="btn btn-ghost btn-sm" onClick={() => answerOutcome('uncertain')}>No confirmation</button></div></div> : null}{activeDraft.state === 'submission-uncertain' ? <div className="card card-pad mt-16" style={{ borderColor: 'var(--red)' }}><strong>Submission uncertain</strong><p className="hint mt-8">No confirmation was seen. Verify the ATS or your email before doing anything else; JobPilot will not retry this application automatically.</p><span className="tag mt-8">{retryAllowed(activeDraft) ? 'Retry review allowed' : 'Automatic retry disabled'}</span></div> : null}<div className="row-between mt-24"><span className="row small"><ShieldCheck size={15} /> Apply opens the form in your Edge window, fills it and stops before Submit — you review and click Submit yourself.</span><span className="row"><button className="btn btn-ghost" onClick={openPreview} disabled={!job.url}><ExternalLink size={14} /> Open the form in my browser</button><button className="btn btn-ghost" onClick={recordSelfSubmission} disabled={job.status === 'applied' && activeDraft.state !== 'submitted'}><Check size={14} /> {job.status === 'applied' && activeDraft.state !== 'submitted' ? 'Applied' : 'I submitted it myself'}</button><button className="btn btn-primary mt-16" disabled={!draftReady(activeDraft)} onClick={() => { approve(); triggerSend(); }}>Apply</button></span></div></div></section>
    </fieldset>
    <SubmitSelection key={job.id} job={job} draft={activeDraft} cv={selectedCv} />
  </div>;
}
