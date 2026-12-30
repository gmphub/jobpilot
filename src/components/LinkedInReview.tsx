import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { hasPostingText } from '../lib/documentCv';
import { detectRemoteScope, scoreJob, italyRemoteEligibility } from '../lib/scoring';
import { waitForLocalSave, localSaveFailed } from '../lib/localWorkspace';
import { useStore } from '../store/useStore';
import { LinkedInAnswers } from './LinkedInAnswers';
import { toast } from './Toast';
import type { Job } from '../types';

// This component never contacts LinkedIn or calls the runner. A listing link
// and even a prepared PDF are not evidence of a submission.
export function LinkedInReview({ job, easyApply, allowed, current }: {
  job: Job; easyApply: boolean; allowed: boolean;
  current: (changes?: Partial<Job>) => Job | undefined;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const full = hasPostingText(job);
  const eligibility = italyRemoteEligibility(job);
  const uncertain = !eligibility.eligible || eligibility.reason === 'ok: remote signal';
  const stale = 'This job or your settings changed, or sync is pending. Check Daily Review again.';
  function capture() {
    const description = text.trim();
    const latest = current();
    if (!latest || hasPostingText(latest)) return setError(stale);
    if (description.length < 180 || description.length > 10000 || !hasPostingText({description}))
      return setError('Paste 180 to 10,000 characters from the job description.');
    const {scope, evidence} = detectRemoteScope(description, latest.location);
    const now = new Date().toISOString();
    const changes = {description, remoteScope:scope, remoteEvidence:evidence, capturedDescriptionAt:now};
    // An external destination or a geography change can disqualify this
    // route. Pasted instructions must never start another application.
    if (!current(changes)) return setError('The full description no longer matches your settings or points to a different application route. Nothing saved.');
    const store = useStore.getState();
    store.updateJob(job.id, {...changes, score:scoreJob({...latest,...changes},store.profile,store.profile),
      timeline:[...(latest.timeline || []),{id:'posting-'+now,date:now,label:'Saved LinkedIn job description'}]});
    setError(''); setText('');
  }
  async function record() {
    const latest = current();
    if (!latest || !confirm) return setError(stale);
    useStore.getState().markJobApplied(latest.id,{applicationUrl:latest.url});
    await waitForLocalSave();
    toast(localSaveFailed() ? 'Check sync before leaving. Local save failed.' : 'Recorded in Pipeline as a manual application.');
  }
  const id = easyApply && job.url.match(/^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,16})$/)?.[1];
  return <article id={id ? 'linkedin-'+id : undefined} tabIndex={id ? -1 : undefined} className="agent-review agent-linkedin" aria-label={job.title+' at '+job.company}>
    <div className="row-between wrap">
      <strong>{job.title} · {job.company}</strong>
      <span className="pill">{easyApply ? 'Easy Apply · from alert' : 'LinkedIn · check apply method'}</span>
    </div>
    <div className="small">{[job.location, job.score && job.score.total+'/100', full ? 'Full description' : 'Alert details only'].filter(Boolean).join(' · ')}</div>
    <p className="small">{uncertain && 'Check that you can work from Italy. '}
      {easyApply ? 'Check that Easy Apply is still offered.' : 'The alert did not confirm Easy Apply.'} Review and submit on LinkedIn.</p>
    <div className="row wrap">
      {allowed ? <a className="btn btn-primary btn-sm" href={job.url} rel="noreferrer" target="_blank"
        onClick={event => { if (!current()) {event.preventDefault(); setError(stale);} }}>
        Open LinkedIn job <ExternalLink size={13}/>
      </a> : <span className="hint">Waiting for the current workspace and authorization.</span>}
      {full && <a className="btn btn-ghost btn-sm" href={import.meta.env.BASE_URL+'cover-letter?document=letter&job='+encodeURIComponent(job.id)}
        target="_blank" rel="noreferrer">Tailor CV and letter</a>}
    </div>
    {easyApply && allowed && <LinkedInAnswers job={job} current={current}/>}
    {!full && <details>
      <summary>Paste the description to tailor your documents</summary>
      <label className="field small">Job description for {job.company}
        <textarea className="textarea" rows={5} value={text} onChange={event => {setText(event.target.value); setError('');}}/>
      </label>
      <button className="btn btn-sm" disabled={!allowed || !text.trim()} onClick={capture}>Check fit and save description</button>
    </details>}
    {confirm ? <div className="row wrap">
      <span className="small">Did LinkedIn confirm you applied to {job.company}?</span>
      <button className="btn btn-sm" disabled={!allowed} onClick={record}>Yes, record in Pipeline</button>
      <button className="btn btn-ghost btn-sm" onClick={()=>setConfirm(false)}>Cancel</button>
    </div> : <button className="btn btn-ghost btn-sm" disabled={!allowed} onClick={()=>setConfirm(true)}>I submitted on LinkedIn</button>}
    {error && <p role="alert">{error}</p>}
  </article>;
}
