import { fitOrder } from '../lib/fitOrder';
import { useContext, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { useStore } from '../store/useStore';
import { JobRow, EmptyState } from '../components/JobRow';
import { useScan } from '../hooks/useScan';
import { ApplicationInbox } from '../hooks/useApplicationInbox';
import { formatDistanceToNow } from 'date-fns';
import { availableJobs } from '../lib/scoring';
import { SOURCE_DIRECTORY } from '../lib/sourceCatalog';
import { ScheduledFeedHealth } from '../components/ScheduledFeedHealth';
import { useWorkspaceHydration } from '../lib/workspaceHydration';

export function Dashboard() {
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const irrelevantFeedback = useStore((state) => state.irrelevantFeedback);
  const includeUnknownRemote = useStore((state) => state.settings.includeUnknownRemote);
  const minScore = useStore((state) => state.settings.minScore);
  const lastScan = useStore((state) => state.lastScan);
  const markJobNotRelevant = useStore((state) => state.markJobNotRelevant);
  const markJobApplied = useStore((state) => state.markJobApplied);
  const { run, busy } = useScan();
  const workspaceGate = useWorkspaceHydration(false);
  const workspaceReady = workspaceGate.state !== 'loading';

  const inbox = useContext(ApplicationInbox);
  const open = useMemo(() => inbox.select(availableJobs(jobs, profile, irrelevantFeedback, { includeUnknownRemote, minScore })), [jobs, profile, irrelevantFeedback, includeUnknownRemote, minScore, inbox]);
  const freelance = useMemo(() => availableJobs(jobs, profile, irrelevantFeedback, { includeUnknownRemote, minScore, channel: 'freelance' }), [jobs, profile, irrelevantFeedback, includeUnknownRemote, minScore]);
  const feedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const job of open) counts.set(job.source, (counts.get(job.source) ?? 0) + 1);
    return counts;
  }, [open]);
  const previews=open.filter(job=>!job.description?.trim() || /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(job.description));
  const strong = open.filter((job) => !previews.includes(job) && (job.score?.total ?? 0) >= 80);
  const employmentJobs = jobs.filter((job) => (job.opportunityChannel ?? 'employment') === 'employment');
  const pipeline = employmentJobs.filter((job) => ['saved', 'tailoring', 'applied', 'interview', 'offer'].includes(job.status));
  const interviews = employmentJobs.filter((job) => job.status === 'interview');
  const top = [...open].sort(fitOrder).slice(0, 5);

  const endOfToday = new Date().setHours(23, 59, 59, 999);
  const followUps = pipeline
    .filter((job) => job.followUpAt && Date.parse(job.followUpAt) <= endOfToday)
    .sort((a, b) => (a.followUpAt ?? '').localeCompare(b.followUpAt ?? ''))
    .slice(0, 4);

  const today = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const headline = !workspaceReady
    ? 'Restoring your synced workspace…'
    : strong.length
      ? `${strong.length} role${strong.length === 1 ? '' : 's'} worth your morning.`
      : open.length
        ? `${open.length} role${open.length === 1 ? '' : 's'} on the desk.`
        : 'No new roles awaiting action.';

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">{today} · {profile?.location ?? 'Remote'}</div>
          <h1 className="page-title">
            {workspaceReady && strong.length ? (
              <>
                {strong.length} role{strong.length === 1 ? '' : 's'} worth <em>your morning.</em>
              </>
            ) : (
              <>{headline}</>
            )}
          </h1>
          <p className="page-lede">
            Choose job titles and seniority in <Link className="section-link" to="/applications/settings">Apply settings</Link>.
            {' '}See previous submissions in <Link className="section-link" to="/applications">application history</Link>.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => run()} disabled={busy}>
            <Sparkles size={14} /> {busy ? 'Scanning…' : 'Scan sources'}
          </button>
          <Link className="btn" to="/feed">
            Open job feed <ArrowUpRight size={14} />
          </Link>
        </div>
      </header>

      <div className="stat-grid mb-16">
        <div className="stat">
          <div className="stat-value">{workspaceReady ? open.length : '—'}</div>
          <div className="stat-label">Relevant roles</div>
          <div className="stat-note">{workspaceReady ? `Match your target roles, exclusions, location and ${minScore}% relevance threshold.` : workspaceGate.detail}</div>
        </div>
        <div className="stat">
          <div className="stat-value">{workspaceReady ? strong.length : '—'}</div>
          <div className="stat-label">Strong fits</div>
          <div className="stat-note">{previews.length ? previews.length+' previews awaiting full descriptions' : 'Score 80 or above'}</div>
        </div>
        <div className="stat">
          <div className="stat-value">{workspaceReady ? pipeline.length : '—'}</div>
          <div className="stat-label">In pipeline</div>
          <div className="stat-note">{employmentJobs.filter((job) => job.status === 'applied').length} currently awaiting a response · {employmentJobs.filter(j=>j.timeline?.some(e=>e.id.endsWith('-applied') || /^Application sent/.test(e.label))).length} with application history</div>
        </div>
        <div className="stat">
          <div className="stat-value">{workspaceReady ? interviews.length : '—'}</div>
          <div className="stat-label">Interviews</div>
          <div className="stat-note">{employmentJobs.filter((job) => job.status === 'offer').length} offers</div>
        </div>
        <Link className="stat" to="/freelance" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="stat-value">{workspaceReady ? freelance.length : '—'}</div>
          <div className="stat-label">Freelance & contracts</div>
          <div className="stat-note">Separate project opportunities · Open channel</div>
        </Link>
      </div>

      {workspaceReady && (inbox.summary || inbox.unavailable) && (
        <p className="small mb-16">
          <Link className="section-link" to="/automation">Automation ↗</Link>{' '}
          {inbox.unavailable ? 'Queue unavailable. Check your application history before applying.' : inbox.summary}
        </p>
      )}
      <section className="section">
        <div className="section-head">
          <span className="section-num">01</span>
          <h2 className="section-title">Best matches</h2>
          <span className="section-rule" />
        </div>

        {!workspaceReady ? (
          <div className="card card-pad"><p className="hint">{workspaceGate.detail}</p></div>
        ) : top.length ? (
          <div className="job-list">
            {top.map((job, index) => (
              <JobRow key={job.id} job={job} compact position={index + 1} onNotRelevant={markJobNotRelevant} onApplied={markJobApplied} />
            ))}
          </div>
        ) : (
          <EmptyState
            mark="01"
            title="No new matches"
            text={inbox.summary ? 'Check Automation for pending applications and review requests.' : 'New matches will appear after the next scan.'}
          />
        )}
      </section>

      <div className="split-even">
        <section className="section">
          <div className="section-head">
            <span className="section-num">02</span>
            <h2 className="section-title">Next actions</h2>
            <span className="section-rule" />
          </div>
          {!workspaceReady ? (
            <p className="hint">Loading follow-ups…</p>
          ) : followUps.length ? (
            <div className="stack">
              {followUps.map((job) => (
                <div key={job.id} className="card card-pad">
                  <div className="row-between">
                    <div>
                      <div className="mono">{job.company}</div>
                      <Link to={`/jobs/${encodeURIComponent(job.id)}`} className="job-title" style={{ fontSize: 18 }}>
                        {job.title}
                      </Link>
                    </div>
                    <div className="right">
                      <div className="mono">Follow up</div>
                      <div className="small">{new Date(job.followUpAt!).toLocaleDateString('en-GB')}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="card card-pad">
              <p className="hint">
                No follow-ups due today. Upcoming dates are shown in the pipeline.
              </p>
            </div>
          )}

          <div className="card card-pad mt-16">
            <div className="card-head">
              <h3 className="card-title">Pipeline at a glance</h3>
              <Link className="section-link" to="/pipeline">
                Board
              </Link>
            </div>
            <div className="row wrap">
              {(['saved', 'tailoring', 'applied', 'interview', 'offer'] as const).map((status) => (
                <span key={status} className={`pill ${status}`}>
                  {status} {workspaceReady ? pipeline.filter((job) => job.status === status).length : '—'}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <span className="section-num">03</span>
            <h2 className="section-title">Sources</h2>
            <span className="section-rule" />
            <Link className="section-link" to="/automation">
              Automate
            </Link>
          </div>
          <div className="card card-pad">
            {!workspaceReady ? (
              <p className="hint">Loading source results…</p>
            ) : lastScan ? (
              <>
                <div className="mono mb-16">
                  Last scan {formatDistanceToNow(new Date(lastScan.finishedAt), { addSuffix: true })} · {open.filter((job) => job.status === 'new').length} new relevant roles
                </div>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Status</th><th className="right" title="Current employment feed matches after your filters.">
                        In feed
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...lastScan.sources].sort((a, b) => a.name.localeCompare(b.name)).map((source) => (
                      <tr key={source.name}>
                        <td><Link to={`/feed?source=${encodeURIComponent(source.name)}`}>{source.name}</Link></td>
                        <td>
                          <span className={`pill ${source.status === 'ok' ? 'interview' : 'rejected'}`}>{source.status}</span>
                        </td>
                        <td className="right"><strong><Link to={`/feed?source=${encodeURIComponent(source.name)}`}>{feedCounts.get(source.name) ?? 0}</Link></strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ScheduledFeedHealth report={lastScan} />
                <div className="mt-16">
                  <div className="mono mb-8">Provided source directory</div>
                  <div className="row wrap">
                    {[...SOURCE_DIRECTORY].sort((a, b) => a.name.localeCompare(b.name)).map((source) => (
                      <a key={source.name} className="chip" href={source.jobsUrl} target="_blank" rel="noreferrer" title={source.description}>
                        {source.name}
                      </a>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="hint">
                No scan yet. The feed pulls from Remotive, Jobicy, Himalayas, Arbeitnow, Remote OK and We Work Remotely. Specialist
                boards are covered through the import flow and the scheduled workflow.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
