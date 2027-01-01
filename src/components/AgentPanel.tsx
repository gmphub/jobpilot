import { useEffect, useMemo, useRef, useState } from 'react';
import { firebaseAuth, firebaseDb } from '../lib/firebase';
import { agentQueue, type AgentPolicy, type AgentRow } from '../lib/agentQueue';
import { isOwner } from '../lib/access';
import { resolvedAlerts, filterKey, filteredQueueKeys, ready } from '../lib/agentDesk';
import { emailApplication, needsEmployerLink } from '../lib/emailApplication';
import { useStore } from '../store/useStore';
import { isLinkedInRow, linkedInReviews, linkedInReviewView } from '../lib/linkedInReview';
import { LinkedInReview } from './LinkedInReview';
import { boardListing, reviewedDestination } from '../lib/employerReview';
import { employerLinkRequired } from '../lib/vacancy';
import './agentPanel.css';

const label: Record<AgentRow['state'], string> = {
  queued:'Queued', preparing:'Preparing', review:'Needs answers', blocked:'Needs attention',
  excluded:'Excluded', reserved:'Attempt locked', uncertain:'Check receipt', confirmed:'Confirmed'
};

// Only prioritize explicit dates. A posting date or a bare duration is not a deadline.
function closingDate(text: string) {
  const match = /\b(?:application deadline|apply (?:by|before)|applications? close(?:s)?(?: on)?|closing date|scadenza)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2} [A-Za-z]+ \d{4}|[A-Za-z]+ \d{1,2},? \d{4})\b/i.exec(text);
  if (!match) return;
  const n = Date.parse(match[1]+' UTC');
  if (Number.isFinite(n)) return new Date(n).toISOString().slice(0,10);
}

function Review({row, deadline, allowed, submit, saveLink}: {saveLink:(url:string)=>boolean; row:AgentRow; deadline?:string; allowed:boolean; submit:(answers:Record<string,string>)=>void}) {
  const job = useStore(s => s.jobs.find(j => j.id === row.jobId));
  const email = emailApplication(row, job);
  const verifyLink = !isLinkedInRow(row) && row.url.startsWith('https://') && needsEmployerLink(row);
  const [link,setLink] = useState('');
  const [invalid,setInvalid] = useState(false);
  const [values,set] = useState<Record<string,string>>({});
  if (email) return <div className="agent-review">
    <div><strong>{row.title}</strong> · {row.company}</div>
    <div><strong>Apply by email</strong>{deadline && ' · Apply by '+deadline}</div>
    <p className="small">Check the original listing for the recipient’s address and answer the employer’s questions before sending. JobPilot hasn’t sent an email.</p>
    {email.subject && <div className="small">Use “{email.subject}” as the subject.</div>}
    {email.listing && <a className="small" href={email.listing} target="_blank" rel="noreferrer">View original listing</a>}
    <a className="small" href={import.meta.env.BASE_URL+'jobs/'+encodeURIComponent(row.jobId)}>Open in JobPilot to update the status</a>
  </div>;
  if (isLinkedInRow(row)) return <div className="agent-review">
    <strong>{row.title} · {row.company}</strong>
    <p className="hint">{row.reason}</p>
    <a className="small" href={import.meta.env.BASE_URL+'jobs/'+encodeURIComponent(row.jobId)}>Check this job in JobPilot</a>
  </div>;
  if (needsEmployerLink(row) && employerLinkRequired(row.url)) {
    const listing = boardListing(job,row);
    return <div className="agent-review">
      <div><strong>{row.title}</strong> · {row.company}</div>
      {deadline && <span className="small">Apply by {deadline}</span>}
      {listing && job ? <>
        <p className="hint">JobPilot is looking for a direct employer form. If you find it first, check the company and role before saving the link.</p>
        <a className="small" href={listing} target="_blank" rel="noreferrer">Open on {job.source}</a>
        <details>
          <summary>Have the employer link?</summary>
          <form className="agent-review" onSubmit={event => {
            event.preventDefault();
            setInvalid(!saveLink(link));
          }}>
            <label className="field">Direct employer form
              <input className="input" type="url" required autoComplete="off" disabled={!allowed} value={link}
                onChange={event => {setLink(event.target.value); setInvalid(false);}}/>
            </label>
            <label className="small"><input key={link} type="checkbox" required disabled={!allowed}/> I checked the company and vacancy and authorize JobPilot to apply.</label>
            <button type="submit" className="btn btn-ghost" disabled={!allowed}>Save link and resume</button>
            {invalid && <p className="hint" role="alert">Couldn’t verify a new application for this vacancy. Check its status and use a supported employer form without sign-in or tracking details.</p>}
          </form>
        </details>
      </> : <>
        <p className="hint">{job?.applyUrl && !employerLinkRequired(job.applyUrl) ? 'Employer link saved. Waiting for the next check.' : 'This page needs a separate employer form. Check the original listing and any sign-in requirements.'}</p>
        <a className="small" href={import.meta.env.BASE_URL+'jobs/'+encodeURIComponent(row.jobId)}>Check this job in JobPilot</a>
      </>}
    </div>;
  }
  return <form className="agent-review" onSubmit={event => {event.preventDefault(); submit(values);}}>
    <div><strong>{row.title}</strong> · {row.company}</div>
    <p className="hint">{[deadline && 'Apply by '+deadline, row.questions[0]?.step && 'Step '+row.questions[0].step,
      row.reason].filter(Boolean).join(' · ')}</p>
    {!verifyLink && row.url.startsWith('https://') && <a className="small" href={row.url} target="_blank" rel="noreferrer">View vacancy</a>}
    {verifyLink && <label className="small"><input type="checkbox" required disabled={!allowed}/> I verified this employer and authorize the application at <a href={row.url} target="_blank" rel="noreferrer">{row.url}</a>.</label>}
    {row.questions.map(q => {
      const props = {required:true, value:values[q.id] ?? '', className:'input', disabled:!allowed,
        onChange:(event: React.ChangeEvent<HTMLTextAreaElement|HTMLSelectElement>) => set({...values,[q.id]:event.target.value})};
      const policy = /\nPrivacy Policy: (https:\/\/[^\s]+)$/.exec(q.label);
      const link = policy && policy[1].startsWith('https://'+row.url.split('/')[2]+'/') &&
        /^https:\/\/[a-z0-9.-]+\/privacy-policy$/.test(policy[1]) ? policy[1] : '';
      return <label key={q.id} className="field">{link ? <>
        {q.label.split('\nPrivacy Policy: ')[0]}{' '}
        <a href={link} target="_blank" rel="noreferrer">Read privacy policy</a>
      </> : q.label}
        {q.options.length ? <select {...props}><option value="">Select an answer</option>
          {q.options.map(opt => <option key={opt}>{opt}</option>)}</select> :
          <textarea {...props} rows={2} maxLength={10000} autoComplete="off"/>}
      </label>;
    })}
    {row.questions.length > 0 && <p className="hint">Only for this vacancy. Never enter passwords, codes or identity numbers.</p>}
    <button className="btn btn-ghost" disabled={!allowed}>{row.state === 'review' ? 'Save answers and resume' : 'Recheck after resolving'}</button>
  </form>;
}

