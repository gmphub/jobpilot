import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ExtensionReport } from '../components/ExtensionReport';
import { SubmitSelection } from '../components/SubmitSelection';
import { toast } from '../components/Toast';
import { ensureLato } from '../lib/lato';
import { markSubmissionOutcome, markSubmissionSent, prepareApplicationDraft, retryAllowed, timelineEvent } from '../lib/applicationAssistant';
import { shouldRepointDraftCv } from '../lib/draftRepair';
import { tailoredApprovalIssue } from '../lib/tailoredReview';
import { standingAnswersOf } from '../lib/standingAnswers';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import { useStore } from '../store/useStore';
import type { ApplicationDraft } from '../types';

const OPEN_STATES: ApplicationDraft['state'][] = ['created', 'assets-selected', 'needs-user-input', 'ready-for-approval'];

/**
 * One job, one Apply button. JobPilot has already chosen the CV, written the letter and applied your
 * standing answers; whatever it cannot decide for you is listed here read-only, never as another control.
 */
export function ApplicationAssistant() {
  useEffect(() => { void ensureLato(); }, []);
  const { id = '' } = useParams();
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const hydration = useWorkspaceHydration(!!job);
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const cvs = useStore((state) => state.cvs);
  const rules = useStore((state) => state.applicationRules);
  const applicationAssetConfig = useStore((state) => state.applicationAssetConfig);
  const savedStanding = useStore((state) => state.settings.standingAnswers);
  const standing = useMemo(() => standingAnswersOf({ standingAnswers: savedStanding }), [savedStanding]);
  const drafts = useStore((state) => state.applicationDrafts);
  const createDraft = useStore((state) => state.createApplicationDraft);
  const updateDraft = useStore((state) => state.updateApplicationDraft);
  const updateJob = useStore((state) => state.updateJob);
  const draft = job ? drafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
  const selectedCv = cvs.find((cv) => cv.id === draft?.cvAssetId);

  const timelineMarked = useRef<string | null>(null);
  useEffect(() => {
    if (!job || draft) return;
    createDraft(prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs, standing));
    if (timelineMarked.current !== job.id && !job.timeline.some((event) => event.label === 'Application draft prepared')) {
      timelineMarked.current = job.id;
      updateJob(job.id, { timeline: [...job.timeline, timelineEvent(`draft:${job.id}`, 'Application draft prepared')] });
    }
  }, [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, standing, createDraft, updateJob]);

  // Keep an unsent draft in step with the CV choice and with your standing answers, so changing them in Settings
  // takes effect on drafts created earlier. Drafts that were already sent or are being sent are left alone.
  useEffect(() => {
    if (!job || !draft) return;
    const fresh = prepareApplicationDraft(job, profile, cvs, rules, draft, applicationAssetConfig, jobs, standing);
    const patch: Partial<ApplicationDraft> = {};
    const unsent = !draft.sendAttempt && OPEN_STATES.includes(draft.state);
    const repairCv = unsent && shouldRepointDraftCv(draft, cvs, fresh.cvAssetId);
    if (repairCv) {
      // The old upload descriptor was generated from a CV that no longer exists in the
      // hydrated library. Rebuild all machine-generated CV-dependent fields together;
      // never mutate a draft with owner-entered or browser evidence.
      patch.cvAssetId = fresh.cvAssetId;
      patch.selectedReason = fresh.selectedReason;
      patch.decision = fresh.decision;
      patch.uploads = fresh.uploads;
      patch.evidence = fresh.evidence;
      patch.answers = fresh.answers;
      patch.coverLetter = fresh.coverLetter;
    }
    if (unsent && draft.ats !== fresh.ats) patch.ats = fresh.ats;
    if (unsent && (draft.state !== fresh.state || JSON.stringify(draft.checks) !== JSON.stringify(fresh.checks))) {
      patch.checks = fresh.checks;
      patch.blockers = fresh.blockers;
      patch.state = fresh.state;
    }
    // An approval is only valid for the exact job + CV inputs it was made on. When those changed,
    // drop it so the owner must review the newly generated PDF; never carry it forward silently.
    if (unsent && draft.tailoredApproval) {
      const approvalCv = cvs.find((item) => item.id === (patch.cvAssetId ?? draft.cvAssetId));
      if (approvalCv && tailoredApprovalIssue(job, approvalCv, draft.tailoredApproval)) patch.tailoredApproval = undefined;
    }
    if (Object.keys(patch).length) updateDraft(draft.id, patch);
  }, [job, draft, cvs, profile, rules, applicationAssetConfig, jobs, standing, updateDraft]);

  const currentDraft = useMemo(
    () => (job ? (draft ?? prepareApplicationDraft(job, profile, cvs, rules, undefined, applicationAssetConfig, jobs, standing)) : undefined),
    [job, draft, profile, cvs, rules, applicationAssetConfig, jobs, standing]
  );

  if (!job || !currentDraft)
    return (
      <div className="page" data-apply-hydration={hydration.state}>
        {hydration.state === 'loading' ? (
          <section className="card card-pad" role="status" aria-live="polite">
            <div className="eyebrow">Apply · Workspace</div>
            <h1 className="page-title">Restoring your application</h1>
            <p className="hint mt-8">{hydration.detail}</p>
          </section>
        ) : hydration.state === 'unavailable' ? (
          <section className="card card-pad" role="alert">
            <div className="eyebrow">Apply · Sync unavailable</div>
            <h1 className="page-title">Workspace not verified</h1>
            <p className="hint mt-8">{hydration.detail}</p>
            <button type="button" className="btn btn-primary mt-16" onClick={() => window.location.reload()}>
              Retry workspace loading
            </button>
          </section>
        ) : (
          <>
            <p className="hint">This job is not present in the fully loaded workspace.</p>
            <Link className="btn btn-ghost mt-16" to="/feed">
              <ArrowLeft size={14} /> Back to feed
            </Link>
          </>
        )}
      </div>
    );

  const activeJob = job;
  const activeDraft = currentDraft;
  const locked = !!activeDraft.sendAttempt && activeDraft.sendAttempt.status !== 'blocked';
  const attention = activeDraft.checks.filter((item) => item.required && item.status !== 'pass');

  function releasePendingAttemptForEditing() {
    if (activeDraft.sendAttempt?.status !== 'pending') return;
    const confirmedClosed = window.confirm(
      'Only continue if you have closed the employer application tab and did NOT click its final Submit button. Release this pending preparation so you can edit the letter and prepare again?'
    );
    if (!confirmedClosed) return;
    updateDraft(activeDraft.id, {
      sendAttempt: {
        ...activeDraft.sendAttempt,
        status: 'blocked',
        message: 'Owner released the pending preparation for editing; no submission was recorded.'
      },
      state: 'ready-for-approval',
      tailoredApproval: undefined
    });
    toast('Pending preparation released. You can edit the letter and review again.');
  }

  function answerOutcome(outcome: 'confirmed' | 'uncertain') {
    const base = markSubmissionSent(activeDraft);
    const next = markSubmissionOutcome(base, outcome, activeJob.applyUrl?.trim() || activeJob.url);
    if (next === base) {
      toast('This application already has a recorded outcome');
      return;
    }
    updateDraft(next.id, { state: next.state, evidence: next.evidence });
    updateJob(activeJob.id, {
      timeline: [...activeJob.timeline, timelineEvent(`submission-${outcome}`, outcome === 'confirmed' ? 'Submission confirmation seen by the owner' : 'Submission uncertain: no confirmation seen')]
    });
    toast(outcome === 'confirmed' ? 'Application recorded and confirmed' : 'Application recorded · no confirmation · never retried automatically');
  }

  return (
    <div className="page">
      <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="mono row" style={{ gap: 6, marginBottom: 20 }}>
        <ArrowLeft size={12} /> Back to job
      </Link>
      <header className="page-head">
        <div>
          <div className="eyebrow">Apply</div>
          <h1 className="page-title">{job.title}</h1>
          <p className="page-lede">
            {job.company} · {job.location}
          </p>
        </div>
      </header>

      <SubmitSelection key={job.id} job={job} draft={activeDraft} cv={selectedCv} />

      <ExtensionReport key={'contact:' + job.id} job={job} profile={profile} />

      {activeDraft.sendAttempt?.status === 'pending' && (
        <div className="card card-pad mt-16" role="status">
          <strong>Application preparation is locked</strong>
          <p className="hint mt-8">
            The runner may still have the employer form open. Close that tab first. If you did not submit,
            you can release the pending preparation to edit your cover letter or answers.
          </p>
          <button type="button" className="btn btn-ghost mt-16" onClick={releasePendingAttemptForEditing}>
            I closed the employer tab — unlock draft for editing
          </button>
        </div>
      )}

      {(attention.length > 0 || activeDraft.blockers.length > 0) && (
        <div className="card card-pad mt-16" style={{ borderColor: 'var(--red)' }} role="status">
          <strong>JobPilot needs your decision before it can apply</strong>
          <ul className="stack-sm mt-8">
            {attention.map((item) => (
              <li key={item.key} className="small">
                <strong>{item.label}.</strong> {item.detail}
              </li>
            ))}
            {activeDraft.blockers
              .filter((text) => !attention.some((item) => item.detail === text))
              .map((text) => (
                <li key={text} className="small">
                  {text}
                </li>
              ))}
          </ul>
          <p className="hint mt-8">
            Set a standing answer once in <Link className="link" to="/settings#standing">Settings</Link> and JobPilot stops asking.
          </p>
        </div>
      )}

      <details className="card card-pad mt-16">
        <summary className="small" style={{ cursor: 'pointer' }}>Answers for this application</summary>
        <p className="hint mt-8">
          Enter the employer's exact question and your exact answer or option. JobPilot fills only a unique exact match.
          Demographic and voluntary questions remain for you to answer directly on the employer site.
        </p>
        {(activeDraft.formAnswers ?? []).map((item) => (
          <div className="stack-sm mt-16" key={item.id}>
            <label className="field">
              <span>Employer question</span>
              <textarea className="textarea" rows={2} disabled={locked} value={item.question}
                onChange={(event) => updateDraft(activeDraft.id, {
                  formAnswers: (activeDraft.formAnswers ?? []).map((answer) =>
                    answer.id === item.id ? { ...answer, question: event.target.value } : answer)
                })} />
            </label>
            <label className="field">
              <span>Your exact answer or option</span>
              <textarea className="textarea" rows={2} disabled={locked} value={item.answer}
                onChange={(event) => updateDraft(activeDraft.id, {
                  formAnswers: (activeDraft.formAnswers ?? []).map((answer) =>
                    answer.id === item.id ? { ...answer, answer: event.target.value } : answer)
                })} />
            </label>
            <button type="button" className="btn btn-ghost btn-sm" disabled={locked}
              onClick={() => updateDraft(activeDraft.id, {
                formAnswers: (activeDraft.formAnswers ?? []).filter((answer) => answer.id !== item.id)
              })}>Remove answer</button>
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-sm mt-16" disabled={locked}
          onClick={() => updateDraft(activeDraft.id, {
            formAnswers: [...(activeDraft.formAnswers ?? []), { id: crypto.randomUUID(), question: '', answer: '' }]
          })}>Add an answer</button>
      </details>

      <details className="card card-pad mt-16">
        <summary className="small" style={{ cursor: 'pointer' }}>
          Cover letter
        </summary>
        <div className="row mt-16">
          <Link className="btn btn-ghost btn-sm" to={`/cover-letter?document=letter&job=${encodeURIComponent(job.id)}`}>
            Edit full letter in Cover Letter Studio
          </Link>
        </div>
        <label className="field mt-16">
          <span className="hint">Written for this job. Edit it here if you want; it is used as it stands.</span>
          <textarea
            className="textarea document-text"
            rows={10}
            disabled={locked}
            value={activeDraft.coverLetter ?? ''}
            onChange={(event) => updateDraft(activeDraft.id, { coverLetter: event.target.value })}
          />
        </label>
      </details>

      {activeDraft.state === 'submitted' && (
        <div className="card card-pad mt-16">
          <strong>Did the employer confirm it?</strong>
          <div className="row mt-16">
            <button className="btn btn-ghost btn-sm" onClick={() => answerOutcome('confirmed')}>
              Confirmation seen
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => answerOutcome('uncertain')}>
              No confirmation
            </button>
          </div>
        </div>
      )}
      {activeDraft.state === 'submission-uncertain' && (
        <div className="card card-pad mt-16" style={{ borderColor: 'var(--red)' }}>
          <strong>Submission uncertain</strong>
          <p className="hint mt-8">
            No confirmation was seen. Check the employer site or your email before anything else; JobPilot will not retry this application automatically.
            {retryAllowed(activeDraft) ? ' A retry review is allowed.' : ''}
          </p>
        </div>
      )}
    </div>
  );
}
