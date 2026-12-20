import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { applicationTargetUrl, selectionBlock, type Selection } from '../lib/selectedSubmission';
import { posting } from '../lib/posting';
import { attachTailoredEnabled, canTailorPdf, tailoredContentKey, tailoredFileName, toBase64 } from '../lib/tailoredCv';
import { prepareTailoredReview, tailoredApprovalFromReview, tailoredApprovalStatus, verifyApprovedTailored, type TailoredReview } from '../lib/tailoredReview';
import { TailoredReviewPanel } from './TailoredReviewPanel';
import type { ApplicationDraft, CVAsset, Job } from '../types';
import { toast } from './Toast';
import { launchRunner, runnerAvailability } from '../lib/runnerLaunch';
import { buildStandingFormAnswers } from '../lib/formAnswers';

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
  const connected = !!window.jobPilotSend;
  useEffect(() => {
    setApplicationUrlInput(job.applyUrl ?? (targetUrl !== job.url ? targetUrl : ''));
    setApplicationUrlError('');
  }, [job.id, job.applyUrl, job.url, targetUrl]);
  const targetPosting = posting(targetUrl);
  const needsEmployerUrl = !targetPosting;
  // Missing destination is a preparation task; it must not disable the preparation action.
  const reason = selectionBlock(job, draft, cv, jobs, { allowMissingDestination: true });
  const availability = runnerAvailability({
    connected,
    needsEmployerUrl,
    verifiableTarget: !!targetPosting,
    cvReady: !!cv?.fileName,
    selectionReason: reason,
    topLevel: window.top === window.self
  });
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
  const updateDraft = useStore((s) => s.updateApplicationDraft);

  // Pre-Apply review of the exact tailored PDF: the owner approves bytes, not a promise.
  const approval = draft.tailoredApproval;
  const reviewKey = tailored && cv ? tailoredContentKey(job, cv) : '';
  const [review, setReview] = useState<TailoredReview | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    if (!tailored || !cv || !reviewKey) {
      setReview(null);
      setReviewBusy(false);
      setReviewError('');
      return;
    }
    let cancelled = false;
    setReviewBusy(true);
    setReviewError('');
    void prepareTailoredReview(job, cv)
      .then((next) => {
        if (cancelled) return;
        setReview(next);
        setReviewBusy(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setReview(null);
        setReviewBusy(false);
        setReviewError(error instanceof Error ? error.message : 'The tailored PDF could not be generated.');
      });
    return () => { cancelled = true; };
    // reviewKey covers every job/CV input that shapes the PDF; job and cv are the current values for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewKey]);

  useEffect(() => {
    if (!review) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(new Blob([review.bytes as unknown as BlobPart], { type: 'application/pdf' }));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [review]);

  const approvalError = tailored && cv ? tailoredApprovalStatus(job, cv, approval, review ?? undefined) ?? '' : '';

  // An approval for inputs that no longer exist is cleared from the draft, not just hidden.
  useEffect(() => {
    if (!approval || !tailored || !cv) return;
    console.log('APPROVAL EFFECT', approval.contentKey, reviewKey);
    (window as unknown as { __approvalDebug?: unknown }).__approvalDebug = {
      jobId: approval.jobId, job: job.id, cvAssetId: approval.cvAssetId, cv: cv.id,
      contentKey: approval.contentKey, reviewKey
    };
    if (approval.jobId !== job.id || approval.cvAssetId !== cv.id || approval.contentKey !== reviewKey) {
      console.log('CLEARING APPROVAL', approval.jobId, job.id, approval.cvAssetId, cv.id, approval.contentKey, reviewKey);
      updateDraft(draft.id, { tailoredApproval: undefined });
    }
  }, [approval, tailored, cv, job.id, reviewKey, draft.id, updateDraft]);

  function approveTailored() {
    if (!review) return;
    console.log('APPROVE CLICK', review.sha256.slice(0, 12), reviewKey, draft.id);
    updateDraft(draft.id, { tailoredApproval: tailoredApprovalFromReview(review, new Date().toISOString()) });
  }

  // Apply button message. The runner never clicks the final button: the owner does.
  const applyMessage =
    'Opens the form in Edge, fills it and stops before Submit — you review and click Submit yourself.';
  const sendName = cv ? (tailored ? tailoredFileName(cv, job) : cv.fileName) : undefined;
  async function send() {
    if (
      !window.jobPilotSend ||
      busy.current ||
      reason ||
      !cv?.fileName ||
      (attempt && attempt.status !== 'blocked')
    )
      return;
    busy.current = true;
    try {
      // Approval is for exact bytes: regenerate and verify the SHA-256 before arming the runner.
      const verified = tailored && cv ? await verifyApprovedTailored(job, cv, approval) : undefined;
      if (verified && !verified.ok) {
        toast(verified.reason);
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
        file: sendName ?? cv.fileName,
        fileSha256: verified && verified.ok ? verified.sha256 : undefined,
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
          return verified && verified.ok ? toBase64(verified.bytes) : undefined;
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
          {!connected && availability.action === 'launch' && (
            <>
              <p className="hint mt-8" data-runner-availability="launch">
                {availability.detail}
              </p>
              <p className="hint mt-8">
                No runner window? Run <code>runner/install-runner-app.command</code> once, then click Apply again.
              </p>
            </>
          )}
          {reason && (
            <p
              className="hint mt-8"
              role={availability.action === 'blocked' ? 'status' : undefined}
              data-runner-blocked={availability.action === 'blocked' ? availability.code : undefined}
            >
              {reason}
            </p>
          )}
          {availability.action === 'blocked' && availability.code === 'unsupported-context' && (
            <p className="hint mt-8" role="status" data-runner-blocked={availability.code}>
              {availability.detail}
            </p>
          )}
          {!cv && <p className="hint mt-8">An active PDF CV is required before the runner can start.</p>}
          {tailored && cv && (
            <TailoredReviewPanel
              review={review}
              busy={reviewBusy}
              error={reviewError}
              previewUrl={previewUrl}
              approval={approval}
              approvalError={approvalError}
              onApprove={approveTailored}
            />
          )}
          <button
            type="button"
            className="btn btn-primary mt-16"
            data-jobpilot-send={draft.id}
            disabled={(!!reason && !needsEmployerUrl) || availability.code === 'unsupported-context' || (tailored && !!approvalError)}
            title={availability.detail}
            onClick={(event) => {
              if (!event.isTrusted || window.top !== window.self) return;
              if (needsEmployerUrl) {
                openOriginalListing();
                return;
              }
              if (window.jobPilotSend) void send();
              else {
                const launched = launchRunner(job.id);
                if (launched.ok) toast('Starting the runner…');
                else toast(launched.reason ?? 'The runner could not be launched.');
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