export function AgentPanel() {
  const uid = firebaseAuth.currentUser?.uid ?? '';
  const account = firebaseAuth.currentUser?.email;
  const settings = useStore(s => s.settings);
  const profile = useStore(s => s.profile);
  const queue = useMemo(() => agentQueue(firebaseDb,uid),[uid]);
  const [snapshot, setSnapshot] = useState<{policy:AgentPolicy|null;rows:AgentRow[]}>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [scope,setScope] = useState('');
  const [grant,setGrant] = useState('');
  const [runner,setRunner] = useState('');
  useEffect(() => {
    setSnapshot(undefined); setGrant(''); setError('');
    if (!isOwner(uid)) return;
    let live = true;
    const stop = queue.watch((policy,rows) => {if(live) setSnapshot({policy,rows});},
      () => {if(live) setError('Cannot read the private queue. Check your connection and reload.');});
    function tick() {
      const desk = window.jobPilotAgent;
      setRunner(desk ? desk.status() || 'Connected' : '');
    }
    tick();
    const id = setInterval(tick,2500);
    return () => {live=false; stop(); clearInterval(id);};
  },[uid,queue]);
  useEffect(() => {
    let current = true;
    void filterKey(useStore.getState()).then(value => {if(current) setScope(value);});
    return () => {current=false;};
  },[settings,profile]);
  const policy = snapshot?.policy;
  const rows = snapshot?.rows ?? [];
  const active = !!policy?.enabled;
  const same = policy?.uid === uid && policy.filterKey === scope;
  const jobs = useStore(s => s.jobs);
  const resolved = useMemo(() => resolvedAlerts(jobs,rows),[jobs,rows]);
  const unresolved = rows.filter(r=>r.started===policy?.started && r.uid===policy.uid && !resolved.has(r.key));
  const filtered = filteredQueueKeys(useStore.getState(), unresolved);
  const {handoffs, hidden} = linkedInReviewView(useStore.getState(), rows, policy);
  const current = unresolved.filter(row => !filtered.has(row.key) && !hidden.has(row.key));
  const deadlines = useMemo(() => new Map(jobs.map(j => [j.id,closingDate(j.description || '')])),[jobs]);
  const review = current.filter(r => ['review','blocked'].includes(r.state) && r.uid === uid)
    .sort((a,b) => Number(!!handoffs.get(b.key)?.easyApply) - Number(!!handoffs.get(a.key)?.easyApply) ||
      (deadlines.get(a.jobId) ?? '9999').localeCompare(deadlines.get(b.jobId) ?? '9999') ||
      a.discovered - b.discovered);
  const locked = rows.filter(r => r.state === 'reserved' || r.state === 'uncertain');
  const permitted = !!snapshot && !busy && same && active;
  // The URL is only a selector within already authorized results. Do not
  // substitute another job or pass arbitrary query text to a destination.
  const ids = new URLSearchParams(window.location.search).getAll('linkedin');
  const requested = ids.length === 1 && /^\d{6,16}$/.test(ids[0]) ? ids[0] : '';
  const found = requested && permitted && review.some(row => {
    const match = handoffs.get(row.key);
    return match?.easyApply && match.job.url === 'https://www.linkedin.com/jobs/view/'+requested;
  });
  const focus = ids.length && same && active && !busy ? (found ? 'linkedin-'+requested : 'linkedin-review') : '';
  const lastFocus = useRef('');
  useEffect(() => {
    if (!focus || lastFocus.current === focus) return;
    const target = document.getElementById(focus);
    if (!target) return;
    lastFocus.current = focus;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  },[focus]);
  const run = async (action:()=>Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); setGrant(''); }
    catch { setError('The change was not confirmed. Check your connection and current authorization before retrying.'); }
    finally { setBusy(false); }
  };
  return <section className="agent-panel card card-pad mb-16" aria-label="Automatic applications">
    <div className="row-between wrap"><h2 className="card-title">Automatic applications</h2>
      <span className={'pill '+(active?'interview':'')}>{!snapshot?'Checking status':active?'Enabled':policy?'Paused':'Off'}</span>
    </div>
    <p className="small">{runner ? 'Dedicated runner · '+runner : active ? 'Automatic applications are enabled. You can pause or review them here.' : 'Use the dedicated Mac runner to enable automatic submission. You can pause or review applications here.'}</p>
    {error && <p role="alert">{error}</p>}
    {active && <div>
      <button className="btn" disabled={busy} onClick={() => run(() => queue.pause())}>Pause automatic applications</button>
      <p className="hint">Authorized {new Date(policy.started).toLocaleString()} · {policy.uid===uid?account:'another workspace account'}. Pausing stops new actions. A submission already sent cannot be recalled.</p>
      {!same && <p role="alert">Account or filters differ from the original authorization. Check the runner before resuming.</p>}
    </div>}
    {!active && <details>
      <summary>Review scope and authorization</summary>
      <p className="small">{account} · {profile.name} · Minimum score {settings.minScore} · Employment matches within your saved apply settings and eligibility rules.</p>
      <p className="hint">{profile.targetTitles.join(' · ') || 'Configured target titles'} · {settings.searchTerms.join(' · ') || 'Default search'}</p>
      <p className="small">JobPilot may enter personal information, upload a tailored CV, write required letters, click Submit and send email applications through a connected sender without another prompt. Some forms save data while you type.</p>
      <p className="hint">{same && policy ? 'Resuming includes matches since '+new Date(policy.started).toLocaleString()+'.' : 'Only new matches after activation qualify.'} The Mac checks every 30 minutes while awake. Configured cloud runners can work while the Mac is off. Cloud AI requires separate authorization on the runner.</p>
      {runner && snapshot && <><label className="small"><input type="checkbox" checked={!!scope && grant===scope}
        onChange={event => setGrant(event.target.checked ? scope : '')}/> I authorize JobPilot to submit these applications automatically.</label>
        <div><button className="btn mt-16" disabled={!scope || busy || grant!==scope || settings.attachTailoredCv===false}
          onClick={() => run(async () => {
            if (!window.jobPilotAgent || !ready(uid) || grant!==await filterKey(useStore.getState())) throw Error();
            await queue.enable(grant);
          })}>Enable automatic submission</button></div>
        {settings.attachTailoredCv===false && <p>Enable tailored CVs in Settings first.</p>}</>}
    </details>}
    {snapshot && <div className="agent-stats" aria-label="Application queue">
      {(['queued','preparing','confirmed','excluded'] as const).map(k=><span key={k}><strong>{current.filter(r=>r.state===k).length}</strong> {label[k]}</span>)}
    </div>}
    {filtered.size > 0 && <p className="small">{filtered.size} set aside by your apply settings. See Automation activity below.</p>}
    <p className="small">Email applications require a connected Gmail sender. With cloud email enabled, Cloudflare sends them even when the Mac is off.
      Check unverified addresses in Daily Review. A sent email confirms dispatch only.</p>
    {snapshot && <div className="agent-hold-summary">
      <h3 className="card-title">On hold · {review.length+locked.length}</h3>
      <p className="small">{review.length} in Daily Review · {locked.length} awaiting confirmation</p>
      {active && same && <p className="hint">JobPilot continues with other eligible matches. It won’t repeat an attempt while a receipt is missing.</p>}
    </div>}
    {locked.map(row => <div key={row.key} className="agent-review" role="status"><strong>{label[row.state]} · {row.company} · {row.title}</strong>
      <p className="small">Check the employer receipt before taking any action. JobPilot will not retry this attempt.</p>
      <a className="small" href={import.meta.env.BASE_URL+'jobs/'+encodeURIComponent(row.jobId)}>View application details</a></div>)}
    <h3 className="card-title">Daily Review · {review.length}</h3>
    <div className="small" id="linkedin-review" tabIndex={-1}><strong>LinkedIn Easy Apply · {review.filter(row => handoffs.get(row.key)?.easyApply).length}</strong>
      <p className="hint">JobPilot checks for a verified employer form first. If LinkedIn is the only option, JobPilot prepares your details here and puts the job on hold for you to submit on LinkedIn.</p>
      <a href="https://www.linkedin.com/jobs/application-settings/" target="_blank" rel="noreferrer">Check LinkedIn’s saved answers and résumés</a>
      {ids.length > 0 && permitted && !found && <p role="status">This Easy Apply match is unavailable. It may have been handled already or no longer match your settings.</p>}
    </div>
    {!review.length && <span className="hint">{snapshot?'No pending questions for this account.':'Waiting for the private queue.'}</span>}
    {review.map(row => {
      const match = handoffs.get(row.key);
      if (match && policy) return <LinkedInReview key={row.key+row.updated} {...match} allowed={permitted}
        current={changes => {
          if (!permitted || !ready(uid)) return;
          const state = useStore.getState();
          const next = changes ? {...state, jobs:state.jobs.map(job=>job.id===row.jobId?{...job,...changes}:job)} : state;
          return linkedInReviews(next, rows, policy).get(row.key)?.job;
        }}/>;
      return <Review key={row.key+row.updated} row={row} deadline={deadlines.get(row.jobId)} allowed={permitted}
      saveLink={value => {
        if (!permitted || !policy || !ready(uid)) return false;
        const state = useStore.getState();
        const change = reviewedDestination(state,rows,policy,row,value);
        if (!change) return false;
        state.updateJob(change.id,{applyUrl:change.applyUrl,applicationUpdatedAt:new Date().toISOString()});
        return true;
      }}
      submit={answers => run(async () => {
        const state = useStore.getState();
        if (isLinkedInRow(row) || resolvedAlerts(state.jobs,[row]).has(row.key)) throw Error('Vacancy no longer needs review.');
        if (needsEmployerLink(row)) {
          const job = state.jobs.find(j=>j.id===row.jobId);
          if (!job || job.url !== row.url || employerLinkRequired(row.url) || job.applyUrl || emailApplication(row,job) || !ready(uid)) throw Error('Destination changed.');
          state.updateJob(job.id,{applyUrl:row.url,applicationUpdatedAt:new Date().toISOString()});
        }
        await queue.answer(row.key,answers);
      })}/>;
    })}
    {rows.length>0 && <details><summary>Automation activity · {rows.length}</summary>
      {rows.slice().reverse().map(row => {
        const resolution = resolved.get(row.key);
        const title = filtered.has(row.key) ? 'Filtered out' : !resolution && hidden.has(row.key) ? 'LinkedIn · set aside' : resolution === 'applied' ? 'Already applied' : resolution === 'dismissed' ? 'Dismissed' :
          resolution === 'superseded' ? 'Employer link found' : label[row.state];
        const detail = !resolution && hidden.has(row.key) ? 'No separate action needed. Check your settings, application history and other routes for this role.' : resolution === 'applied' ? 'The employer posting is already in your application history.' :
          resolution === 'superseded' ? 'Follow the employer entry for this vacancy. This earlier listing needs no action.' :
          resolution === 'dismissed' ? 'Original queue status · ' + label[row.state] + '. ' + row.reason : row.reason;
        return <p className="small" key={row.key}><strong>{title}</strong> · {row.company} · {row.title}<br/>{detail}</p>;
      })}</details>}
  </section>;
}
