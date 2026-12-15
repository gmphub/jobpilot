import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { selectionBlock, type Selection } from '../lib/selectedSubmission';
import { posting } from '../lib/posting';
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
      useStore.getState().updateApplicationDraft(draft.id, {
        sendAttempt: {
          id: request.id,
          url: job.url,
          status: 'pending',
          message: supervised
            ? 'Opening the form in Edge. JobPilot fills it and stops before the final button; you review and click Submit. Close the form to cancel.'
            : 'Complete required fields in the runner. Do not click Submit yourself. It sends automatically when ready. Close the form to cancel before sending.'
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
      <h3 className="card-title">{supervised ? 'Apply' : 'Submit this application'}</h3>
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
            {supervised
              ? 'JobPilot opens the form in Edge, fills it and stops before the final button. You review it and click Submit yourself; JobPilot then records it as Applied.'
              : 'Selecting this job authorizes one automatic submission as soon as the form is ready. Keep this page open. There is no second approval. Only a confirmed submission moves to Applied.'}
          </p>
          {!connected && (
            <p className="small mt-8">
              Not connected. Start the runner (<code>runner/start-runner.cmd</code>, or <code>pnpm run selected</code>) and open JobPilot in the window it opens.
            </p>
          )}
          {reason && <p className="hint mt-8">{reason}</p>}
          <button
            type="button"
            className="btn mt-16"
            data-jobpilot-send={draft.id}
            disabled={!connected || !!reason}
            onClick={(event) => {
              if (event.isTrusted && window.top === window.self) void send();
            }}
          >
            {supervised ? 'Prepare in Edge' : 'Select \u0026 submit'}
          </button>
        </>
      ) : null}
    </section>
  );
}
