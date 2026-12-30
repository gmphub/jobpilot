import { italyRemoteEligibility as checkItaly } from './scoring';
import type {
  StandingAnswers,
  ApplicationAnswer,
  ApplicationCheck,
  ApplicationDecision,
  ApplicationDraft,
  ApplicationEvidence,
  ApplicationAssetConfig,
  ApplicationCoverLetterAsset,
  ApplicationRule,
  ApplicationRuleMatch,
  ApplicationUpload,
  ATSPlatform,
  CVAsset,
  CVCategory,
  Job,
  Profile,
  TimelineEvent,
} from '../types';
import { generateCoverLetter } from './coverLetter';
import { seniorityCategory } from './seniority';
import { normalize, plainEvidence } from './text';
import { portfolioForForm, identityValueOrEmpty, isSyntheticIdentityValue, type IdentityField } from './identity';
import { chooseCvCategory } from './cvChoice';
import { authorisationDetail } from './standingAnswers';
import { posting } from './posting';
import { employerApplicationTargetUrl } from './verifiedEmployerLinks';

export const DEFAULT_APPLICATION_RULES: ApplicationRule[] = [
  {
    id: 'instructional-design', priority: 100, enabled: true,
    match: { titleAny: ['instructional designer', 'instructional design', 'e-learning designer', 'curriculum designer'], keywordAny: ['ADDIE', 'Articulate Storyline', 'Articulate Rise', 'SCORM', 'LMS'] },
    cvId: 'cv-master-default', coverLetterId: 'cl-instructional-design', generateTailoredCoverLetter: true,
    approvalMode: 'approval-required', requiredChecks: ['location', 'salary', 'workAuthorization', 'duplicateApplication']
  },
  {
    id: 'learning-experience-design', priority: 90, enabled: true,
    match: { titleAny: ['learning experience designer', 'learning designer', 'learning experience design'], keywordAny: ['learner experience', 'learner journey', 'learning journey', 'UX', 'adult learning', 'adult learners'] },
    cvId: 'cv-master-default', coverLetterId: 'cl-lxd', generateTailoredCoverLetter: true,
    approvalMode: 'approval-required', requiredChecks: ['location', 'salary', 'workAuthorization', 'duplicateApplication']
  },
  {
    id: 'senior-or-lead', priority: 80, enabled: true,
    match: { titleAny: ['senior', 'lead', 'principal', 'director', 'head'], titleNone: ['instructional design manager'] },
    cvId: 'cv-master-default', coverLetterId: 'cl-lxd', generateTailoredCoverLetter: true,
    approvalMode: 'approval-required', requiredChecks: ['location', 'salary', 'workAuthorization', 'duplicateApplication']
  }
];

export const DEFAULT_COVER_LETTER_ASSETS: ApplicationCoverLetterAsset[] = [
  { id: 'cl-general', label: 'General remote application letter', fileName: 'generated-general', mimeType: 'text/plain', active: true, targetRoles: ['general'], tone: 'direct' },
  { id: 'cl-lxd', label: 'Learning Experience Design letter', fileName: 'generated-lxd', mimeType: 'text/plain', active: true, targetRoles: ['learning experience design', 'learning designer'], tone: 'consultative' },
  { id: 'cl-instructional-design', label: 'Instructional Design letter', fileName: 'generated-instructional-design', mimeType: 'text/plain', active: true, targetRoles: ['instructional design', 'e-learning', 'curriculum design'], tone: 'formal' }
];

export const DEFAULT_APPLICATION_ASSET_CONFIG: ApplicationAssetConfig = {
  version: 1,
  assets: { cvIds: ['cv-master-default'], coverLetters: DEFAULT_COVER_LETTER_ASSETS },
  defaults: { cvId: 'cv-master-default', coverLetterId: 'cl-general', approvalMode: 'approval-required', generateTailoredCoverLetter: true, allowTailoredCv: false },
  rules: DEFAULT_APPLICATION_RULES
};

/** The built-in placeholder id used by the shipped rules before any upload exists. */
export const MASTER_CV_ASSET_ID = 'cv-master-default';

/** CV category each shipped rule intends to send. */
const RULE_CV_CATEGORY: Record<string, CVCategory> = {
  'instructional-design': 'instructional-design',
  'learning-experience-design': 'lxd',
  teacher: 'teacher',
  'language-ability': 'language-ability'
};

/**
 * The uploaded CV that stands in for the built-in master placeholder.
 *
 * Only a CV the owner flagged as master, made the default for LXD, or categorised as Learning Experience
 * counts. There is deliberately no "first active CV" fallback: when the library holds no master at all the
 * placeholder id stays unresolved and configuration validation reports it, instead of silently pointing
 * every rule at an arbitrary CV.
 */
