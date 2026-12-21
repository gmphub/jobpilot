import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Job, NotRelevantReason } from '../types';
import { daysAgo, truncate } from '../lib/text';
import { ScoreRing } from './ScoreRing';
import { ScopeTag, StatusPill } from './Badges';
import { NotRelevantMenu } from './NotRelevantMenu';
import { safeExternalPostingUrl } from '../lib/posting';

export function competencyLevel(title: string): string {
  const value = title.toLowerCase();
  if (/freelance|freelancer|contractor/.test(value)) return 'Freelancer';
  if (/chief|head|director|principal|lead/.test(value)) return 'Lead / principal';
  if (/senior|sr\.?\b/.test(value)) return 'Senior';
  if (/junior|jr\.?\b|entry[- ]level|graduate/.test(value)) return 'Junior';
  if (/associate|mid[- ]level|intermediate/.test(value)) return 'Mid-level';
  return 'Professional';
}

export type SeniorityCategory = 'entry' | 'associate' | 'mid-senior' | 'director' | 'executive' | 'freelancer';

export function seniorityCategory(title: string): SeniorityCategory {
  const value = title.toLowerCase();
  if (/freelance|freelancer|contractor|independent/.test(value)) return 'freelancer';
  if (/chief|c-suite|ceo|cto|cmo|vice president|\bvp\b|executive/.test(value)) return 'executive';
  if (/director|head of|\bhead\b/.test(value)) return 'director';
  if (/senior|sr\.?\b|lead|principal|manager|architect/.test(value)) return 'mid-senior';
  if (/junior|jr\.?\b|entry[- ]level|graduate|intern(ship)?/.test(value)) return 'entry';
  return 'associate';
}

interface Props {
  job: Job;
  active?: boolean;
  compact?: boolean;
  position?: number;
  onNotRelevant?: (id: string, reason: NotRelevantReason) => void;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}

export function JobRow({ job, active, compact, position, onNotRelevant, selectable, selected, onToggleSelect }: Props) {
  const navigate = useNavigate();
  const age = daysAgo(job.postedAt);
  const externalPostingUrl = safeExternalPostingUrl(job.url);
  return (
    <article className={`job-row ${active ? 'is-active' : ''}`}>
      <div className="job-score">
        {selectable ? (
          <input
            type="checkbox"
            checked={Boolean(selected)}
            onChange={() => onToggleSelect?.()}
            onClick={(event) => event.stopPropagation()}
            aria-label={`Select ${job.title}`}
            style={{ marginBottom: 8 }}
          />
        ) : null}
        {job.score ? <ScoreRing score={job.score.total} size={compact ? 'sm' : 'md'} /> : null}
      </div>
      <div className="job-main">
        <h3 className="job-title">
          <Link to={`/jobs/${encodeURIComponent(job.id)}`} onClick={(e) => e.stopPropagation()}>
            {position ? <span className="mono" style={{ marginRight: 8 }}>{String(position).padStart(2, '0')}.</span> : null}
            {job.title}
          </Link>
        </h3>
        <div className="job-meta">
          <span className="company">{job.company}</span>
          <span>{job.location}</span>
          <span>{job.source}</span>
          {age !== undefined ? <span>Posted {job.postedAt ? new Date(job.postedAt).toLocaleDateString('en-GB') : age === 0 ? 'today' : `${age}d ago`}</span> : null}
        </div>
        {!compact ? <p className="job-snippet">{truncate(job.description, 220)}</p> : null}
        <div className="row wrap mt-8">
          <ScopeTag scope={job.remoteScope} />
          <StatusPill status={job.status} />
          <span className="mono">{job.active === false ? 'Inactive' : 'Active'}</span>
          <span className="mono">Level: {competencyLevel(job.title)}</span>
          {job.score ? <span className="mono">{job.score.verdict}</span> : null}
        </div>
      </div>
      <div className="job-side">
        <span className="job-salary">{job.salary || 'Salary not stated'}</span>
        {externalPostingUrl ? (
          <a
            className="btn btn-ghost btn-sm"
            href={externalPostingUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`View original posting for ${job.title}`}
            onClick={(event) => event.stopPropagation()}
          >
            <ExternalLink size={13} /> View posting
          </a>
        ) : null}
        {job.url ? (
          <button className="btn btn-sm" onClick={(event) => { event.stopPropagation(); navigate(`/apply/${encodeURIComponent(job.id)}`); }}>
            Prepare application
          </button>
        ) : null}
        <Link className="btn btn-ghost btn-sm" to={`/jobs/${encodeURIComponent(job.id)}`}>
          Open
        </Link>
        <span onClick={(event) => event.stopPropagation()}>
          <NotRelevantMenu
            onSelect={(reason) => {
              if (onNotRelevant) onNotRelevant(job.id, reason);
              else window.dispatchEvent(new CustomEvent('mark-not-relevant', { detail: { id: job.id, reason } }));
            }}
          />
        </span>
      </div>
    </article>
  );
}

export function EmptyState({
  mark = '∅',
  title,
  text,
  action
}: {
  mark?: string;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-mark">{mark}</div>
      <h3 className="empty-title">{title}</h3>
      <p className="empty-text">{text}</p>
      {action}
    </div>
  );
}
