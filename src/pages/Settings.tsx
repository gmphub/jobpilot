import { useRef, useState } from 'react';
import { Download, RotateCcw, Upload, Github, Loader2 } from 'lucide-react';
import { useStore, rescoreAll } from '../store/useStore';
import { downloadJson } from '../lib/export';
import { toast } from '../components/Toast';
import { SOURCE_DIRECTORY } from '../lib/sourceCatalog';

export function Settings() {
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const jobs = useStore((state) => state.jobs);
  const preps = useStore((state) => state.preps);
  const lastScan = useStore((state) => state.lastScan);
  const updateSettings = useStore((state) => state.updateSettings);
  const updateProfile = useStore((state) => state.updateProfile);
  const importState = useStore((state) => state.importState);
  const resetAll = useStore((state) => state.resetAll);
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [githubToken, setGithubToken] = useState(() => localStorage.getItem('github-gist-token') ?? '');
  const [githubGistId, setGithubGistId] = useState(() => localStorage.getItem('github-gist-id') ?? '');
  const [syncStatus, setSyncStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [syncMessage, setSyncMessage] = useState('');

  function exportAll() {
    downloadJson(`jobpilot-backup-${new Date().toISOString().slice(0, 10)}.json`, {
      version: 1,
      exportedAt: new Date().toISOString(),
      profile,
      jobs,
      preps,
      settings,
      lastScan
    });
    toast('Backup downloaded');
  }

  async function importAll(file: File) {
    try {
      const data = JSON.parse(await file.text());
      importState(data);
      setTimeout(rescoreAll, 50);
      toast('Backup restored');
    } catch (error) {
      toast(error instanceof Error ? `Restore failed: ${error.message}` : 'Restore failed');
    }
  }

  async function pushToGist() {
    if (!githubToken.trim()) {
      toast('Enter your GitHub token first');
      return;
    }
    setSyncStatus('loading');
    setSyncMessage('Pushing to GitHub Gist…');
    try {
      const state = {
        version: 1,
        exportedAt: new Date().toISOString(),
        profile,
        jobs,
        preps,
        settings,
        lastScan
      };
      const body = {
        description: 'JobPilot backup',
        public: false,
        files: {
          'jobpilot-backup.json': {
            content: JSON.stringify(state, null, 2)
          }
        }
      };
      let gistId = githubGistId.trim();
      let url = gistId ? `https://api.github.com/gists/${gistId}` : 'https://api.github.com/gists';
      let method = gistId ? 'PATCH' : 'POST';
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${githubToken.trim()}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.message ?? `HTTP ${response.status}`);
      }
      const data = await response.json();
      if (!gistId) {
        setGithubGistId(data.id);
        localStorage.setItem('github-gist-id', data.id);
      }
      setSyncStatus('success');
      setSyncMessage(`Pushed to Gist ${data.id.slice(0, 8)}…`);
      toast('Pushed to GitHub');
    } catch (error) {
      setSyncStatus('error');
      setSyncMessage(error instanceof Error ? error.message : 'Push failed');
      toast(error instanceof Error ? error.message : 'Push failed');
    }
  }

  async function pullFromGist() {
    if (!githubToken.trim() || !githubGistId.trim()) {
      toast('Enter token and Gist ID first');
      return;
    }
    setSyncStatus('loading');
    setSyncMessage('Pulling from GitHub Gist…');
    try {
      const response = await fetch(`https://api.github.com/gists/${githubGistId.trim()}`, {
        headers: {
          Authorization: `Bearer ${githubToken.trim()}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        }
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.message ?? `HTTP ${response.status}`);
      }
      const data = await response.json();
      const file = data.files?.['jobpilot-backup.json'];
      if (!file) throw new Error('No backup file in Gist');
      const imported = JSON.parse(file.content);
      importState(imported);
      setTimeout(rescoreAll, 50);
      setSyncStatus('success');
      setSyncMessage(`Pulled from Gist ${githubGistId.slice(0, 8)}…`);
      toast('Pulled from GitHub');
    } catch (error) {
      setSyncStatus('error');
      setSyncMessage(error instanceof Error ? error.message : 'Pull failed');
      toast(error instanceof Error ? error.message : 'Pull failed');
    }
  }

  function saveToken() {
    localStorage.setItem('github-gist-token', githubToken);
    toast('Token saved');
  }

  function saveGistId() {
    localStorage.setItem('github-gist-id', githubGistId);
    toast('Gist ID saved');
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">08 · Settings</div>
          <h1 className="page-title">
            Your desk, <em>your rules.</em>
          </h1>
          <p className="page-lede">
            Identity, sources, appearance and data. Everything is stored locally; the only network calls are the job
            boards you enable.
          </p>
        </div>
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
                <input className="input" value={profile.name} onChange={(event) => updateProfile({ name: event.target.value })} />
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
              <div className="field">
                <label>Digest email</label>
                <input className="input" value={settings.digestEmail} onChange={(event) => updateSettings({ digestEmail: event.target.value })} />
              </div>
            </div>
            <p className="hint mt-16">Edit the full CV, skills and experience in the CV studio.</p>
          </section>

          <section className="card card-pad">
            <div className="section-head">
              <span className="section-num">02</span>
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
            </div>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span>Show roles whose remote scope is unclear</span>
              <input type="checkbox" checked={settings.includeUnknownRemote} onChange={(event) => updateSettings({ includeUnknownRemote: event.target.checked })} />
            </label>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span><strong>Automatic scanning</strong><br /><span className="hint">Scan on launch and every 30 minutes while open</span></span>
              <input type="checkbox" checked={settings.scanOnOpen} onChange={(event) => updateSettings({ scanOnOpen: event.target.checked })} />
            </label>
            <label className="row-between small mt-16" style={{ cursor: 'pointer' }}>
              <span><strong>Daily unattended scan</strong><br /><span className="hint">Runs at 08:00 Europe/Rome even when this app is closed</span></span>
              <input type="checkbox" checked={settings.dailyScanEnabled} onChange={(event) => updateSettings({ dailyScanEnabled: event.target.checked })} />
            </label>
            <div className="form-grid mt-16">
              <div className="field"><label>Daily scan time</label><input className="input" type="time" value={settings.dailyScanTime} onChange={(event) => updateSettings({ dailyScanTime: event.target.value })} /></div>
              <label className="row small" style={{ alignItems: 'center', cursor: 'pointer' }}><input type="checkbox" checked={settings.notifyOnNewJobs} onChange={(event) => updateSettings({ notifyOnNewJobs: event.target.checked })} /> Notify only when new eligible roles are found</label>
            </div>
            <p className="hint mt-16">The durable daily schedule is active. Notifications arrive in this task; the local popup appears when the app is open.</p>
          </section>

          <section className="card card-pad">
            <div className="section-head">
              <span className="section-num">03</span>
              <h2 className="section-title">Source directory</h2>
              <span className="section-rule" />
            </div>
            <p className="hint mb-16">
              Automatic scanning is used only where a public feed is verified. Other boards open at their root or remote-job search page, including login-required sources.
            </p>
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
              <span className="section-num">04</span>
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
              Your CV, applications and notes live in this browser's local storage. No account, no server, no
              analytics. Job descriptions come from the boards you enable; nothing about you is sent to them.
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
            <div className="section-head">
              <span className="section-num">05</span>
              <h2 className="section-title">GitHub Sync</h2>
              <span className="section-rule" />
            </div>
            <p className="small muted mb-16">
              Push your local workspace (jobs, feedback, CVs, settings) to a private GitHub Gist.
              Pull to restore on another device. Token never leaves this browser.
            </p>
            <div className="stack-sm">
              <div className="field">
                <label>GitHub Personal Access Token</label>
                <input
                  className="input"
                  type="password"
                  placeholder="ghp_… (gist scope)"
                  value={githubToken}
                  onChange={(event) => setGithubToken(event.target.value)}
                  aria-label="GitHub PAT with gist scope"
                />
                <div className="row mt-8">
                  <button className="btn btn-ghost btn-sm" onClick={saveToken}>
                    <Github size={12} /> Save token
                  </button>
                  {githubToken && <span className="small muted">Token stored locally</span>}
                </div>
              </div>
              <div className="field">
                <label>Gist ID (optional — auto-created on first push)</label>
                <input
                  className="input"
                  placeholder="abc123…"
                  value={githubGistId}
                  onChange={(event) => setGithubGistId(event.target.value)}
                  aria-label="GitHub Gist ID"
                />
                <div className="row mt-8">
                  <button className="btn btn-ghost btn-sm" onClick={saveGistId}>
                    <Github size={12} /> Save Gist ID
                  </button>
                  {githubGistId && <span className="small muted">Gist ID stored locally</span>}
                </div>
              </div>
            </div>
            <div className="row wrap mt-16">
              <button
                className="btn"
                onClick={pushToGist}
                disabled={syncStatus === 'loading' || !githubToken.trim()}
              >
                {syncStatus === 'loading' ? <Loader2 size={13} className="spin" /> : <Upload size={13} />}
                Push to GitHub
              </button>
              <button
                className="btn btn-ghost"
                onClick={pullFromGist}
                disabled={syncStatus === 'loading' || !githubToken.trim() || !githubGistId.trim()}
              >
                {syncStatus === 'loading' ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                Pull from GitHub
              </button>
            </div>
            {syncMessage && (
              <p className={`small mt-8 ${syncStatus === 'success' ? 'success' : syncStatus === 'error' ? 'error' : 'muted'}`}>
                {syncMessage}
              </p>
            )}
            <details className="small muted mt-16">
              <summary>How to get a token</summary>
              <ol className="stack-sm mt-8" style={{ paddingLeft: 20 }}>
                <li>Go to <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens</a></li>
                <li>Name it "JobPilot Sync", set expiration, select <strong>Gists</strong> permission (Read & Write)</li>
                <li>Generate token, copy it, paste above</li>
              </ol>
            </details>
          </section>

          <section className="card card-pad mt-16">
            <div className="mono mb-16">Form autofill</div>
            <p className="small muted mb-16">
              Copy this bookmarklet, save it as a browser bookmark, then click it on an Ashby/Greenhouse/Lever form to fill common fields.
            </p>
            <button
              className="btn btn-ghost"
              onClick={() => {
                const d = {
                  name: profile.name,
                  email: profile.email,
                  phone: profile.phone,
                  location: profile.location,
                  linkedin: profile.linkedin?.startsWith('http') ? profile.linkedin : `https://${profile.linkedin}`
                };
                const code = `javascript:(()=>{const d=${JSON.stringify(d)};const set=(el,val)=>{if(!el||!val)return;const p=el.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;const s=Object.getOwnPropertyDescriptor(p,'value')?.set;if(s)s.call(el,val);else el.value=val;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}));};const by=(rx)=>[...document.querySelectorAll('input,textarea')].find(e=>rx.test(((e.name||'')+' '+(e.id||'')+' '+(e.placeholder||'')+' '+(e.getAttribute('aria-label')||'')+' '+(Array.from(e.labels||[]).map(l=>l.textContent).join(' '))).toLowerCase()));set(by(/full.?name|^name|first.?last|your.?name/),d.name);set(by(/e.?mail/),d.email);set(by(/phone|mobile|tel/),d.phone);set(by(/location|city|where.*based|current.*location/),d.location);set(by(/linkedin/),d.linkedin);alert('JobPilot filled common fields. Review before submitting.');})();`;
                navigator.clipboard.writeText(code).then(() => toast('Autofill bookmarklet copied')).catch(() => toast('Could not copy'));
              }}
            >
              Copy autofill bookmarklet
            </button>
            <p className="hint mt-8">It only fills fields on the page you click it on. Nothing is submitted automatically.</p>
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
            <p className="hint">Version 1.0 · local-first · no telemetry</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