export function masterCvAsset(cvs: CVAsset[]): CVAsset | undefined {
  const active = cvs.filter((cv) => cv.active);
  return active.find((cv) => cv.isMaster)
    ?? active.find((cv) => cv.defaultForCategories.includes('lxd'))
    ?? active.find((cv) => cv.category === 'lxd');
}

/**
 * Point the shipped rules and defaults at CVs that really exist.
 *
 * The built-in placeholder id is an alias for the master CV, so a library of
 * uploaded CVs works without hand-editing the asset configuration. Any other
 * unknown id is left untouched so a genuinely broken configuration is still
 * reported instead of silently repaired.
 */
export function reconcileApplicationAssets(
  config: ApplicationAssetConfig,
  cvs: CVAsset[],
  rules: ApplicationRule[] = config.rules
): { config: ApplicationAssetConfig; rules: ApplicationRule[] } {
  const active = cvs.filter((cv) => cv.active);
  const master = masterCvAsset(cvs);
  const byCategory = (category?: CVCategory) => category
    ? active.find((cv) => cv.category === category) ?? active.find((cv) => cv.defaultForCategories.includes(category))
    : undefined;
  const resolve = (cvId: string, category?: CVCategory) => {
    if (cvId !== MASTER_CV_ASSET_ID) return cvId;
    return (byCategory(category) ?? master)?.id ?? cvId;
  };
  const nextRules = rules.map((rule) => {
    const cvId = resolve(rule.cvId, RULE_CV_CATEGORY[rule.id]);
    return cvId === rule.cvId ? rule : { ...rule, cvId };
  });
  const defaults = { ...config.defaults, cvId: resolve(config.defaults.cvId) };
  const cvIds = Array.from(new Set([
    ...config.assets.cvIds.map((id) => resolve(id)),
    ...nextRules.map((rule) => rule.cvId),
    defaults.cvId
  ]));
  return { config: { ...config, assets: { ...config.assets, cvIds }, defaults }, rules: nextRules };
}

export function validateApplicationConfig(config: ApplicationAssetConfig, cvs: CVAsset[], rules: ApplicationRule[] = config.rules): string[] {
  const errors: string[] = [];
  const cvIds = new Set(cvs.filter((cv) => cv.active && config.assets.cvIds.includes(cv.id)).map((cv) => cv.id));
  const letterIds = new Set(config.assets.coverLetters.filter((letter) => letter.active).map((letter) => letter.id));
  if (!Number.isInteger(config.version) || config.version < 1) errors.push('Application configuration version is invalid.');
  if (!cvIds.has(config.defaults.cvId)) errors.push(`Default CV asset is unavailable: ${config.defaults.cvId}.`);
  if (!letterIds.has(config.defaults.coverLetterId)) errors.push(`Default cover-letter asset is unavailable: ${config.defaults.coverLetterId}.`);
  for (const rule of rules.filter((item) => item.enabled)) {
    if (!cvIds.has(rule.cvId)) errors.push(`Rule “${rule.id}” references an unavailable CV: ${rule.cvId}.`);
    if (!letterIds.has(rule.coverLetterId)) errors.push(`Rule “${rule.id}” references an unavailable cover letter: ${rule.coverLetterId}.`);
  }
  return errors;
}

export function detectATS(url: string, dom?: Document): ATSPlatform {
  // If we have a DOM (browser context), use page-based detection
  if (dom) {
    return detectATSFromDOMInternal(dom).platform;
  }
  // Fallback to URL-based detection (existing logic)
  if (posting(url)?.site === 'greenhouse') return 'greenhouse';
  const host = url.toLowerCase();
  if (host.includes('greenhouse')) return 'greenhouse';
  if (host.includes('lever.co')) return 'lever';
  if (host.includes('ashbyhq')) return 'ashby';
  if (host.includes('workable')) return 'workable';
  if (host.includes('smartrecruiters')) return 'smartrecruiters';
  return 'generic';
}

/**
 * Internal function to detect ATS from DOM (for browser context)
 */
