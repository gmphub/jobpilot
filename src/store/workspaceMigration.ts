import { BACKUP_PAYLOAD_VERSION } from '../lib/workspaceData';
import type { AppState, ApplicationAssetConfig, ApplicationRule, CVAsset, Job, Profile, ScanReport, Settings } from '../types';
import { sanitizeRelevanceFeedback } from '../lib/scoring';
import { normalize } from '../lib/text';
import { DEFAULT_APPLICATION_ASSET_CONFIG, DEFAULT_APPLICATION_RULES } from '../lib/applicationAssistant';

const LEGACY_PORTFOLIO_LINKS = 'professorparticular.info/LXD/index.html · fluencia.it/free-classes.html';
const PORTFOLIO_LINKS = 'https://professorparticular.info/lxd · https://fluencia.it';

export const defaultProfile: Profile = {
  name: 'Your Name',
  headline: 'Learning Experience Designer · Information Designer · EdTech',
  email: 'you@example.com',
  phone: '',
  location: 'Europe (remote)',
  linkedin: '',
  portfolio: PORTFOLIO_LINKS,
  summary:
    'Educator and information designer who builds learning experiences end to end — from the first onboarding step to the moment a concept finally clicks — with twenty years of watching how people understand, organise and remember information.',
  skills: [
    'Learning Experience Design',
    'Learner Journey and Onboarding Design',
    'Information Design and Architecture',
    'Curriculum and Content Structuring',
    'Usability and Accessibility',
    'User-Centred Design',
    'Multilingual Communication',
    'AI-Assisted Learning Workflows',
    'Teaching Material Development',
    'Information Structuring and Simplification'
  ],
  tools: ['Figma', 'Adobe XD', 'Adobe Photoshop', 'AI content workflows'],
  languages: [
    { name: 'Italian', level: 'Native' },
    { name: 'Portuguese', level: 'Native' },
    { name: 'English', level: 'Native' },
    { name: 'Spanish', level: 'Fluent' }
  ],
  targetTitles: [
    'Learning Experience Designer',
    'Instructional Designer',
    'Senior Instructional Designer',
    'Learning Designer',
    'E-Learning Designer',
    'Curriculum Designer',
    'UX Designer',
    'UI Designer',
    'UX/UI Designer',
    'Product Designer',
    'Product Design',
    'Interaction Designer',
    'User Experience Designer'
  ],
  excludeKeywords: ['Arabic', 'Sales'],
  timezone: 'Europe/Rome',
  remoteOnly: true,
  experiences: [
    {
      id: 'exp-founder',
      role: 'Founder — Online Language-Learning Business',
      organisation: 'Independent learning business',
      period: 'Present · Remote · Brazil / Italy',
      location: 'Remote',
      bullets: [
        'Designed the full learner journey — discovery, onboarding, learning experiences, content delivery and retention — and refined it through learner feedback and direct observation.',
        'Built a reusable content framework (lesson structures, templates, resources) that reduced preparation time and kept the experience consistent.',
        'Redesigned onboarding with materials, FAQs, learning pathways and automated communications to cut confusion and increase learner autonomy.',
        'Implemented AI-assisted workflows for content creation, planning, communication and research, reducing manual effort.',
        'Own the site, marketing and product decisions; online English course on Udemy.'
      ]
    },
    {
      id: 'exp-teacher',
      role: 'Italian and English Teacher',
      organisation: 'Independent teaching practice',
      period: '2006 – Present · Brazil / Italy',
      location: 'Brazil / Italy',
      bullets: [
        "Hundreds of learners — individuals, classes and professionals — taught with content, examples and methods adapted to each learner's level and needs.",
        "Taught Italian to two classes through UNEB's university extension programme; trained professionals at companies and hotels in Salvador and the Metropolitan Region, focused on practical communication.",
        'Created explanations and materials using visual metaphors, practical examples and cultural references to make language concepts accessible and memorable.'
      ]
    },
    {
      id: 'exp-freelance',
      role: 'Freelance — Information Design and UX/UI',
      organisation: 'Independent design practice',
      period: '2000 – Present · Italy / Brazil',
      location: 'Remote',
      bullets: [
        'Applied information design, usability and visual communication to digital projects and teaching materials, working in Figma, Adobe XD and Adobe Photoshop.',
        'Structured complex information into clear, logical learning content. Selected LXD and information-design projects at professorparticular.info/LXD.'
      ]
    },
    {
      id: 'exp-ops',
      role: 'Operations Manager',
      organisation: 'Grupo Nortesul',
      period: '2012 – 2014 · Lauro de Freitas, Brazil',
      location: 'Brazil',
      bullets: [
        'Coordinated daily operations in the life-insurance and legal-assistance sector; selected and trained staff, building experience in professional training.',
        'Supervised commercial and marketing activities and supported company directors in decision-making.'
      ]
    }
  ],
  education: [
    {
      id: 'edu-1',
      degree: 'BA (Hons) Graphic Information Design',
      institution: 'University of Westminster — London',
      period: '1997 – 2000'
    }
  ],
  certifications: ['BEP CET Certificate'],
  // Defaults are not a user edit and must never outrank a saved profile at sync.
  updatedAt: '1970-01-01T00:00:00.000Z'
};

