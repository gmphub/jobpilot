import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileCheck2, LockKeyhole, RefreshCw, ShieldAlert } from 'lucide-react';
import { firebaseAuth } from '../lib/firebase';
import { launchBatchRunner, type RunnerHandoff } from '../lib/runnerLaunch';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import { useStore } from '../store/useStore';
import { buildBatchCandidate, buildBatchManifest, authorizeReadyBatchItems } from '../lib/batchBuilder';
import { approveBatch, batchManifestItemSha256, batchManifestSha256, eligibleApprovedItems, storedBatchApprovalMatches, validateBatchManifest, type StoredApplicationBatch } from '../lib/batchApproval';
import { applicationTargetUrl } from '../lib/selectedSubmission';
import type { BatchCandidateInput } from '../lib/batchBuilder';
import { downloadCv } from '../lib/cvStorage';
import { sha256Hex, verifyApprovedTailored } from '../lib/tailoredReview';
import { toBase64 } from '../lib/tailoredCv';
import type { Selection, Receipt } from '../lib/selectedSubmission';

export function BatchReview() {
  const hydration = useWorkspaceHydration(true);
  const jobs = useStore((state) => state.jobs);
  const drafts = useStore((state) => state.applicationDrafts);
  const cvs = useStore((state) => state.cvs);
  const settings = useStore((state) => state.settings);
  const batches = useStore((state) => state.applicationBatches);
  const createBatch = useStore((state) => state.createApplicationBatch);
  const approveStoredBatch = useStore((state) => state.approveApplicationBatch);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [building, setBuilding] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [activeBatchId, setActiveBatchId] = useState('');
  const [searchParams] = useSearchParams();
  const [runnerHandoff, setRunnerHandoff] = useState<RunnerHandoff | undefined>();
  const [runningBatch, setRunningBatch] = useState(false);
  const fileMap = useRef(new Map<string, string>());
  const recordBatchReceipt = useStore((state) => state.recordBatchReceipt);
  const updateBatchState = useStore((state) => state.updateApplicationBatchState);
  const ownerId = firebaseAuth.currentUser?.uid ?? '';

  useEffect(() => {
    const runId = searchParams.get('run');
    if (runId) setActiveBatchId(runId);
  }, [searchParams]);

  const candidates = useMemo(() => jobs.flatMap((job) => {
    if (!['saved', 'tailoring'].includes(job.status) || job.applicationUrl) return [];
    const draft = drafts[job.applicationDraftId ?? `application:${job.id}`];
    const cv = cvs.find((item) => item.id === draft?.cvAssetId);
    return draft && cv && !draft.sendAttempt ? [{ job, draft, cv }] : [];
  }), [jobs, drafts, cvs]);

  useEffect(() => {
    window.jobPilotReadBatch = async (id) => {
      const current = useStore.getState();
      const batch = current.applicationBatches[id];
      const uid = firebaseAuth.currentUser?.uid ?? '';
      if (!batch || !uid || !storedBatchApprovalMatches(batch, uid)) return null;
      return { ownerId: uid, batch };
    };
    window.jobPilotFile = async (id) => fileMap.current.get(id);
    window.jobPilotBuildBatchSelections = async (id) => {
      const current = useStore.getState();
      const batch = current.applicationBatches[id];
      const uid = firebaseAuth.currentUser?.uid ?? '';
      if (!batch || !uid || !storedBatchApprovalMatches(batch, uid)) throw new Error('The stored owner approval is missing or no longer matches this batch.');
      const eligible = await eligibleApprovedItems(batch.manifest, batch.approval!, uid);
      if (!eligible.length) throw new Error('The approved batch contains no eligible applications.');
      const selections: Selection[] = [];
      fileMap.current.clear();
      for (const item of eligible) {
        const job = current.jobs.find((entry) => entry.id === item.jobId);
        const draft = job ? current.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
        const cv = current.cvs.find((entry) => entry.id === item.cvAssetId);
        if (!job || !draft || !cv || !cv.active) throw new Error(`The current job, draft or active CV is missing for ${item.jobId}. Rebuild the batch.`);
        if (job.url !== item.sourceUrl || applicationTargetUrl(job) !== item.employerUrl || job.active !== true) throw new Error(`The posting destination or active status changed for ${item.jobId}. Rebuild the batch.`);
        if ((draft.coverLetter ?? '').trim() !== item.coverLetterText) throw new Error(`The cover letter changed after approval for ${item.jobId}. Rebuild the batch.`);
        const downloaded = await downloadCv(cv);
        if (!downloaded.ok || !downloaded.blob) throw new Error(`The CV bytes are unavailable for ${item.jobId}.`);
        const originalBytes = new Uint8Array(await downloaded.blob.arrayBuffer());
        if (await sha256Hex(originalBytes) !== item.cvSha256) throw new Error(`The original CV changed after approval for ${item.jobId}.`);
        let fileBytes = originalBytes;
        if (item.tailoredCvSha256) {
          const tailored = await verifyApprovedTailored(job, cv, draft.tailoredApproval);
          if (!tailored.ok || tailored.sha256 !== item.tailoredCvSha256) throw new Error(`The approved tailored CV changed for ${item.jobId}: ${tailored.ok ? 'hash mismatch' : tailored.reason}`);
          fileBytes = tailored.bytes;
        }
        const fresh = await buildBatchCandidate({ job, draft, cv, cvs: current.cvs, settings: current.settings });
        if (!fresh.item || !fresh.item.readyForApproval || fresh.item.postingStatus !== item.postingStatus || fresh.item.postingFreshness !== item.postingFreshness || fresh.item.employerUrl !== item.employerUrl || fresh.item.sourceUrl !== item.sourceUrl || fresh.item.cvSha256 !== item.cvSha256 ||
            fresh.item.tailoredCvSha256 !== item.tailoredCvSha256 ||
            fresh.item.coverLetterSha256 !== item.coverLetterSha256 ||
            JSON.stringify(fresh.item.answers) !== JSON.stringify(item.answers) ||
            JSON.stringify(fresh.item.ownerIdentity) !== JSON.stringify(item.ownerIdentity) ||
            JSON.stringify(fresh.item.professionalContext) !== JSON.stringify(item.professionalContext) ||
            JSON.stringify(fresh.item.eligibility.filter((entry) => entry.key !== 'consent')) !==
              JSON.stringify(item.eligibility.filter((entry) => entry.key !== 'consent'))) {
          throw new Error(`The job, answers, profile evidence or eligibility decisions changed after approval for ${item.jobId}. Rebuild and re-approve the batch.`);
        }
        const itemSha256 = await batchManifestItemSha256(item);
        const selectionId = crypto.randomUUID();
        const identity = item.ownerIdentity!;
        const answers = item.answers.map((answer) => ({ question: answer.question, answer: answer.answer, source: answer.source, confidence: answer.confidence }));
        selections.push({
          id: selectionId, jobId: item.jobId, draftId: draft.id, url: item.employerUrl,
          title: item.title, company: item.employer, file: item.cvFileName!, fileSha256: item.tailoredCvSha256 ?? item.cvSha256,
          name: identity.name, email: identity.email, phone: identity.phone ?? '', location: identity.location,
          linkedin: identity.linkedin, portfolio: identity.portfolio,
          formAnswers: answers, answerEvidence: answers, professionalContext: item.professionalContext,
          coverLetter: item.coverLetterText,
          batchAuthorization: { batchId: batch.id, manifestSha256: batch.manifestSha256, itemSha256, ownerId: uid }
        });
        fileMap.current.set(selectionId, toBase64(fileBytes));
      }
      return selections;
    };
    return () => {
      delete window.jobPilotReadBatch;
      delete window.jobPilotBuildBatchSelections;
      delete window.jobPilotFile;
    };
  }, []);

  const activeBatch = activeBatchId ? batches[activeBatchId] : undefined;

  async function buildReview() {
    setError('');
    setExcluded([]);
    if (!ownerId) {
      setError('Sign in to the authorized Firebase workspace before creating an owner-bound batch.');
      return;
    }
    const chosen = candidates.filter((item) => selected.has(item.job.id));
    if (!chosen.length) {
      setError('Select at least one saved application with a prepared draft and active CV.');
      return;
    }
    setBuilding(true);
    try {
      const input: BatchCandidateInput[] = chosen.map(({ job, draft, cv }) => ({ job, draft, cv, cvs, settings }));
      const { manifest, excluded: omitted } = await buildBatchManifest(ownerId, input);
      setExcluded(omitted);
      if (!manifest.items.length) throw new Error('No selected application had verifiable CV bytes and a valid source URL.');
      const digest = await batchManifestSha256(manifest);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const record: StoredApplicationBatch = {
        id, manifest, manifestSha256: digest, itemDigests: {}, state: 'draft', execution: {}, createdAt: now, updatedAt: now
      };
      createBatch(record);
      setActiveBatchId(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The immutable manifest could not be built.');
    } finally {
      setBuilding(false);
    }
  }

  async function runApprovedBatch(batch: StoredApplicationBatch) {
    if (!window.jobPilotSendBatch) {
      setError('The dedicated JobPilot Runner is not connected to this browser. The approved batch is saved; no employer page has been opened.');
      return;
    }
    setError('');
    setRunningBatch(true);
    updateBatchState(batch.id, 'running');
    try {
      const receipts: Receipt[] = await window.jobPilotSendBatch(batch.id);
      for (const receipt of receipts) {
        const accepted = await recordBatchReceipt(receipt);
        if (!accepted) throw new Error(`Runner receipt for ${receipt.jobId} failed the stored batch/item digest check.`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The Runner batch execution stopped.');
    } finally {
      setRunningBatch(false);
    }
  }

  async function approveReviewedBatch() {
    if (!activeBatch || !ownerId) return;
    setError('');
    setApproving(true);
    try {
      // The owner action itself supplies the final consent value; the digest is
      // computed only after that explicit decision and then becomes immutable.
      const manifest = authorizeReadyBatchItems(activeBatch.manifest);
      const errors = validateBatchManifest(manifest);
      if (errors.length) throw new Error(errors.join(' '));
      if (!manifest.items.some((item) => item.eligible)) throw new Error('No application is complete and eligible for approval.');
      const approvedAt = new Date().toISOString();
      const approval = await approveBatch(manifest, ownerId, approvedAt);
      const itemDigests = Object.fromEntries(await Promise.all(manifest.items.map(async (item) => [item.jobId, await batchManifestItemSha256(item)] as const)));
      const updated: StoredApplicationBatch = {
        ...activeBatch,
        manifest,
        manifestSha256: approval.manifestSha256,
        itemDigests,
        state: 'draft',
        approval: undefined,
        execution: Object.fromEntries(manifest.items.map((item) => [item.jobId, {
          jobId: item.jobId,
          status: item.eligible ? 'queued' as const : 'blocked' as const,
          updatedAt: approvedAt,
          ...(item.eligible ? {} : { blocker: item.blockers.join(' ') })
        }])),
        updatedAt: approvedAt
      };
      createBatch(updated);
      if (!approveStoredBatch(activeBatch.id, approval)) throw new Error('The saved batch changed before approval. Rebuild and review it again.');
      const handoff = launchBatchRunner(activeBatch.id, { onUpdate: setRunnerHandoff });
      if (!handoff.ok) setError(handoff.reason ?? 'The batch was approved but the Runner handoff could not start.');
      else if (handoff.handoff) setRunnerHandoff(handoff.handoff.handoff);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Batch approval failed.');
    } finally {
      setApproving(false);
    }
  }

  if (hydration.state !== 'ready') {
    return <div className="page" data-batch-hydration={hydration.state}><section className="card card-pad"><h1 className="page-title">Restoring workspace</h1><p className="hint mt-8">{hydration.detail}</p></section></div>;
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">P0 · Immutable batch authorization</div>
          <h1 className="page-title">Review the batch. <em>Approve once.</em></h1>
          <p className="page-lede">Every selected application is bound to its employer destination, exact CV and cover-letter hashes, answer evidence, eligibility decisions and blockers. Any change requires a new review.</p>
        </div>
        <div className="head-actions"><Link className="btn btn-ghost" to="/pipeline">Back to pipeline</Link></div>
      </header>

      {!ownerId ? <div className="card card-pad" role="alert">The authenticated owner identity is unavailable. Sign in again before creating or approving a batch.</div> : null}
      {error ? <div className="card card-pad mt-16" role="alert" style={{ borderColor: 'var(--red)' }}><strong>Batch action stopped</strong><p className="hint mt-8">{error}</p></div> : null}

      <section className="card card-pad mt-16">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div><h2 className="card-title">Prepared applications</h2><p className="hint mt-8">Choose the applications to include in this review snapshot.</p></div>
          <span className="mono">{candidates.length} available</span>
        </div>
        {candidates.length ? <div className="stack-sm mt-16">{candidates.map(({ job, draft, cv }) => (
          <label key={job.id} className="row card-pad" style={{ gap: 12, border: '1px solid var(--line)', borderRadius: 10, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={selected.has(job.id)} onChange={(event) => setSelected((current) => {
              const next = new Set(current); if (event.target.checked) next.add(job.id); else next.delete(job.id); return next;
            })} />
            <span style={{ flex: 1 }}>
              <strong>{job.title}</strong><span className="hint"> · {job.company}</span>
              <span className="small" style={{ display: 'block', marginTop: 4 }}>CV: {cv.label || cv.fileName} · Draft: {draft.state} · Destination: {applicationTargetUrl(job)}</span>
            </span>
            <Link className="btn btn-ghost btn-sm" to={`/apply/${encodeURIComponent(job.id)}`}>Review draft</Link>
          </label>
        ))}</div> : <p className="hint mt-16">No saved application drafts with an active CV are available. Save a role and prepare its Apply draft first.</p>}
        <button className="btn btn-primary mt-16" type="button" onClick={() => void buildReview()} disabled={building || !selected.size || !ownerId}>
          {building ? <><RefreshCw size={14} className="spin" /> Building verified manifest…</> : <><FileCheck2 size={14} /> Build immutable review manifest</>}
        </button>
      </section>

      {excluded.length ? <section className="card card-pad mt-16" role="status"><strong>Not included — evidence could not be verified</strong><ul className="stack-sm mt-8">{excluded.map((item) => <li className="small" key={item}>{item}</li>)}</ul></section> : null}

      {activeBatch ? <section className="card card-pad mt-16" aria-label="Batch manifest" data-batch-id={activeBatch.id} data-batch-state={activeBatch.state}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div><div className="eyebrow">Manifest {activeBatch.id.slice(0, 8)}</div><h2 className="card-title">Immutable review snapshot</h2></div>
          <span className="status-pill">{activeBatch.state}</span>
        </div>
        <p className="small mono mt-8" style={{ overflowWrap: 'anywhere' }}>SHA-256 · {activeBatch.manifestSha256}</p>
        <p className="hint mt-8">{activeBatch.manifest.items.filter((item) => item.readyForApproval || item.eligible).length} ready for owner approval · {activeBatch.manifest.items.filter((item) => !item.readyForApproval && !item.eligible).length} blocked</p>
        <div className="stack-sm mt-16">{activeBatch.manifest.items.map((item) => (
          <article key={item.jobId} className="card card-pad" style={{ borderColor: item.readyForApproval || item.eligible ? 'var(--green)' : 'var(--line)' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{item.title} · {item.employer}</strong>
              {item.eligible ? <CheckCircle2 size={16} aria-label="Eligible" /> : item.readyForApproval ? <LockKeyhole size={16} aria-label="Awaiting owner approval" /> : <ShieldAlert size={16} aria-label="Blocked" />}
            </div>
            <p className="small mt-8">Employer destination: {item.employerUrl}</p>
            <p className="small mono mt-8">CV SHA-256: {item.cvSha256}</p>
            {item.tailoredCvSha256 ? <p className="small mono">Tailored CV SHA-256: {item.tailoredCvSha256}</p> : null}
            <p className="small mono">Cover letter SHA-256: {item.coverLetterSha256}</p>
            <p className="small">{item.answers.length} evidenced answers · {item.answersComplete ? 'complete' : 'incomplete'}</p>
            {item.blockers.length ? <ul className="stack-sm mt-8">{item.blockers.map((blocker) => <li className="small" key={blocker}>{blocker}</li>)}</ul> : null}
            {activeBatch.execution[item.jobId] ? <p className="mono mt-8">Execution: {activeBatch.execution[item.jobId].status} · {activeBatch.execution[item.jobId].receiptMessage ?? activeBatch.execution[item.jobId].blocker ?? ''}</p> : null}
          </article>
        ))}</div>
        {activeBatch.state === 'draft' ? <div className="mt-16">
          <p className="hint">By approving, you authorize JobPilot to submit every eligible application in this exact batch after the dedicated Runner verifies the digest and document bytes. Blocked entries remain excluded. CAPTCHA and anti-bot challenges pause; voice/AI interviews pause and notify you.</p>
          <button className="btn btn-primary mt-16" type="button" onClick={() => void approveReviewedBatch()} disabled={approving || !activeBatch.manifest.items.some((item) => item.readyForApproval)}>
            {approving ? 'Verifying and recording approval…' : 'Approve this exact batch'}
          </button>
        </div> : <div className="card card-pad mt-16" role="status">
          <strong>Owner approval recorded</strong>
          <p className="small mt-8">The approval is bound to the exact manifest and per-item digests. The Runner independently verifies the stored approval and each file before opening employer forms.</p>
          {runnerHandoff ? <p className="small mt-8" role="status">Runner handoff: {runnerHandoff.state} · {runnerHandoff.detail}</p> : null}
          <button className="btn btn-primary mt-16" type="button" data-jobpilot-batch-send data-batch-id={activeBatch.id} onClick={() => void runApprovedBatch(activeBatch)} disabled={runningBatch || activeBatch.state === 'completed' || activeBatch.state === 'blocked'}>
            {runningBatch ? 'Processing approved applications…' : 'Run approved batch'}
          </button>
        </div>}
      </section> : null}

      {Object.values(batches).length ? <section className="card card-pad mt-16"><h2 className="card-title">Saved batches</h2><div className="row mt-16" style={{ flexWrap: 'wrap' }}>{Object.values(batches).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).map((batch) => <button key={batch.id} className={batch.id === activeBatchId ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'} onClick={() => setActiveBatchId(batch.id)}>{batch.state} · {batch.manifest.items.length} jobs · {batch.id.slice(0,8)}</button>)}</div></section> : null}
    </div>
  );
}
