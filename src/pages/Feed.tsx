import { fitOrder } from '../lib/fitOrder';
import { SOURCE_DIRECTORY as importDirectory } from '../lib/sourceCatalog';
import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useStore } from '../store/useStore';
import { JobRow, EmptyState, competencyLevel, seniorityCategory, type SeniorityCategory } from '../components/JobRow';
import { NotRelevantMenu } from '../components/NotRelevantMenu';
import { Modal } from '../components/Modal';
import { ScoreRing } from '../components/ScoreRing';
import { ScopeTag, StatusPill } from '../components/Badges';
import { toast } from '../components/Toast';
import { reasonLabel } from '../lib/notRelevant';
import { detectRemoteScope } from '../lib/scoring';
import { availableJobs, eligibilityExplanation, italyRemoteEligibility } from '../lib/scoring';
import { feedDestination } from '../lib/jobLinks';
import { stripHtml } from '../lib/text';
import { useScan } from '../hooks/useScan';
import { ApplicationInbox } from '../hooks/useApplicationInbox';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import type { Job, NotRelevantReason, OpportunityChannel, RemoteScope } from '../types';

type ScopeFilter = 'all' | RemoteScope;

const SENIORITY_OPTIONS: { value: SeniorityCategory; label: string }[] = [
  { value: 'entry', label: 'Entry level' },
  { value: 'associate', label: 'Associate' },
  { value: 'mid-senior', label: 'Mid-Senior level' },
  { value: 'director', label: 'Director' },
  { value: 'executive', label: 'Executive' },
  { value: 'freelancer', label: 'Freelancer' }
];

