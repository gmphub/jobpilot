import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Sparkles, Github, Loader2 } from 'lucide-react';
import { useStore, rescoreAll } from '../store/useStore';
import { JobRow, EmptyState, type SeniorityCategory } from '../components/JobRow';
import { useScan } from '../hooks/useScan';
import { formatDistanceToNow } from 'date-fns';
import { isExcludedByProfile, isItalyEligibleRemote, isPipelineJob } from '../lib/scoring';
import { SOURCE_DIRECTORY } from '../lib/sourceCatalog';
import { toast } from '../components/Toast';
import { ensureSyncConfiguredInteractive, pushWorkspaceToGitHub, syncFromGitHub } from '../lib/githubSync';

export function Dashboard() {
  const navigate = useNavigate();
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const lastScan = useStore((state) => state.lastScan);
  const { run, busy } = useScan();
  const [seniority, setSeniority] = useState<SeniorityCategory[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);

  async function handleSync() {
    if (!ensureSyncConfiguredInteractive()) {
      toast('Sync not set up.');
      return;
    }
    setSyncBusy(true);
    await syncFromGitHub(); // merge in the other browsers' changes first
    const result = await pushWorkspaceToGitHub();
    setSyncBusy(false);
    toast(result.ok ? 'Synced with GitHub' : result.message);
  }

  const seniorityOptions: { value: SeniorityCategory; label: string }[] = [
    { value: 'entry', label: 'Entry level' },
    { value: 'associate', label: 'Associate' },
    { value: 'mid-senior', label: 'Mid-Senior level' },
    { value: 'director', label: 'Director' },
    { value: 'executive', label: 'Executive' },
    { value: 'freelancer', label: 'Freelancer' }
  ];

  const open = useMemo(() => jobs.filter((job) => !isExcludedByProfile(job, profile) && !isPipelineJob(job) && isItalyEligibleRemote(job) && job.active !== false && job.status !== 'dismissed' && job.status !== 'rejected'), [jobs, profile]);
  const strong = open.filter((job) => (job.score?.total ?? 0) >= 80);
  const pipeline = jobs.filter((job) => ['saved', 'tailoring', 'applied', 'interview', 'offer'].includes(job.status));
  const interviews = jobs.filter((job) => job.status === 'interview');
  const top = [...open].sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0)).slice(0, 5);

  const followUps = pipeline
    .filter((job) => job.followUpAt)
    .sort((a, b) => (a.followUpAt ?? '').localeCompare(b.followUpAt ?? ''))
    .slice(0, 4);

  const today = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const headline = strong.length
    ? `${strong.length} role${strong.length === 1 ? '' : 's'} worth your morning.`
    : open.length
      ? `${open.length} roles on the desk.`
      : 'Start with a clean desk.';

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">{today} · Sennori, Italy</div>
          <h1 className="page-title">
            {strong.length ? (
              <>
                {strong.length} role{strong.length === 1 ? '' : 's'} worth <em>your morning.</em>
              </>
            ) : (
              <>{headline}</>
            )}
          </h1>
          <p className="page-lede">
            A private desk for fully remote Learning Experience Design and Instructional Design roles. Scores are
            explainable, letters are drafted from your real experience, and nothing leaves this device.
          </p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => run()} disabled={busy}>
            <Sparkles size={14} /> {busy ? 'Scanning…' : 'Scan sources'}
          </button>
          <Link className="btn" to="/feed">
            Open job feed <ArrowUpRight size={14} />
          </Link>
          <button
            className="btn"
            onClick={handleSync}
            disabled={syncBusy}
            title="Save your workspace to GitHub"
          >
            {syncBusy ? <Loader2 size={13} className="spin" /> : <Github size={13} />}
            {syncBusy ? 'Saving…' : 'Update'}
          </button>
        </div>
      </header>

      <section className="card card-pad mb-16">
        <div className="row-between">
          <div>
            <div className="mono">Search filters · choose any</div>
            <p className="hint mt-8">Filter by the standard experience categories used by major job boards.</p>
          </div>
          <Link
            className="btn btn-ghost btn-sm"
            to={`/feed${seniority.length ? `?levels=${seniority.join(',')}` : ''}`}
          >
            Open job feed
          </Link>
        </div>
        <div className="row wrap mt-16">
          {seniorityOptions.map((option) => (
            <button
              key={option.value}
              className={`chip ${seniority.includes(option.value) ? 'on' : ''}`}
              onClick={() => setSeniority((current) => current.includes(option.value) ? current.filter((value) => value !== option.value) : [...current, option.value])}
            >
              {option.label}
            </button>
          ))}
          {seniority.length ? <button className="chip" onClick={() => setSeniority([])}>Any</button> : null}
        </div>
        <div className="hint mt-16">
          Your provided job sites are listed at <Link to="/settings">Settings → Source directory</Link>, with root sites and remote-job links.
        </div>
      </section>

      <div className="stat-grid mb-16">
        <div className="stat">
          <div className="stat-value">{open.length}</div>
          <div className="stat-label">Open roles</div>
          <div className="stat-note">{jobs.length - open.length} dismissed or closed</div>
        </div>
        <div className="stat">
          <div className="stat-value">{strong.length}</div>
          <div className="stat-label">Strong fits</div>
          <div className="stat-note">Score 80 or above</div>
        </div>
        <div className="stat">
          <div className="stat-value">{pipeline.length}</div>
          <div className="stat-label">In pipeline</div>
          <div className="stat-note">{jobs.filter((job) => job.status === 'applied').length} applications sent</div>
        </div>
        <div className="stat">
          <div className="stat-value">{interviews.length}</div>
          <div className="stat-label">Interviews</div>
          <div className="stat-note">{jobs.filter((job) => job.status === 'offer').length} offers</div>
        </div>
      </div>

      <section className="section">
        <div className="section-head">
          <span className="section-num">01</span>
          <h2 className="section-title">Best matches</h2>
          <span className="section-rule" />
          <Link className="section-link" to="/feed">
            All roles
          </Link>
        </div>

        {top.length ? (
          <div className="job-list">
            {top.map((job, index) => (
              <JobRow key={job.id} job={job} compact position={index + 1} />
            ))}
          </div>
        ) : (
          <EmptyState
            mark="01"
            title="The desk is empty"
            text="Scan the live remote-job sources for current vacancies."
            action={
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn" onClick={() => run()} disabled={busy}>
                  Scan live sources
                </button>
              </div>
            }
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
          {followUps.length ? (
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
                No follow-ups scheduled. When you apply, set a follow-up date on the job detail page — a polite nudge
                after seven to ten days is still the cheapest interview you will ever book.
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
                  {status} {jobs.filter((job) => job.status === status).length}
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
            {lastScan ? (
              <>
                <div className="mono mb-16">
                  Last scan {formatDistanceToNow(new Date(lastScan.finishedAt), { addSuffix: true })} · {lastScan.fetched} fetched ·{' '}
                  {lastScan.added} new
                </div>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Status</th>
                      <th className="right">Fetched</th>
                      <th className="right">In app</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastScan.sources.map((source) => (
                      <tr key={source.name}>
                        <td><Link to={`/feed?source=${encodeURIComponent(source.name)}`}>{source.name}</Link></td>
                        <td>
                          <span className={`pill ${source.status === 'ok' ? 'interview' : 'rejected'}`}>{source.status}</span>
                        </td>
                        <td className="right"><Link to={`/feed?source=${encodeURIComponent(source.name)}`}>{source.count}</Link></td>
                        <td className="right"><strong><Link to={`/feed?source=${encodeURIComponent(source.name)}`}>{source.visibleCount ?? jobs.filter((job) => job.source === source.name && !isExcludedByProfile(job, profile) && !isPipelineJob(job) && job.active !== false && isItalyEligibleRemote(job) && job.status !== 'dismissed' && job.status !== 'rejected').length}</Link></strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-16">
                  <div className="mono mb-8">Provided source directory</div>
                  <div className="row wrap">
                    {SOURCE_DIRECTORY.map((source) => (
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
            <div className="row mt-16">
              <button className="btn btn-ghost btn-sm" onClick={() => run()} disabled={busy}>
                Scan now
              </button>
              <Link className="btn btn-ghost btn-sm" to="/automation">
                Set up monitoring
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
