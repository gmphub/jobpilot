import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { selectionBlock, type Selection } from '../lib/selectedSubmission';
import { posting } from '../lib/posting';
import { timelineEvent } from '../lib/applicationAssistant';
import { attachTailoredEnabled, buildTailoredCv, canTailorPdf, tailoredFileName, toBase64 } from '../lib/tailoredCv';
import type { ApplicationDraft, CVAsset, Job } from '../types';
import { toast } from './Toast';

export function SubmitSelection({ job, draft, cv }: { job: Job; draft: ApplicationDraft; cv?: CVAsset }) {
  const jobs = useStore((s) => s.jobs);
  const cvs = useStore((s) => s.cvs);
  const settings = useStore((s) => s.settings);
  const busy = useRef(false);
  const attempt = draft.sendAttempt;
  const connected = !!window.jobPilotSend;
  const supervised = window.jobPilotSupervised !== false;
  const reason = selectionBlock(job, draft, cv, jobs);
  // A per-job ATS-safe PDF is sent for direct employer forms when the CV's content is trustworthy for it.
  // LinkedIn Easy Apply keeps using the resume already saved there until that path is verified.
  const tailored = !!cv && attachTailoredEnabled(settings) && canTailorPdf(cv, cvs) && posting(job.url)?.site !== 'linkedin';
  
  // Apply button message
  const applyMessage = supervised
    ? 'Opens the form in Edge, fills it and stops before Submit — you review and click Submit yourself.'
    : 'Complete required fields in the runner. Do not click Submit yourself. It sends automatically when ready. Close the form to cancel before sending.';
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
    const answer = (id: string) => draft.answers.find((a) => a.id === id)?.value.trim() ?? '';
    const request: Selection = {
      id: crypto.randomUUID(),
      draftId: draft.id,
      jobId: job.id,
      url: job.url,
      company: job.company,
      title: job.title,
      file: sendName ?? cv.fileName,
      name: answer('name'),
      email: answer('email'),
      phone: answer('phone')
    };
    busy.current = true;
    try {
      // One click is the approval. It is recorded, not skipped: answers approved, state, evidence and timeline.
      const approvedAt = new Date().toISOString();
      useStore.getState().updateJob(job.id, { timeline: [...job.timeline, timelineEvent(`draft-approved:${request.id}`, 'Application approved by clicking Apply')] });
      useStore.getState().updateApplicationDraft(draft.id, {
        state: 'approved',
        answers: draft.answers.map((a) => ({ ...a, approved: true })),
        evidence: [...draft.evidence, { id: `approval:${request.id}`, kind: 'decision', label: 'Owner approved this application by clicking Apply', source: 'user-entered', confidence: 'high', capturedAt: approvedAt }],
        sendAttempt: {
          id: request.id,
          url: job.url,
          status: 'pending',
          message: applyMessage
        }
      });
      window.jobPilotFile = async (id) => {
        if (id !== request.id) return;
        if (tailored) {
          // Generated here, in the browser, from the CV's own data. Never leaves this machine except into the form.
          const built = buildTailoredCv(job, cv);
          return built.bytes.length <= 10 * 1024 * 1024 ? toBase64(built.bytes) : undefined;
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
        attempt?.status === 'pending' && attempt.url === job.url && !reason && draft.cvAssetId === cv?.id
          ? attempt.id
          : undefined
      }
    >
      <h3 className="card-title">Apply</h3>
      <p className="small mt-8">
        {job.title} · {job.company}
      </p>
      <p className="small mt-8">
        <strong>CV:</strong> {cv?.label ?? cv?.fileName} · {sendName}
      </p>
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
            Apply opens the form in your Edge window, fills it and stops before Submit — you review and click Submit yourself.
          </p>
          {!connected && (
            <p className="small mt-8">
              Not connected. Double-click <code>runner/jobpilot-apply.command</code> (macOS/Linux) or <code>runner/jobpilot-apply.cmd</code> (Windows), then use JobPilot in the Edge window it opens.
            </p>
          )}
          {reason && <p className="hint mt-8">{reason}</p>}
          <button
            type="button"
            className="btn btn-primary mt-16"
            data-jobpilot-send={draft.id}
            disabled={!connected || !!reason}
            onClick={(event) => {
              if (event.isTrusted && window.top === window.self) void send();
            }}
          >
            Apply
          </button>
        </>
      ) : null}
    </section>
  );
}