export function Feed() {
  const [params] = useSearchParams();
  const location = useLocation();
  const channel = location.pathname === '/freelance' ? 'freelance' : 'employment';
  const navigate = useNavigate();
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const irrelevantFeedback = useStore((state) => state.irrelevantFeedback);
  const lastScan = useStore((state) => state.lastScan);
  const upsertJobs = useStore((state) => state.upsertJobs);
  const markJobNotRelevant = useStore((state) => state.markJobNotRelevant);
  const markJobApplied = useStore((state) => state.markJobApplied);
  const settings = useStore((state) => state.settings);
  const { run, busy } = useScan();
  const workspaceGate = useWorkspaceHydration(false);
  const workspaceReady = workspaceGate.state !== 'loading';

  const [query, setQuery] = useState(params.get('q') ?? '');
  const [scope, setScope] = useState<ScopeFilter>('all');
  // Keep the owner's relevance threshold: the feed should contain only roles
  // that meet the profile and score preferences.
  const [minScore, setMinScore] = useState(settings.minScore);
  const [source, setSource] = useState(params.get('source') ?? 'all');
  const [sort, setSort] = useState<'score' | 'date'>('score');
  const [seniority, setSeniority] = useState<SeniorityCategory[]>(() =>
    (params.get('levels')?.split(',').filter((value): value is SeniorityCategory =>
      ['entry', 'associate', 'mid-senior', 'director', 'executive', 'freelancer'].includes(value)
    ) ?? [])
  );
  const [showClosed, setShowClosed] = useState(false);
  // Off by default: country-limited postings (e.g. "Remote (USA)") are hidden like any other
  // non-eligible remote. Turn this on to deliberately look at one anyway.
  const [showLimited, setShowLimited] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // A signed-in workspace can hydrate after this page mounts. Reconcile the
  // local filter control with the owner's restored relevance preference.
  useEffect(() => setMinScore(settings.minScore), [settings.minScore]);

  // Keep the clicked job in view instead of jumping to the top of the page.
  useEffect(() => {
    if (!activeId) return;
    const row = document.querySelector(`[data-job-id="${CSS.escape(activeId)}"]`);
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  const handleNotRelevant = (id: string, reason: NotRelevantReason) => {
    markJobNotRelevant(id, reason);
    toast(`Marked not relevant: ${reasonLabel(reason)} — similar roles will be filtered`);
    setActiveId(null);
  };

  // Only sources that actually label a job offer: the scan task names (one of
  // them, "Scheduled feed", is a fetch task and matches no job) would render a
  // filter option that always returns an empty list. The feed's published
  // sources stay in the list so a source the hourly action reported but that
  // has no listing right now can still be selected and watched.
  const sources = useMemo(
    () =>
      [
        ...new Set([
          ...jobs.map((job) => job.source),
          ...(lastScan?.scheduledFeed?.sources.map((item) => item.name) ?? [])
        ])
      ].sort(),
    [jobs, lastScan]
  );

  const inbox = useContext(ApplicationInbox);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Choose the same vacancy IDs as Dashboard before sorting and applying
    // local search controls. A different board copy must not replace a row
    // just because that copy sorts first or matches a source chip.
    const list = inbox.select(availableJobs(jobs, profile, irrelevantFeedback, {
      includeClosed: showClosed,
      includeCountryLimited: showLimited,
      includeUnknownRemote: settings.includeUnknownRemote,
      minScore,
      channel
    }), showClosed).filter((job) => {
      if (q && !`${job.title} ${job.company} ${job.description}`.toLowerCase().includes(q)) return false;
      if (scope !== 'all' && job.remoteScope !== scope) return false;
      if (source !== 'all' && job.source !== source) return false;
      if (seniority.length && !seniority.includes(seniorityCategory(job.title))) return false;
      return true;
    });
    list.sort((a, b) =>
      sort === 'score'
        ? fitOrder(a, b)
        : (b.postedAt ?? '').localeCompare(a.postedAt ?? '')
    );
    return list;
  }, [jobs, profile, irrelevantFeedback, query, scope, minScore, source, sort, showClosed, showLimited, seniority, settings.includeUnknownRemote, channel, inbox]);

  const toggleSelect = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const visibleSelected = filtered.filter((job) => selected.has(job.id));
  const allSelected = filtered.length > 0 && visibleSelected.length === filtered.length;
  const toggleSelectAll = () => {
    setSelected(allSelected ? new Set() : new Set(filtered.map((job) => job.id)));
  };
  const handleBulkNotRelevant = (reason: NotRelevantReason) => {
    const ids = visibleSelected.map((job) => job.id);
    if (!ids.length) return;
    for (const id of ids) markJobNotRelevant(id, reason);
    toast(`Marked ${ids.length} roles not relevant: ${reasonLabel(reason)}`);
    setSelected(new Set());
    setActiveId(null);
  };

  const active = filtered.find((job) => job.id === activeId) ?? filtered[0];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">{channel === 'freelance' ? '03 · Independent work' : '02 · Employment feed'}</div>
          <h1 className="page-title">
            {channel === 'freelance' ? <>Freelance projects, <em>one reading pane.</em></> : <>Every role, <em>one reading pane.</em></>}
          </h1>
          <p className="page-lede">
            {channel === 'freelance' ? 'Project-based and contract opportunities are kept separate from permanent employment. Check the client, scope and payment basis before proposing.' : 'Sorted by fit, not by who paid for placement. Filter to roles you can actually take from Italy, then read'}
            the full posting without losing your place.
          </p>
        </div>
        <div className="head-actions">
          {channel === 'employment' && <Link className="btn btn-ghost" to="/applications/settings">Apply settings</Link>}
          <button className="btn btn-ghost" onClick={() => setImportOpen(true)}>
            <Plus size={14} /> Import a job
          </button>
          <button className="btn" onClick={() => run()} disabled={busy}>
            {busy ? 'Scanning…' : 'Scan sources'}
          </button>
        </div>
      </header>

      {workspaceReady && channel === 'employment' && (inbox.summary || inbox.unavailable) && (
        <p className="small mb-16">
          <Link className="section-link" to="/automation">Automation ↗</Link>{' '}
          {inbox.unavailable ? 'Queue unavailable. Check your application history before applying.' : inbox.summary}
        </p>
      )}
      <div className="filter-bar">
        <div className="row" style={{ flex: 1, minWidth: 220 }}>
          <Search size={15} className="muted" />
          <input
            className="input"
            placeholder={channel === 'freelance' ? 'Search project, client or description' : 'Search title, company or description'}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={channel === 'freelance' ? 'Search freelance projects' : 'Search jobs'}
          />
        </div>
        <div className="row wrap">
          {(['all', 'worldwide', 'region', 'unknown', 'country', 'onsite'] as ScopeFilter[]).map((value) => (
            <button key={value} className={`chip ${scope === value ? 'on' : ''}`} onClick={() => setScope(value)}>
              {value === 'all' ? 'All scopes' : value}
            </button>
          ))}
        </div>
        <select
          className="select"
          value={source}
          onChange={(event) => {
            const next = event.target.value;
            setSource(next);
            const nextParams = new URLSearchParams(params);
            if (next === 'all') nextParams.delete('source');
            else nextParams.set('source', next);
            navigate({ pathname: '/feed', search: nextParams.toString() ? `?${nextParams.toString()}` : '' }, { replace: true });
          }}
          aria-label="Source"
        >
          <option value="all">All sources</option>
          {sources.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select className="select" value={minScore} onChange={(event) => setMinScore(Number(event.target.value))} aria-label="Minimum score">
          {[0, 40, 50, 65, 80].map((value) => (
            <option key={value} value={value}>
              Score ≥ {value}
            </option>
          ))}
        </select>
        <select className="select" value={sort} onChange={(event) => setSort(event.target.value as 'score' | 'date')} aria-label="Sort">
          <option value="score">Sort: learning design first</option>
          <option value="date">Sort: newest</option>
        </select>
        <div className="row wrap" aria-label="Seniority level">
          <span className="mono">Level (any)</span>
          {SENIORITY_OPTIONS.map((option) => (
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
        <button className={`chip ${showClosed ? 'on' : ''}`} onClick={() => setShowClosed((value) => !value)}>
          <SlidersHorizontal size={11} /> Show closed & dismissed
        </button>
        <button className={`chip ${showLimited ? 'on' : ''}`} onClick={() => setShowLimited((value) => !value)} title="Postings limited to a country outside Europe, e.g. Remote (USA)">
          <SlidersHorizontal size={11} /> Show country-limited
        </button>
      </div>

      <div className="feed-layout">
        <div>
          <div className="mono mb-16">
            {workspaceReady ? `${filtered.length} matching role${filtered.length === 1 ? "" : "s"} (minimum relevance ${minScore}%)` : 'Restoring your synced workspace…'}
          </div>
          <div className="row wrap mb-16" style={{ alignItems: 'center', gap: 8 }}>
            <label className="row small">
              <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Select all visible roles" /> Select all
            </label>
            {visibleSelected.length ? (
              <>
                <span className="mono">{visibleSelected.length} selected</span>
                <button className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>Clear</button>
                <NotRelevantMenu label={`Not relevant (${visibleSelected.length})`} onSelect={handleBulkNotRelevant} />
              </>
            ) : null}
          </div>
          {!workspaceReady ? (
            <EmptyState title="Restoring workspace" text={workspaceGate.detail} />
          ) : filtered.length ? (
            <div className="job-list">
              {filtered.map((job, index) => {
                const eligibility = italyRemoteEligibility(job);
                return (
                  <div key={job.id} data-job-id={job.id} onClick={() => setActiveId(job.id)}>
                    <JobRow
                      job={job}
                      active={active?.id === job.id}
                      position={index + 1}
                      onNotRelevant={handleNotRelevant}
                      onApplied={markJobApplied}
                      selectable
                      selected={selected.has(job.id)}
                      onToggleSelect={() => toggleSelect(job.id)}
                    />
                    {eligibility.eligible ? null : eligibility.reason === 'unknown: remote geography not stated' ? (
                      <div className="small muted" style={{ padding: '0 16px 10px' }}>
                        Remote is stated, but eligible applicant countries are not. Included because your include-unknown setting is enabled.
                      </div>
                    ) : (
                      <div className="small muted" style={{ padding: '0 16px 10px' }}>
                        Not remote-eligible: {eligibilityExplanation(eligibility.reason)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : jobs.length ? (
            <EmptyState
              title="No roles match these filters"
              text={channel === 'employment' && inbox.summary ? 'Open Automation to review pending applications, or adjust your filters.' : 'Adjust the score or location filters, or import a posting from a specialist board.'}
            />
          ) : (
            <EmptyState
              title="No roles yet"
              text="Scan the live remote-job sources for current vacancies."
              action={
                <div className="row" style={{ justifyContent: 'center' }}>
                  <button className="btn" onClick={() => run()} disabled={busy}>
                    Scan sources
                  </button>
                </div>
              }
            />
          )}
        </div>

        <aside className="feed-aside" key={active?.id}>
          {active ? (
            <Preview
              job={active}
              onNotRelevant={(reason: NotRelevantReason) => handleNotRelevant(active.id, reason)}
              onApplied={markJobApplied}
            />
          ) : null}
        </aside>
      </div>

      <ImportJobModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSave={(job) => {
          const canonical=(raw?:string)=>{
            try{
              const u=new URL(raw||'');
              for(const k of [...u.searchParams.keys()])if(/^(utm_|fbclid$|gclid$)/i.test(k))u.searchParams.delete(k);
              u.searchParams.sort();
              return u.origin+u.pathname.replace(/\/$/,'')+u.search;
            }catch{return '';}
          };
          const link=canonical(job.url);
          if(link && jobs.some(j=>[j.url,j.applyUrl,j.applicationUrl].some(raw=>canonical(raw)===link))){
            toast('Already in JobPilot. Existing stage preserved.');return;
          }
          const contractText = `${job.employmentType ?? ''} ${job.salary ?? ''}`.toLowerCase();
          const importedJob = {
            ...job,
            opportunityChannel: channel as OpportunityChannel,
            compensationBasis: /hour|hourly|per hour/.test(contractText) ? 'hourly' as const
              : /day rate|per day/.test(contractText) ? 'day-rate' as const
              : /fixed price|fixed-price|project fee/.test(contractText) ? 'fixed-price' as const
              : /salary|per year|annual/.test(contractText) ? 'salary' as const
              : channel === 'freelance' ? 'unknown' as const : undefined
          };
          upsertJobs([importedJob]);
          setImportOpen(false);
          setActiveId(importedJob.id);
          setSelected(new Set());
          toast(channel === 'freelance' ? 'Project imported into Freelance & Contracts' : 'Job saved to Pipeline');
        }}
      />
    </div>
  );
}

function Preview({ job, onNotRelevant, onApplied }: { job: Job; onNotRelevant: (reason: NotRelevantReason) => void; onApplied: (id: string) => void }) {
  const eligibility = italyRemoteEligibility(job);
  const employerUrl = feedDestination(job);
  return (
    <div className="card card-pad" data-selected-role={job.id}>
      <div className="row-between mb-16">
        <div className="mono">{job.source}</div>
        {!job.description?.trim() || /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(job.description) ? <span className="pill">Preview · full description needed</span> : job.score ? <ScoreRing score={job.score.total} /> : null}
      </div>
      <h2 className="card-title" style={{ fontSize: 26, lineHeight: 1.1 }}>
        {job.title}
      </h2>
      <div className="detail-company mt-8">{job.company}</div>
      <div className="row wrap mt-24">
        {employerUrl ? (
          <a className="btn btn-primary" href={employerUrl} target="_blank" rel="noopener noreferrer">
            Apply ↗
          </a>
        ) : null}
        {job.opportunityChannel === 'freelance' && job.status !== 'applied' ? (
          <button className="btn btn-ghost" onClick={() => onApplied(job.id)}>Mark proposal sent</button>
        ) : job.opportunityChannel === 'freelance' && job.status === 'applied' ? (
          <span className="pill">Proposal sent</span>
        ) : null}
        <NotRelevantMenu onSelect={onNotRelevant} />
      </div>
      <div className="row wrap mt-16">
        <ScopeTag scope={job.remoteScope} />
        <StatusPill status={job.status} />
        <span className="mono">Level: {competencyLevel(job.title)}</span>
        <span className="mono">Location: {job.location}</span>
        {job.salary ? <span className="job-salary">{job.salary}</span> : <span className="job-salary">Salary not stated</span>}
        {job.employmentType ? <span className="mono">{job.employmentType}</span> : null}
        {job.opportunityChannel === 'freelance' ? (
          <span className="mono">Payment basis: {{
            salary: 'Salary',
            hourly: 'Hourly',
            'day-rate': 'Day rate',
            'fixed-price': 'Fixed price',
            project: 'Project fee',
            unknown: 'Not stated'
          }[job.compensationBasis ?? 'unknown']}</span>
        ) : null}
        {job.postedAt ? <span className="mono">Posted {new Date(job.postedAt).toLocaleDateString('en-GB')}</span> : null}
      </div>
      <p className="hint mt-8">Remote evidence: {job.remoteEvidence || 'Not stated by source.'}</p>
      {eligibility.eligible ? null : (
        <p className="small muted mt-8">Not remote-eligible: {eligibilityExplanation(eligibility.reason)}</p>
      )}
      {job.tags.length ? (
        <div className="row wrap mt-8" aria-label="Job tags">
          {job.tags.slice(0, 12).map((tag) => <span className="tag" key={tag}>{tag}</span>)}
        </div>
      ) : null}
      <div className="stack-sm mt-16">
        {job.score?.components?.slice(0, 4).map((component) => (
          <div key={component.key} className="row-between small">
            <span className="muted">{component.label}</span>
            <span className="mono">{component.points} pts</span>
          </div>
        ))}
      </div>
      <div className="mt-16">
        <div className="mono mb-8">FULL JOB DESCRIPTION</div>
        <div className="small" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, maxHeight: 440, overflowY: 'auto' }}>
          {stripHtml(job.description) || 'The source did not provide a job description.'}
        </div>
      </div>
      <p className="hint mt-8">The employer page opens in a new tab. Use the JobPilot Edge extension there to fill the application. You review and submit it.</p>
    </div>
  );
}

const educationBoards = importDirectory.filter(board => ['EdTech.com','EdTechJobs.io'].includes(board.name));
function ImportJobModal({
  open,
  onClose,
  onSave
}: {
  open: boolean;
  onClose: () => void;
  onSave: (job: Job) => void;
}) {
  const [form, setForm] = useState({
    title: '',
    company: '',
    url: '',
    location: 'Remote',
    salary: '',
    description: '',
    source: 'Manual import'
  });

  function update(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function submit() {
    if (!form.title.trim() || !form.description.trim()) return;
    const scope = detectRemoteScope(form.description, form.location);
    const id = `manual:${Date.now()}`;
    onSave({
      id,
      source: educationBoards.find(board => {
        try {
          const url = new URL(form.url.trim());
          return url.protocol === 'https:' && url.hostname.replace(/^www\./, '') === new URL(board.rootUrl).hostname.replace(/^www\./, '');
        } catch { return false; }
      })?.name || form.source || 'Manual import',
      externalId: id,
      manualImportAt: new Date().toISOString(),
      title: form.title.trim(),
      company: form.company.trim() || 'Unknown company',
      location: form.location.trim() || 'Remote',
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence,
      url: form.url.trim(),
      description: form.description,
      tags: [],
      salary: form.salary.trim() || undefined,
      fetchedAt: new Date().toISOString(),
      status: 'saved',
      notes: '',
      research: '',
      timeline: [{ id: `${id}-t`, date: new Date().toISOString(), label: 'Imported manually' }],
      contacts: []
    });
    setForm({ title: '', company: '', url: '', location: 'Remote', salary: '', description: '', source: 'Manual import' });
  }

  return (
    <Modal
      open={open}
      title="Import a posting"
      onClose={onClose}
      width={720}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" onClick={submit} disabled={!form.title.trim() || !form.description.trim()}>
            Import & score
          </button>
        </>
      }
    >
      <p className="hint mb-16">
        Choose a listing on {educationBoards.map((board,index) => <span key={board.name}>{index ? ' or ' : ''}<a href={board.jobsUrl} target="_blank" rel="noreferrer">{board.name}</a></span>)} or another job board. Enter the original URL and a brief summary.
        JobPilot detects the EdTech source from the link and scores the role.
      </p>
      <div className="form-grid">
        <div className="field">
          <label>Job title</label>
          <input className="input" value={form.title} onChange={(event) => update('title', event.target.value)} />
        </div>
        <div className="field">
          <label>Company</label>
          <input className="input" value={form.company} onChange={(event) => update('company', event.target.value)} />
        </div>
        <div className="field span-2">
          <label>Original URL</label>
          <input className="input" value={form.url} onChange={(event) => update('url', event.target.value)} placeholder="https://" />
        </div>
        <div className="field">
          <label>Location / remote scope</label>
          <input className="input" value={form.location} onChange={(event) => update('location', event.target.value)} />
        </div>
        <div className="field">
          <label>Salary (optional)</label>
          <input className="input" value={form.salary} onChange={(event) => update('salary', event.target.value)} />
        </div>
        <div className="field span-2">
          <label>Description</label>
          <textarea
            className="textarea"
            rows={10}
            value={form.description}
            onChange={(event) => update('description', event.target.value)}
            placeholder="Paste the full job description, including the location and remote policy."
          />
        </div>
        <div className="field">
          <label>Source label</label>
          <input className="input" value={form.source} onChange={(event) => update('source', event.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
