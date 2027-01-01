import { Link } from 'react-router-dom';
import { AgentPanel } from '../components/AgentPanel';
import { Download, Play } from 'lucide-react';
import { useStore } from '../store/useStore';
import { useScan } from '../hooks/useScan';
import { JOB_BOARDS } from '../lib/constants';
import { ScheduledFeedHealth } from '../components/ScheduledFeedHealth';
import { formatDistanceToNow } from 'date-fns';

export function Automation() {
  const settings = useStore((state) => state.settings);
  const updateSettings = useStore((state) => state.updateSettings);
  const lastScan = useStore((state) => state.lastScan);
  const { run, busy } = useScan();

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">09 · Automation</div>
          <h1 className="page-title">
            Let the desk <em>work while you sleep.</em>
          </h1>
          <p className="page-lede">
            JobPilot is local-first, so unattended monitoring needs a runner you own. Two are supplied: an n8n workflow
            for a no-code routine and a GitHub Action that scans hourly and prepares a daily digest.
          </p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-ghost" to="/applications/settings">Apply settings</Link>
          <button className="btn" onClick={() => run()} disabled={busy}>
            <Play size={14} /> {busy ? 'Scanning…' : 'Scan now'}
          </button>
        </div>
      </header>

      <AgentPanel />

      {lastScan ? (
        <div className="card card-pad mb-16">
          <div className="row-between">
            <div>
              <div className="mono">Last manual scan</div>
              <div className="card-title">
                {lastScan.fetched} fetched · {lastScan.added} new
              </div>
            </div>
            <div className="mono">{formatDistanceToNow(new Date(lastScan.finishedAt), { addSuffix: true })}</div>
          </div>
          <div className="row wrap mt-16">
            {lastScan.sources.map((source) => (
              <div key={source.name} className="stack-sm">
                <span className={`pill ${source.status === 'ok' ? 'interview' : 'rejected'}`}>
                  {source.name} · {source.count}
                </span>
                {source.message ? <span className="hint">{source.message}</span> : null}
              </div>
            ))}
          </div>
          {!lastScan.fetched ? (
            <p className="hint mt-16">
              No listings were returned by the enabled sources. This can be a temporary API block or simply a quiet
              board; try again later or enable the scheduled GitHub Action/n8n runner.
            </p>
          ) : null}
          <ScheduledFeedHealth report={lastScan} />
        </div>
      ) : null}

      <div className="split-even">
        <section className="section">
          <div className="section-head">
            <span className="section-num">01</span>
            <h2 className="section-title">n8n workflow</h2>
            <span className="section-rule" />
          </div>
          <div className="card card-pad">
            <p className="small muted mb-16">
              Schedule → fetch three boards → normalise and score → filter → one email digest. Import the JSON into
              n8n, connect a Gmail account to the Gmail node that sends that digest, set <code>DIGEST_EMAIL</code>,
              activate. No code required. That Gmail account only sends the digest — it is not the mailbox the
              LinkedIn alert importer reads.
            </p>
            <div className="code mb-16">
              {`Import: n8n → Workflows → Import from file
Env:    DIGEST_EMAIL=you@example.com
Edit:   Filter node → score floor (default 40)`}
            </div>
            <div className="row wrap">
              <a className="btn btn-ghost" href={`${import.meta.env.BASE_URL}automation/n8n-workflow.json`} download="n8n-workflow.json">
                <Download size={14} /> Download workflow
              </a>
              <a className="btn btn-ghost" href="https://docs.n8n.io/" target="_blank" rel="noreferrer">
                n8n docs
              </a>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <span className="section-num">02</span>
            <h2 className="section-title">GitHub Action</h2>
            <span className="section-rule" />
          </div>
          <div className="card card-pad">
            <p className="small muted mb-16">
              The hourly scanner opens a pull request with a new <code>public/automation/jobs.json</code>.
              After validation and merge, Pages publishes that same file. The app reads only the published
              snapshot. The digest is available in the workflow summary and artifacts.
            </p>
            <div className="code mb-16">
              {`.github/workflows/job-scan.yml
public/automation/scan.mjs
→ PR: chore(data): scheduled feed snapshot  (auto-merges on green)
→ data/digest.md  (run summary)`}
            </div>
            <div className="row wrap">
              <a className="btn btn-ghost" href={`${import.meta.env.BASE_URL}automation/job-scan.yml`} download="job-scan.yml">
                <Download size={14} /> Workflow YAML
              </a>
              <a className="btn btn-ghost" href={`${import.meta.env.BASE_URL}automation/scan.mjs`} download="scan.mjs">
                <Download size={14} /> Scan script
              </a>
            </div>
          </div>
          <div className="card card-pad mt-16">
            <div className="mono mb-16">LinkedIn job alerts (Gmail)</div>
            <p className="small muted mb-16">
              The same hourly Action also reads your LinkedIn job-alert emails from a Gmail mailbox and adds those jobs
              to the scored feed. The importer has read-only email access. When the alert identifies Easy Apply,
              JobPilot can apply through a verified employer form. LinkedIn-only matches stay on hold in Daily Review.
            </p>
            <p className="small muted mb-16">
              It needs three repository secrets: <code>GMAIL_CLIENT_ID</code>, <code>GMAIL_CLIENT_SECRET</code> and{' '}
              <code>GMAIL_REFRESH_TOKEN</code>. Without them the importer is skipped silently. Production grants avoid the seven-day testing limit.
              Reconnect if Google rejects the token with <code>invalid_grant</code>.
            </p>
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
      </div>

      <section className="section">
        <div className="section-head">
          <span className="section-num">03</span>
          <h2 className="section-title">Bring the results back</h2>
          <span className="section-rule" />
        </div>
        <div className="card card-pad">
          <p className="small muted mb-16">
            Scan now checks the latest published snapshot and your enabled sources. The UTC time above
            shows when GitHub generated the snapshot. Pending changes appear only after validation,
            merge and deployment.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <span className="section-num">04</span>
          <h2 className="section-title">Digest preferences</h2>
          <span className="section-rule" />
        </div>
        <div className="card card-pad">
          <div className="form-grid">
            <div className="field">
              <label>Digest email</label>
              <input className="input" value={settings.digestEmail} onChange={(event) => updateSettings({ digestEmail: event.target.value })} />
            </div>
            <div className="field">
              <label>Score floor for digests</label>
              <input
                className="input"
                type="number"
                min={0}
                max={100}
                value={settings.minScore}
                onChange={(event) => updateSettings({ minScore: Number(event.target.value) })}
              />
            </div>
            <div className="field span-2">
              <label>Search terms used by the scanner</label>
              <input
                className="input"
                value={settings.searchTerms.join(', ')}
                onChange={(event) => updateSettings({ searchTerms: event.target.value.split(',').map((value) => value.trim()).filter(Boolean) })}
              />
            </div>
          </div>
          <p className="hint mt-16">
            The scanner uses its own keyword profile; edit <code>PROFILE</code> in your downloaded <code>scan.mjs</code> to
            match new skills or target titles.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <span className="section-num">05</span>
          <h2 className="section-title">Where the roles actually are</h2>
          <span className="section-rule" />
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Board</th>
              <th>Why it matters</th>
              <th>Access</th>
            </tr>
          </thead>
          <tbody>
            {JOB_BOARDS.map((board) => (
              <tr key={board.name}>
                <td>
                  <a href={board.url} target="_blank" rel="noreferrer" style={{ borderBottom: '1px solid var(--line-strong)' }}>
                    {board.name}
                  </a>
                </td>
                <td className="small muted">{board.note}</td>
                <td className="mono">{board.url.includes('linkedin') || board.url.includes('indeed') ? 'Assisted' : 'Direct'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint mt-16">
          For LinkedIn and Indeed, check the listing and submit on the site. JobPilot can help tailor your
          documents and track the outcome. A verified direct employer form can follow your automatic apply settings.
        </p>
      </section>
    </div>
  );
}
