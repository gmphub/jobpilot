import type { AtsAudit } from '../lib/atsAudit';
import type { TailoredReview } from '../lib/tailoredReview';
import type { TailoredCvApproval } from '../types';

const ICON = { pass: '✓', warn: '!', fail: '✕' } as const;
const COLOR = { pass: 'var(--sage)', warn: 'var(--amber)', fail: 'var(--danger)' } as const;

const verdictLabel = (verdict: AtsAudit['verdict']) =>
  verdict === 'ready' ? 'Ready for ATS parsing' : verdict === 'review' ? 'Review before sending' : 'Likely to be mis-parsed';

export interface TailoredReviewPanelProps {
  review: TailoredReview | null;
  busy: boolean;
  error: string;
  previewUrl: string;
  approval: TailoredCvApproval | undefined;
  approvalError: string;
  onApprove: () => void;
}

/**
 * Pre-Apply review of the exact tailored PDF. The owner sees the document, the ATS audit of its
 * real bytes, matched evidence vs genuine gaps, the SHA-256 hash and what changed, then explicitly
 * approves that file. Apply stays disabled until the approval matches this exact review.
 */
export function TailoredReviewPanel({ review, busy, error, previewUrl, approval, approvalError, onApprove }: TailoredReviewPanelProps) {
  const approved = !!review && !busy && !error && !approvalError && !!approval && approval.sha256 === review.sha256;
  return (
    <div className="mt-16" aria-label="Tailored CV review" data-tailored-review>
      <hr className="hairline" />
      <h4 className="card-title mt-16" style={{ fontSize: 17 }}>Tailored CV review — before Apply</h4>
      <p className="hint mt-8">
        Generated now, before Apply, as a separate ATS-safe PDF. Apply will send these exact bytes only; this review never edits
        your stored CV and adds no skills, tools, employers or metrics.
      </p>

      {busy && (
        <p className="small mt-8" role="status" data-tailored-busy>
          Generating the tailored PDF and auditing its real text layer…
        </p>
      )}
      {error && (
        <p className="small mt-8" role="alert" data-tailored-error style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}

      {review && (
        <>
          <p className="small mt-8">
            <strong>Tailored PDF:</strong> <span className="mono" data-tailored-filename>{review.fileName}</span> ·{' '}
            {review.sizeBytes.toLocaleString()} bytes
          </p>
          <p className="small mt-8" style={{ overflowWrap: 'anywhere' }}>
            <strong>SHA-256 of the exact file:</strong>{' '}
            <code className="mono" data-tailored-sha256>{review.sha256}</code>
          </p>
          <div className="row wrap mt-8">
            {previewUrl && (
              <a className="btn btn-ghost btn-sm" href={previewUrl} target="_blank" rel="noreferrer" data-tailored-open>
                Open tailored PDF
              </a>
            )}
            <span className="hint">The preview below is the same document whose hash is shown above.</span>
          </div>
          {previewUrl && (
            <iframe
              title="Tailored CV PDF preview"
              src={previewUrl}
              data-tailored-preview
              style={{
                width: '100%',
                height: 520,
                marginTop: 12,
                border: '1px solid var(--line)',
                borderRadius: 'var(--radius)',
                background: '#fff'
              }}
            />
          )}

          <div className="mt-16" data-tailored-audit>
            <p className="small">
              <strong>ATS audit of this exact PDF:</strong> {verdictLabel(review.audit.verdict)} · {review.audit.score}/100
            </p>
            <ul className="small" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
              {review.audit.checks.map((check) => (
                <li key={check.key} style={{ marginBottom: 6 }}>
                  <span aria-hidden="true" style={{ color: COLOR[check.status], fontWeight: 700, marginRight: 6 }}>{ICON[check.status]}</span>
                  <strong>{check.label}.</strong> {check.detail}
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-16" data-tailored-evidence>
            <p className="small">
              <strong>Matched evidence in your confirmed CV profile:</strong>{' '}
              {review.evidence.matched.length ? review.evidence.matched.join(', ') : 'No tracked posting competencies were found in this CV profile.'}
            </p>
            <p className="small mt-8">
              <strong>Found in the generated PDF text:</strong>{' '}
              {review.evidence.pdfCoverageChecked
                ? review.evidence.pdfMatched.length
                  ? review.evidence.pdfMatched.join(', ')
                  : 'None of the tracked posting competencies appear in this PDF text.'
                : 'Not checked — this posting has no comparable headers or description.'}
            </p>
            <p className="small mt-8">
              <strong>Genuine gaps — not in your CV and not added:</strong>{' '}
              {review.evidence.missing.length ? review.evidence.missing.join(', ') : 'No tracked competency gaps in this posting.'}
            </p>
            {review.evidence.gapAdvice.length > 0 && (
              <ul className="small mt-8" data-tailored-gaps>
                {review.evidence.gapAdvice.map((advice) => (
                  <li key={advice}>{advice}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-16" data-tailored-changes>
            <p className="small"><strong>What changed in this tailored PDF:</strong></p>
            <ul className="small mt-8" style={{ paddingLeft: 18 }}>
              <li>
                <strong>Summary:</strong>{' '}
                {review.changes.summaryEditedByOwner
                  ? 'your saved job-specific summary is used verbatim.'
                  : 'rewritten from facts in your CV profile (shown below).'}
              </li>
              <li>
                <strong>Experience bullets:</strong> {review.changes.selectedBulletCount} selected or reordered from{' '}
                {review.changes.originalBulletCount} in your profile;{' '}
                {review.changes.bulletsEditedByOwner ? 'your saved job-specific edits are used verbatim.' : 'wording unchanged.'}
              </li>
              <li>
                <strong>Skills order for this posting:</strong>{' '}
                {review.changes.skillsOrdered.length ? review.changes.skillsOrdered.join(', ') : 'none'}
                {review.changes.skillsReordered ? ' (reordered only; nothing added or removed).' : ' (unchanged order).'}
              </li>
              <li>
                <strong>Tools order for this posting:</strong>{' '}
                {review.changes.toolsOrdered.length ? review.changes.toolsOrdered.join(', ') : 'none'}
                {review.changes.toolsReordered ? ' (reordered only; nothing added or removed).' : ' (unchanged order).'}
              </li>
            </ul>
            <blockquote
              className="small mt-8"
              data-tailored-summary
              style={{ margin: '8px 0 0', padding: '8px 12px', borderLeft: '2px solid var(--accent)', background: 'var(--paper-deep)' }}
            >
              {review.changes.tailoredSummary}
            </blockquote>
          </div>

          <div className="mt-16" data-tailored-approval>
            {approved ? (
              <p className="small" role="status" data-tailored-approved="true" style={{ color: 'var(--sage)' }}>
                <strong>✓ Approved for this application</strong> at {new Date(approval!.approvedAt).toLocaleString()}. Apply may now arm the runner; it will
                request only the bytes with SHA-256 <span className="mono">{review.sha256.slice(0, 16)}…</span> and the runner re-checks that hash before upload.
              </p>
            ) : (
              <>
                <p className="small">
                  <strong>Approval required.</strong> {approvalError || 'Review the document and audit, then approve this exact PDF.'}
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm mt-8"
                  data-tailored-approve={review.sha256}
                  disabled={busy || !!error}
                  onClick={onApprove}
                >
                  Approve this exact tailored PDF
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
