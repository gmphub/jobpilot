import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { applicationTargetUrl, selectionBlock, type Selection } from '../lib/selectedSubmission';
import { posting } from '../lib/posting';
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
import { launchRunner } from '../lib/runnerLaunch';
import { buildStandingFormAnswers } from '../lib/formAnswers';
import { TailoredReviewPanel } from './TailoredReviewPanel';

export function SubmitSelection({ job, draft, cv }: { job: Job; draft: ApplicationDraft; cv?: CVAsset }) {
  const jobs = useStore((s) => s.jobs);
  const cvs = useStore((s) => s.cvs);
  const settings = useStore((s) => s.settings);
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
  const liveInputs = useRef({ job, cv });
  liveInputs.current = { job, cv };
  const connected = !!window.jobPilotSend;
  useEffect(() => {
    setApplicationUrlInput(job.applyUrl ?? (targetUrl !== job.url ? targetUrl : ''));
    setApplicationUrlError('');
  }, [job.id, job.applyUrl, job.url, targetUrl]);
  const targetPosting = posting(targetUrl);
  const supervised = window.jobPilotSupervised !== false || targetPosting?.site === 'wwr';
  const needsEmployerUrl = !targetPosting;
  // Missing destination is a preparation task; it must not disable the preparation action.
  const reason = selectionBlock(job, draft, cv, jobs, { allowMissingDestination: true });
  function saveEmployerUrl() {
    const value = applicationUrlInput.trim();
    if (!posting(value)) {
      setApplicationUrlError('Enter a direct HTTPS LinkedIn, Lever, Greenhouse or Ashby application URL.');
      return;
    }
    updateJob(job.id, { applyUrl: value });
    setApplicationUrlError('');
    toast('Employer application link saved');
  }
  function openOriginalListing() {
    try {
      const source = new URL(job.url);
      if (source.protocol !== 'https:' || source.username || source.password) throw new Error('unsafe');
      window.open(source.href, '_blank', 'noopener,noreferrer');
      toast('Original listing opened. Save the employer’s direct application URL here.');
    } catch {
      toast('The original listing URL is invalid.');
    }
  }
  // A per-job ATS-safe PDF is sent for direct employer forms when the CV's content is trustworthy for it.
  // LinkedIn Easy Apply keeps using the resume already saved there until that path is verified.
  const tailored = !!cv && attachTailoredEnabled(settings) && canTailorPdf(cv, cvs) && targetPosting?.site !== 'linkedin';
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
      setPreviewUrl('');
      return;
    }
    const current = liveInputs.current;
    if (!current.cv) return;
    let cancelled = false;
    let objectUrl = '';
    setReview(undefined);
    setReviewBusy(true);
    setReviewError('');
    setApprovalError('');
    setPreviewUrl('');
    void prepareTailoredReview(current.job, current.cv)
      .then((next) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(new Blob([next.bytes as BlobPart], { type: 'application/pdf' }));
        setReview(next);
        setPreviewUrl(objectUrl);
      })
      .catch((error: unknown) => {
        if (!cancelled) setReviewError(error instanceof Error ? error.message : 'Could not generate the tailored PDF.');
      })
      .finally(() => {
        if (!cancelled) setReviewBusy(false);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [tailored, tailoredKey, unsent]);

  const approvalStatus = tailored && cv ? tailoredApprovalStatus(job, cv, draft.tailoredApproval, review) : undefined;
  const tailoredBlock = tailored
    ? reviewError
      ? `The pre-Apply tailored PDF could not be prepared: ${reviewError}`
      : reviewBusy && !review
        ? 'Preparing and auditing the tailored PDF before Apply…'
        : approvalStatus
    : undefined;
  const storedApprovalIssue =
    tailored && cv && draft.tailoredApproval && review ? tailoredApprovalStatus(job, cv, draft.tailoredApproval, review) ?? '' : approvalError;

  // Apply button message
  const applyMessage = supervised
    ? 'Opens the form in Edge, fills it and stops before Submit — you review and click Submit yourself.'
    : 'Complete required fields in the runner. Do not click Submit yourself. It sends automatically when ready. Close the form to cancel before sending.';
  const sendName = cv ? (tailored ? tailoredFileName(cv, job) : cv.fileName) : undefined;
  function approveTailored() {
    if (!cv || !review || reviewBusy) return;
    if (review.contentKey !== tailoredContentKey(job, cv)) {
      setApprovalError('The job or CV changed. Wait for the new tailored PDF review, then approve it.');
      return;
    }
    const approval = tailoredApprovalFromReview(review, new Date().toISOString());
    const live = useStore.getState().applicationDrafts[draft.id] ?? draft;
    useStore.getState().updateApplicationDraft(draft.id, {
      tailoredApproval: approval,
      evidence: [
        ...live.evidence.filter((entry) => entry.id !== `tailored-approval:${approval.id}`),
        {
          id: `tailored-approval:${approval.id}`,
          kind: 'decision',
          label: 'Owner approved the exact tailored PDF before Apply',
          value: `${approval.fileName} · SHA-256 ${approval.sha256}`,
          source: 'user-entered',
          confidence: 'high',
          capturedAt: approval.approvedAt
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
    let approvedPdf: { bytes: Uint8Array; sha256: string; fileName: string } | undefined;
    try {
      if (tailored) {
        const statusIssue = tailoredApprovalStatus(job, cv, draft.tailoredApproval, review);
        if (statusIssue) {
          toast(statusIssue);
          return;
        }
        const verified = await verifyApprovedTailored(job, cv, draft.tailoredApproval);
        if (!verified.ok) {
          toast(verified.reason);
          // Dead-end guard: a failed verification invalidates the approval so the
          // owner can review and approve the regenerated PDF (Apply stays gated).
          useStore.getState().updateApplicationDraft(draft.id, { tailoredApproval: undefined });
          setApprovalError(verified.reason);
          return;
        }
        approvedPdf = verified;
      }
    } finally {
      // `return` inside try must not leave the button stuck in a busy state.
      if (!approvedPdf && tailored) busy.current = false;
    }
    if (tailored && !approvedPdf) return;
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
        ...buildStandingFormAnswers(settings),
        ...(draft.formAnswers ?? [])
          .filter((a) => a.question.trim() && a.answer.trim())
          .map((a) => ({ question: a.question.trim(), answer: a.answer.trim() })),
        ...draft.answers
          .filter((a) => a.value.trim() && !a.sensitive && (!a.requiresApproval || a.approved === true))
          .map((a) => ({ question: a.label, answer: a.value.trim() }))
      ]
    };
    try {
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
        if (approvedPdf) {
          // These are the verified, owner-approved bytes — the same SHA-256 the runner checks
          // before uploading. Nothing is regenerated or swapped after approval.
          return approvedPdf.bytes.length <= 10 * 1024 * 1024 ? toBase64(approvedPdf.bytes) : undefined;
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
            {targetUrl !== job.url && <a className="btn btn-ghost btn-sm" href={targetUrl} target="_blank" rel="noreferrer">Open employer form</a>}
          </div>
          {applicationUrlError && <p className="hint mt-8" role="alert">{applicationUrlError}</p>}
          <p className="hint mt-8">
            {targetUrl !== job.url && !job.applyUrl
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
      {tailored && unsent && (
        <TailoredReviewPanel
          review={review ?? null}
          busy={reviewBusy}
          error={reviewError}
          previewUrl={previewUrl}
          approval={draft.tailoredApproval}
          approvalError={storedApprovalIssue}
          onApprove={approveTailored}
        />
      )}
      {attempt && (
        <p role="status" className="small mt-16">
          {attempt.message}
        </p>
      )}
      {attempt?.status === 'confirmed' ? (
        <Link className="btn mt-16" to="/pipeline">
          View Pipeline
        </Link>
      ) : !attempt || attempt.status === 'blocked' ? (
        <>
          <p className="hint mt-8">
            {needsEmployerUrl
              ? 'Open the original listing, find the employer’s application form and save its direct ATS URL above. The original listing stays unchanged.'
              : applyMessage}
          </p>
          {needsEmployerUrl ? null : connected ? (
            <p className="hint mt-8">Runner connected in this window: the form opens here, gets filled, and stops before Submit for your review.</p>
          ) : (
            <p className="hint mt-8" role="status">
              Runner not connected in this window. Apply hands off to the JobPilot Runner app (<code>jobpilot-runner://</code>) and opens the form in Edge.
              If nothing opens, launch JobPilot Runner (or the browser with the debugging port) and retry. Automation does not start until the runner is attached.
            </p>
          )}
          {reason && <p className="hint mt-8">{reason}</p>}
          {tailoredBlock && <p className="hint mt-8" role="status" data-tailored-block>{tailoredBlock}</p>}
          {!cv && <p className="hint mt-8">An active PDF CV is required before the runner can start.</p>}
          <button
            type="button"
            className="btn btn-primary mt-16"
            data-jobpilot-send={draft.id}
            disabled={(!!reason || !!tailoredBlock) && !needsEmployerUrl}
            onClick={(event) => {
              if (!event.isTrusted || window.top !== window.self) return;
              if (needsEmployerUrl) {
                openOriginalListing();
                return;
              }
              if (window.jobPilotSend) void send();
              else {
                launchRunner(job.id);
                toast('Starting the runner…');
              }
            }}
          >
            {needsEmployerUrl ? 'Find employer application link' : 'Apply'}
          </button>
        </>
      ) : null}
    </section>
  );
}
