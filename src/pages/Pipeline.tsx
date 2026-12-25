import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/useStore';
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
  const jobs = useStore((state) => state.jobs);
  const setJobStatus = useStore((state) => state.setJobStatus);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<JobStatus | null>(null);

  const active = jobs.filter((job) => COLUMNS.some((column) => column.key === job.status));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">03 · Application pipeline</div>
          <h1 className="page-title">
            Move the card, <em>not the goalposts.</em>
          </h1>
          <p className="page-lede">
            A paper-like board for a deliberate search. Drag a role between stages; every move is written to its
            timeline. The aim is depth, not volume: ten tailored applications beat two hundred sprayed ones.
          </p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-ghost" to="/feed">
            Find roles
          </Link>
        </div>
      </header>

      {active.length ? (
        <div className="kanban">
          {COLUMNS.map((column) => {
            const items = jobs.filter((job) => job.status === column.key);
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
                        {job.company} {job.opportunityChannel === 'freelance' ? <span className="pill">Freelance</span> : null}
                      </div>
                      <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="job-title">
                        {job.title}
                      </Link>
                      <div className="kanban-card-meta">
                        {job.score ? `Fit ${job.score.total}` : 'Not scored'}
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
          title="Nothing in the pipeline yet"
          text="Save a role from the feed and it will appear here. From there, tailoring, applying and interviewing each become a deliberate move rather than a tab you forgot to close."
          action={
            <Link className="btn" to="/feed">
              Open the job feed
            </Link>
          }
        />
      )}
    </div>
  );
}
