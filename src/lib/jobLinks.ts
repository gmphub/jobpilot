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
    const host = url.hostname.toLowerCase();
    if (!host.includes('.') || host === 'localhost') return undefined;
    if (/\/(?:premium|subscribe|subscription|pricing|checkout)(?:\/|$)/i.test(url.pathname)) return undefined;
    if (url.searchParams.has('skip_url') || url.searchParams.has('paywall')) return undefined;
    if (/^(?:my\.)?greenhouse\.io$/i.test(host) && /\/jobs\/search(?:\/|$)/i.test(url.pathname)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Only direct ATS application destinations get the in-app Apply workflow. */
export function directApplicationUrl(job: { applyUrl?: string; url?: string }): string | undefined {
  const candidate = safeListingUrl(job.applyUrl) ?? safeListingUrl(job.url);
  if (!candidate) return undefined;
  const host = new URL(candidate).hostname.toLowerCase();
  return SUPPORTED_APPLICATION_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
    ? candidate
    : undefined;
}
