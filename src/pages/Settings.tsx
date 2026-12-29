import { AUTO_DRAFT_DEFAULT_MIN_SCORE } from '../lib/autoDraft';
import { standingAnswersOf } from '../lib/standingAnswers';
import { Link } from 'react-router-dom';
import { useRef, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { useStore, rescoreAll } from '../store/useStore';
import { buildBackupPayload } from '../lib/backup';
import { downloadJson } from '../lib/export';
import { buildAutofillBookmarklet } from '../lib/bookmarklet';
import { toast } from '../components/Toast';
import { SOURCE_DIRECTORY } from '../lib/sourceCatalog';
import { DEFAULT_SOURCE_RELAY_URL, ADZUNA_ATTRIBUTION_URL, readAdzunaCredentials, saveAdzunaCredentials } from '../lib/sources';
import { ScheduledFeedHealth } from '../components/ScheduledFeedHealth';

export function Settings() {
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const standing = standingAnswersOf(settings);
  const jobs = useStore((state) => state.jobs);
  const preps = useStore((state) => state.preps);
  const lastScan = useStore((state) => state.lastScan);
  const updateSettings = useStore((state) => state.updateSettings);
  const updateProfile = useStore((state) => state.updateProfile);
  const importState = useStore((state) => state.importState);
  const resetAll = useStore((state) => state.resetAll);
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  // Adzuna credentials live in localStorage only; the draft never leaves this page.
  const [adzunaDraft, setAdzunaDraft] = useState({ appId: '', appKey: '' });
  const [adzunaConfigured, setAdzunaConfigured] = useState(() => Boolean(readAdzunaCredentials()));

  // LinkedIn alert importer health, taken from the same scheduled-feed snapshot the
  // health table reads — no extra fetch.
  const linkedInAlert = lastScan?.scheduledFeed?.sources.find((source) => source.name === 'LinkedIn alert');


  function exportAll() {
    downloadJson(`jobpilot-backup-${new Date().toISOString().slice(0, 10)}.json`, buildBackupPayload());
    toast('Backup downloaded');
  }

  async function importAll(file: File) {
    try {
      const data = JSON.parse(await file.text());
      if (!window.confirm('Restoring replaces your current jobs, drafts and other included data. Restored profile and settings changes will sync to your other devices when connected. Export a fresh backup first. Continue?')) return;
      importState(data);
      setTimeout(rescoreAll, 50);
      toast('Backup restored');
    } catch (error) {
      toast(error instanceof Error ? `Restore failed: ${error.message}` : 'Restore failed');
    }
  }


  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">10 · Settings</div>
          <h1 className="page-title">
            Your desk, <em>your rules.</em>
          </h1>
          <p className="page-lede">
            Identity, sources, appearance and data. Your workspace syncs privately through your Firebase account when you sign in.
          </p>
        </div>
        <Link className="btn btn-ghost" to="/applications/settings">Apply settings</Link>
      </header>

      <div className="split">
        <div className="stack">
          <section className="card card-pad">
            <div className="section-head">
              <span className="section-num">01</span>
              <h2 className="section-title">Identity</h2>
              <span className="section-rule" />
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Name</label>
                <input className="input" value={profile.name} onChange={(event) => updateProfile({ name: event.target.value, firstName: "", lastName: "" })} />
              </div>
              <div className="field">
                <label>Email</label>
                <input className="input" value={profile.email} onChange={(event) => updateProfile({ email: event.target.value })} />
              </div>
              <div className="field">
                <label>Phone</label>
                <input className="input" value={profile.phone} onChange={(event) => updateProfile({ phone: event.target.value })} />
              </div>
              <div className="field">
                <label>Location</label>
                <input className="input" value={profile.location} onChange={(event) => updateProfile({ location: event.target.value })} />
              </div>
              <div className="field">
                <label>Timezone</label>
                <input className="input" value={profile.timezone} onChange={(event) => updateProfile({ timezone: event.target.value })} />
              </div>
              {([
                ['previousEmployer','Current or previous employer'], ['firstName','First name'], ['lastName','Last name'], ['street','Street address'],
                ['addressLine2','Address line 2'], ['city','City'], ['province','State or province'],
                ['postalCode','Postal code'], ['country','Country'], ['portfolio','Portfolio URLs in order (separate with ·)'], ['linkedin','LinkedIn URL']
              ] as const).map(([key,label]) => (
                <div key={key} className="field">
                  <label htmlFor={'identity-'+key}>{label}</label>
                  <input id={'identity-'+key} className="input" value={profile[key] ?? ''} onChange={(event) => {
                    const value = event.target.value;
                    const first = key==='firstName' ? value : profile.firstName;
                    const last = key==='lastName' ? value : profile.lastName;
                    updateProfile({[key]:value, ...((key==='firstName'||key==='lastName') && first?.trim() && last?.trim()
                      ? {name:first.trim()+' '+last.trim(),verifiedName:true} : {})});
                  }} />
                </div>
              ))}
              <div className="field">
                <label>Digest email</label>
                <input className="input" value={settings.digestEmail} onChange={(event) => updateSettings({ digestEmail: event.target.value })} />
              </div>
            </div>
            <p className="hint mt-16">Edit the full CV, skills and experience in the CV studio.</p>
          </section>

          <section className="card card-pad">
            <div className="section-head">
              <span className="section-num">03</span>
              <h2 className="section-title">Sources</h2>
              <span className="section-rule" />
            </div>
            <div className="stack-sm">
              {Object.keys(settings.enabledSources).map((source) => (
                <label key={source} className="row-between small" style={{ cursor: 'pointer' }}>
                  <span>{source}</span>
                  <input
                    type="checkbox"
                    checked={settings.enabledSources[source]}
                    onChange={(event) => updateSettings({ enabledSources: { ...settings.enabledSources, [source]: event.target.checked } })}
                  />
                </label>
              ))}
            </div>
            <div className="field mt-16">
              <label>Minimum score shown by default</label>
              <input
                className="input"
                type="number"
                min={0}
                max={100}
                value={settings.minScore}
                onChange={(event) => updateSettings({ minScore: Number(event.target.value) })}
              />
              <p className="hint">Filters out roles scoring below your relevance threshold. The default is 40% to reduce unrelated listings; lower it only if you want a broader search.</p>
            </div>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span>Show roles whose remote scope is unclear</span>
              <input type="checkbox" checked={settings.includeUnknownRemote} onChange={(event) => updateSettings({ includeUnknownRemote: event.target.checked })} />
            </label>
            <div className="field mt-16">
              <label>Adzuna app ID (optional source)</label>
              <input
                className="input"
                value={adzunaDraft.appId}
                placeholder={adzunaConfigured ? 'Configured — enter a new app ID to replace' : 'Your Adzuna app_id'}
                onChange={(event) => setAdzunaDraft({ ...adzunaDraft, appId: event.target.value })}
              />
            </div>
            <div className="field">
              <label>Adzuna app key</label>
              <input
                className="input"
                type="password"
                autoComplete="off"
                value={adzunaDraft.appKey}
                placeholder={adzunaConfigured ? 'Configured — enter a new app key to replace' : 'Your Adzuna app_key'}
                onChange={(event) => setAdzunaDraft({ ...adzunaDraft, appKey: event.target.value })}
              />
            </div>
            <div className="row-between">
              <button className="btn btn-ghost btn-sm" onClick={() => {
                saveAdzunaCredentials(adzunaDraft);
                setAdzunaDraft({ appId: '', appKey: '' });
                setAdzunaConfigured(Boolean(readAdzunaCredentials()));
                toast('Adzuna credentials saved in this browser only');
              }}>Save</button>
              <button className="btn btn-ghost btn-sm" onClick={() => {
                saveAdzunaCredentials(undefined);
                setAdzunaDraft({ appId: '', appKey: '' });
                setAdzunaConfigured(false);
                toast('Adzuna credentials cleared');
              }}>Clear</button>
              <span className="hint">{adzunaConfigured ? 'Configured — stored in this browser only' : 'Not configured'}</span>
            </div>
            <p className="hint">Stored only in this browser: never synced, backed up or logged. Jobs by <a href={ADZUNA_ATTRIBUTION_URL} target="_blank" rel="noreferrer">Adzuna</a>. Free personal-search tier; enable the Adzuna source above once configured.</p>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span><strong>Automatic scanning</strong><br /><span className="hint">Scan on launch and every 30 minutes while open</span></span>
              <input type="checkbox" checked={settings.scanOnOpen} onChange={(event) => updateSettings({ scanOnOpen: event.target.checked })} />
            </label>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span><strong>Browser notifications</strong><br /><span className="hint">Notify when a scan finds new eligible roles; scanning itself runs every hour via the scheduled Action and on demand here.</span></span>
              <input type="checkbox" checked={settings.notifyOnNewJobs} onChange={(event) => {
                const enabled = event.target.checked;
                if (enabled && typeof Notification !== 'undefined') {
                  if (Notification.permission === 'denied') {
                    toast('Notifications are blocked for this site — enable them in the browser’s site settings');
                    return;
                  }
                  if (Notification.permission === 'default') {
                    Notification.requestPermission().then((permission) => {
                      updateSettings({ notifyOnNewJobs: permission === 'granted' });
                      if (permission === 'granted') toast('Notifications enabled');
                      else toast('Notifications were not allowed');
                    });
                    return;
                  }
                }
                updateSettings({ notifyOnNewJobs: enabled });
              }} />
            </label>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span><strong>Auto-draft cover letters</strong><br /><span className="hint">After each scan, write a first-draft letter for strong matches (score {settings.autoDraftMinScore ?? AUTO_DRAFT_DEFAULT_MIN_SCORE}+) that have a real job description. Never overwrites a letter you wrote and never submits anything; review before use.</span></span>
              <input type="checkbox" checked={settings.autoDraftLetters !== false} onChange={(event) => updateSettings({ autoDraftLetters: event.target.checked })} />
            </label>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span><strong>Send a tailored, ATS-safe CV</strong><br /><span className="hint">For direct employer forms, attach a one-column PDF tailored to the job (built from your master CV) instead of the stored original. CVs that are not confirmed to match their own structured content always send their real PDF.</span></span>
              <input type="checkbox" checked={settings.attachTailoredCv !== false} onChange={(event) => updateSettings({ attachTailoredCv: event.target.checked })} />
            </label>
              <div className="mt-16">
                <strong>Extension preferences</strong>
                <label className="row-between small mt-8">Remote only · decline relocation
                  <input type="checkbox" checked={profile.formPreferences?.remoteOnly??profile.remoteOnly} onChange={e=>updateProfile({formPreferences:{...profile.formPreferences,remoteOnly:e.target.checked}})}/>
                </label>
                <label className="row-between small mt-8">Decline demographic questions when the form offers that choice
                  <input type="checkbox" checked={!!profile.formPreferences?.declineDemographics} onChange={e=>updateProfile({formPreferences:{...profile.formPreferences,declineDemographics:e.target.checked}})}/>
                </label>
                {(['IT','GB','DE','FR','ES','CA'] as const).map(country=><div key={country} className="mt-8">{(['authorisation','sponsorship'] as const).map(field=>
                  <label key={field} className="row-between small">{country} · {field==='authorisation'?'Authorized to work':'Requires sponsorship'}
                    <select className="select" value={profile.countryAnswers?.[country]?.[field]||''} onChange={e=>updateProfile({countryAnswers:{...profile.countryAnswers,[country]:{...profile.countryAnswers?.[country],[field]:e.target.value||undefined}}})}>
                      <option value="">Review</option><option>Yes</option><option>No</option>
                    </select>
                  </label>)}</div>)}
              </div>
            <div id="standing"  className="mt-16">
              <strong>Standing answers</strong>
              <p className="hint mt-8">Country-specific answers apply only to the named country. Leave an answer blank to review it on the form.</p>
              <label className="row-between small mt-8" style={{ cursor: 'pointer' }}>
                <span>Accept confirmed remote roles covering Italy<br /><span className="hint">Country-limited and on-site jobs are always blocked.</span></span>
                <input type="checkbox" checked={standing.locationEligibility === 'pass'} onChange={(event) => updateSettings({ standingAnswers: { ...standing, locationEligibility: event.target.checked ? 'pass' : 'ask' } })} />
              </label>
              <label className="row-between small mt-8">
                <span>US work authorization</span>
                <select className="select" value={standing.workAuthorisation} onChange={(event) => updateSettings({ standingAnswers: { ...standing, workAuthorisation: event.target.value as 'yes' | 'no' | 'ask' } })}>
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                  <option value="ask">Ask me each time</option>
                </select>
              </label>
              <label className="row-between small mt-8" style={{ cursor: 'pointer' }}>
                <span>I need US visa sponsorship</span>
                <input type="checkbox" checked={standing.sponsorshipRequired} onChange={(event) => updateSettings({ standingAnswers: { ...standing, sponsorshipRequired: event.target.checked } })} />
              </label>
              <label className="row-between small mt-8" style={{ cursor: 'pointer' }}>
                <span>Apply even when no salary is stated<br /><span className="hint">The employer form still asks about expectations and you review it before Submit.</span></span>
                <input type="checkbox" checked={standing.salaryNotStated === 'proceed'} onChange={(event) => updateSettings({ standingAnswers: { ...standing, salaryNotStated: event.target.checked ? 'proceed' : 'ask' } })} />
              </label>
              <label className="row-between small mt-8" style={{ cursor: 'pointer' }}>
                <span>Available to start immediately<br /><span className="hint">Answers the availability/notice-period check and the form question with full availability.</span></span>
                <input type="checkbox" checked={standing.availability !== 'ask'} onChange={(event) => updateSettings({ standingAnswers: { ...standing, availability: event.target.checked ? 'immediate' : 'ask' } })} />
              </label>
            </div>
            <p className="hint mt-16">The feed refreshes every hour via GitHub Actions; the scheduled digest lands by email when SMTP is configured in the workflow.</p>
            <ScheduledFeedHealth report={lastScan} />
            <div className="card card-pad mt-16">
              <div className="mono mb-16">LinkedIn job alerts (Gmail)</div>
              <p className="small muted mb-16">
                The hourly Action also imports your LinkedIn job-alert emails from a Gmail mailbox into this feed,
                read-only (<code>gmail.readonly</code>) and without opening LinkedIn. It needs the{' '}
                <code>GMAIL_CLIENT_ID</code>, <code>GMAIL_CLIENT_SECRET</code> and <code>GMAIL_REFRESH_TOKEN</code>{' '}
                repository secrets.
              </p>
              {linkedInAlert?.status === 'error' ? (
                <p className="small muted mb-16">
                  <strong>Last scheduled scan:</strong> {linkedInAlert.message ?? 'the importer errored.'} Reconnect only if Google rejected the token.
                </p>
              ) : linkedInAlert ? (
                <p className="small muted mb-16">
                  Last scheduled scan read the alerts
                  {typeof linkedInAlert.emails === 'number' ? ` from ${linkedInAlert.emails} emails` : ''}
                  {typeof linkedInAlert.entries === 'number' ? ` and added ${linkedInAlert.entries} jobs` : ''}. No action needed.
                </p>
              ) : (
                <p className="small muted mb-16">
                  The latest scheduled-feed report does not mention this importer, so its state is unknown here. Check the next scheduled scan.
                </p>
              )}
              <div className="code mb-16">
                {`GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... node scripts/gmail-refresh-token.mjs
gh secret set GMAIL_REFRESH_TOKEN
gh variable set GMAIL_TOKEN_MINTED_ON --body "$(date +%F)"`}
              </div>
              <div className="row wrap">
                <a
                  className="btn btn-ghost btn-sm"
                  href="https://github.com/gmphub/jobpilot/blob/main/docs/linkedin-alerts.md"
                  target="_blank"
                  rel="noreferrer"
                >
                  Setup docs
                </a>
              </div>
            </div>
          </section>

          <section className="card card-pad">
            <div className="section-head">
              <span className="section-num">04</span>
              <h2 className="section-title">Source directory</h2>
              <span className="section-rule" />
            </div>
            <p className="hint mb-16">
              Automatic scanning is used only where a public feed is verified. Other boards open at their root or remote-job search page, including login-required sources.
            </p>
            <div className="field mb-16">
              <label htmlFor="relay-url">Source relay URL (Himalayas · eLearning Industry · HigherEdJobs · TES)</label>
              <input
                id="relay-url"
                className="input"
                type="url"
                placeholder={DEFAULT_SOURCE_RELAY_URL}
                value={settings.proxyUrl}
                onChange={(event) => updateSettings({ proxyUrl: event.target.value.trim() })}
                aria-label="Source relay URL"
                spellCheck={false}
              />
              <p className="hint mt-8">
                These sources are blocked by CORS for direct browser calls, so scans fetch them through the relay.
                The built-in JobPilot relay is used automatically when this field is blank. Enter a different relay URL only to override it. The override syncs to every signed-in browser via your Firebase workspace.
              </p>
            </div>
            <div className="stack-sm">
              {SOURCE_DIRECTORY.map((source) => (
                <div key={source.name} className="card card-pad">
                  <div className="row-between">
                    <div>
                      <div className="mono">{source.name}</div>
                      <div className="small muted mt-8">{source.description}</div>
                    </div>
                    <span className="tag">{source.access === 'automatic' ? 'Automatic' : source.access === 'login-required' ? 'Login' : source.access === 'not-a-job-source' ? 'Directory' : 'Open link'}</span>
                  </div>
                  <div className="row wrap mt-12">
                    <a className="btn btn-ghost btn-sm" href={source.rootUrl} target="_blank" rel="noreferrer">
                      Root site
                    </a>
                    <a className="btn btn-ghost btn-sm" href={source.jobsUrl} target="_blank" rel="noreferrer">
                      Remote jobs
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card card-pad">
            <div className="section-head">
              <span className="section-num">05</span>
              <h2 className="section-title">Appearance</h2>
              <span className="section-rule" />
            </div>
            <div className="row wrap">
              {(['light', 'dark', 'system'] as const).map((theme) => (
                <button key={theme} className={`chip ${settings.theme === theme ? 'on' : ''}`} onClick={() => updateSettings({ theme })}>
                  {theme}
                </button>
              ))}
            </div>
          </section>
        </div>

        <aside className="detail-aside">
          <section className="card card-pad">
            <div className="mono mb-16">Data & privacy</div>
            <p className="small muted mb-16">
              Firebase syncs your profile, applications, notes and extracted CV text. CV uploads also send original files to Cloudflare R2. Clearing browser storage leaves cloud copies intact.
            </p>
            <div className="stack-sm">
              <div className="row-between small">
                <span className="muted">Jobs stored</span>
                <span className="mono">{jobs.length}</span>
              </div>
              <div className="row-between small">
                <span className="muted">Interview preps</span>
                <span className="mono">{Object.keys(preps).length}</span>
              </div>
              <div className="row-between small">
                <span className="muted">Last scan</span>
                <span className="mono">{lastScan ? new Date(lastScan.finishedAt).toLocaleDateString('en-GB') : '—'}</span>
              </div>
            </div>
            <div className="row wrap mt-16">
              <button className="btn btn-ghost btn-sm" onClick={exportAll}>
                <Download size={13} /> Export backup
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>
                <Upload size={13} /> Restore
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // Allow choosing the same backup again after cancellation or an error.
                  event.currentTarget.value = '';
                  if (file) importAll(file);
                }}
              />
            </div>
            <hr className="hairline" style={{ margin: '18px 0' }} />
            {confirmReset ? (
              <div className="stack-sm">
                <p className="small">This deletes every job, note and tailored document in this browser. Export a backup first.</p>
                <div className="row">
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      resetAll();
                      setConfirmReset(false);
                      toast('Workspace reset');
                    }}
                  >
                    <RotateCcw size={12} /> Yes, reset
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(true)}>
                <RotateCcw size={13} /> Reset workspace
              </button>
            )}
          </section>


          <section className="card card-pad mt-16">
            <div className="mono mb-16">Form autofill</div>
            <p className="small muted mb-16">
              Copy this bookmarklet, save it as a browser bookmark, then click it on an Ashby/Greenhouse/Lever form to fill common fields.
            </p>
            <button
              className="btn btn-ghost"
              onClick={() => {
                const code = buildAutofillBookmarklet(profile);
                navigator.clipboard.writeText(code).then(() => toast('Autofill bookmarklet copied')).catch(() => toast('Could not copy'));
              }}
            >
              Copy autofill bookmarklet
            </button>
            <p className="hint mt-8">
              Generic version: fills name, email, phone, location and LinkedIn on a supported form.
            </p>
          </section>

          <section className="card card-pad mt-16">
            <div className="mono mb-16">Install</div>
            <p className="small muted mb-16">
              <strong>macOS:</strong> open JobPilot in Chrome or Edge and choose “Install gmp JobPilot” from the address
              bar, or File → Save as app in Safari 17+.
            </p>
            <p className="small muted mb-16">
              <strong>Android:</strong> open in Chrome, tap the three-dot menu and choose “Add to Home screen”. The app
              then runs full-screen and works offline for everything except live scans.
            </p>
            <p className="hint">Version 1.1 · local-first · optional Firebase sync · no telemetry</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
