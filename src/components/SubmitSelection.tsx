import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { selectionBlock, type Selection } from '../lib/selectedSubmission';
import type { ApplicationDraft, CVAsset, Job } from '../types';
import { toast } from './Toast';

export function SubmitSelection({ job, draft, cv }: { job: Job; draft: ApplicationDraft; cv?: CVAsset }) {
  const jobs = useStore((s) => s.jobs);
  const busy = useRef(false);
  const attempt = draft.sendAttempt;
  const connected = !!window.jobPilotSend;
  const reason = selectionBlock(job, draft, cv, jobs);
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
      file: cv.fileName,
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
          message:
            'Check your email and attach the matching CV if missing. Complete required fields in the runner. Do not click Submit yourself. It sends automatically when ready. Close the form to cancel before sending.'
        }
      });
      window.jobPilotFile = async (id) => {
        if (id !== request.id) return;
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
      <h3 className="card-title">Submit this application</h3>
      <p className="small mt-8">
        {job.title} · {job.company}
      </p>
      <p className="hint mt-8">
        {cv?.fileName} · {draft.answers.find((a) => a.id === 'email')?.value}
      </p>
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
            Selecting this job authorizes one automatic submission as soon as the form is ready. Keep this page
            open. There is no second approval. Only a confirmed submission moves to Applied.
          </p>
          {!connected && (
            <p className="small mt-8">
              Open JobPilot in the desktop runner to submit. Run <code>pnpm run selected</code> from the project
              folder.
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
            Select &amp; submit
          </button>
        </>
      ) : null}
    </section>
  );
}
