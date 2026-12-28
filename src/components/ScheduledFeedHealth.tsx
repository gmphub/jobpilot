import { needsGmailReconnect } from '../lib/sourceHealth';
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
  const reconnectGmail = needsGmailReconnect(linkedIn);
  // Jobs of this source that reached the app, from the scan report's per-source
  // rows. Kept separate from what the feed reported: LinkedIn parses listings
  // out of alert emails and only some of them survive into the published feed.
  const inAppBySource = new Map<string, number>();
  for (const row of report?.sources ?? []) {
    // Reports written before per-source rows existed carry no count: treat that
    // as unknown rather than as zero.
    if (typeof row.visibleCount !== 'number') continue;
    inAppBySource.set(row.name, (inAppBySource.get(row.name) ?? 0) + row.visibleCount);
  }

  /** What the source reported for the run, plus the app count when it differs. */
  const listingCount = (source: { name: string; count?: number; entries?: number; unknownRemoteCount?: number }) => {
    const reported = source.count ?? source.entries;
    const inApp = inAppBySource.get(source.name);
    const parts: string[] = [];
    if (reported !== undefined) parts.push(`${reported} fetched`);
    if ((source.unknownRemoteCount ?? 0) > 0) parts.push(`${source.unknownRemoteCount} unknown geography`);
    if (inApp !== undefined) parts.push(`${inApp} matched at scan time`);
    return parts.length ? parts.join(' · ') : '—';
  };

  return (
    <div className="mt-16">
      <div className="mono mb-8">
        Scheduled feed (hourly GitHub Action){' '}
        {generatedAt && Number.isFinite(generatedAt.getTime()) ? `· updated ${formatDistanceToNow(generatedAt, { addSuffix: true })}` : ''}
        {generatedAt && Number.isFinite(generatedAt.getTime()) ? ' · ' + generatedAt.toISOString().slice(0,16).replace('T',' ') + ' UTC' : ''}
        {feed.minScore !== undefined ? ` · score floor ${feed.minScore}` : ''}
        {feed.snapshotSource ? ` · ${feed.snapshotSource === 'pages' ? 'Published snapshot' : 'Previous branch snapshot · rescan for published data'}` : ''}
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Source</th>
            <th>Status</th>
            <th className="right" title="Fetched listings, unconfirmed remote-geography candidates and employment matches at the last scan.">
              Scan results
            </th>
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
                  {needsGmailReconnect(source) ? 'reconnect' : source.status}
                </span>
              </td>
              <td className="right">{listingCount(source)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint mt-8">
        Unknown geography is not confirmed Italy eligibility. Those records are kept separate and appear in the app only when your include-unknown setting allows them.
      </p>
      {(feed.unknownRemoteCount ?? 0) > 0 && (
        <p className="hint mt-8">{feed.unknownRemoteCount} additional remote listings have unconfirmed applicant-country eligibility; they are not included in confirmed Italy-eligible totals.</p>
      )}
      {reconnectGmail && (
        <p className="hint mt-8" style={{ color: 'var(--danger, #e5484d)' }}>
          <strong>LinkedIn alerts need attention.</strong> Google rejected Gmail access. Open Settings › Sources to reconnect.
        </p>
      )}
      {stale && (
        <p className="hint mt-8">
          Scheduled feed is stale (last update older than {STALE_HOURS}h) — the job-scan workflow may be failing; check the Actions tab.
        </p>
      )}
    </div>
  );
}