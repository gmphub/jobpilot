import { employerLinkRequired } from '../lib/vacancy';
import { isWorkdayContactLink } from '../lib/verifiedEmployerLinks';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { applicationTargetUrl, selectionBlock, type Selection } from '../lib/selectedSubmission';
import { posting, safeExternalPostingUrl } from '../lib/posting';
import { attachTailoredEnabled, canTailorPdf, tailoredContentKey, tailoredFileName, toBase64 } from '../lib/tailoredCv';
import {
  prepareTailoredReview,
  tailoredApprovalFromReview,
  tailoredApprovalStatus,
  verifyApprovedTailored,
  type TailoredReview
} from '../lib/tailoredReview';
import type { ApplicationDraft, CVAsset, Job } from '../types';
import { toast } from './Toast';
import {
  applyCardOffer,
  launchRunner,
  readRunnerHandoff,
  resumeRunnerHandoff,
  runnerAvailability,
  runnerHandoffDetail,
  type RunnerHandoff,
  type RunnerHandoffWatch
} from '../lib/runnerLaunch';
import { buildStandingFormAnswers } from '../lib/formAnswers';
import { isEmptyCoverLetter } from '../lib/autoDraft';
import { TailoredReviewPanel } from './TailoredReviewPanel';
import { identityValueOrEmpty } from '../lib/identity';

