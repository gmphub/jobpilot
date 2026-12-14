import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import type { ScanReport } from '../types';

const STALE_HOURS = 30;

/**
 * Health of the hourly scheduled feed (GitHub Action). Shows each source the
 * action pulled and, most importantly, flags when the LinkedIn alerts Gmail
 * token has expired — refresh tokens die every 7 days while the OAuth app is
 * in Testing, and re-minting is a one-consent-click job.
 */
export function ScheduledFeedHealth({ report }: { report?: ScanReport }) {
  const feed = report?.scheduledFeed;
  if (!feed || feed.sources.length === 0) return null;

  const generatedAt = feed.generatedAt ? new Date(feed.generatedAt) : null;
  const ageHours = generatedAt ? (Date.now() - generatedAt.getTime()) / 3_600_000 : null;
  const stale = ageHours !== null && ageHours > STALE_HOURS;
  const linkedIn = feed.sources.find((source) => source.name === 'LinkedIn alert');
  const tokenExpired = linkedIn?.status === 'error';

  return (
    <div className="mt-16">
      <div className="mono mb-8">
        Scheduled feed (hourly GitHub Action){' '}
        {generatedAt ? `· updated ${formatDistanceToNow(generatedAt, { addSuffix: true })}` : ''}
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Source</th>
            <th>Status</th>
            <th className="right">Listings</th>
          </tr>
        </thead>
        <tbody>
          {feed.sources.map((source) => (
            <tr key={source.name}>
              <td>
                <Link to={`/feed?source=${encodeURIComponent(source.name)}`}>{source.name}</Link>
              </td>
              <td>
                <span className={`pill ${source.status === 'ok' ? 'interview' : 'rejected'}`}>
                  {source.status === 'ok' ? 'ok' : 'expired'}
                </span>
              </td>
              <td className="right">{source.count ?? source.entries ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {tokenExpired && (
        <p className="hint mt-8" style={{ color: 'var(--danger, #e5484d)' }}>
          <strong>LinkedIn alerts token expired.</strong> The Gmail refresh token dies every 7 days while the Google app is in Testing.
          Ask your agent to re-mint it (one consent click) — the command is <code>scripts/gmail-refresh-token.mjs</code>.
        </p>
      )}
      {!tokenExpired && stale && (
        <p className="hint mt-8">
          Scheduled feed is stale (last update older than {STALE_HOURS}h) — the job-scan workflow may be failing; check the Actions tab.
        </p>
      )}
    </div>
  );
}