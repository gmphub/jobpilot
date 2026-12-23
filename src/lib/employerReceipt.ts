import type { Job } from '../types';
import { feedDestination } from './jobLinks';

// Match requisitions, never a title, company, generic thank-you URL or last open tab.
export function postingKey(raw?: string): string | undefined {
  if (!raw) return;
  try {
    const {protocol, host, pathname, searchParams} = new URL(raw);
    if (protocol !== 'https:') return;
    if (host === 'aquent.com' || host === 'www.aquent.com' || host === 'talent.aquent.com') {
      const match = host === 'talent.aquent.com'
        ? pathname.match(/^\/quick-apply\/(\d+)\/(?:start|submit|success|confirmation|thanks|thank-you)\/?$/)
        : pathname.match(/^\/find-work\/(\d+)\/?$/);
      return match ? 'aquent:' + match[1] : undefined;
    }
    if (host === 'careers.firstam.com') {
      const id = searchParams.get('jobSeqNo');
      if (/^\/apply\/?$/.test(pathname) && id && /^[\w-]+$/.test(id)) return host + ':' + id;
    }
    if (['job-boards.greenhouse.io','boards.greenhouse.io','my.greenhouse.io'].includes(host)) {
      const id = pathname === '/embed/job_app' ? searchParams.get('token')
        : pathname.match(/^\/(?:[\w-]+\/)?jobs\/(\d+)(?:\/(?:apply|confirmation))?\/?$/)?.[1];
      if (id && /^\d+$/.test(id)) return 'greenhouse:' + id;
    }
    if (host === 'jobs.ashbyhq.com' || host === 'jobs.lever.co') {
      const match = pathname.match(/^\/([\w.-]+)\/([\w-]+)(?:\/(?:apply|application|thanks|confirmation|success)){0,2}\/?$/);
      if (match && !/^(?:apply|application|thanks|confirmation|success)$/i.test(match[2])) return host + ':' + match[1] + '/' + match[2];
    }
  } catch { return; }
}

export function matchReceipt(jobs: Job[], raw: string) {
  const key = postingKey(raw);
  if (!key) return;
  const matches = jobs.filter(job => {
    const direct = [job.url, job.applyUrl, feedDestination(job)].map(postingKey).filter(Boolean);
    if (direct.length) return direct.includes(key);

    // UX Jobs stores the board URL, but its Ashby records retain the tenant and posting UUID.
    if (job.source !== 'UX Jobs' || job.id !== 'UXJobs:' + job.externalId ||
        !job.url?.startsWith('https://jobs.uxjobs.io/jobs/')) return false;
    const parts = job.externalId?.match(/^([\w.-]+):([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i);
    return !!parts && key === 'jobs.ashbyhq.com:' + parts[1] + '/' + parts[2];
  });
  return matches.length === 1 ? matches[0] : undefined;
}
