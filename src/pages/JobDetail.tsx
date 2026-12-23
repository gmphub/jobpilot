import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, FileText, MessagesSquare, PenLine, Trash2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import { ScoreRing } from '../components/ScoreRing';
import { ScopeTag, StatusPill } from '../components/Badges';
import { toast } from '../components/Toast';
import { tailorCV } from '../lib/tailoring';
import { NotRelevantMenu } from '../components/NotRelevantMenu';
import { reasonLabel } from '../lib/notRelevant';
import { eligibilityExplanation, italyRemoteEligibility } from '../lib/scoring';
import type { JobStatus, NotRelevantReason } from '../types';
import { daysAgo, stripHtml } from '../lib/text';
import { competencyLevel } from '../components/JobRow';
import { safeExternalPostingUrl } from '../lib/posting';

const STAGES: { value: JobStatus; label: string }[] = [
  { value: 'saved', label: 'Saved' },
  { value: 'tailoring', label: 'Tailoring' },
  { value: 'applied', label: 'Applied' },
  { value: 'interview', label: 'Interview' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' }
];

export function JobDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [id]);
  const job = useStore((state) => state.jobs.find((item) => item.id === id));
  const profile = useStore((state) => state.profile);
  const updateJob = useStore((state) => state.updateJob);
  const setJobStatus = useStore((state) => state.setJobStatus);
  const markJobNotRelevant = useStore((state) => state.markJobNotRelevant);
  const saveTailored = useStore((state) => state.saveTailored);
  const removeJob = useStore((state) => state.removeJob);

  const [contact, setContact] = useState({ name: '', role: '', email: '' });

  const scopeNote = useMemo(() => {
    if (!job) return '';
    if (job.remoteScope === 'worldwide') return 'Open worldwide — eligible from Italy.';
    if (job.remoteScope === 'region') return 'Region-limited — confirm Italy is inside the eligible region.';
    if (job.remoteScope === 'country') return 'Country-locked — likely closed to Italy-based candidates.';
    if (job.remoteScope === 'onsite') return 'On-site or hybrid — incompatible with a fully remote search.';
    return 'Remote status unclear — verify with the employer before investing time.';
  }, [job]);

  const eligibility = useMemo(() => (job ? italyRemoteEligibility(job) : null), [job]);

  if (!job) {
    return (
      <div className="page">
        <p className="hint">This job is no longer in your workspace.</p>
        <Link className="btn btn-ghost mt-16" to="/feed">
          <ArrowLeft size={14} /> Back to the feed
        </Link>
      </div>
    );
  }

  const age = daysAgo(job.postedAt);
  const externalPostingUrl = safeExternalPostingUrl(job.url);

  function tailor() {
    if (!job) return;
    const result = tailorCV(job, profile);
    saveTailored(job.id, result.summary, result.bullets);
    toast('CV tailored — review it in the studio');
    navigate(`/cv?job=${encodeURIComponent(job.id)}`);
  }

  function addContact() {
    if (!job || !contact.name.trim()) return;
    updateJob(job.id, {
      contacts: [...job.contacts, { id: `${Date.now()}`, ...contact }],
      timeline: [...job.timeline, { id: `${Date.now()}-c`, date: new Date().toISOString(), label: `Contact added: ${contact.name}` }]
    });
    setContact({ name: '', role: '', email: '' });
  }

  return (
    <div className="page">
      <Link to="/feed" className="mono row" style={{ gap: 6, marginBottom: 20 }}>
        <ArrowLeft size={12} /> Back to feed
      </Link>

      <div className="card card-pad mb-16">
        <div className="mono mb-16">Application stage</div>
        <select className="select" value={job.status} onChange={(event) => setJobStatus(job.id, event.target.value as JobStatus)}>
          <option value="new">New</option>
          {STAGES.map((stage) => <option key={stage.value} value={stage.value}>{stage.label}</option>)}
          <option value="dismissed">Dismissed</option>
        </select>
      </div>

      <div className="detail-grid">
        <div>
          <header className="detail-head">
            <div className="row wrap mb-16">
              <ScopeTag scope={job.remoteScope} />
              <StatusPill status={job.status} />
              <span className="mono">{job.active === false ? 'Inactive' : 'Active'}</span>
              <span className="mono">{job.source}</span>
              {job.postedAt ? <span className="mono">Posted {new Date(job.postedAt).toLocaleDateString('en-GB')}</span> : age !== undefined ? <span className="mono">Posted {age === 0 ? 'today' : `${age}d ago`}</span> : null}
            </div>
            <h1 className="detail-title">{job.title}</h1>
            <div className="detail-company">
              {job.company} · {job.location}
            </div>
            <div className="row wrap mt-16">
              {job.url ? <button className="btn" onClick={() => navigate(`/apply/${encodeURIComponent(job.id)}`)}>Apply</button> : null}
              <NotRelevantMenu
                label="Not relevant"
                onSelect={(reason: NotRelevantReason) => {
                  markJobNotRelevant(job.id, reason);
                  toast(`Marked not relevant: ${reasonLabel(reason)} — similar roles will be filtered`);
                  navigate('/feed');
                }}
              />
              <button className="btn btn-ghost" onClick={tailor}>
                <PenLine size={14} /> Tailor CV
              </button>
              <Link className="btn btn-ghost" to={`/cover-letter?job=${encodeURIComponent(job.id)}`}>
                <FileText size={14} /> Cover letter
              </Link>
              <Link className="btn btn-ghost" to={`/interview?job=${encodeURIComponent(job.id)}`}>
                <MessagesSquare size={14} /> Interview prep
              </Link>
              {externalPostingUrl ? (
                <a className="btn btn-ghost" href={externalPostingUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} /> View original posting
                </a>
              ) : null}
            </div>
          </header>

          <section className="section">
            <div className="section-head">
              <span className="section-num">01</span>
              <h2 className="section-title">The posting</h2>
              <span className="section-rule" />
            </div>
            <div className="detail-body">{job.description}</div>
          </section>

          <div className="split-even">
            <section className="section">
              <div className="section-head">
                <span className="section-num">02</span>
                <h2 className="section-title">Your notes</h2>
                <span className="section-rule" />
              </div>
              <textarea
                className="textarea"
                rows={7}
                value={job.notes}
                onChange={(event) => updateJob(job.id, { notes: event.target.value })}
                placeholder="Why this role, who to talk to, what to send, what to avoid…"
              />
            </section>
            <section className="section">
              <div className="section-head">
                <span className="section-num">03</span>
                <h2 className="section-title">Company research</h2>
                <span className="section-rule" />
              </div>
              <textarea
                className="textarea"
                rows={7}
                value={job.research}
                onChange={(event) => updateJob(job.id, { research: event.target.value })}
                placeholder="Product, learners, recent launches, tone of voice, people you know there…"
              />
            </section>
          </div>

          <section className="section">
            <div className="section-head">
              <span className="section-num">04</span>
              <h2 className="section-title">Contacts</h2>
              <span className="section-rule" />
            </div>
            {job.contacts.length ? (
              <table className="table mb-16">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Email</th>
                  </tr>
                </thead>
                <tbody>
                  {job.contacts.map((person) => (
                    <tr key={person.id}>
                      <td>{person.name}</td>
                      <td>{person.role}</td>
                      <td>{person.email}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="hint mb-16">No contacts yet. A named human in the letter beats a generic application.</p>
            )}
            <div className="row wrap">
              <input className="input" placeholder="Name" value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} />
              <input className="input" placeholder="Role" value={contact.role} onChange={(event) => setContact({ ...contact, role: event.target.value })} />
              <input className="input" placeholder="Email" value={contact.email} onChange={(event) => setContact({ ...contact, email: event.target.value })} />
              <button className="btn btn-ghost btn-sm" onClick={addContact}>
                Add contact
              </button>
            </div>
          </section>

          <section className="section">
            <div className="section-head">
              <span className="section-num">05</span>
              <h2 className="section-title">Timeline</h2>
              <span className="section-rule" />
            </div>
            {job.timeline.length ? (
              <div className="stack-sm">
                {[...job.timeline].reverse().map((event) => (
                  <div key={event.id} className="row" style={{ gap: 14, alignItems: 'baseline' }}>
                    <span className="mono" style={{ minWidth: 92 }}>
                      {new Date(event.date).toLocaleDateString('en-GB')}
                    </span>
                    <span className="small">{event.label}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="hint">Nothing logged yet.</p>
            )}
          </section>
        </div>

        <aside className="detail-aside">
          <div className="card card-pad">
            <div className="mono mb-16">Details</div>
            <dl className="meta-table">
              <div>
                <dt>Posted</dt>
                <dd>{job.postedAt ? new Date(job.postedAt).toLocaleDateString('en-GB') : 'Unknown'}</dd>
              </div>
              <div>
                <dt>Type</dt>
                <dd>{job.employmentType ?? '—'}</dd>
              </div>
              <div>
                <dt>Salary</dt>
                <dd>{job.salary ?? 'Not stated'}</dd>
              </div>
              <div>
                <dt>Competency level</dt>
                <dd>{competencyLevel(job.title)}</dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>{job.sourceUrl ? <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer">{job.source === 'UX Jobs' ? 'Sourced by UX Jobs' : job.source} ↗</a> : job.source}</dd>
              </div>
            </dl>
          </div>

          <div className="card card-pad mt-16">
            <div className="row-between mb-16">
              <div>
                <div className="mono">Match score</div>
                <div className="card-title">{job.score?.verdict ?? 'Not scored'}</div>
              </div>
              {job.score ? <ScoreRing score={job.score.total} size="lg" /> : null}
            </div>
            {job.score ? (
              <div className="breakdown">
                {job.score.components.map((component) => (
                  <div key={component.key} className="breakdown-row">
                    <span className="breakdown-label">{component.label}</span>
                    <div className="breakdown-bar">
                      <div
                        className={`breakdown-fill ${component.value >= 0.8 ? 'high' : component.value >= 0.5 ? 'mid' : 'low'}`}
                        style={{ width: `${Math.round(component.value * 100)}%` }}
                      />
                    </div>
                    <span className="breakdown-pts">{component.points}</span>
                    <span className="breakdown-reason">{component.reason}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="card card-pad mt-16">
            <div className="mono mb-16">Remote eligibility</div>
            {eligibility && !eligibility.eligible ? (
              <p className="small mb-16">Not eligible for remote work in Europe: {eligibilityExplanation(eligibility.reason)}</p>
            ) : null}
            <p className="small mb-16">{scopeNote}</p>
            <p className="hint" style={{ fontStyle: 'italic' }}>
              “{stripHtml(job.remoteEvidence)}”
            </p>
            <div className="tags mt-16">
              {job.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <div className="card card-pad mt-16">
            <div className="mono mb-16">Keywords</div>
            <div className="stack-sm">
              <div>
                <div className="hint mb-16">In your CV</div>
                <div className="tags">
                  {(job.score?.matchedKeywords ?? []).slice(0, 10).map((keyword) => (
                    <span key={keyword} className="tag matched">
                      {keyword}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-16">
                <div className="hint mb-16">Not evidenced</div>
                <div className="tags">
                  {(job.score?.missingKeywords ?? []).slice(0, 10).map((keyword) => (
                    <span key={keyword} className="tag missing">
                      {keyword}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="card card-pad mt-16">
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                if (confirm('Remove this job from the workspace?')) {
                  removeJob(job.id);
                  navigate('/feed');
                }
              }}
            >
              <Trash2 size={12} /> Remove job
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