// Migrate only the previous defaults. Never overwrite an owner's ordered links during sync.
function withPortfolioLinks(profile: Profile): Profile {
  const links = profile?.portfolio?.trim();
  if (links !== LEGACY_PORTFOLIO_LINKS && !/^(?:https?:\/\/)?(?:www\.)?behance\.net\/[^\s]+$/i.test(links || '')) return profile;
  return { ...profile, portfolio: PORTFOLIO_LINKS };
}

const PORTFOLIO_BULLET = 'Selected LXD and information-design projects at professorparticular.info/LXD.';

// Also refresh the one profile bullet that still pointed at Behance.
export function withCurrentContent(profile: Profile): Profile {
  if (!profile) return profile;
  const experiences = (profile.experiences ?? []).map((experience) => ({
    ...experience,
    bullets: (experience.bullets ?? []).map((bullet) =>
      bullet.includes('Selected projects on Behance') ? PORTFOLIO_BULLET : bullet
    )
  }));
  const targetTitles = [...new Set([...(profile.targetTitles ?? []), 'UX Designer', 'UI Designer', 'UX/UI Designer', 'Product Designer', 'Product Design', 'Interaction Designer', 'User Experience Designer'])];
  return { ...withPortfolioLinks(profile), targetTitles, excludeKeywords: mergeExcludeKeywords(profile.excludeKeywords), experiences };
}

export function withCurrentCv(cv: CVAsset): CVAsset {
  const extractedText = cv.extractedText
    ?.replace(/behance(?:\.net\/[^\s,;)]*)?/gi, 'professorparticular.info/LXD/index.html')
    .replace(/www\.behance\.net\/[^\s,;)]*/gi, 'professorparticular.info/LXD/index.html');
  // Keep the uploaded file's exact name as the CV's display name so the library
  // and the PDF export match what the user actually uploaded.
  const isUserUpload = cv.fileName && cv.fileName !== 'profile-editor';
  const label = cv.id === 'cv-master-default'
    ? 'Master CV — Learning Experience Design'
    : isUserUpload && cv.fileName !== cv.label ? cv.fileName! : cv.label;
  return { ...cv, label, profile: withCurrentContent(cv.profile), extractedText };
}

const SYNTHETIC_CV_ID = 'cv-master-default';
/** The built-in placeholder CV is not a real file; never persist or merge it. */
export const withoutSyntheticCv = <T extends { id: string }>(cvs: T[]): T[] => cvs.filter((cv) => cv.id !== SYNTHETIC_CV_ID);

/** Sources permanently retired: dropped from defaults and from every persisted payload. */
const RETIRED_SOURCES = ['Jobspresso', 'Authentic Jobs', 'Remote.co'] as const;

export function withoutRetiredSources(sources: Record<string, boolean>): Record<string, boolean> {
  const next = { ...sources };
  for (const name of RETIRED_SOURCES) delete next[name];
  return next;
}

export const defaultSettings: Settings = {
  enabledSources: {
    Remotive: true,
    Jobicy: true,
    Himalayas: true,
    'eLearning Industry': true,
    HigherEdJobs: true,
    TES: true,
    'Teamed for Learning': true,
    'LXD Guild': true,
    'Working Nomads': true,
    'Remote Rocketship': true,
    Aquent: true,
    'UX Jobs': true,
    Arbeitnow: true,
    'Remote OK': false,
    'We Work Remotely': true,
    Foundever: false,
    Adzuna: false, // enabled only after the owner's own app_id/app_key are saved in this browser
    'Remote Leaf': true // now served via sitemap scrape (see sources.ts)
  },
  scanOnOpen: true,
  minScore: 40,
  searchTerms: [
    'instructional designer',
    'learning experience designer',
    'learning designer',
    'e-learning designer'
  ],
  proxyUrl: '',
  digestEmail: 'you@example.com',
  theme: 'light',
  onboardingComplete: false,
  includeUnknownRemote: true,
  notifyOnNewJobs: true,
  standingAnswers: {
    locationEligibility: 'pass',
    workAuthorisation: 'no',
    sponsorshipRequired: true,
    salaryNotStated: 'proceed'
  }
};

