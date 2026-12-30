import type { ScanReport } from '../types';

type ScheduledSource = NonNullable<ScanReport['scheduledFeed']>['sources'][number];

export function needsGmailReconnect(source?: ScheduledSource): boolean {
  return source?.name === 'LinkedIn alert' && source.status === 'error'
    && /\binvalid_grant\b|refresh token (?:has been )?(?:revoked|expired)/i.test(source.message ?? '');
}

/** Present actionable categories without echoing provider error payloads. */
export function gmailSourceIssue(source?: ScheduledSource): string | undefined {
  if (source?.name !== 'LinkedIn alert' || source.status !== 'error') return;
  if (/\binvalid_client\b/i.test(source.message ?? '')) {
    return 'Google rejected the Gmail client. Check the client ID and matching secret in the scheduled workflow before reconnecting.';
  }
  if (needsGmailReconnect(source)) return 'Google rejected the Gmail refresh token. Open Settings › Sources to reconnect.';
  return 'The Gmail import failed. Check the scheduled workflow for this scan.';
}
