import type { Job } from '../types';
import { feedDestination } from './jobLinks';

// Match requisitions, never a title, company, generic thank-you URL or last open tab.
export function postingKey(raw?: string): string | undefined {
  if (!raw) return;
  try {
    const {protocol, host, pathname, searchParams} = new URL(raw);
    if (protocol !== 'https:') return;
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
  const matches = jobs.filter(j => [j.url,j.applyUrl,feedDestination(j)].some(url => postingKey(url) === key));
  return matches.length === 1 ? matches[0] : undefined;
}
