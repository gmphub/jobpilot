import { employerApplicationTargetUrl } from './verifiedEmployerLinks';
import type { Job } from '../types';

export function feedDestination(job: Job): string | undefined {
  // The host check below excludes gated listings but allows a direct employer URL.
  return vacancyListingUrl(employerApplicationTargetUrl(job)) ?? vacancyListingUrl(job.url);
}

const SUPPORTED_APPLICATION_HOSTS = [
  'boards.greenhouse.io',
  'job-boards.greenhouse.io',
  'jobs.lever.co',
  'jobs.ashbyhq.com',
  'apply.workable.com',
  'careers.smartrecruiters.com'
];

/** Accept only real public HTTPS listing URLs; reject search pages, paywalls and malformed links. */
export function safeListingUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;

    // Old scheduled-feed records can contain JobPilot's own runner URL with the original
    // board URL encoded in the path. Never send the owner back into that internal capture route.
    if (url.hostname.toLowerCase() === 'gmphub.github.io' && url.pathname.startsWith('/jobpilot/apply/')) {
      let scheduled = url.pathname.slice('/jobpilot/apply/'.length);
      try { scheduled = decodeURIComponent(scheduled); } catch { return undefined; }
      const match = /^scheduled:[^:]+:(https:\/\/.+)$/i.exec(scheduled);
      if (!match) return undefined;
      return safeListingUrl(match[1]);
    }

    const host = url.hostname.toLowerCase();
    if (/(^|\.)remoteok\.com$/.test(host)) return undefined;
    if (host === 'gmphub.github.io' && /^\/jobpilot(?:\/|$)/i.test(url.pathname)) return undefined;
    if (!host.includes('.') || host === 'localhost') return undefined;
    if (/\/(?:premium|subscribe|subscription|pricing|checkout)(?:\/|$)/i.test(url.pathname)) return undefined;
    if (url.searchParams.has('skip_url') || url.searchParams.has('paywall')) return undefined;
    if (/^(?:my\.)?greenhouse\.io$/i.test(host) && /\/jobs\/search(?:\/|$)/i.test(url.pathname)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** A safe external link (including a portfolio or historic receipt) need not
 * be an individual opening. Only apply this gate to incoming vacancies. */
export function vacancyListingUrl(value: string | undefined): string | undefined {
  const link = safeListingUrl(value);
  if (!link) return;
  const url = new URL(link);
  if (/\/(?:sign-?up|sign-?in|log-?in|register|search)\/?$/i.test(url.pathname)) return;
  if (/^\/(?:careers?|jobs|positions|openings|vacancies)?\/?$/i.test(url.pathname)) {
    const hasSelector = [...url.searchParams].some(([name, id]) =>
      /^(?:id|job|job_?id|gh_jid|req_?id|position|position_?id|posting_?id|vacancy_?id|opportunity_?id)$/i.test(name) && id.trim());
    if (!hasSelector && !/^#\/?(?:jobs?|positions?|openings?)\/[\w-]+/i.test(url.hash)) return;
  }
  return link;
}

/** Only direct ATS application destinations get the in-app Apply workflow. */
export function directApplicationUrl(job: { applyUrl?: string; url?: string }): string | undefined {
  const candidate = vacancyListingUrl(job.applyUrl) ?? vacancyListingUrl(job.url);
  if (!candidate) return undefined;
  const host = new URL(candidate).hostname.toLowerCase();
  return SUPPORTED_APPLICATION_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
    ? candidate
    : undefined;
}
