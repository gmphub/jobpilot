import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { AppliedTotal } from '../components/Badges';
import { useApplications } from '../hooks/useApplicationInbox';
import { EmptyState } from '../components/JobRow';
import type { JobStatus } from '../types';

const COLUMNS: { key: JobStatus; label: string; hint: string }[] = [
  { key: 'saved', label: 'Saved', hint: 'Worth a closer read' },
  { key: 'tailoring', label: 'Tailoring', hint: 'CV and letter in progress' },
  { key: 'applied', label: 'Applied', hint: 'Waiting to hear' },
  { key: 'interview', label: 'Interview', hint: 'Talking to humans' },
  { key: 'offer', label: 'Offer', hint: 'Negotiate calmly' },
  { key: 'rejected', label: 'Rejected', hint: 'Closed, keep the lesson' }
];

export function Pipeline() {
  const [params, setParams] = useSearchParams();
  const channel = params.get('channel') === 'freelance' ? 'freelance' : 'employment';
  const isFreelance = channel === 'freelance';
  const jobs = useStore((state) => state.jobs);
  const setJobStatus = useStore((state) => state.setJobStatus);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<JobStatus | null>(null);

  const applications = useApplications();
  const channelJobs = isFreelance ? jobs.filter(job => job.opportunityChannel === 'freelance') : applications.pipeline;
  const active = channelJobs.filter((job) => COLUMNS.some((column) => column.key === job.status));
  const columns = COLUMNS.map((column) => isFreelance && column.key === 'applied'
    ? { ...column, label: 'Proposal sent', hint: 'Waiting for the client' }
    : isFreelance && column.key === 'interview'
      ? { ...column, label: 'Client discussion', hint: 'Scope and terms' }
      : isFreelance && column.key === 'offer'
        ? { ...column, label: 'Project won', hint: 'Agree deliverables and terms' }
        : isFreelance && column.key === 'tailoring'
          ? { ...column, label: 'Proposal drafting', hint: 'Scope, estimate and approach' }
          : column);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">04 · Application pipeline</div>
          <h1 className="page-title">
            Application <em>pipeline</em>
          </h1>
          <p className="page-lede">
            Drag a role between stages to update its timeline. Open application history to see past submissions in date order.
          </p>
        </div>
        <div className="head-actions">
          {!isFreelance && <AppliedTotal count={applications.appliedCount} />}
          {!isFreelance && <Link className="btn btn-ghost" to="/applications">Application history</Link>}
          <button className={`btn ${!isFreelance ? '' : 'btn-ghost'}`} onClick={() => setParams({})}>Employment</button>
          <button className={`btn ${isFreelance ? '' : 'btn-ghost'}`} onClick={() => setParams({ channel: 'freelance' })}>Freelance proposals</button>
          <Link className="btn btn-ghost" to={isFreelance ? '/freelance' : '/feed'}>{isFreelance ? 'Find projects' : 'Find roles'}</Link>
        </div>
      </header>

      {active.length ? (
        <div className="kanban">
          {columns.map((column) => {
            const items = channelJobs.filter((job) => job.status === column.key);
            return (
              <div
                key={column.key}
                className={`kanban-col ${over === column.key ? 'drag-over' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(column.key);
                }}
                onDragLeave={() => setOver((current) => (current === column.key ? null : current))}
                onDrop={() => {
                  if (dragging) setJobStatus(dragging, column.key);
                  setDragging(null);
                  setOver(null);
                }}
              >
                <div className="kanban-head">
                  <div>
                    <div className="kanban-title">{column.label}</div>
                    <div className="mono" style={{ textTransform: 'none', letterSpacing: 0 }}>
                      {column.hint}
                    </div>
                  </div>
                  <span className="kanban-count">{items.length}</span>
                </div>
                <div className="kanban-body">
                  {items.map((job) => (
                    <article
                      key={job.id}
                      className="kanban-card"
                      draggable
                      onDragStart={() => setDragging(job.id)}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    >
                      <div className="mono" style={{ marginBottom: 4 }}>
                        {job.company} {isFreelance ? <span className="pill">Freelance project</span> : null}
                      </div>
                      <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="job-title">
                        {job.title}
                      </Link>
                      <div className="kanban-card-meta">
                        {job.score ? `Fit ${job.score.total}` : 'Not scored'}
                        {(() => {
                          const entry = applications.byId.get(job.id);
                          const date = !isFreelance ? entry?.date : job.timeline?.filter(t=>t.id.endsWith('-applied')||/^Application sent/.test(t.label)).map(t=>t.date).sort().at(-1) || (job.status==='applied'?job.applicationUpdatedAt:undefined);
                          return date && Number.isFinite(Date.parse(date)) ? <div>{!isFreelance && entry?.dateKind === 'recorded' ? 'Record updated' : 'Applied'} <time dateTime={date}>{new Date(date).toLocaleString('en-GB')}</time></div> : null;
                        })()}
                        {job.followUpAt ? ` · follow up ${new Date(job.followUpAt).toLocaleDateString('en-GB')}` : ''}
                      </div>
                    </article>
                  ))}
                  {!items.length ? <div className="kanban-empty">Drop a role here</div> : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          mark="03"
          title={isFreelance ? 'No freelance proposals yet' : 'Nothing in the employment pipeline yet'}
          text={isFreelance ? 'Import a genuine freelance project from the Freelance & Contracts feed, then track proposal drafting, sent proposals, client discussions and won projects here.' : 'Save a role from the employment feed and it will appear here. Freelance projects are tracked separately.'}
          action={
            <Link className="btn" to={isFreelance ? '/freelance' : '/feed'}>
              {isFreelance ? 'Open freelance projects' : 'Open the job feed'}
            </Link>
          }
        />
      )}
    </div>
  );
}