function detectATSFromDOMInternal(dom: Document): { platform: ATSPlatform; confidence: number; signals: string[] } {
  // Greenhouse detection
  if (dom.querySelector('[data-gh-jid], [data-gh-jid]') ||
      dom.querySelector('input[name="gh_jid"]') ||
      dom.querySelector('meta[name="greenhouse-job-id"]') ||
      dom.body.innerHTML.includes('greenhouse.io') ||
      dom.body.innerHTML.includes('boards.greenhouse.io') ||
      window.location.hostname.includes('greenhouse.io')) {
    return { platform: 'greenhouse', confidence: 0.95, signals: ['greenhouse-dom'] };
  }

  // Lever detection
  if (dom.querySelector('[data-lever-job-id]') ||
      dom.querySelector('[data-qa="job-title"]') ||
      dom.body.innerHTML.includes('lever.co') ||
      window.location.hostname.includes('lever.co')) {
    return { platform: 'lever', confidence: 0.95, signals: ['lever-dom'] };
  }

  // Ashby detection
  if (dom.querySelector('[data-ashby-job-id]') ||
      dom.querySelector('[data-ashby-application-id]') ||
      dom.body.innerHTML.includes('ashbyhq.com') ||
      window.location.hostname.includes('ashbyhq.com')) {
    return { platform: 'ashby', confidence: 0.95, signals: ['ashby-dom'] };
  }

  // Workable detection
  if (dom.querySelector('[data-workable-job-id]') ||
      dom.querySelector('[data-ui="job-description"]') ||
      dom.body.innerHTML.includes('workable.com') ||
      window.location.hostname.includes('workable.com')) {
    return { platform: 'workable', confidence: 0.9, signals: ['workable-dom'] };
  }

  // SmartRecruiters detection
  if (dom.querySelector('[data-smartrecruiters-job-id]') ||
      dom.querySelector('[data-qa="job-description"]') ||
      dom.body.innerHTML.includes('smartrecruiters.com') ||
      window.location.hostname.includes('smartrecruiters.com')) {
    return { platform: 'smartrecruiters', confidence: 0.9, signals: ['smartrecruiters-dom'] };
  }

  // LinkedIn detection
  if (dom.querySelector('[data-tracking-control-name="job-details-topcard"]') ||
      dom.querySelector('[data-control-name="jobdetails_topcard"]') ||
      dom.body.innerHTML.includes('linkedin.com/jobs') ||
      window.location.hostname.includes('linkedin.com')) {
    return { platform: 'linkedin', confidence: 0.95, signals: ['linkedin-dom'] };
  }

  // Workday detection
  if (dom.querySelector('[data-automation-id="jobPosting"]') ||
      dom.body.innerHTML.includes('myworkdayjobs.com') ||
      window.location.hostname.includes('workday.com')) {
    return { platform: 'generic', confidence: 0.8, signals: ['workday-dom'] };
  }

  // iCIMS detection
  if (dom.querySelector('[data-i18n="job_description"]') ||
      dom.body.innerHTML.includes('icims.com') ||
      window.location.hostname.includes('icims.com')) {
    return { platform: 'generic', confidence: 0.8, signals: ['icims-dom'] };
  }

  // Taleo detection
  if (dom.body.innerHTML.includes('taleo.net') ||
      window.location.hostname.includes('taleo.net')) {
    return { platform: 'generic', confidence: 0.8, signals: ['taleo-dom'] };
  }

  // SuccessFactors detection
  if (dom.body.innerHTML.includes('successfactors.com') ||
      window.location.hostname.includes('successfactors.com')) {
    return { platform: 'generic', confidence: 0.8, signals: ['successfactors-dom'] };
  }

  // Fallback to URL-based detection
  return { platform: 'generic', confidence: 0.3, signals: ['url-fallback'] };
}

export function atsLabel(ats: ATSPlatform): string {
  return ats === 'generic' ? 'Generic form' : ats[0].toUpperCase() + ats.slice(1);
}

export interface PageAtsEvidence {
  url: string;
  /** Response HTML (or the relevant iframe/form/script markup) rendered by the destination page. */
  html?: string;
}

/**
 * Detect an ATS from the page actually rendered, for branded or custom career domains whose URL
 * alone says nothing. Only embedded resources are inspected (`iframe[src]`, `form[action]`,
 * `script[src]`): ordinary links or the word "greenhouse" in prose never decide the ATS.
 *
 * The URL's own canonical detection wins. When embedded signals name more than one vendor the
 * result stays generic instead of guessing.
 */
