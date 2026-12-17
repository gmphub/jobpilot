import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store/useStore';
import { auditPdfBytes, type AtsAudit } from '../lib/atsAudit';
import { chooseCvCategory } from '../lib/cvChoice';
import { buildTailoredCv, canTailorPdf } from '../lib/tailoredCv';
import type { ImportedCv } from '../lib/cvImport';
import { downloadBlob } from '../lib/export';
import type { CVAsset, Job } from '../types';
import { toast } from './Toast';

const ICON = { pass: '✓', warn: '!', fail: '✕' } as const;
const COLOR = { pass: '#15803d', warn: '#b45309', fail: '#b91c1c' } as const;

/**
 * Shows which CV the posting points to and why, audits the real PDF for what an ATS can read,
 * and offers the tailored one-column PDF where it is safe to generate.
 *
 * A job is optional: with one, the audit also checks the posting's keywords. Without one the
 * mechanical checks still run and the panel says coverage was not checked — it never shows 0%
 * as if a CV had failed.
 */
export function AtsPanel({ job, cv, autoRun = false }: { job?: Job; cv?: CVAsset; autoRun?: boolean }) {
  const cvs = useStore((state) => state.cvs);
  const updateCv = useStore((state) => state.updateCv);
  const [audit, setAudit] = useState<AtsAudit | undefined>();
  const [busy, setBusy] = useState(false);
  const autoRunStarted = useRef(false);
  const [imported, setImported] = useState<ImportedCv | undefined>();
  const choice = job ? chooseCvCategory(job) : undefined;
  const posting = job ? `${job.title}\n${job.description}` : undefined;
  const tailorable = !!cv && canTailorPdf(cv, cvs);

  async function check() {
    if (!cv) return;
    setBusy(true);
    try {
      const { downloadCv } = await import('../lib/cvStorage');
      const { blob, reason } = await downloadCv(cv);
      if (!blob) {
        toast(
          reason === 'folder-unavailable'
            ? 'This CV lives in the CV folder, which is not connected on this device. Reconnect the folder (or grant it read access) to audit it.'
            : reason === 'cloud-unavailable'
              ? 'The cloud copy of this CV could not be downloaded. Sign in and try again.'
              : 'This CV has no stored PDF on this device. Re-upload it and it will sync to every browser.'
        );
        return;
      }
      setAudit(await auditPdfBytes(await blob.arrayBuffer(), posting));
    } catch {
      toast('Could not read this PDF.');
    } finally {
      setBusy(false);
    }
  }

  async function readProfile() {
    if (!cv) return;
    setBusy(true);
    try {
      const { downloadCv } = await import('../lib/cvStorage');
      const { blob } = await downloadCv(cv);
      if (!blob) {
        toast('This CV has no stored PDF on this device. Re-upload it first.');
        return;
      }
      const { importCvFromPdf } = await import('../lib/cvImport');
      setImported(await importCvFromPdf(await blob.arrayBuffer()));
    } catch {
      toast('Could not read this PDF.');
    } finally {
      setBusy(false);
    }
  }

  async function useImported() {
    if (!cv || !imported) return;
    const { mergeImportedIntoProfile } = await import('../lib/cvImport');
    updateCv(cv.id, { profile: mergeImportedIntoProfile(cv.profile, imported), profileConfirmed: true });
    setImported(undefined);
    toast('Profile saved from the PDF. Tailored PDFs for this CV now use its own content.');
  }


  useEffect(() => {
    if (!autoRun || !cv || autoRunStarted.current) return;
    autoRunStarted.current = true;
    void check();
    // Run once when this CV's library audit panel opens. Manual reruns remain available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, cv?.id]);

  function downloadTailored() {
    if (!job || !cv) return;
    const built = buildTailoredCv(job, cv);
    downloadBlob(built.fileName, new Blob([built.bytes as BlobPart], { type: 'application/pdf' }));
    void auditPdfBytes(built.bytes, posting).then(setAudit);
  }

  return (
    <div className="card card-pad mt-16">
      <div className="mono mb-16">ATS check</div>
      {cv ? <p className="hint mb-8">{cv.label}</p> : null}
      {!job && (
        <p className="hint mb-8">
          No posting to compare — keyword coverage is not checked. Open a role to check this CV against its wording.
        </p>
      )}
      {choice && (
        <p className="small">
          <strong>Best CV for this posting:</strong> {choice.reason}
        </p>
      )}
      <div className="row mt-16">
        <button className="btn btn-ghost btn-sm" disabled={!cv || busy} onClick={() => void check()}>
          {busy ? 'Auditing PDF…' : autoRun && audit ? 'Run audit again' : 'Check the PDF an ATS will read'}
        </button>
        {job && tailorable && (
          <button className="btn btn-ghost btn-sm" onClick={downloadTailored}>
            Download tailored ATS PDF
          </button>
        )}
      </div>
      {cv && !tailorable && (
        <div className="mt-16">
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void readProfile()}>
            {busy ? 'Reading…' : 'Read this CV’s profile from its PDF'}
          </button>
          {imported && (
            <div className="small mt-8" role="status">
              <p>
                <strong>Found in the PDF:</strong> {imported.profile.experiences.length} roles, {imported.profile.education.length} education,{' '}
                {imported.profile.skills.length} skills, {imported.profile.tools.length} tools, {imported.profile.languages.length} languages.
              </p>
              <ul style={{ margin: '6px 0 0 18px' }}>
                {imported.profile.experiences.map((role) => (
                  <li key={role.id}>
                    {role.role}
                    {role.organisation ? ` · ${role.organisation}` : ''} · {role.period} ({role.bullets.length} bullets)
                  </li>
                ))}
              </ul>
              {imported.warnings.map((warning) => (
                <p key={warning} className="hint mt-8">{warning}</p>
              ))}
              <div className="row mt-8">
                <button className="btn btn-primary btn-sm" disabled={!imported.profile.experiences.length} onClick={() => void useImported()}>
                  This matches my CV — use it
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setImported(undefined)}>Discard</button>
              </div>
            </div>
          )}
        </div>
      )}
      {cv && !tailorable && (
        <label className="row small mt-16" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={cv.profileConfirmed === true} onChange={(event) => updateCv(cv.id, { profileConfirmed: event.target.checked })} />
          <span>
            This CV&apos;s structured profile matches its PDF. <span className="hint">Until confirmed, applications send its real PDF; a tailored one would reuse your master content.</span>
          </span>
        </label>
      )}
      {audit && (
        <div className="mt-16" role="status">
          <p className="small">
            <strong>{audit.verdict === 'ready' ? 'Ready for ATS parsing' : audit.verdict === 'review' ? 'Review before sending' : 'Likely to be mis-parsed'}</strong> · {audit.score}/100
          </p>
          <ul className="small" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
            {audit.checks.map((check) => (
              <li key={check.key} style={{ marginBottom: 6 }}>
                <span style={{ color: COLOR[check.status], fontWeight: 700, marginRight: 6 }}>{ICON[check.status]}</span>
                <strong>{check.label}.</strong> {check.detail}
              </li>
            ))}
          </ul>
          {audit.coverage ? (
            <p className="small mt-8">
              <strong>Posting keywords found in this CV:</strong> {audit.coverage.matched.length} of {audit.coverage.matched.length + audit.coverage.missing.length}
              {audit.coverage.missing.length ? `. Missing: ${audit.coverage.missing.join(', ')}. Add one only where it is true.` : '.'}
            </p>
          ) : (
            <p className="small mt-8 hint">
              <strong>Posting keywords:</strong> not checked — no posting is open to compare against. The checks above
              still ran on the real PDF.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
