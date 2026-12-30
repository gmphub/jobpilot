import { useMemo, useState } from 'react';
import { Link, NavLink, useMatch } from 'react-router-dom';
import { ArrowUpRight, ChevronLeft, ChevronRight, History, Search, SlidersHorizontal } from 'lucide-react';
import { AppliedTotal, StatusPill } from '../components/Badges';
import { toast } from '../components/Toast';
import { useApplications } from '../hooks/useApplicationInbox';
import type { HistoryEntry } from '../lib/applicationHistory';
import { jobSearchPreferences, levelChoices, titleChoices, typeChoices } from '../lib/jobSearch';
import { useWorkspaceHydration } from '../lib/workspaceHydration';
import { useStore } from '../store/useStore';
import type { JobSearchPreferences } from '../types';
import '../styles/applications.css';

const pageSize = 15;
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const methods = { automated: 'Automated', assisted: 'Assisted', recorded: 'Recorded' };
const stages = ['applied', 'interview', 'offer', 'rejected'];
const stageOf = ({ job }: HistoryEntry) => stages.includes(job.status) ? job.status : 'other';

function HistoryTable({ entries }: { entries: HistoryEntry[] }) {
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('');
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return entries.filter(row => (!stage || stageOf(row) === stage) &&
      [row.job.title, row.job.company, row.job.source].some(value => value?.toLowerCase().includes(term)));
  }, [entries, query, stage]);
  const records = entries.reduce((sum, entry) => sum + entry.recordCount, 0);
  const pages = Math.ceil(filtered.length / pageSize);
  const index = Math.max(0, Math.min(page, pages - 1));
  const first = index * pageSize;
  const last = Math.min(first + pageSize, filtered.length);

  if (!entries.length) return <div className="applications-empty">
    <h2 className="section-title">No applications recorded yet</h2>
    <p>Jobs appear here when you record an application or JobPilot confirms a submission.</p>
    <Link className="btn btn-ghost" to="/pipeline">View Pipeline</Link>
  </div>;

  return <>
    <div className="applications-filters">
      <label className="applications-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" className="input" placeholder="Search role, company or source" aria-label="Search applications"
          value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
      </label>
      <select className="input" aria-label="Stage" value={stage} onChange={event => { setStage(event.target.value); setPage(0); }}>
        <option value="">All stages</option>
        {stages.map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
        {entries.some(row => stageOf(row) === 'other') && <option value="other">Other stages</option>}
      </select>
      <span className="applications-count" role="status">{filtered.length === entries.length ? entries.length :
        filtered.length + ' of ' + entries.length} {entries.length === 1 ? 'application' : 'applications'}</span>
    </div>
    {!filtered.length ? <div className="applications-empty">
      <h2 className="section-title">No applications match these filters</h2>
      <button className="btn btn-ghost" onClick={() => { setQuery(''); setStage(''); setPage(0); }}>Clear filters</button>
    </div> : <>
      {records > entries.length && <p className="applications-grouped">
        {records} records grouped by vacancy. Each opening appears once.
      </p>}
      <table className="applications-table" aria-label="Application history">
        <thead><tr>
          <th scope="col">Role &amp; company</th><th scope="col" aria-sort="descending">Date</th>
          <th scope="col">Stage</th><th scope="col">Source</th><th scope="col">Method</th><th scope="col">Link</th>
        </tr></thead>
        <tbody>
          {filtered.slice(first, last).map(({ job, date, dateKind, evidence, receipt, link }) => (
            <tr key={job.id}>
              <th scope="row">
                <Link to={'/jobs/' + encodeURIComponent(job.id)}>{job.title}</Link>
                <span>{job.company}</span>
              </th>
              <td data-label="Date">{date ? <time dateTime={date}>{dateFormat.format(new Date(date))}
                {dateKind === 'recorded' && <small>Record updated</small>}</time> : 'Unknown'}</td>
              <td data-label="Stage">{job.status === 'new' ? 'New' : <StatusPill status={job.status} />}</td>
              <td data-label="Source">{job.source || 'Unknown'}</td>
              <td data-label="Method">{methods[evidence]}
                {receipt === 'email-provider' && <small>Accepted by Gmail · Delivery unverified</small>}
                {receipt === 'employer' && <small>Employer site confirmed</small>}
              </td>
              <td data-label="Link">{link ? <a href={link} target="_blank" rel="noopener noreferrer"
                aria-label={'Open posting for ' + job.title + ' at ' + job.company}>Posting <ArrowUpRight size={14} aria-hidden="true" /></a> : 'Unavailable'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="applications-foot">
        <p>“Recorded” means the submission method is unknown. Dates marked “Record updated” are the last known update.</p>
        {pages > 1 && <div className="applications-paging">
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Previous page" disabled={!index}
            onClick={() => setPage(index - 1)}><ChevronLeft size={16} /></button>
          <span aria-live="polite">{first + 1}–{last} of {filtered.length}</span>
          <button type="button" className="btn btn-ghost btn-icon" aria-label="Next page" disabled={index + 1 >= pages}
            onClick={() => setPage(index + 1)}><ChevronRight size={16} /></button>
        </div>}
      </div>
    </>}
  </>;
}

const groups = [
  { key: 'titles', name: 'Job titles', choices: titleChoices,
    hint: 'A title can match more than one choice. UI/UX Designer matches either UI Designer or UX Designer.' },
  { key: 'levels', name: 'Seniority', choices: levelChoices,
    hint: 'Keep Unspecified to include jobs with no clear level in the title.' },
  { key: 'types', name: 'Employment type', choices: typeChoices,
    hint: 'These choices apply to the employment feed. Freelance projects have their own feed.' }
] as const;

function ApplySettings({ ready }: { ready: boolean }) {
  const profile = useStore(state => state.profile);
  const minScore = useStore(state => state.settings.minScore);
  const updateProfile = useStore(state => state.updateProfile);
  const saved = jobSearchPreferences(profile);
  const signature = JSON.stringify(saved);
  const [edit, setEdit] = useState<{ base: string; draft: JobSearchPreferences }>();
  const draft = edit?.draft ?? saved;
  const conflict = edit && edit.base !== signature;
  const incomplete = groups.find(group => !draft[group.key].length);
  function change(patch: Partial<JobSearchPreferences>) {
    const next = { ...draft, ...patch };
    setEdit(JSON.stringify(next) === signature ? undefined : { base: edit?.base ?? signature, draft: next });
  }
  const canSave = ready && !!edit && !conflict && !incomplete;
  return <form className="application-preferences" onSubmit={event => {
    event.preventDefault();
    if (!canSave || JSON.stringify(jobSearchPreferences(useStore.getState().profile)) !== edit.base) return;
    updateProfile({ jobSearch: draft });
    setEdit(undefined);
    toast('Application preferences saved in this workspace');
  }}>
    <p className="applications-note">Choose at least one option in each group. Jobs must match all three groups
      and still meet your eligibility rules and minimum score of {minScore}.</p>
    {groups.map(({ key, name, choices, hint }) => {
      const selected = draft[key];
      const ids = choices.map(item => item.id);
      return <fieldset key={key} disabled={!ready || conflict} aria-describedby={'hint-' + key}>
        <legend>{name}</legend>
        <div className="preferences-tools">
          <span>{selected.length} of {choices.length}</span>
          <button type="button" disabled={selected.length === choices.length} onClick={() => change({ [key]: ids })}>All</button>
          <button type="button" disabled={!selected.length} onClick={() => change({ [key]: [] })}>Clear</button>
        </div>
        <div className="preferences-grid">
          {choices.map(({ id, label }) => <label key={id}>
            <input type="checkbox" checked={selected.includes(id)} onChange={event => {
              const next = ids.filter(value => value === id ? event.target.checked : selected.includes(value));
              change({ [key]: next });
            }} />
            {label}
          </label>)}
        </div>
        <p id={'hint-' + key}>{hint}</p>
      </fieldset>;
    })}
    <fieldset disabled={!ready || conflict}>
      <legend>Remote work</legend>
      <label>
        <input type="checkbox" checked={draft.confirmedRemoteOnly} aria-describedby="hint-remote"
          onChange={event => change({ confirmedRemoteOnly: event.target.checked })} />
        Require a confirmed remote location
      </label>
      <p id="hint-remote">Only include remote roles with clear hiring coverage for Italy, Europe, EMEA or worldwide.</p>
    </fieldset>
    <p className="applications-note">
      Changes reach automatic applications after sync. Reopening a category can make a pending job eligible again.
      Manual imports, application history and external ntfy alerts stay unchanged.
      {' '}<Link to="/automation">Manage automation</Link>
    </p>
    <div className="preferences-save">
      <span role="status">{conflict ? 'Preferences changed elsewhere. Discard these edits to reload.' :
        !ready ? 'Waiting for workspace sync' :
        incomplete ? 'Select at least one option in ' + incomplete.name + '.' :
        edit ? 'Unsaved changes' : 'No unsaved changes'}</span>
      <button type="button" className="btn btn-ghost" disabled={!edit} onClick={() => setEdit(undefined)}>Discard changes</button>
      <button type="submit" className="btn" disabled={!canSave}>Save preferences</button>
    </div>
  </form>;
}

export function Applications() {
  const settings = useMatch('/applications/settings');
  const { history: entries, appliedCount } = useApplications();
  const gate = useWorkspaceHydration(false);
  return <div className="page applications">
    <header className="page-head">
      <div>
        <div className="eyebrow">05 · Employment</div>
        <h1 className="page-title">Applications</h1>
        <p className="page-lede">{settings ? 'Choose which matches appear on Dashboard and Job Feed and qualify for automatic submission.' :
          'Review past applications, newest first. Select a role to see its timeline.'}</p>
      </div>
      <div className="head-actions">
        {!settings && gate.state !== 'loading' && <AppliedTotal count={appliedCount} />}
        <Link className="btn btn-ghost" to="/pipeline">View Pipeline <ArrowUpRight size={14} /></Link>
      </div>
    </header>
    <nav className="applications-tabs" aria-label="Applications">
      <NavLink end to="/applications"><History size={16} aria-hidden="true" />History</NavLink>
      <NavLink to="/applications/settings"><SlidersHorizontal size={16} aria-hidden="true" />Apply settings</NavLink>
    </nav>
    {gate.state === 'unavailable' && <p className="applications-note" role="alert">Workspace sync unavailable. Showing local records.</p>}
    {gate.state === 'loading' ? <p role="status">Loading applications…</p> :
      settings ? <ApplySettings ready={gate.state !== 'unavailable'} /> : <HistoryTable entries={entries} />}
  </div>;
}