export function detectATSFromPage(page: PageAtsEvidence): ATSPlatform {
  const direct = detectATS(page.url);
  if (direct !== 'generic') return direct;
  const html = page.html ?? '';
  if (!html) return 'generic';
  const found = new Set<ATSPlatform>();
  const embed = /<(?:iframe|form|script)\b[^>]*\b(?:src|action)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = embed.exec(html))) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!raw || /^(?:about:|data:|javascript:)/i.test(raw)) continue;
    let host = '';
    try {
      host = new URL(raw, page.url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (/^(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io$|^boards-api\.greenhouse\.io$/.test(host)) found.add('greenhouse');
    else if (/^jobs(?:\.eu)?\.lever\.co$/.test(host)) found.add('lever');
    else if (/^jobs\.ashbyhq\.com$/.test(host)) found.add('ashby');
    else if (/^(?:apply|jobs)\.workable\.com$|\.workable\.com$/.test(host)) found.add('workable');
    else if (/^(?:jobs|careers)\.smartrecruiters\.com$/.test(host)) found.add('smartrecruiters');
  }
  return found.size === 1 ? [...found][0] : 'generic';
}

/** Only real PDF assets with a reachable byte source can be selected for an application. */
export function isUploadablePdfAsset(cv: CVAsset | undefined): cv is CVAsset {
  if (!cv?.active || cv.id === 'cv-master-default') return false;
  const fileName = (cv.fileName ?? cv.label ?? '').trim();
  const isPdf = /\.pdf$/i.test(fileName) || (cv.mimeType ?? '').toLowerCase() === 'application/pdf';
  if (!isPdf) return false;
  const localPdf = /^data:application\/pdf(?:;|,)/i.test(cv.localDataUrl ?? '');
  const cloudPdf = Boolean(cv.storageUrl);
  const folderPdf = cv.source === 'folder' && /\.pdf$/i.test(fileName);
  return localPdf || cloudPdf || folderPdf;
}

export function selectCV(job: Job, cvs: CVAsset[], preferredId?: string): { cv?: CVAsset; reason: string; warning?: string } {
  const choice = chooseCvCategory(job);
  const category = choice.category;
  const active = cvs.filter(isUploadablePdfAsset);
  if(job.selectedCvId){
    const cv=active.find(item=>item.id===job.selectedCvId);
    return cv?{cv,reason:'Selected for this application.'}:{reason:'Selected CV unavailable.',warning:'Choose an active PDF before preparing this application.'};
  }
  const ruleCv = preferredId ? active.find((cv) => cv.id === preferredId) : undefined;
  // A matched rule is honoured when it agrees with the posting analysis, or when that analysis is unsure.
  // When the posting clearly points to another CV, the evidence wins over a broad keyword rule.
  const preferredByRule = ruleCv && (ruleCv.category === category || choice.confidence !== 'high') ? ruleCv : undefined;
  const overruled = ruleCv && !preferredByRule ? ruleCv : undefined;
  const preferred = preferredByRule
    ?? active.find((cv) => cv.defaultForCategories.includes(category) && cv.category === category)
    ?? active.find((cv) => cv.defaultForCategories.includes(category))
    ?? active.find((cv) => cv.category === category)
    ?? masterCvAsset(active)
    ?? active[0];
  if (!preferred) return { reason: 'No active CV has been uploaded.', warning: 'Upload a CV before preparing an application.' };
  const warnings: string[] = [];
  if (preferred.category !== category && category !== 'lxd') warnings.push(`No ${category.replace('-', ' ')} CV is uploaded; sending ${preferred.label} instead.`);
  if (overruled) warnings.push(`The posting clearly points to ${category.replace('-', ' ')}, so that CV was chosen over ${overruled.label}.`);
  return {
    cv: preferred,
    reason: preferredByRule && preferredByRule.category !== category
      ? `Selected by the ${preferredId} application rule (posting signals are mixed).`
      : choice.reason,
    warning: warnings.length ? warnings.join(' ') : undefined
  };
}

function containsAny(haystack: string, terms?: string[]) {
  return !terms?.length || terms.some((term) => haystack.includes(normalize(term)));
}
function containsAll(haystack: string, terms?: string[]) {
  return !terms?.length || terms.every((term) => haystack.includes(normalize(term)));
}

function matchesRule(job: Job, rule: ApplicationRule): { matched: boolean; reasons: string[]; score: number } {
  const title = normalize(job.title);
  const text = normalize(`${job.title} ${job.description} ${job.tags.join(' ')}`);
  const match: ApplicationRuleMatch = rule.match;
  const titleAny = containsAny(title, match.titleAny);
  const titleAll = containsAll(title, match.titleAll);
  const titleNone = !(match.titleNone ?? []).some((term) => title.includes(normalize(term)));
  const keywordAny = containsAny(text, match.keywordAny);
  const keywordAll = containsAll(text, match.keywordAll);
  const source = !match.sourceAny?.length || match.sourceAny.some((item) => normalize(item) === normalize(job.source));
  const remote = !match.remoteScopeAny?.length || match.remoteScopeAny.includes(job.remoteScope);
  const seniority = !match.seniorityAny?.length || match.seniorityAny.includes(seniorityCategory(job.title));
  const matched = titleAny && titleAll && titleNone && keywordAny && keywordAll && source && remote && seniority;
  const reasons: string[] = [];
  if (match.titleAny?.length && titleAny) reasons.push(`Title contains ${match.titleAny.find((term) => title.includes(normalize(term))) ?? 'a configured target'}`);
  if (match.keywordAny?.length && keywordAny) reasons.push('Description contains a configured skill signal');
  if (match.sourceAny?.length && source) reasons.push(`Source is ${job.source}`);
  if (match.remoteScopeAny?.length && remote) reasons.push(`Remote scope is ${job.remoteScope}`);
  const criteria = [match.titleAny, match.titleAll, match.titleNone, match.keywordAny, match.keywordAll, match.sourceAny, match.remoteScopeAny, match.seniorityAny].filter((item) => item?.length).length || 1;
  const satisfied = [titleAny, titleAll, titleNone, keywordAny, keywordAll, source, remote, seniority].filter(Boolean).length;
  return { matched, reasons, score: satisfied / (criteria + (8 - criteria)) };
}

export function evaluateApplicationRules(job: Job, rules: ApplicationRule[] = DEFAULT_APPLICATION_RULES): ApplicationDecision {
  const ordered = rules.filter((rule) => rule.enabled).sort((a, b) => b.priority - a.priority);
  for (const rule of ordered) {
    const result = matchesRule(job, rule);
    if (result.matched) {
      return { selectedCvId: rule.cvId, selectedCoverLetterId: rule.coverLetterId, matchedRuleId: rule.id, ruleScore: result.score, fallback: false, reasons: result.reasons.length ? result.reasons : [`Matched rule ${rule.id}`], warnings: [] };
    }
  }
  return { selectedCoverLetterId: 'cl-general', ruleScore: 0, fallback: true, reasons: ['No enabled rule fully matched this job.'], warnings: ['Fallback selection — verify the documents and required checks.'] };
}

/**
 * Workspace identity is canonical. CV extraction contributes professional content,
 * but incomplete extracted identity fields must never erase the user's saved profile.
 */
export function profileForApplication(cvProfile: Profile | undefined, workspaceProfile: Profile): Profile {
  const identity = (field: IdentityField, workspace: string | undefined, cv: string | undefined) =>
    identityValueOrEmpty(field, workspace) || identityValueOrEmpty(field, cv);
  const list = <T>(cv: T[] | undefined, workspace: T[] | undefined) => cv?.length ? cv : (workspace ?? []);
  const base = cvProfile ? { ...cvProfile, ...workspaceProfile } : { ...workspaceProfile };
  return {
    ...base,
    name: identity('name', workspaceProfile.name, cvProfile?.name),
    email: identity('email', workspaceProfile.email, cvProfile?.email),
    phone: identity('phone', workspaceProfile.phone, cvProfile?.phone),
    location: identity('location', workspaceProfile.location, cvProfile?.location),
    linkedin: identity('linkedin', workspaceProfile.linkedin, cvProfile?.linkedin),
    portfolio: identity('portfolio', workspaceProfile.portfolio, cvProfile?.portfolio),
    timezone: workspaceProfile.timezone?.trim() || cvProfile?.timezone || '',
    summary: cvProfile?.summary?.trim() || workspaceProfile.summary,
    skills: list(cvProfile?.skills, workspaceProfile.skills),
    tools: list(cvProfile?.tools, workspaceProfile.tools),
    languages: list(cvProfile?.languages, workspaceProfile.languages),
    experiences: list(cvProfile?.experiences, workspaceProfile.experiences),
    education: list(cvProfile?.education, workspaceProfile.education),
    certifications: list(cvProfile?.certifications, workspaceProfile.certifications)
  };
}

function profileAnswers(profile: Profile): ApplicationAnswer[] {
  const values = {
    name: identityValueOrEmpty('name', profile.name),
    email: identityValueOrEmpty('email', profile.email),
    phone: identityValueOrEmpty('phone', profile.phone),
    location: identityValueOrEmpty('location', profile.location),
    linkedin: identityValueOrEmpty('linkedin', profile.linkedin),
    portfolio: portfolioForForm(profile.portfolio)
  };
  const linkedin = values.linkedin ? (values.linkedin.startsWith('http') ? values.linkedin : 'https://' + values.linkedin) : '';
  const portfolio = values.portfolio;
  const confidence = (field: IdentityField, value: string): ApplicationAnswer['confidence'] =>
    value && !isSyntheticIdentityValue(field, value) ? 'high' : 'low';
  return [
    { id: 'name', label: 'Full name', value: values.name, source: 'profile', confidence: confidence('name', values.name), sensitive: false, requiresApproval: true, approved: false },
    { id: 'email', label: 'Email', value: values.email, source: 'profile', confidence: confidence('email', values.email), sensitive: true, requiresApproval: true, approved: false },
    { id: 'phone', label: 'Phone', value: values.phone, source: 'profile', confidence: confidence('phone', values.phone), sensitive: true, requiresApproval: true, approved: false },
    { id: 'location', label: 'Current location', value: values.location, source: 'profile', confidence: confidence('location', values.location), sensitive: true, requiresApproval: true, approved: false },
    { id: 'linkedin', label: 'LinkedIn', value: linkedin, source: 'profile', confidence: confidence('linkedin', values.linkedin), sensitive: false, requiresApproval: true, approved: false },
    { id: 'portfolio', label: 'Portfolio / Website', value: portfolio, source: 'profile', confidence: confidence('portfolio', values.portfolio), sensitive: false, requiresApproval: true, approved: false }
  ];
}
function check(key: ApplicationCheck['key'], label: string, status: ApplicationCheck['status'], detail: string, required = true): ApplicationCheck {
  return { key, label, status, detail, required };
}

function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|source$|ref$)/i.test(key)) parsed.searchParams.delete(key);
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/$/, '')}${parsed.search}`.toLowerCase();
  } catch {
    return normalize(url).replace(/\/$/, '');
  }
}

function hasApplicationHistory(job: Job): boolean {
  return ['applied', 'interview', 'offer'].includes(job.status)
    || Boolean(job.applicationUrl)
    || (job.timeline ?? []).some((event) => /application|applied|submitted|interview|offer/i.test(`${event.label} ${event.detail ?? ''}`));
}

export function findDuplicateApplication(job: Job, existingJobs: Job[] = []): Job | undefined {
  const targetUrl = canonicalUrl(job.url);
  const targetExternalId = normalize(job.externalId ?? '');
  const targetCompany = normalize(job.company);
  const targetTitle = normalize(job.title);
  return existingJobs.find((candidate) => {
    if (candidate.id === job.id || !hasApplicationHistory(candidate)) return false;
    const sameExternalId = Boolean(targetExternalId && normalize(candidate.externalId ?? '') === targetExternalId);
    const sameUrl = Boolean(targetUrl && canonicalUrl(candidate.url) === targetUrl);
    const sameCompanyAndTitle = normalize(candidate.company) === targetCompany && normalize(candidate.title) === targetTitle;
    return sameExternalId || sameUrl || sameCompanyAndTitle;
  });
}

function checksForJob(job: Job, requiredChecks: ApplicationCheck['key'][], duplicate?: Job, standing?: StandingAnswers, countries?: Profile["countryAnswers"]): ApplicationCheck[] {
  const required = new Set(requiredChecks);
  const checks: ApplicationCheck[] = [];
  if (required.has('location')) {
    const geo=checkItaly(job);
    const limited = (!geo.eligible && (geo.reason==='excludes Italy'||geo.reason==='onsite'||geo.reason.startsWith('country-limited'))) || job.remoteScope === 'country' || job.remoteScope === 'onsite' || standing?.locationEligibility === 'blocker';
    const open = job.remoteScope === 'region' || job.remoteScope === 'unknown';
    const resolvedByOwner = open && geo.eligible && standing?.locationEligibility === 'pass';
    const evidence = plainEvidence(job.remoteEvidence)
      || 'The posting does not state its eligible locations in readable text; open the original posting to check.';
    checks.push(
      check(
        'location',
        'Location eligibility',
        limited ? 'blocker' : open && !resolvedByOwner ? 'needs-user-input' : 'pass',
        standing?.locationEligibility === 'blocker'
          ? 'Your saved location setting blocks application preparation. Update Standing answers in Settings to change it.'
          : limited && job.remoteScope!=='country' && job.remoteScope!=='onsite'
          ? 'Review the work location before applying. The posting indicates '+geo.reason+'.'
          : job.remoteScope === 'worldwide'
          ? 'Worldwide remote scope is compatible with the current search.'
          : resolvedByOwner
            ? `Remote-scoped posting; your standing answer is that these are eligible. ${evidence}`.trim()
            : evidence,
        limited || (open && !resolvedByOwner)
      )
    );
  }
  if (required.has('salary')) {
    const proceed = !job.salary && standing?.salaryNotStated === 'proceed';
    checks.push(check('salary', 'Salary signal', job.salary || proceed ? 'pass' : 'needs-user-input', job.salary ?? (proceed ? 'No salary is stated; your standing answer is to proceed. The employer form still asks for expectations and you review it before Submit.' : 'No salary is stated; confirm whether to proceed.')));
  }
  if (required.has('workAuthorization')) {
    const legalText = (job.description || '').replace(/\bU\.S\./gi,'USA');
    const requests=[...legalText.matchAll(/\b(?:right|permission|authori[sz](?:ed|ation)|eligible) to work in (?:the )?([a-z]+(?: kingdom| states| union)?)/gi)].map(m=>m[1].toLowerCase()).filter(x=>!['us','usa','united states'].includes(x));
    const usScope=/\b(?:in (?:the )?US|USA|United States|H-1B|US (?:visa|work|employment))\b/i.test(legalText);
    if((requests.length&&usScope)||(!requests.length&&!usScope&&/\b(?:authori[sz](?:ed|ation) to work|work authori[sz]ation|right to work|visa sponsorship|require sponsorship)\b/i.test(legalText))){
      checks.push(check('workAuthorization','Work authorisation','needs-user-input','Confirm the country and work permission before proceeding.'));
    }else if(requests.length){
      const codes:Record<string,string>={italy:'IT',germany:'DE',france:'FR',spain:'ES',uk:'GB','united kingdom':'GB',canada:'CA'};
      const saved=new Set(requests).size===1?countries?.[codes[requests[0]]]:undefined;
      const complete=saved?.authorisation && saved.sponsorship;
      checks.push(check('workAuthorization','Work authorisation',complete?'pass':'needs-user-input',complete?
        requests[0]+' — authorised '+saved.authorisation+', sponsorship '+saved.sponsorship+'.':'Verify work permission for the requested country. US answers do not apply.'));
    }else{
    const answered = !!standing && standing.workAuthorisation !== 'ask';
    checks.push(check('workAuthorization', 'US work authorisation', answered ? 'pass' : 'needs-user-input', answered ? authorisationDetail(standing) : 'User confirmation is required; JobPilot never infers authorisation from location.'));
    }
  }
  if (required.has('availability')) {
    const available = standing?.availability !== 'ask';
    checks.push(check('availability', 'Availability', available ? 'pass' : 'needs-user-input', available ? 'Your standing answer: available to start immediately.' : 'Confirm notice period or availability before sending.'));
  }
  if (required.has('duplicateApplication')) checks.push(check('duplicateApplication', 'Duplicate application', duplicate ? 'blocker' : 'pass', duplicate ? `A previous local application may match this role: ${duplicate.title} at ${duplicate.company}. Review the Pipeline before proceeding.` : 'No duplicate was detected during local draft preparation.'));
  return checks;
}

function evidenceForDraft(job: Job, decision: ApplicationDecision, answers: ApplicationAnswer[], now: string, uploads: ApplicationUpload[] = []): ApplicationEvidence[] {
  return [
    { id: `decision:${job.id}`, kind: 'decision', label: 'Rule decision', value: decision.matchedRuleId ?? 'fallback', source: 'rule', confidence: decision.fallback ? 'medium' : 'high', capturedAt: now },
    ...answers.map((answer) => ({ id: `field:${job.id}:${answer.id}`, kind: 'field' as const, label: answer.label, value: answer.value, source: 'profile' as const, confidence: answer.confidence, capturedAt: now })),
    ...uploads.map((upload) => ({ id: `upload:${job.id}:${upload.id}`, kind: 'upload' as const, label: `Upload prepared: ${upload.label}`, value: upload.assetId, source: 'user-entered' as const, confidence: 'high' as const, capturedAt: now }))
  ];
}

export function timelineEvent(id: string, label: string, detail?: string): TimelineEvent {
  return { id: `${Date.now()}-${id}`, date: new Date().toISOString(), label, ...(detail ? { detail } : {}) };
}

export function markUploadUploaded(draft: ApplicationDraft, uploadId: string): ApplicationDraft {
  const upload = draft.uploads.find((item) => item.id === uploadId);
  if (!upload || upload.status === 'uploaded') return draft;
  return {
    ...draft,
    updatedAt: new Date().toISOString(),
    uploads: draft.uploads.map((item) => (item.id === uploadId ? { ...item, status: 'uploaded' } : item)),
    evidence: [
      ...draft.evidence,
      {
        id: `upload:uploaded:${upload.id}:${Date.now()}`,
        kind: 'upload',
        label: `Upload marked complete: ${upload.label}`,
        value: upload.assetId,
        source: 'user-entered',
        confidence: 'high',
        capturedAt: new Date().toISOString()
      }
    ]
  };
}

const CONFIRMATION_PATTERNS = [
  /thank you for (your )?appl/i,
  /application (was |has been )?(successfully )?(received|submitted)/i,
  /we('ve| have) received your application/i,
  /your application (was|has been) (received|submitted)/i,
  /application (is )?complete/i
];

export function detectSubmissionConfirmation(text: string): boolean {
  return Boolean(text) && CONFIRMATION_PATTERNS.some((pattern) => pattern.test(text));
}

export function markSubmissionSent(draft: ApplicationDraft): ApplicationDraft {
  if (draft.state === 'submitted' || draft.state === 'confirmed' || draft.state === 'submission-uncertain') return draft;
  const now = new Date().toISOString();
  return {
    ...draft,
    state: 'submitted',
    updatedAt: now,
    evidence: [
      ...draft.evidence,
      { id: `submitted:${Date.now()}`, kind: 'browser', label: 'User marked the application as sent', source: 'user-entered', confidence: 'high', capturedAt: now }
    ]
  };
}

export function markSubmissionOutcome(draft: ApplicationDraft, outcome: 'confirmed' | 'uncertain', reference?: string): ApplicationDraft {
  if (draft.state !== 'submitted' && draft.state !== 'approved') return draft;
  const now = new Date().toISOString();
  return {
    ...draft,
    state: outcome === 'confirmed' ? 'confirmed' : 'submission-uncertain',
    updatedAt: now,
    evidence: [
      ...draft.evidence,
      outcome === 'confirmed'
        ? { id: `confirmation:${Date.now()}`, kind: 'confirmation', label: 'Submission confirmation detected', value: reference, source: 'user-entered', confidence: 'high', capturedAt: now }
        : { id: `uncertain:${Date.now()}`, kind: 'confirmation', label: 'No confirmation detected; submission is uncertain', value: reference, source: 'user-entered', confidence: 'medium', capturedAt: now }
    ]
  };
}

export function retryAllowed(draft: ApplicationDraft): boolean {
  return draft.state !== 'submission-uncertain';
}

export function prepareApplicationDraft(job: Job, profile: Profile, cvs: CVAsset[], rules: ApplicationRule[] = DEFAULT_APPLICATION_RULES, existing?: ApplicationDraft, config: ApplicationAssetConfig = { ...DEFAULT_APPLICATION_ASSET_CONFIG, assets: { ...DEFAULT_APPLICATION_ASSET_CONFIG.assets, cvIds: cvs.map((cv) => cv.id) } }, existingJobs: Job[] = [], standing?: StandingAnswers): ApplicationDraft {
  const reconciled = reconcileApplicationAssets(config, cvs, rules);
  const effectiveConfig = reconciled.config;
  const effectiveRules = reconciled.rules;
  const configErrors = validateApplicationConfig(effectiveConfig, cvs, effectiveRules);
  if (configErrors.length) {
    const now = new Date().toISOString();
    const answers = profileAnswers(profile);
    const decision: ApplicationDecision = { selectedCoverLetterId: config.defaults.coverLetterId, fallback: false, ruleScore: 0, reasons: ['Application configuration is invalid.'], warnings: configErrors };
    return { id: existing?.id ?? `application:${job.id}`, jobId: job.id, ats: detectATS(employerApplicationTargetUrl(job)), state: 'needs-user-input', selectedCoverLetterId: undefined, coverLetter: undefined, answers, checks: [], decision, uploads: [], evidence: evidenceForDraft(job, decision, answers, now), blockers: [...configErrors, 'ATS preparation is blocked until asset configuration is corrected.'], warnings: configErrors, selectedReason: 'Invalid application asset configuration.', createdAt: existing?.createdAt ?? now, updatedAt: now };
  }
  const decision = evaluateApplicationRules(job, effectiveRules);
  const prior=existing?.cvAssetId;
  const selected = selectCV(!job.selectedCvId && prior && cvs.some(c=>c.id===prior&&isUploadablePdfAsset(c))?{...job,selectedCvId:prior}:job, cvs, decision.selectedCvId);
  if(selected.cv)decision.selectedCvId=selected.cv.id;
  const now = new Date().toISOString();
  const ats = detectATS(employerApplicationTargetUrl(job));
  const selectedRule = effectiveRules.find((rule) => rule.id === decision.matchedRuleId);
  const duplicate = findDuplicateApplication(job, existingJobs);
  const checks = checksForJob(job, selectedRule?.requiredChecks ?? ['location', 'workAuthorization', 'duplicateApplication'], duplicate, standing, profile.countryAnswers);
  const blockers = [...(selected.cv ? [] : ['No CV selected']), ...checks.filter((item) => item.required && item.status === 'blocker').map((item) => item.detail)];
  const warnings = [...decision.warnings, selected.warning, ats === 'generic' ? 'ATS could not be identified; browser preparation will be conservative.' : undefined].filter(Boolean) as string[];
  const applicationProfile = profileForApplication(selected.cv?.profile, profile);
  const answers = profileAnswers(applicationProfile);
  const uploads: ApplicationUpload[] = selected.cv ? [{ id: `cv:${selected.cv.id}`, label: selected.cv.label, assetId: selected.cv.id, mimeType: selected.cv.mimeType, status: 'ready' }] : [];
  const evidence = evidenceForDraft(job, decision, answers, now, uploads);
  return {
    id: existing?.id ?? `application:${job.id}`, jobId: job.id, ats, state: duplicate ? 'duplicate-suspected' : blockers.length || checks.some((item) => item.required && item.status === 'needs-user-input') ? 'needs-user-input' : 'ready-for-approval',
    cvAssetId: selected.cv?.id, selectedCoverLetterId: decision.selectedCoverLetterId,
    coverLetter: (existing?.jobId === job.id ? existing.coverLetter : undefined) ??
      (job.coverLetter?.trim() ? job.coverLetter : generateCoverLetter(job, applicationProfile, job.coverLetterTone ?? 'formal')), answers, checks, decision, uploads, evidence,
    blockers, warnings, selectedReason: selected.reason, createdAt: existing?.createdAt ?? now, updatedAt: now
  };
}

export function draftReady(draft: ApplicationDraft): boolean {
  return draft.state === 'ready-for-approval' && draft.blockers.length === 0 && draft.answers.every((answer) => !answer.requiresApproval || answer.approved === true) && draft.checks.every((item) => item.status === 'pass' || !item.required);
}

export function seniorityForJob(job: Job): string { return seniorityCategory(job.title); }
