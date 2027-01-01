#!/usr/bin/env node
/**
 * GMP JobPilot — scheduled job scanner
 *
 * Runs on Node 20+ with no dependencies. Fetches public remote-job sources, keeps Learning Experience Design / Instructional Design roles,
 * scores them with the same engine and weights as the app (src/lib/scoring.ts), and writes:
 *   data/jobs.json    machine-readable feed (import it into the app)
 *   data/digest.md    human-readable digest (used as a GitHub step summary)
 *
 * Usage:
 *   node public/automation/scan.mjs
 *   node public/automation/scan.mjs --min-score 50 --out ./data
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// GENERATED_RULES
const {fetchLinkedInAlertJobs, linkedInConfigFromEnv} = rules;
export const {resolveBoardDestinations, inspectBoardPage, inspectPublicListing, scheduledEmployerUrl, usableScheduledSnapshot, classifyJobicyGeo, classifyHimalayasRestrictions, detectRemoteScope: detectScope} = rules;
export const relevant = (title = '') => rules.isRelevantTitle(title);
function eligibility(job) {
  const {description = '', location = ''} = job;
  const remoteScope = job.remoteScope ?? detectScope(description, location).scope;
  return rules.italyRemoteEligibility({...job, description, location, remoteScope});
}
export const isItalyEligibleRemote = job => eligibility(job).eligible;

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

// MIN_SCORE / min-score: a non-numeric, NaN or EMPTY value must never filter out every job
// (that would silently publish an empty feed), so it falls back to the default. Note
// Number('') === 0, so an empty string needs the explicit check, not just isFinite.
const DEFAULT_MIN_SCORE = 40;
const minScoreRaw = String(argValue('--min-score', process.env.MIN_SCORE ?? String(DEFAULT_MIN_SCORE))).trim();
const parsedMinScore = Number(minScoreRaw);
const MIN_SCORE = minScoreRaw !== '' && Number.isFinite(parsedMinScore) ? parsedMinScore : DEFAULT_MIN_SCORE;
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
    'educational consultant',
    'ux designer', 'ux/ui designer', 'ui designer', 'product designer', 'ux researcher',
    'interaction designer', 'content designer', 'service designer'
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

// Keep a single durable, public, role-filtered snapshot for all JobPilot
// clients. A downloaded scanner can also resume from its own output folder.
export async function himalayasSnapshot(options = {}) {
  return rules.scanHimalayas({...options,relevant,strip});
}

export function himalayasJobs(snapshot) {
  return snapshot.jobs.map(item => {
    const restrictions=item.locationRestrictions;
    const geo=classifyHimalayasRestrictions(restrictions);
    return {
      id: 'himalayas:'+item.guid,source:'Himalayas',sourceUrl:'https://himalayas.app',
      title:item.title, company:item.companyName,
      location:restrictions.length ? restrictions.join(', ') : 'Worldwide, remote',
      url:item.applicationLink,
      salary:item.minSalary && item.maxSalary ? (item.currency || 'USD')+' '+item.minSalary+'–'+item.maxSalary : undefined,
      postedAt:item.pubDate ? new Date(item.pubDate*1000).toISOString() : undefined,
      expiresAt:item.expiryDate ? new Date(item.expiryDate*1000).toISOString() : undefined,
      tags:[...item.categories,...item.parentCategories].filter(t=>t.length<=60).slice(0,10),
      description:item.description.slice(0,4000),remoteScope:geo.scope,remoteEvidence:geo.evidence
    };
  });
}
async function himalayas() {
  const local=path.join(OUT_DIR,'himalayas.json');
  const sibling=fileURLToPath(new URL('./himalayas.json',import.meta.url));
  let previous;
  for(const file of [local,sibling]){
    if(!fs.existsSync(file))continue;
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!previous || Date.parse(data.checkedAt)>Date.parse(previous.checkedAt))previous=data;
  }
  const snapshot=await himalayasSnapshot({previous});
  fs.mkdirSync(OUT_DIR,{recursive:true});
  fs.writeFileSync(local,JSON.stringify(snapshot,null,2)+'\n');
  console.log('Himalayas: %d requests, %d rows checked, %d active relevant jobs, %s',
    snapshot.requests,snapshot.received,snapshot.jobs.length,snapshot.status);
  const jobs=himalayasJobs(snapshot);
  const message=snapshot.status==='ok' ? undefined :
    snapshot.reason==='rate-limit' ? 'Rate limited until '+snapshot.retryAt+'. Retained unexpired listings.' :
    'Incomplete response. Retained unexpired listings.';
  return {jobs,message};
}

// The digest has no access to the user's Firestore profile (PII never leaves
// the app), so it scores against this domain profile: target titles plus the
// LXD/ID keyword set as skills. Same engine, same formula as the app.
export const DIGEST_PROFILE = {
  summary: '',
  headline: 'Learning Experience Designer',
  skills: PROFILE.keywords,
  tools: [],
  languages: [],
  targetTitles: PROFILE.titles,
  experiences: []
};

export function scoreJob(job, profile = DIGEST_PROFILE, settings = {}) {
  const { total: score, verdict, matchedKeywords, missingKeywords } = rules.scoreJob(job, profile, settings);
  return { score, verdict, matchedKeywords, missingKeywords };
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { Accept: 'application/json', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

async function getText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'GMP-JobPilot/1.0' } });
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
        sourceUrl: 'https://remotive.com/',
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

export async function jobicy() {
  const urls = [
    'https://jobicy.com/api/jobs?count=50&industry=education',
    'https://jobicy.com/api/jobs?count=50&tag=instructional%20design',
    'https://jobicy.com/api/jobs?count=50&tag=learning%20design'
  ];
  const jobs = new Map();
  for (const url of urls) {
    const data = await getJson(url);
    for (const item of data.jobs ?? []) {
      if (item.expiryDate && new Date(item.expiryDate).getTime() <= Date.now()) continue;
      let safeUrl;
      try {
        const parsed = new URL(item.url);
        if (parsed.protocol !== 'https:') continue;
        safeUrl = parsed.toString();
      } catch { continue; }
      if (!relevant(item.jobTitle)) continue;
      const description = strip(item.jobDescription);
      const scope = classifyJobicyGeo(item.jobGeo, description);
      const jobTypes = Array.isArray(item.jobType) ? item.jobType : item.jobType ? [item.jobType] : [];
      jobs.set(String(item.id || safeUrl), {
        id: `jobicy:${item.id}`,
        source: 'Jobicy',
        sourceUrl: 'https://jobicy.com',
        title: item.jobTitle,
        company: item.companyName,
        location: item.jobGeo || 'Remote',
        url: safeUrl,
        companyLogo: item.companyLogo,
        salary: item.annualSalaryMin && item.annualSalaryMax ? `${item.salaryCurrency ?? ''} ${item.annualSalaryMin}–${item.annualSalaryMax}`.trim() : undefined,
        postedAt: item.pubDate,
        employmentType: jobTypes.join(', ') || undefined,
        tags: [...(item.jobIndustry ?? []), ...jobTypes].filter(Boolean),
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return [...jobs.values()];
}

async function relaySource(path, source) {
  const base = String(process.env.JOBPILOT_RELAY_URL || 'https://jobpilot-relay.cyclicgmp.workers.dev').replace(/\/+$/, '');
  const terms = path === 'uxjobs' ? '' : '?terms=' + encodeURIComponent('instructional designer,learning experience designer,learning designer,ux designer,product designer');
  const data = await getJson(base + '/api/relay/' + path + terms);
  if (data.status && data.status !== 'live') throw new Error(source + ': ' + data.status);
  return (data.jobs ?? []).map((item) => ({
    ...item,
    source,
    sourceUrl: item.sourceUrl || undefined,
    remoteScope: item.remoteScope || 'unknown',
    remoteEvidence: item.remoteEvidence || ''
  }));
}

async function elearningIndustry() { return relaySource('elearning-industry', 'eLearning Industry'); }
async function aquent() { return relaySource('aquent', 'Aquent'); }
async function teamed() { return relaySource('teamed', 'Teamed for Learning'); }
async function lxdGuild() { return relaySource('lxd-guild', 'LXD Guild'); }
async function workingNomads() { return relaySource('working-nomads', 'Working Nomads'); }
async function uxjobs() { return relaySource('uxjobs', 'UX Jobs'); }

async function remoteok() {
  const data = await getJson('https://remoteok.com/api');
  return (data ?? []).flatMap((item) => {
    if (!item.position || !item.company || !item.description || !relevant(item.position)) return [];
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    return [{ id: `remoteok:${item.id}`, source: 'Remote OK', sourceUrl: 'https://remoteok.com/', title: item.position, company: item.company,
      location: item.location || 'Remote', url: item.apply_url || item.url || `https://remoteok.com/remote-jobs/${item.slug ?? item.id}`,
      postedAt: item.date, tags: item.tags ?? [], description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function weworkremotely() {
  const xml = await getText('https://weworkremotely.com/categories/remote-design-jobs.rss');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(([, item], index) => {
    const title = xmlValue(item, 'title'); const description = xmlValue(item, 'description'); const url = xmlValue(item, 'link');
    if (!title || !description || !url || !relevant(title)) return [];
    const location = xmlValue(item, 'region') || 'Remote'; const scope = detectScope(description, location);
    return [{ id: `wwr:${url || index}`, source: 'We Work Remotely', sourceUrl: 'https://weworkremotely.com/categories/remote-design-jobs', title, company: title.split(':')[0] || 'We Work Remotely listing',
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
      sourceUrl: 'https://www.arbeitnow.com/',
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

export function linkedinMatches(jobs, minScore = DEFAULT_MIN_SCORE) {
  return rules.filterLinkedIn(jobs, minScore, { detectScope, isItalyEligibleRemote, isUnknownRemoteCandidate, relevant, scoreJob });
}

export async function linkedInFeedJobs(rawJobs, existingJobs, minScore = DEFAULT_MIN_SCORE, fetchImpl = fetch) {
  const matches = linkedinMatches(rawJobs, minScore);
  const enriched = await rules.enrichLinkedInMatches(matches, { existingJobs, detectScope, fetchImpl });
  return enriched.map(job => {
    if (!job.applyUrl) return job;
    // Open the actual Ashby application. The stable posting identity omits this suffix.
    const applyUrl = job.applyUrl.replace(/^(https:\/\/jobs\.ashbyhq\.com\/[\w.-]+\/[\w-]+)\/?$/, '$1/application');
    return { ...job, applyUrl };
  });
}

// Exact requisitions, not employer/title pairs, identify vacancies. Unknown
// portals may use a query or a fragment as their only vacancy selector.
function vacancyKey(job) {
  const raw = scheduledEmployerUrl(job) ?? job.url;
  const known = rules.posting(raw)?.key ?? rules.applicationPortalKey(raw) ?? rules.applicationBoardKey(raw);
  if (known) return known;
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_(?:source|medium|campaign|content|term)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return job; }
}

function expired(job, now) {
  return [job.expiresAt,job.curatedExpiresAt].some(value => value != null && !(Date.parse(value) > now));
}

export function dedupe(jobs, now = Date.now()) {
  const unique = new Map();
  for (const job of jobs) {
    const key = vacancyKey(job);
    const previous = unique.get(key);
    if (!previous) { unique.set(key,job); continue; }
    // A cached closed listing must not mask a current open copy. Among
    // conflicting live copies, retain express restrictions over vague labels.
    const rank = item => {
      if (item.active === false || expired(item,now)) return 0;
      const decision = eligibility(item);
      if (!decision.eligible && decision.reason !== 'unknown: remote geography not stated') return 4;
      return decision.eligible ? (scheduledEmployerUrl(item) ? 3 : 2) : 1;
    };
    const currentRank = rank(job), previousRank = rank(previous);
    if (currentRank > previousRank) { unique.set(key,job); continue; }
    // Both records already point at the same verified employer requisition.
    // Keep an eligible alert's canonical link and Easy Apply label when the
    // full employer copy is available. Never discard an expiry or restriction.
    if (currentRank !== 3 || previousRank !== 3 || previous.source === job.source ||
        ![job,previous].some(j => j.source === 'LinkedIn alert') ||
        !['company','title'].every(k => typeof job[k] === 'string' && typeof previous[k] === 'string' &&
          job[k].trim() && job[k].trim().toLowerCase() === previous[k].trim().toLowerCase())) continue;
    const [alert,board] = job.source === 'LinkedIn alert' ? [job,previous] : [previous,job];
    const substantive = typeof alert.description === 'string' && alert.description.trim().length >= 120 &&
      !/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(alert.description);
    unique.set(key,substantive && !board.expiresAt && !board.curatedExpiresAt ? alert : board);
  }
  return [...unique.values()];
}

// Counts start at the records returned by each adapter. Visibility here means
// published candidates, before any private workspace status or search preferences.
export async function reconcileScan(jobs, { minScore = MIN_SCORE, now = Date.now(), resolve = resolveBoardDestinations } = {}) {
  const exclusions = {};
  const exclude = (reason, count = 1) => {
    if (count) exclusions[reason] = (exclusions[reason] ?? 0) + count;
  };
  const valid = jobs.filter(job => ['title','company','description','url'].every(field =>
    typeof job?.[field] === 'string' && job[field].trim()));
  exclude('invalid record',jobs.length - valid.length);
  const unique = dedupe(valid,now);
  exclude('duplicate listing',valid.length - unique.length);
  const counts = { raw:jobs.length, unique:unique.length, open:0, eligible:0, unknown:0, relevant:0, unknownRelevant:0 };
  const confirmed = [], unknown = [];
  for (const job of unique) {
    if (job.active === false) { exclude('closed'); continue; }
    if (expired(job,now)) { exclude('expired'); continue; }
    counts.open++;
    const decision = eligibility(job);
    if (!decision.eligible && decision.reason !== 'unknown: remote geography not stated') {
      exclude(decision.reason); continue;
    }
    if (decision.eligible) counts.eligible++; else counts.unknown++;
    if (!relevant(job.title)) { exclude('role outside target families'); continue; }
    if (decision.eligible) counts.relevant++; else counts.unknownRelevant++;
    const scored = { ...job, ...scoreJob(job) };
    if (scored.score < minScore) { exclude('below score floor'); continue; }
    (decision.eligible ? confirmed : unknown).push(scored);
  }
  const byScore = (a,b) => b.score - a.score;
  const selected = [...confirmed.sort(byScore), ...unknown.sort(byScore)];
  // A full listing may reveal an explicit restriction hidden by a short
  // alert. It can only narrow eligibility, never promote a rejected job.
  let resolved;
  try { resolved = await resolve(selected,{ detectScope, existingJobs:jobs, now, priority:new Set(confirmed) }); }
  catch { resolved = selected; console.warn('Employer lookup incomplete. Retained original listings.'); }
  const restrictedJobs = resolved.filter(job => job.remoteScope === 'country');
  const publishable = resolved.filter((job,i) => {
    if (!(i < confirmed.length ? isItalyEligibleRemote(job) : isUnknownRemoteCandidate(job))) {
      exclude('employer restriction'); return false;
    }
    if (!rules.vacancyListingUrl(scheduledEmployerUrl(job) ?? job.url)) {
      exclude('not a vacancy link'); return false;
    }
    return true;
  });
  // Employer discovery can prove that previously distinct board URLs point
  // at one requisition. Never collapse other jobs merely sharing that title.
  const published = dedupe(publishable,now);
  exclude('same employer requisition',publishable.length - published.length);
  const scored = published.filter(isItalyEligibleRemote);
  const scoredUnknown = published.filter(isUnknownRemoteCandidate);
  return { scored, scoredUnknown, restrictedJobs,
    counts:{ ...counts, visible:scored.length, visibleUnknown:scoredUnknown.length, exclusions } };
}

function digest(jobs, errors) {
  const lines = [
    '# GMP JobPilot — job digest',
    '',
    'Generated ' + new Date().toUTCString() + '. ' + jobs.length + ' Italy-eligible roles above score ' + MIN_SCORE + '.',
    '',
    '| Score | Role | Company | Source | Scope | Posted | Link |',
    '| --- | --- | --- | --- | --- | --- | --- |'
  ];
  for (const job of jobs.slice(0, 40)) {
    const source = job.sourceUrl
      ? (job.source === 'UX Jobs' ? '[Sourced by UX Jobs](' + job.sourceUrl + ')' : '[' + job.source + '](' + job.sourceUrl + ')')
      : job.source;
    lines.push('| ' + job.score + ' | ' + job.title.replace(/\|/g, '/') + ' | ' + job.company.replace(/\|/g, '/') + ' | ' + source + ' | ' + job.remoteScope + ' | ' + (job.postedAt?.slice(0, 10) ?? '—') + ' | [open](' + job.url + ') |');
  }
  if (errors.length) lines.push('', '## Source errors', '', ...errors.map((error) => '- ' + error));
  lines.push('', '_Generated by public/automation/scan.mjs. Job data belongs to the source boards; links point to the original postings._', '');
  return lines.join('\n');
}

export function sourceVisibleCount(sourceName, jobs) {
  return jobs.filter((job) =>
    sourceName === 'Curated verified listings'
      ? Boolean(job.curatedVerifiedAt)
      : job.source === sourceName
  ).length;
}

export function isUnknownRemoteCandidate(job) {
  return job?.active !== false && eligibility(job).reason === 'unknown: remote geography not stated';
}

export async function curatedListings(now = Date.now()) {
  const file = path.resolve('public/automation/curated-jobs.json');
  if (!fs.existsSync(file)) return [];
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(entries)) throw new Error('curated-jobs.json must contain an array');
  return entries.flatMap((entry) => {
    if (entry?.status !== 'open' || !entry?.verifiedAt || !entry?.expiresAt) return [];
    const verifiedAt = Date.parse(entry.verifiedAt);
    const expiresAt = Date.parse(entry.expiresAt);
    if (!Number.isFinite(verifiedAt) || !Number.isFinite(expiresAt) || verifiedAt > now || expiresAt <= now) return [];
    const job = entry.job;
    if (!job?.title || !job?.company || !job?.description || !job?.url || !job?.location) return [];
    try {
      const url = new URL(job.url);
      if (url.protocol !== 'https:') return [];
    } catch { return []; }
    if (!['worldwide', 'region', 'country', 'onsite', 'unknown'].includes(job.remoteScope)) return [];
    return [{
      ...job,
      id: job.id || `curated:${entry.id}`,
      source: job.source || 'Curated employer listings',
      tags: Array.isArray(job.tags) ? job.tags : [],
      active: true,
      remoteEvidence: job.remoteEvidence || 'Manually verified listing; see source URL.',
      curatedVerifiedAt: entry.verifiedAt,
      curatedExpiresAt: entry.expiresAt
    }];
  });
}

async function main() {
  const errors = [];
  const tasks = [
    { name: 'Curated verified listings', run: curatedListings },
    { name: 'Remotive', run: remotive },
    { name: 'Jobicy', run: jobicy },
    { name: 'Arbeitnow', run: arbeitnow },
    { name: 'Remote OK', run: remoteok },
    { name: 'We Work Remotely', run: weworkremotely },
    { name: 'Himalayas', run: himalayas },
    { name: 'eLearning Industry', run: elearningIndustry },
    { name: 'Aquent', run: aquent },
    { name: 'Teamed for Learning', run: teamed },
    { name: 'LXD Guild', run: lxdGuild },
    { name: 'Working Nomads', run: workingNomads },
    { name: 'UX Jobs', run: uxjobs }
  ];
  const sourceResults = await Promise.all(tasks.map(async (task) => {
    try {
      const result=await task.run();
      if(Array.isArray(result))return { name: task.name, status: 'ok', jobs: result };
      const {jobs,message}=result;
      if(message)errors.push(task.name+': '+message);
      return {name:task.name,status:message?'error':'ok',message,jobs};
    } catch (error) {
      const message = error?.message ?? String(error);
      errors.push(task.name + ': ' + message);
      return { name: task.name, status: 'error', message, jobs: [] };
    }
  }));
  const jobs = sourceResults.flatMap((result) => result.jobs);

  // Optional: LinkedIn job-alert emails from Gmail. A failure never blocks other sources.
  let linkedInHealth = null;
  const linkedInConfig = linkedInConfigFromEnv(process.env);
  if (linkedInConfig) {
    try {
      const result = await fetchLinkedInAlertJobs(linkedInConfig);
      const linkedIn = await linkedInFeedJobs(result.jobs, jobs, MIN_SCORE);
      jobs.push(...linkedIn);
      console.log('LinkedIn candidates: %d, verified employer links: %d', linkedIn.length, linkedIn.filter(j => j.applyUrl).length);
      console.log('LinkedIn alerts: ' + result.stats.messages + ' emails -> ' + result.stats.entries + ' unique jobs.');
      linkedInHealth = { name: 'LinkedIn alert', status: 'ok', emails: result.stats.messages, entries: result.stats.entries };
    } catch (error) {
      const message = error?.message ?? String(error);
      errors.push('LinkedIn alerts: ' + message);
      linkedInHealth = { name: 'LinkedIn alert', status: 'error', message };
    }
  }

  const { scored, scoredUnknown, restrictedJobs, counts } = await reconcileScan(jobs);
  const published = [...scored, ...scoredUnknown];
  console.log('Verified application links: %d of %d', published.filter(j => j.applyUrl).length, published.length);
  const reconciliation = JSON.stringify({ ...counts, sourceErrors: errors.length });
  console.log('Adapter records to published feed:', reconciliation);

  const sourceHealth = sourceResults.map((result) => ({
    name: result.name,
    status: result.status,
    count: result.jobs.length,
    visibleCount: sourceVisibleCount(result.name, scored),
    unknownRemoteCount: sourceVisibleCount(result.name, scoredUnknown),
    ...(result.message ? { message: result.message } : {})
  }));
  if (linkedInHealth) {
    sourceHealth.unshift({
      ...linkedInHealth,
      count: linkedInHealth.entries ?? 0,
      visibleCount: scored.filter((job) => job.source === linkedInHealth.name).length,
      unknownRemoteCount: scoredUnknown.filter((job) => job.source === linkedInHealth.name).length
    });
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'jobs.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    minScore: MIN_SCORE,
    sourceErrorCount: errors.length,
    sourceErrors: errors,
    fetched: jobs.length,
    eligible: counts.relevant,
    unknownRemoteCandidates: counts.unknownRelevant,
    unknownRemoteCount: scoredUnknown.length,
    count: scored.length,
    sources: sourceHealth,
    jobs: scored,
    ...(restrictedJobs.length ? { restrictedJobs } : {}),
    unknownRemoteJobs: scoredUnknown
  }, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'digest.md'), digest(scored, errors));

  console.log('Scanned ' + jobs.length + ' roles; ' + scored.length + ' confirmed Italy-eligible roles; ' + scoredUnknown.length + ' remote roles with unknown country eligibility; score floor ' + MIN_SCORE + '.');
  if (errors.length) console.error('Errors:\n' + errors.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const unknownSummary = `

### Remote roles with unknown applicant-country eligibility
${scoredUnknown.length} scored listings retained separately; these are not confirmed Italy-eligible and the app's include-unknown preference controls visibility.
`;
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, digest(scored, errors) + unknownSummary + '\n### Adapter records to published feed\n\n    ' + reconciliation + '\n');
  }
}

// Run the scan only when this file is the entry point, so tests can import
// scoreJob without triggering network fetches.
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
