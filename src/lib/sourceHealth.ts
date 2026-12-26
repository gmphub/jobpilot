import type { ScanReport } from '../types';

type ScheduledSource = NonNullable<ScanReport['scheduledFeed']>['sources'][number];

export function needsGmailReconnect(source?: ScheduledSource): boolean {
  return source?.name === 'LinkedIn alert' && source.status === 'error'
    && /\binvalid_grant\b|refresh token (?:has been )?(?:revoked|expired)/i.test(source.message ?? '');
}
