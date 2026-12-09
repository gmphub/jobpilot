#!/usr/bin/env node
/**
 * GMP JobPilot — scheduled job scanner
 *
 * Runs on Node 20+ with no dependencies. Fetches six public remote-job sources, keeps Learning Experience Design / Instructional Design roles,
 * scores them against a keyword profile, and writes:
 *   data/jobs.json    machine-readable feed (import it into the app)
 *   data/digest.md    human-readable digest (used as a GitHub step summary)
 *
 * Usage:
 *   node public/automation/scan.mjs
 *   node public/automation/scan.mjs --min-score 50 --out ./data
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const MIN_SCORE = Number(argValue('--min-score', '40'));
const OUT_DIR = path.resolve(argValue('--out', 'data'));

const PROFILE = {
  titles: [
    'learning experience designer',
    'instructional designer',
    'learning designer',
    'e-learning designer',
    'elearning designer',
    'curriculum designer',
    'learning architect',
    'digital learning designer',
    'learning content designer',
    'learning solutions partner',
    'learning partner',
    'customer education',
    'enablement',
    'training specialist',
    'educational consultant'
  ],
  keywords: [
    'instructional design',
    'learning experience',
    'addie',
    'sam',
    'curriculum',
    'storyboard',
    'assessment',
    'articulate',
    'storyline',
    'rise 360',
    'captivate',
    'camtasia',
    'h5p',
    'scorm',
    'xapi',
    'lms',
    'moodle',
    'canvas',
    'docebo',
    'figma',
    'adobe xd',
    'photoshop',
    'accessibility',
    'wcag',
    'udl',
    'microlearning',
    'gamification',
    'onboarding',
    'stakeholder',
    'sme',
    'learning analytics',
    'ai',
    'localisation',
    'localization',
    'multilingual',
    'facilitation',
    'adult learning',
    'bloom',
    'kirkpatrick',
    'customer education',
    'compliance training'
  ]
};

const WORLDWIDE = ['work from anywhere', 'anywhere in the world', 'worldwide', 'remote worldwide', 'global remote', 'fully remote', 'remote-first', 'distributed team'];
const RESTRICTED = ['us only', 'usa only', 'united states only', 'authorized to work in the us', 'must reside in the us', 'must be based in the uk', 'right to work in the uk', 'canada only', 'emea only', 'eu only', 'europe only', 'hybrid', 'on-site', 'onsite', 'in office'];

const strip = (html = '') =>
  html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const norm = (value = '') =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const relevant = (title = '') => {
  const t = norm(title);
  return /(instructional|learning|curriculum|education|e-?learning|training|course|enablement|l&d|l and d)/.test(t) && /(design|developer|architect|experience|content|program|partner|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|enablement)/.test(t);
};

function detectScope(text, location = '') {
  const haystack = norm(`${location} ${text}`);
  const restricted = RESTRICTED.find((signal) => haystack.includes(signal));
  if (restricted) return { scope: /hybrid|on-site|onsite|in office/.test(restricted) ? 'onsite' : restricted.includes('emea') || restricted.includes('eu') || restricted.includes('europe') ? 'region' : 'country', evidence: restricted };
  const worldwide = WORLDWIDE.find((signal) => haystack.includes(signal));
  if (worldwide) return { scope: 'worldwide', evidence: worldwide };
  if (/remote/.test(haystack)) return { scope: 'unknown', evidence: 'remote (location unstated)' };
  return { scope: 'unknown', evidence: 'no remote statement' };
}

async function himalayas() {
  // Himalayas' `q=` is a literal phrase filter; these are the phrases with real yield.
  const terms = ['learning design', 'learning content', 'training design', 'instructional design', 'learning and development', 'lxd'];
  const seen = new Set();
  const jobs = [];
  for (const term of terms) {
    const data = await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(term)}&worldwide=true&page=1`);
    for (const item of data.jobs ?? []) {
      const id = item.guid || item.applicationLink || item.title;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!relevant(item.title)) continue;
      const description = strip(item.description ?? '');
      const salary = item.minSalary && item.maxSalary
        ? `${item.currency ?? 'USD'} ${item.minSalary}–${item.maxSalary}`
        : undefined;
      jobs.push({
        id: `himalayas:${id}`,
        source: 'Himalayas',
        title: item.title,
        company: item.companyName ?? 'Himalayas listing',
        location: item.locationRestrictions?.length ? `Worldwide (excluding ${item.locationRestrictions.length} restricted region(s))` : 'Worldwide, remote',
        url: item.applicationLink || item.guid,
        salary,
        postedAt: item.pubDate ? new Date(item.pubDate * 1000).toISOString() : undefined,
        tags: [...(item.categories ?? []), ...(item.parentCategories ?? [])].filter((t) => typeof t === 'string' && t.length <= 60).slice(0, 10),
        description: description.slice(0, 4000),
        remoteScope: 'worldwide',
        remoteEvidence: 'Listed as worldwide/open-to-anywhere on Himalayas'
      });
    }
  }
  return jobs;
}

function scoreJob(job) {
  const text = norm(`${job.title} ${job.description} ${job.tags.join(' ')}`);
  const titleHit = PROFILE.titles.some((title) => norm(job.title).includes(title));
  const titlePartial = /(instructional|learning|curriculum|education|training|enablement|course)/.test(norm(job.title)) && /(design|developer|architect|experience|content|program|partner|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|enablement)/.test(norm(job.title));
  const hits = PROFILE.keywords.filter((keyword) => text.includes(keyword));
  const keywordScore = Math.min(40, Math.round((hits.length / 12) * 40));
  const titleScore = titleHit ? 40 : titlePartial ? 30 : 10;
  const remoteScore = job.remoteScope === 'worldwide' ? 20 : job.remoteScope === 'region' ? 12 : job.remoteScope === 'unknown' ? 10 : 0;
  return {
    score: Math.min(100, titleScore + keywordScore + remoteScore),
    matchedKeywords: hits.slice(0, 20)
  };
}

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

async function getText(url) {
  const response = await fetch(url, { headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

const xmlValue = (xml, tag) => {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return strip((match?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
};

async function remotive() {
  const terms = ['instructional designer', 'learning experience designer', 'learning designer', 'e-learning designer'];
  const jobs = [];
  for (const term of terms) {
    const data = await getJson(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=40`);
    for (const item of data.jobs ?? []) {
      if (!relevant(item.title)) continue;
      const description = strip(item.description);
      const scope = detectScope(description, item.candidate_required_location);
      jobs.push({
        id: `remotive:${item.id}`,
        source: 'Remotive',
        title: item.title,
        company: item.company_name,
        location: item.candidate_required_location || 'Remote',
        url: item.url,
        salary: item.salary || undefined,
        postedAt: item.publication_date,
        tags: item.tags ?? [],
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return jobs;
}

async function jobicy() {
  const urls = [
    'https://jobicy.com/api/v2/remote-jobs?count=50&industry=education',
    'https://jobicy.com/api/v2/remote-jobs?count=50&tag=instructional%20design',
    'https://jobicy.com/api/v2/remote-jobs?count=50&tag=learning%20design'
  ];
  const jobs = [];
  for (const url of urls) {
    const data = await getJson(url).catch(() => ({ jobs: [] }));
    for (const item of data.jobs ?? []) {
      if (!relevant(item.jobTitle)) continue;
      const description = strip(item.jobDescription);
      const scope = detectScope(description, item.jobGeo);
      jobs.push({
        id: `jobicy:${item.id}`,
        source: 'Jobicy',
        title: item.jobTitle,
        company: item.companyName,
        location: item.jobGeo || 'Remote',
        url: item.url,
        salary: item.annualSalaryMin && item.annualSalaryMax ? `${item.salaryCurrency ?? ''} ${item.annualSalaryMin}–${item.annualSalaryMax}`.trim() : undefined,
        postedAt: item.pubDate,
        tags: [...(item.jobIndustry ?? []), ...(item.jobType ?? [])].filter(Boolean),
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return jobs;
}

async function remoteok() {
  const data = await getJson('https://remoteok.com/api');
  return (data ?? []).flatMap((item) => {
    if (!item.position || !item.company || !item.description || !relevant(item.position)) return [];
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    return [{ id: `remoteok:${item.id}`, source: 'Remote OK', title: item.position, company: item.company,
      location: item.location || 'Remote', url: item.url || `https://remoteok.com/remote-jobs/${item.slug ?? item.id}`,
      postedAt: item.date, tags: item.tags ?? [], description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function weworkremotely() {
  const xml = await getText('https://weworkremotely.com/categories/remote-design-jobs.rss');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(([, item], index) => {
    const title = xmlValue(item, 'title'); const description = xmlValue(item, 'description'); const url = xmlValue(item, 'link');
    if (!title || !description || !url || !relevant(title)) return [];
    const location = xmlValue(item, 'region') || 'Remote'; const scope = detectScope(description, location);
    return [{ id: `wwr:${url || index}`, source: 'We Work Remotely', title, company: title.split(':')[0] || 'We Work Remotely listing',
      location, url, postedAt: xmlValue(item, 'pubDate'), tags: [xmlValue(item, 'category'), xmlValue(item, 'skills')].filter(Boolean),
      description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function arbeitnow() {
  const data = await getJson('https://www.arbeitnow.com/api/job-board-api');
  const jobs = [];
  for (const item of data.data ?? []) {
    if (!item.remote || !relevant(item.title)) continue;
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    jobs.push({
      id: `arbeitnow:${item.slug}`,
      source: 'Arbeitnow',
      title: item.title,
      company: item.company_name,
      location: item.location || 'Europe',
      url: item.url,
      postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : undefined,
      tags: item.tags ?? [],
      description: description.slice(0, 4000),
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence
    });
  }
  return jobs;
}

function dedupe(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const key = `${norm(job.company)}|${norm(job.title)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function digest(jobs, errors) {
  const lines = [
    `# GMP JobPilot — job digest`,
    '',
    `Generated ${new Date().toUTCString()}. ${jobs.length} roles above score ${MIN_SCORE}.`,
    '',
    '| Score | Role | Company | Scope | Posted | Link |',
    '| --- | --- | --- | --- | --- | --- |'
  ];
  for (const job of jobs.slice(0, 40)) {
    lines.push(`| ${job.score} | ${job.title.replace(/\|/g, '/')} | ${job.company.replace(/\|/g, '/')} | ${job.remoteScope} | ${job.postedAt?.slice(0, 10) ?? '—'} | [open](${job.url}) |`);
  }
  if (errors.length) {
    lines.push('', '## Source errors', '', ...errors.map((error) => `- ${error}`));
  }
  lines.push('', '_Generated by public/automation/scan.mjs. Job data belongs to the source boards; links point to the original postings._', '');
  return lines.join('\n');
}

async function main() {
  const errors = [];
  const results = await Promise.allSettled([remotive(), jobicy(), arbeitnow(), remoteok(), weworkremotely(), himalayas()]);
  const jobs = [];
  results.forEach((result, index) => {
    const name = ['Remotive', 'Jobicy', 'Arbeitnow', 'Remote OK', 'We Work Remotely', 'Himalayas'][index];
    if (result.status === 'fulfilled') jobs.push(...result.value);
    else errors.push(`${name}: ${result.reason?.message ?? result.reason}`);
  });

  const scored = dedupe(jobs)
    .map((job) => ({ ...job, ...scoreJob(job) }))
    .filter((job) => job.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'jobs.json'), JSON.stringify({ generatedAt: new Date().toISOString(), count: scored.length, jobs: scored }, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'digest.md'), digest(scored, errors));

  console.log(`Scanned ${jobs.length} relevant roles; ${scored.length} above score ${MIN_SCORE}.`);
  if (errors.length) console.error(`Errors:\n${errors.join('\n')}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, digest(scored, errors));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