export function SubmitSelection({ job, draft, cv }: { job: Job; draft: ApplicationDraft; cv?: CVAsset }) {
  const jobs = useStore((s) => s.jobs);
  const cvs = useStore((s) => s.cvs);
  const settings = useStore((s) => s.settings);
  const ownerProfile = useStore((s) => s.profile);
  const updateJob = useStore((s) => s.updateJob);
  const targetUrl = applicationTargetUrl(job);
  const [applicationUrlInput, setApplicationUrlInput] = useState(job.applyUrl ?? (targetUrl !== job.url ? targetUrl : ''));
  const [applicationUrlError, setApplicationUrlError] = useState('');
  const busy = useRef(false);
  const attempt = draft.sendAttempt;
  const [review, setReview] = useState<TailoredReview | undefined>();
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [handoff, setHandoff] = useState<RunnerHandoff | undefined>(() => readRunnerHandoff(job.id));
  const handoffWatch = useRef<RunnerHandoffWatch | undefined>(undefined);
  const liveInputs = useRef({ job, cv });
  liveInputs.current = { job, cv };
  const connected = !!window.jobPilotSend;
  useEffect(() => {
    const saved = readRunnerHandoff(job.id);
    if (!saved || saved.state === 'acknowledged' || saved.state === 'unacknowledged') return;
    const watch = resumeRunnerHandoff(saved, setHandoff);
    handoffWatch.current = watch;
    void watch.done.then(setHandoff);
    return () => watch.cancel();
  }, [job.id]);
  const launchInFlight = !connected && (handoff?.state === 'requested' || handoff?.state === 'focus-lost-unverified');
  useEffect(() => {
    setHandoff(readRunnerHandoff(job.id));
    const refreshHandoff = () => setHandoff(readRunnerHandoff(job.id));
    window.addEventListener('jobpilot:runner-handoff', refreshHandoff);
    const timer = window.setInterval(refreshHandoff, 1000);
    setApplicationUrlInput(job.applyUrl ?? (targetUrl !== job.url ? targetUrl : ''));
    setApplicationUrlError('');
    return () => {
      window.removeEventListener('jobpilot:runner-handoff', refreshHandoff);
      window.clearInterval(timer);
    };
  }, [job.id, job.applyUrl, job.url, targetUrl]);
  const targetPosting = posting(targetUrl);
  const contactOnly = isWorkdayContactLink(targetUrl);
  const needsEmployerUrl = !targetPosting;
  // Missing destination is a preparation task; it must not disable the preparation action.
  const reason = selectionBlock(job, draft, cv, jobs, { allowMissingDestination: true });
  const availability = runnerAvailability({
    connected,
    needsEmployerUrl,
    verifiableTarget: !!targetPosting,
    cvReady: !!cv?.fileName,
    selectionReason: reason,
    topLevel: window.top === window.self,
    attempt: attempt?.status
  });
  // The promise and the Apply action are only truthful when the runner can start; every other
  // state shows its explicit availability reason instead (applied to every card state below).
  const offer = applyCardOffer(availability);
  const findLink = availability.action === 'find-link';
  function saveEmployerUrl() {
    const value = applicationUrlInput.trim();
    if (employerLinkRequired(value) || (!posting(value) && !isWorkdayContactLink(value))) {
      setApplicationUrlError('Enter a direct HTTPS Lever, Greenhouse, Ashby, BambooHR or public Workday application URL.');
      return;
    }
    updateJob(job.id, { applyUrl: value });
    setApplicationUrlError('');
    toast('Employer application link saved');
  }
  function openOriginalListing() {
    try {
      const source = safeExternalPostingUrl(job.url);
      if (!source) throw new Error('unsafe');
      window.open(source, '_blank', 'noopener,noreferrer');
      toast('Original listing opened. Save the employer’s direct application URL here.');
    } catch {
      toast('The original listing URL is invalid.');
    }
  }
  // A per-job ATS-safe PDF is sent for direct employer forms when the CV's content is trustworthy for it.
  // LinkedIn Easy Apply keeps using the resume already saved there until that path is verified.
  const tailored = !!cv && attachTailoredEnabled(settings) && canTailorPdf(cv, cvs) && targetPosting?.site !== 'linkedin';
  const updateDraft = useStore((s) => s.updateApplicationDraft);
  const approval = draft.tailoredApproval;
  const tailoredKey = tailored && cv ? tailoredContentKey(job, cv) : '';
  const unsent = !attempt || attempt.status === 'blocked';

  // Generate the tailored PDF BEFORE Apply is clicked and audit those exact bytes, so the owner
  // reviews the document, its evidence and its SHA-256. Any input change produces a new review
  // and invalidates an earlier approval; nothing is regenerated silently after approval.
  useEffect(() => {
    if (!tailored || !tailoredKey || !unsent) {
      setReview(undefined);
      setReviewBusy(false);
      setReviewError('');
      return;
    }
    const current = liveInputs.current;
    if (!current.cv) return;
    let cancelled = false;
    setReview(undefined);
    setReviewBusy(true);
    setReviewError('');
    setApprovalError('');
    void prepareTailoredReview(current.job, current.cv)
      .then((next) => {
        if (!cancelled) setReview(next);
      })
      .catch((error: unknown) => {
        if (!cancelled) setReviewError(error instanceof Error ? error.message : 'Could not generate the tailored PDF.');
      })
      .finally(() => {
        if (!cancelled) setReviewBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tailored, tailoredKey, unsent]);

  // Preview URL for the exact bytes under review; revoked as soon as the review changes.
  useEffect(() => {
    if (!review) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(new Blob([review.bytes as unknown as BlobPart], { type: 'application/pdf' }));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [review]);

  // Two independent reads of the same gate: the blocking message and the panel's approval issue.
  const approvalStatus = tailored && cv ? tailoredApprovalStatus(job, cv, approval, review) : undefined;
  const tailoredBlock = tailored
    ? reviewError
      ? `The pre-Apply tailored PDF could not be prepared: ${reviewError}`
      : reviewBusy && !review
        ? 'Preparing and auditing the tailored PDF before Apply…'
        : approvalStatus
    : undefined;
  const approvalIssue = tailored && cv ? tailoredApprovalStatus(job, cv, approval, review) ?? '' : '';
  const storedApprovalIssue =
    tailored && cv && approval && review ? tailoredApprovalStatus(job, cv, approval, review) ?? '' : approvalError;

  // An approval for inputs that no longer exist is cleared from the draft, not just hidden.
  useEffect(() => {
    if (!approval || !tailored || !cv) return;
    if (approval.jobId !== job.id || approval.cvAssetId !== cv.id || approval.contentKey !== tailoredKey) {
      updateDraft(draft.id, { tailoredApproval: undefined });
    }
  }, [approval, tailored, cv, job.id, tailoredKey, draft.id, updateDraft]);

  // Apply button message. The runner never clicks the final button: the owner does.
  const applyMessage =
    'Opens the form in Edge, fills it and stops before Submit — you review and click Submit yourself.';
  const sendName = cv ? (tailored ? tailoredFileName(cv, job) : cv.fileName) : undefined;
  function approveTailored() {
    if (!cv || !review || reviewBusy) return;
    if (review.contentKey !== tailoredContentKey(job, cv)) {
      setApprovalError('The job or CV changed. Wait for the new tailored PDF review, then approve it.');
      return;
    }
    const next = tailoredApprovalFromReview(review, new Date().toISOString());
    const live = useStore.getState().applicationDrafts[draft.id] ?? draft;
    updateDraft(draft.id, {
      tailoredApproval: next,
      evidence: [
        ...live.evidence.filter((entry) => entry.id !== `tailored-approval:${next.id}`),
        {
          id: `tailored-approval:${next.id}`,
          kind: 'decision',
          label: 'Owner approved the exact tailored PDF before Apply',
          value: `${next.fileName} · SHA-256 ${next.sha256}`,
          source: 'user-entered',
          confidence: 'high',
          capturedAt: next.approvedAt
        }
      ]
    });
    setApprovalError('');
    toast('Tailored PDF approved for this application');
  }
  async function send() {
    if (
      !window.jobPilotSend ||
      busy.current ||
      reason ||
      tailoredBlock ||
      !cv?.fileName ||
      (attempt && attempt.status !== 'blocked')
    )
      return;
    busy.current = true;
    try {
      // First gate: the review on screen must match the stored approval exactly.
      if (tailored && cv) {
        const statusIssue = tailoredApprovalStatus(job, cv, approval, review);
        if (statusIssue) {
          toast(statusIssue);
          return;
        }
      }
      // Second gate: the exact bytes are regenerated and their SHA-256 must match the approval.
      const verified = tailored && cv ? await verifyApprovedTailored(job, cv, approval) : undefined;
      if (tailored && (!verified || !verified.ok)) {
        const message = verified && !verified.ok ? verified.reason : 'The tailored PDF could not be verified. Nothing was sent.';
        toast(message);
        // Dead-end guard: a failed verification invalidates the approval so the
        // owner can review and approve the regenerated PDF (Apply stays gated).
        if (verified && !verified.ok) {
          updateDraft(draft.id, { tailoredApproval: undefined });
          setApprovalError(verified.reason);
        }
        return;
      }
      const approvedPdf = verified && verified.ok ? verified : undefined;
      // Verification can yield while another tab edits the draft or records a receipt.
      // Only hand off the selection the owner saw when they clicked Apply.
      const live = useStore.getState();
      if (live.applicationDrafts[draft.id] !== draft ||
          live.jobs.find(item => item.id === job.id) !== job ||
          live.cvs.find(item => item.id === cv.id) !== cv ||
          selectionBlock(job, draft, cv, live.jobs)) {
        toast('The application changed. Review the current draft before applying.');
        return;
      }
      const answer = (id: string) => draft.answers.find((a) => a.id === id)?.value.trim() ?? '';
      const request: Selection = {
        id: crypto.randomUUID(),
        draftId: draft.id,
        jobId: job.id,
        url: targetUrl,
        company: job.company,
        title: job.title,
        file: approvedPdf?.fileName ?? sendName ?? cv.fileName,
        fileSha256: approvedPdf?.sha256,
        coverLetter: isEmptyCoverLetter(draft.coverLetter) ? undefined : draft.coverLetter?.trim(),
        name: answer('name'),
        email: answer('email'),
        phone: answer('phone'),
        location: answer('location'),
        linkedin: answer('linkedin'),
        portfolio: answer('portfolio'),
        // The Apply click below is the explicit owner approval for this draft. Build the
        // payload from the same values that are atomically marked approved immediately after.
        // Application-specific answers take precedence; profile answers remain available as fallback.
        formAnswers: [
          ...buildStandingFormAnswers(settings).map((item) => ({ ...item, source: 'profile' as const, confidence: 'high' as const })),
          ...(draft.formAnswers ?? [])
            .filter((a) => a.question.trim() && a.answer.trim())
            .map((a) => ({ question: a.question.trim(), answer: a.answer.trim(), source: 'user-entered' as const, confidence: 'high' as const })),
          ...draft.answers
            .filter((a) => !['name', 'email', 'phone', 'location', 'linkedin', 'portfolio'].includes(a.id) && a.value.trim() && !a.sensitive && (!a.requiresApproval || a.approved === true))
            .map((a) => ({ question: a.label, answer: a.value.trim(), source: a.source, confidence: a.confidence }))
        ],
        professionalContext: {
          summary: cv?.profile.summary || ownerProfile.summary || '',
          skills: cv?.profile.skills?.length ? cv.profile.skills : ownerProfile.skills,
          tools: cv?.profile.tools?.length ? cv.profile.tools : ownerProfile.tools,
          languages: cv?.profile.languages?.length ? cv.profile.languages : ownerProfile.languages,
          experiences: cv?.profile.experiences?.length ? cv.profile.experiences : ownerProfile.experiences,
          education: cv?.profile.education?.length ? cv.profile.education : ownerProfile.education,
          certifications: cv?.profile.certifications?.length ? cv.profile.certifications : ownerProfile.certifications,
          portfolio: identityValueOrEmpty('portfolio', cv?.profile.portfolio || ownerProfile.portfolio),
          linkedin: identityValueOrEmpty('linkedin', cv?.profile.linkedin || ownerProfile.linkedin),
          targetRole: job.title,
          company: job.company,
          jobDescription: job.description.slice(0, 6000)
        }
      };
      // One click is the approval. It is recorded, not skipped: answers approved, state and an evidence record on the draft.
      const approvedAt = new Date().toISOString();
      useStore.getState().updateApplicationDraft(draft.id, {
        state: 'approved',
        answers: draft.answers.map((a) => ({ ...a, approved: true })),
        evidence: [...draft.evidence, { id: `approval:${request.id}`, kind: 'decision', label: 'Owner approved this application by clicking Apply', source: 'user-entered', confidence: 'high', capturedAt: approvedAt }],
        sendAttempt: {
          id: request.id,
          url: targetUrl,
          status: 'pending',
          message: applyMessage
        }
      });
      window.jobPilotFile = async (id) => {
        if (id !== request.id) return;
        if (tailored) {
          // Only the bytes whose hash was approved above are ever served.
          return approvedPdf && approvedPdf.bytes.length <= 10 * 1024 * 1024 ? toBase64(approvedPdf.bytes) : undefined;
        }
        const { downloadCv } = await import('../lib/cvStorage');
        const { blob } = await downloadCv(cv);
        if (!blob || blob.size > 10 * 1024 * 1024 || !/\.pdf$/i.test(request.file)) return;
        return new Promise<string | undefined>((resolve) => {
          const reader = new FileReader();
          reader.onerror = () => resolve(undefined);
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.readAsDataURL(blob);
        });
      };
      const receipt = await window.jobPilotSend(request);
      useStore.getState().recordReceipt(receipt);
      toast(receipt.message);
    } catch {
      toast('Runner interrupted. Check the application site before any further action.');
    } finally {
      delete window.jobPilotFile;
      busy.current = false;
    }
  }

  return (
    <section
      className="card card-pad mt-16"
      aria-label="Selected application"
      data-contact-target={targetUrl}
      data-runner-availability={availability.code}
      data-pending-send={
        attempt?.status === 'pending' && attempt.url === targetUrl && !reason && draft.cvAssetId === cv?.id
          ? attempt.id
          : undefined
      }
    >
      <h3 className="card-title">Apply</h3>
      <p className="small mt-8">
        {job.title} · {job.company}
      </p>
      <p className="small mt-8">
        <strong>CV:</strong>{' '}
        {cv ? `${cv.label ?? cv.fileName} · ${sendName}` : <>No active PDF selected. <Link className="link" to="/cv">Open CV Studio to upload or activate a CV.</Link></>}
      </p>
      {(needsEmployerUrl || job.applyUrl || targetUrl !== job.url) && (
        <div className="mt-16">
          <label className="field">
            <span className="hint">Employer application URL</span>
            <input className="input" type="url" value={applicationUrlInput}
              onChange={(event) => { setApplicationUrlInput(event.target.value); setApplicationUrlError(''); }}
              placeholder="https://job-boards.greenhouse.io/company/jobs/123"
              aria-label="Employer application URL" />
          </label>
          <div className="row wrap mt-8">
            <button type="button" className="btn btn-ghost btn-sm" onClick={saveEmployerUrl}>Save employer link</button>
            {(contactOnly || targetUrl !== job.url) && <a className="btn btn-ghost btn-sm" href={targetUrl} target="_blank" rel="noreferrer">Open employer form</a>}
          </div>
          {applicationUrlError && <p className="hint mt-8" role="alert">{applicationUrlError}</p>}
          <p className="hint mt-8">
            {contactOnly ? 'Open the Workday form and click Contact Fill. Keep this Apply page open for field reports. Submission stays manual.' : targetUrl !== job.url && !job.applyUrl
              ? 'Verified employer destination found by JobPilot. The original source listing remains unchanged.'
              : `The original ${job.source} listing stays unchanged. This separate link is used only for the application runner.`}
          </p>
        </div>
      )}
      <p className="hint mt-8">
        {draft.selectedReason}
        {tailored
          ? ' Sent as a PDF tailored to this job: one column, plain headings, built from your master CV so an ATS reads it correctly.'
          : ' Sent as your stored PDF.'}
      </p>
      <p className="hint mt-8">{draft.answers.find((a) => a.id === 'email')?.value}</p>
      {/* A pending attempt's stored message starts as the Apply promise; it may only stand
          while the availability state is ready. Outcome messages always stand. */}
      {attempt && (offer.ready || attempt.status !== 'pending') && (
        <p role="status" className="small mt-16">
          {attempt.message}
        </p>
      )}
      {/* One availability answer on every card state, including a pending attempt. */}
      {!contactOnly && offer.notice && attempt?.status !== 'confirmed' && (
        <p className="hint mt-8" role="status" data-runner-availability={availability.code}>
          {offer.notice}
        </p>
      )}
      {handoff && (
        <p className="hint mt-8" role="status" data-runner-handoff={handoff.state}>
          {runnerHandoffDetail(handoff.state)}
        </p>
      )}
      {attempt?.status === 'confirmed' ? (
        <Link className="btn mt-16" to="/pipeline">
          View Pipeline
        </Link>
      ) : !attempt || attempt.status === 'blocked' ? (
        <>
          {offer.showPromise && (
            <>
              <p className="hint mt-8">{applyMessage}</p>
              {!isEmptyCoverLetter(draft.coverLetter) && (
                <p className="hint mt-8">Apply uses the letter below only for a required cover letter field.</p>
              )}
              {connected ? (
                <p className="hint mt-8">Runner connected in this window: the form opens here, gets filled, and stops before Submit for your review.</p>
              ) : (
                <>
                  <p className="hint mt-8" data-runner-availability="launch">
                    {availability.detail}
                  </p>
                  <p className="hint mt-8" role="status">
                    Runner not connected in this window. Apply hands off to the JobPilot Runner app (<code>jobpilot-runner://</code>) and opens the form in Edge.
                    If nothing opens, launch JobPilot Runner (or the browser with the debugging port) and retry. Automation does not start until the runner is attached.
                  </p>
                  <p className="hint mt-8">
                    No runner window? Run <code>runner/install-runner-app.command</code> once, then click Apply again.
                  </p>
                </>
              )}
            </>
          )}
          {!contactOnly && reason && reason !== offer.notice && (
            <p
              className="hint mt-8"
              role={availability.action === 'blocked' ? 'status' : undefined}
              data-runner-blocked={availability.action === 'blocked' ? availability.code : undefined}
            >
              {reason}
            </p>
          )}
          {tailoredBlock && <p className="hint mt-8" role="status" data-tailored-block>{tailoredBlock}</p>}
          {tailored && cv && (
            <TailoredReviewPanel
              review={review ?? null}
              busy={reviewBusy}
              error={reviewError}
              previewUrl={previewUrl}
              approval={approval}
              approvalError={approvalIssue || storedApprovalIssue}
              onApprove={approveTailored}
            />
          )}
          {!contactOnly && <button
            type="button"
            className="btn btn-primary mt-16"
            data-jobpilot-send={findLink ? undefined : draft.id}
            disabled={
              findLink
                ? false
                : !!reason ||
                  !!tailoredBlock ||
                  availability.code === 'unsupported-context' ||
                  launchInFlight ||
                  (tailored && !!approvalIssue)
            }
            title={availability.detail}
            onClick={(event) => {
              if (!event.isTrusted || window.top !== window.self) return;
              if (findLink) {
                openOriginalListing();
                return;
              }
              if (window.jobPilotSend) void send();
              else {
                const launched = launchRunner(job.id);
                if (launched.ok) {
                  setHandoff(readRunnerHandoff(job.id));
                  toast('Runner launch requested. Waiting for confirmation…');
                }
                else toast(launched.reason ?? 'The runner could not be launched.');
              }
            }}
          >
            {findLink ? 'Find employer application link' : 'Apply'}
          </button>}
        </>
      ) : null}
    </section>
  );
}