export const defaultCv: CVAsset = {
  id: 'cv-master-default',
  label: 'Master CV — Learning Experience Design',
  category: 'lxd',
  fileName: 'profile-editor',
  mimeType: 'text/plain',
  profile: defaultProfile,
  active: true,
  defaultForCategories: ['lxd', 'general'],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
};

type RecordValue = Record<string, unknown>;

function asRecord(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
}

function withoutStarterJobs(value: unknown): Job[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Job => {
    const job = asRecord(item);
    return Boolean(job && typeof job.id === 'string' && typeof job.source === 'string' && job.source !== 'Starter example' && !job.id.startsWith('starter:'));
  });
}

/**
 * Auto-submit was removed from the product: a persisted rule that asked for it keeps its data
 * but falls back to the stricter explicit approval, never to a looser mode.
 */
function humanApprovalMode<T extends { approvalMode?: string }>(item: T): T {
  return item.approvalMode === 'prepare-only' || item.approvalMode === 'approval-required'
    ? item
    : { ...item, approvalMode: 'approval-required' };
}

/** Keep the owner's exclusions usable: trim, collapse whitespace and de-duplicate case-insensitively. */
function mergeExcludeKeywords(value: unknown): string[] {
  const merged = ['Arabic', 'Sales', ...(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of merged) {
    const keyword = raw.trim().replace(/\s+/g, ' ');
    const key = normalize(keyword);
    if (!keyword || seen.has(key)) continue;
    seen.add(key);
    result.push(keyword);
  }
  return result;
}

/** Convert the versioned Zustand payload into the current persisted shape. */
export function migratePersistedState(persisted: unknown): Partial<AppState> {
  const saved = asRecord(persisted) ?? {};
  const savedProfile = asRecord(saved.profile);
  const savedSettings = asRecord(saved.settings);
  const savedSources = asRecord(savedSettings?.enabledSources);
  const cleanedSettings = { ...(savedSettings ?? {}) };
  delete cleanedSettings.dailyScanEnabled;
  delete cleanedSettings.dailyScanTime;
  const savedRules = (Array.isArray(saved.applicationRules) && saved.applicationRules.length
    ? saved.applicationRules as ApplicationRule[]
    : DEFAULT_APPLICATION_RULES).map(humanApprovalMode);
  const savedAssetConfig: ApplicationAssetConfig = (asRecord(saved.applicationAssetConfig) as unknown as ApplicationAssetConfig | undefined) ?? {
    ...DEFAULT_APPLICATION_ASSET_CONFIG,
    assets: {
      ...DEFAULT_APPLICATION_ASSET_CONFIG.assets,
      cvIds: Array.isArray(saved.cvs) ? (saved.cvs as CVAsset[]).map((cv) => cv.id) : DEFAULT_APPLICATION_ASSET_CONFIG.assets.cvIds
    }
  };
  const savedAssetDefaults = humanApprovalMode(savedAssetConfig.defaults);

  return {
    profile: savedProfile
      ? withCurrentContent({ ...defaultProfile, ...savedProfile, excludeKeywords: mergeExcludeKeywords(savedProfile.excludeKeywords) })
      : defaultProfile,
    jobs: withoutStarterJobs(saved.jobs),
    preps: asRecord(saved.preps) as AppState['preps'] ?? {},
    settings: {
      ...defaultSettings,
      ...cleanedSettings,
      scanOnOpen: savedSettings?.scanOnOpen !== false,
      enabledSources: withoutRetiredSources({
        ...defaultSettings.enabledSources,
        ...(savedSources ?? {}),
        Himalayas: true,
        'eLearning Industry': true,
        HigherEdJobs: true,
        TES: true,
      })
    },
    lastScan: asRecord(saved.lastScan) as ScanReport | undefined,
    cvs: withoutSyntheticCv(Array.isArray(saved.cvs) ? saved.cvs as CVAsset[] : []),
    applicationDrafts: asRecord(saved.applicationDrafts) as AppState['applicationDrafts'] ?? {},
    applicationBatches: asRecord(saved.applicationBatches) as AppState['applicationBatches'] ?? {},
    applicationRules: savedRules,
    applicationAssetConfig: { ...savedAssetConfig, defaults: savedAssetDefaults },
    irrelevantFeedback: sanitizeRelevanceFeedback(saved.irrelevantFeedback),
    deletedJobIds: Array.isArray(saved.deletedJobIds)
      ? saved.deletedJobIds.filter((item): item is string => typeof item === 'string')
      : [],
    deletedCvIds: Array.isArray(saved.deletedCvIds)
      ? saved.deletedCvIds.filter((item): item is string => typeof item === 'string')
      : []
  };
}

/** Validate backup containers before import; field-level omissions are merged with current state. */
export function sanitizeImportedState(input: unknown): Partial<AppState> {
  const state = asRecord(input);
  if (!state) throw new Error('Backup must contain a JSON object');
  if (state.version !== undefined && ![1, BACKUP_PAYLOAD_VERSION].includes(Number(state.version))) {
    throw new Error('Unsupported backup version');
  }
  const result: Partial<AppState> = {};

  if ('profile' in state && !asRecord(state.profile)) throw new Error('Backup profile must be an object');
  if ('jobs' in state && !Array.isArray(state.jobs)) throw new Error('Backup jobs must be an array');
  if ('preps' in state && !asRecord(state.preps)) throw new Error('Backup interview preparation must be an object');
  if ('settings' in state && !asRecord(state.settings)) throw new Error('Backup settings must be an object');
  if ('lastScan' in state && state.lastScan !== undefined && !asRecord(state.lastScan)) throw new Error('Backup scan report must be an object');
  if ('cvs' in state && !Array.isArray(state.cvs)) throw new Error('Backup CV library must be an array');
  if ('applicationDrafts' in state && !asRecord(state.applicationDrafts)) throw new Error('Backup application drafts must be an object');
  if ('applicationBatches' in state && !asRecord(state.applicationBatches)) throw new Error('Backup application batches must be an object');
  if ('applicationRules' in state && !Array.isArray(state.applicationRules)) throw new Error('Backup application rules must be an array');
  if ('applicationAssetConfig' in state && !asRecord(state.applicationAssetConfig)) throw new Error('Backup application asset configuration must be an object');
  if ('irrelevantFeedback' in state && !Array.isArray(state.irrelevantFeedback)) throw new Error('Backup relevance feedback must be an array');
  if ('deletedJobIds' in state && !Array.isArray(state.deletedJobIds)) throw new Error('Backup deleted-job IDs must be an array');
  if ('deletedCvIds' in state && !Array.isArray(state.deletedCvIds)) throw new Error('Backup deleted-CV IDs must be an array');

  const profile = asRecord(state.profile);
  if (profile) {
    for (const [key, value] of Object.entries(profile)) {
      if (!Object.hasOwn(defaultProfile, key)) continue;
      const expected = defaultProfile[key as keyof Profile];
      if (Array.isArray(expected) ? !Array.isArray(value) : typeof value !== typeof expected) {
        throw new Error('Invalid backup profile field: ' + key);
      }
    }
    result.profile = { ...(profile as unknown as Profile), excludeKeywords: mergeExcludeKeywords(profile.excludeKeywords) };
  }
  if (Array.isArray(state.jobs) && state.jobs.some(item => {
    const job = asRecord(item);
    return !job || typeof job.id !== 'string' || typeof job.source !== 'string';
  })) throw new Error('Backup contains an invalid job');
  if (state.jobs) result.jobs = withoutStarterJobs(state.jobs);
  if (state.preps) result.preps = state.preps as AppState['preps'];
  if (state.settings) result.settings = state.settings as Settings;
  if (state.lastScan) result.lastScan = state.lastScan as ScanReport;
  if (state.cvs) result.cvs = withoutSyntheticCv(state.cvs as CVAsset[]);
  if (state.applicationDrafts) result.applicationDrafts = state.applicationDrafts as AppState['applicationDrafts'];
  if (state.applicationBatches) result.applicationBatches = state.applicationBatches as AppState['applicationBatches'];
  if (state.applicationRules) result.applicationRules = state.applicationRules as ApplicationRule[];
  if (state.applicationAssetConfig) result.applicationAssetConfig = state.applicationAssetConfig as ApplicationAssetConfig;
  if (state.irrelevantFeedback) result.irrelevantFeedback = sanitizeRelevanceFeedback(state.irrelevantFeedback);
  if (Array.isArray(state.deletedJobIds)) result.deletedJobIds = state.deletedJobIds.filter((item): item is string => typeof item === 'string');
  if (Array.isArray(state.deletedCvIds)) result.deletedCvIds = state.deletedCvIds.filter((item): item is string => typeof item === 'string');
  if (!Object.keys(result).length) throw new Error('No workspace data in this backup');
  return result;
}
