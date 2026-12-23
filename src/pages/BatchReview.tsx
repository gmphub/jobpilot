import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, FileCheck2, LockKeyhole, RefreshCw, ShieldAlert } from 'lucide-react';
import { firebaseAuth } from '../lib/firebase';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import { useStore } from '../store/useStore';
import { buildBatchManifest, authorizeReadyBatchItems } from '../lib/batchBuilder';
import { approveBatch, batchManifestSha256, validateBatchManifest, type StoredApplicationBatch } from '../lib/batchApproval';
import { applicationTargetUrl } from '../lib/selectedSubmission';
import type { BatchCandidateInput } from '../lib/batchBuilder';

export function BatchReview() {
  const hydration = useWorkspaceHydration(true);
  const jobs = useStore((state) => state.jobs);
  const drafts = useStore((state) => state.applicationDrafts);
  const cvs = useStore((state) => state.cvs);
  const settings = useStore((state) => state.settings);
  const batches = useStore((state) => state.applicationBatches);
  const createBatch = useStore((state) => state.createApplicationBatch);
  const approveStoredBatch = useStore((state) => state.approveApplicationBatch);
  const resolveBatchItem = useStore((state) => state.resolveApplicationBatchItem);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [building, setBuilding] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [activeBatchId, setActiveBatchId] = useState('');
  const ownerId = firebaseAuth.currentUser?.uid ?? '';

  const candidates = useMemo(() => jobs.flatMap((job) => {
    if (!['saved', 'tailoring'].includes(job.status) || job.applicationUrl) return [];
    const draft = drafts[job.applicationDraftId ?? `application:${job.id}`];
    const cv = cvs.find((item) => item.id === draft?.cvAssetId);
    return draft && cv && !draft.sendAttempt ? [{ job, draft, cv }] : [];
  }), [jobs, drafts, cvs]);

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
        id, manifest, manifestSha256: digest, state: 'draft', execution: {}, createdAt: now, updatedAt: now
      };
      createBatch(record);
      setActiveBatchId(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The immutable manifest could not be built.');
    } finally {
      setBuilding(false);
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
      const updated: StoredApplicationBatch = {
        ...activeBatch,
        manifest,
        manifestSha256: approval.manifestSha256,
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
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Batch approval failed.');
    } finally {
      setApproving(false);
    }
  }

  function retryBlockedItems() {
    if (!activeBatch || !ownerId) return;
    const store = useStore.getState();
    const current = store.applicationBatches[activeBatch.id];
    if (!current?.approval || current.approval.ownerId !== ownerId || current.approval.manifestSha256 !== current.manifestSha256) {
      setError('The saved batch approval is no longer valid. Rebuild and review the batch again.');
      return;
    }
    const eligibleIds = new Set(current.manifest.items.filter(item => item.eligible).map(item => item.jobId));
    const blocked = Object.values(current.execution).filter(item => item.status === 'blocked' && eligibleIds.has(item.jobId));
    if (!blocked.length) return;
    const at = new Date().toISOString();
    for (const item of blocked) {
      store.updateApplicationBatchItem(current.id, {
        jobId: item.jobId, status: 'queued', updatedAt: at,
        receiptMessage: 'Owner explicitly resumed this previously blocked item after reviewing its blocker.'
      });
    }
    store.updateApplicationBatchState(current.id, 'approved');
    setError('');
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

      {activeBatch ? <section className="card card-pad mt-16" aria-label="Batch manifest" data-batch-id={activeBatch.id}>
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
            <p className="small mono mt-8">Posting snapshot SHA-256: {item.jobSnapshotSha256}</p>
            <p className="small mono">CV SHA-256: {item.cvSha256}</p>
            {item.tailoredCvSha256 ? <p className="small mono">Tailored CV SHA-256: {item.tailoredCvSha256}</p> : null}
            <p className="small mono">Cover letter SHA-256: {item.coverLetterSha256}</p>
            <p className="small">{item.answers.length} evidenced answers · {item.answersComplete ? "complete" : "incomplete"}</p>
            <details className="mt-8">
              <summary className="small">Review answer values and provenance</summary>
              <div className="stack-sm mt-8">{item.answers.map((answer, index) => (
                <div key={index} className="small">
                  <strong>{answer.question}</strong>
                  <p>{answer.answer}</p>
                  <span className="hint">Source: {answer.source} · Confidence: {answer.confidence}</span>
                </div>
              ))}</div>
            </details>
            <details className="mt-8">
              <summary className="small">Review eligibility and consent decisions</summary>
              <div className="stack-sm mt-8">{item.eligibility.map(decision => (
                <div key={decision.key} className="small">
                  <strong>{decision.key}</strong>
                  <p>{decision.value || "Not confirmed"}</p>
                  <span className="hint">{decision.source} · {decision.confirmed ? "Confirmed" : "Unconfirmed"}</span>
                </div>
              ))}</div>
            </details>
            {item.blockers.length ? <ul className="stack-sm mt-8">{item.blockers.map((blocker) => <li className="small" key={blocker}>{blocker}</li>)}</ul> : null}
            {activeBatch.execution[item.jobId] ? <p className="mono mt-8">Execution: {activeBatch.execution[item.jobId].status} · {activeBatch.execution[item.jobId].receiptMessage ?? activeBatch.execution[item.jobId].blocker ?? ''}</p> : null}
            {activeBatch.execution[item.jobId]?.status === 'uncertain' ? (
              <div className="card card-pad mt-12" role="alert">
                <strong>Submission outcome requires manual verification</strong>
                <p className="small mt-8">Open the employer destination and check the application record before choosing either action. JobPilot will not retry an uncertain submission automatically.</p>
                <div className="row mt-12" style={{ flexWrap: 'wrap' }}>
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => {
                    if (!resolveBatchItem(activeBatch.id, item.jobId, ownerId, 'confirmed')) setError('Could not record the owner-verified confirmation. Check the batch and sign-in state.');
                  }}>I verified: submitted</button>
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => {
                    if (!resolveBatchItem(activeBatch.id, item.jobId, ownerId, 'not-submitted')) setError('Could not record the owner-verified non-submission. Check the batch and sign-in state.');
                  }}>I verified: not submitted — retry</button>
                </div>
              </div>
            ) : null}
          </article>
        ))}</div>
        {activeBatch.state === 'draft' ? <div className="mt-16">
          <p className="hint">By approving, you authorize JobPilot to submit every eligible application in this exact batch after the dedicated Runner verifies the digest and document bytes. Blocked entries remain excluded. CAPTCHA and anti-bot challenges pause; voice/AI interviews pause and notify you.</p>
          <button className="btn btn-primary mt-16" type="button" onClick={() => void approveReviewedBatch()} disabled={approving || !activeBatch.manifest.items.some((item) => item.readyForApproval)}>
            {approving ? 'Verifying and recording approval…' : 'Approve this exact batch'}
          </button>
        </div> : <div className="card card-pad mt-16" role="status">
          <strong>Owner approval recorded</strong>
          <p className="small mt-8">The approval is bound to the exact manifest SHA-256 and owner identity. The dedicated Runner retrieves and re-verifies this batch before each employer interaction. Confirmed, blocked and uncertain outcomes are reconciled independently.</p>
          {activeBatch.manifest.items.some(item => item.eligible && activeBatch.execution[item.jobId]?.status === 'blocked') ? (
            <button className="btn btn-ghost mt-16" type="button" onClick={retryBlockedItems}>Retry eligible blocked applications</button>
          ) : null}
        </div>}
      </section> : null}

      {Object.values(batches).length ? <section className="card card-pad mt-16"><h2 className="card-title">Saved batches</h2><div className="row mt-16" style={{ flexWrap: 'wrap' }}>{Object.values(batches).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).map((batch) => <button key={batch.id} className={batch.id === activeBatchId ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'} onClick={() => setActiveBatchId(batch.id)}>{batch.state} · {batch.manifest.items.length} jobs · {batch.id.slice(0,8)}</button>)}</div></section> : null}
    </div>
  );
}
