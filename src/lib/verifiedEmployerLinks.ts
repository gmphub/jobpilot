import type { Job } from '../types';

/**
 * Explicitly verified source-to-employer mappings.
 *
 * Jobicy's Veriff listing gates the external destination behind its human-verification
 * flow and does not expose the ATS URL in its public API/HTML. This mapping was verified
 * against the exact Jobicy listing and Veriff's live Greenhouse job page.
 *
 * Entries require exact source ID, source URL, title and company matches. Never infer
 * an employer destination from a company name or an unrelated job with a similar title.
 */
const VERIFIED_EMPLOYER_LINKS: Record<string, {
  source: string;
  sourceUrl: string;
  title: string;
  company: string;
  applyUrl: string;
}> = {
  'jobicy:168550': {
    source: 'Jobicy',
    sourceUrl: 'https://jobicy.com/jobs/168550-learning-architect',
    title: 'Learning Architect',
    company: 'CodePath',
    applyUrl: 'https://job-boards.greenhouse.io/codepath/jobs/5322306007'
  },
  'jobicy:168822': {
    source: 'Jobicy',
    sourceUrl: 'https://jobicy.com/jobs/168822-senior-director-of-product-marketing-2',
    title: 'Senior Director of Product Marketing',
    company: 'Veriff',
    applyUrl: 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002#apply-now'
  }
};

export function verifiedEmployerApplicationUrl(
  job: Pick<Job, 'id' | 'source' | 'url' | 'title' | 'company'>
): string | undefined {
  const match = VERIFIED_EMPLOYER_LINKS[job.id];
  if (!match) return undefined;
  if (
    job.source !== match.source ||
    job.url !== match.sourceUrl ||
    job.title.trim() !== match.title ||
    job.company.trim().toLowerCase() !== match.company.toLowerCase()
  ) return undefined;
  return match.applyUrl;
}
