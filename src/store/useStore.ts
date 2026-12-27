import { applicationTargetUrl } from '../lib/selectedSubmission';
import { BACKUP_PAYLOAD_VERSION, isDraftSyncSummary, mergeApplicationBatches, mergeNewest, restoreRecord } from '../lib/workspaceData';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { browserWorkspaceStorage } from '../lib/localWorkspace';
import type { AppState, ApplicationAssetConfig, ApplicationDraft, ApplicationRule, CVAsset, Job, JobStatus, InterviewPrep, NotRelevantReason, Profile, RelevanceFeedback, ScanReport, Settings, TailoredBullet } from '../types';
import { dedupeJobs } from '../lib/sources';
import { isExcludedByFeedback, rescoreJobs, sanitizeRelevanceFeedback, scoreJob, titleSignalsForFeedback } from '../lib/scoring';
import { normalize } from '../lib/text';
import { DEFAULT_APPLICATION_ASSET_CONFIG, DEFAULT_APPLICATION_RULES } from '../lib/applicationAssistant';
import { reasonLabel } from '../lib/notRelevant';
import type { BatchApproval, BatchExecutionItem, StoredApplicationBatch } from '../lib/batchApproval';
import { isAutoDraftEvent, isEmptyCoverLetter, letterWinner, withAutoDraftAt, withLetterBookkeeping } from '../lib/autoDraft';

const LEGACY_PORTFOLIO_LINKS = 'professorparticular.info/LXD/index.html · fluencia.it/free-classes.html';
const PORTFOLIO_LINKS = 'https://professorparticular.info/lxd · https://fluencia.it';

const defaultProfile: Profile = {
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
function withCurrentContent(profile: Profile): Profile {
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

function withCurrentCv(cv: CVAsset): CVAsset {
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
const withoutSyntheticCv = <T extends { id: string }>(cvs: T[]): T[] => cvs.filter((cv) => cv.id !== SYNTHETIC_CV_ID);

/** Sources permanently retired: dropped from defaults and from every persisted payload. */
const RETIRED_SOURCES = ['Jobspresso', 'Authentic Jobs', 'Remote.co'] as const;

function withoutRetiredSources(sources: Record<string, boolean>): Record<string, boolean> {
  const next = { ...sources };
  for (const name of RETIRED_SOURCES) delete next[name];
  return next;
}

const defaultSettings: Settings = {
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

/** Return the newest evidence for user-managed job state, never source freshness. */
export function jobChangedAt(job: Pick<Job, 'userStateUpdatedAt' | 'timeline'>): string {
  // Auto-drafted timeline entries are machine bookkeeping, not a mutation by the owner: counting
  // them would let a stale device's replay outrank real user state in the cross-browser merge.
  return [job.userStateUpdatedAt, ...(job.timeline ?? []).filter((event) => !isAutoDraftEvent(event)).map((event) => event.date)]
    .filter(Boolean)
    .sort()
    .at(-1) ?? '';
}

const SOURCE_JOB_FIELDS: (keyof Job)[] = [
  'title', 'company', 'companyLogo', 'sourceUrl', 'description', 'url', 'salary', 'employmentType',
  'postedAt', 'fetchedAt', 'remoteScope', 'remoteEvidence', 'tags', 'score', 'active'
];

function withUserJobMutation(job: Job, at: string, patch: Partial<Job> = {}): Job {
  return { ...job, ...patch, userStateUpdatedAt: at };
}

// Fill in omitted fields only after resolving a remote job against local state.
// Doing this before the merge would turn missing fields into explicit clears.
function hydrateSyncedJob(job: Job): Job {
  return {
    ...job,
    externalId: job.externalId ?? '',
    location: job.location ?? '',
    remoteScope: job.remoteScope ?? 'unknown',
    remoteEvidence: job.remoteEvidence ?? '',
    description: job.description ?? '',
    tags: job.tags ?? [],
    notes: job.notes ?? '',
    research: job.research ?? '',
    timeline: job.timeline ?? [],
    contacts: job.contacts ?? []
  };
}

export function mergeJobState(local: Job, remote: Job): Job {
  const source = (remote.fetchedAt ?? '') >= (local.fetchedAt ?? '') ? remote : local;
  const user = jobChangedAt(remote) >= jobChangedAt(local) ? remote : local;
  const merged = { ...local };
  // A compact record from an older client can carry an empty source ID.
  merged.externalId = source.externalId || local.externalId || remote.externalId || '';
  for (const field of SOURCE_JOB_FIELDS) {
    // Skip undefined/empty so a leaned-down sync payload (descriptions blanked to fit
    // the Firestore document limit) never erases locally held text.
    const value = source[field];
    if (value === undefined) continue;
    if (field === 'description' && value === '') continue;
    merged[field] = value as never;
  }
  for (const field of ['status', 'notes', 'research', 'tailoredSummary', 'tailoredBullets', 'coverLetter', 'coverLetterTone', 'followUpAt', 'selectedCvId', 'applicationDraftId', 'applicationUrl', 'applyUrl', 'contacts', 'userStateUpdatedAt', 'applicationUpdatedAt', 'manualImportAt'] as const) {
    const value = user[field];
    // The synced projection omits fields instead of clearing them (see leanJobsForSync):
    // an omitted field must never erase the richer browser copy. Intentional clears are
    // '' or [], which are defined and still win.
    if (value === undefined) continue;
    merged[field] = value as never;
  }
  // The cover letter is decided by who wrote it, not by the user-mutation clock: a letter the
  // owner wrote or edited in any browser always beats an auto-generated one, even when a stale
  // device pushes the draft back with a newer stamp; an empty slot can still be filled by the
  // other side's draft. The auto-draft stamp is bookkeeping, so it travels with the letter it
  // belongs to instead of being round-tripped through the user-state fields above.
  const letter = letterWinner(local, remote, user);
  merged.coverLetter = letter.coverLetter;
  merged.coverLetterTone = letter.coverLetterTone ?? user.coverLetterTone ?? local.coverLetterTone;
  const timeline = new Map([...(local.timeline ?? []), ...(remote.timeline ?? [])].map((event) => [event.id, event]));
  merged.timeline = [...timeline.values()].sort((a, b) => a.date.localeCompare(b.date));
  return withLetterBookkeeping(merged, letter);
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

interface StoreActions {
  updateProfile: (patch: Partial<Profile>) => void;
  setProfile: (profile: Profile) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  upsertJobs: (jobs: Job[]) => { added: number; updated: number };
  syncSourceActivity: (activity: Record<string, string[]>) => void;
  updateJob: (id: string, patch: Partial<Job>) => void;
  setJobStatus: (id: string, status: JobStatus) => void;
  markJobNotRelevant: (id: string, reason?: NotRelevantReason) => void;
  markJobApplied: (id: string, options?: { applicationUrl?: string; at?: string }) => void;
  removeJob: (id: string) => void;
  saveTailored: (id: string, summary: string, bullets: TailoredBullet[]) => void;
  saveCoverLetter: (id: string, letter: string, timelineLabel?: string, autoDraft?: boolean) => void;
  upsertCv: (cv: CVAsset) => void;
  updateCv: (id: string, patch: Partial<CVAsset>) => void;
  removeCv: (id: string) => void;
  recordReceipt: (receipt: import('../lib/selectedSubmission').Receipt) => void;
  createApplicationDraft: (draft: ApplicationDraft) => void;
  updateApplicationDraft: (id: string, patch: Partial<ApplicationDraft>) => void;
  createApplicationBatch: (batch: StoredApplicationBatch) => void;
  approveApplicationBatch: (id: string, approval: BatchApproval) => boolean;
  updateApplicationBatchState: (id: string, state: StoredApplicationBatch['state']) => void;
  updateApplicationBatchItem: (id: string, item: BatchExecutionItem) => void;
  resolveApplicationBatchItem: (id: string, jobId: string, ownerId: string, outcome: 'confirmed' | 'not-submitted') => boolean;
  recoverApplicationBatchBeforeSubmit: (id: string, jobId: string, receiptId: string, ownerId: string) => boolean;
  getPrep: (jobId: string) => InterviewPrep;
  updatePrep: (jobId: string, patch: Partial<InterviewPrep>) => void;
  recordScan: (report: ScanReport) => void;
  importState: (state: unknown) => void;
  /**
   * Non-destructive union merge used by GitHub sync: keeps everything from
   * both sides, drops tombstoned jobs and feedback-excluded jobs, remote wins
   * on per-entity conflicts.
   */
  mergeRemoteState: (remote: Partial<AppState>) => void;
  resetAll: () => void;
}

export type Store = AppState & StoreActions;

const emptyPrep = (jobId: string): InterviewPrep => ({
  jobId,
  notes: '',
  stories: [],
  questionsToAsk: [],
  updatedAt: new Date().toISOString()
});

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      profile: defaultProfile,
      jobs: [],
      preps: {},
      settings: defaultSettings,
      lastScan: undefined,
      cvs: [],
      applicationDrafts: {},
      applicationBatches: {},
      irrelevantFeedback: [],
      applicationRules: DEFAULT_APPLICATION_RULES,
      applicationAssetConfig: DEFAULT_APPLICATION_ASSET_CONFIG,
      deletedJobIds: [],
      deletedCvIds: [],

      updateProfile: (patch) =>
        set((state) => ({ profile: { ...state.profile, ...patch, updatedAt: new Date().toISOString() } })),

      setProfile: (profile) => set({ profile }),

      updateSettings: (patch) => set((state) => ({
        settings: { ...state.settings, ...patch, settingsUpdatedAt: new Date().toISOString() }
      })),

      upsertJobs: (incoming) => {
        const state = get();
        const scored = rescoreJobs(incoming, state.profile, { remoteOnly: state.profile.remoteOnly });
        const existing = new Map(state.jobs.map((job) => [job.id, job]));
        // Jobs the owner removed stay removed: a scan that still lists them must not re-add them.
        const removedIds = new Set(state.deletedJobIds ?? []);
        let added = 0;
        let updated = 0;
        for (const job of scored) {
          if (removedIds.has(job.id)) continue;
          const roleKey = `${normalize(job.company)}|${normalize(job.title)}`;
          const previous = existing.get(job.id) ?? [...existing.values()].find((item) => `${normalize(item.company)}|${normalize(item.title)}` === roleKey);
          if (previous) {
            if (previous.id !== job.id) existing.delete(previous.id);
            existing.set(job.id, {
              ...previous,
              ...job,
              ...(previous.capturedDescriptionAt && previous.description ? {
                description:previous.description,remoteEvidence:previous.remoteEvidence,remoteScope:previous.remoteScope,score:previous.score
              }:{}),
              status: previous.status,
              notes: previous.notes,
              research: previous.research,
              tailoredSummary: previous.tailoredSummary,
              tailoredBullets: previous.tailoredBullets,
              coverLetter: previous.coverLetter,
              coverLetterTone: previous.coverLetterTone,
              followUpAt: previous.followUpAt,
              selectedCvId: previous.selectedCvId,
              applicationDraftId: previous.applicationDraftId,
              applicationUrl: previous.applicationUrl,
              applyUrl: previous.applyUrl,
              timeline: previous.timeline,
              contacts: previous.contacts,
              userStateUpdatedAt: previous.userStateUpdatedAt,
              applicationUpdatedAt: previous.applicationUpdatedAt
            });
            updated += 1;
          } else {
            existing.set(job.id, job);
            added += 1;
          }
        }
        // Keep every real fetched candidate in the workspace. Do not apply a
        // second, lossy relevance filter during persistence: Dashboard and Feed
        // already share availableJobs() as their single display gate. Filtering
        // here permanently erased jobs before that selector could evaluate them,
        // which produced source counts > 0 while every in-app count stayed 0.
        const jobs = [...existing.values()];

        set({ jobs });
        return { added, updated };
      },

      syncSourceActivity: (activity) =>
        set((state) => {
          const sourceIds = new Map(
            Object.entries(activity).map(([source, ids]) => [source, new Set(ids)])
          );
          return {
            jobs: state.jobs.map((job) => {
              const activeIds = sourceIds.get(job.source);
              return activeIds ? { ...job, active: activeIds.has(job.id) } : job;
            })
          };
        }),

      updateJob: (id, patch) =>
        set((state) => ({
          jobs: state.jobs.map((job) => (job.id === id ? withUserJobMutation(job, new Date().toISOString(), patch) : job))
        })),

      setJobStatus: (id, status) =>
        status==='applied'?get().markJobApplied(id):set((state) => ({
          jobs: state.jobs.map((job) => {
            if (job.id !== id) return job;
            const label =
              status === 'saved'
                ? 'Saved to pipeline'
                : status === 'tailoring'
                  ? 'Started tailoring'
                  : status === 'interview'
                      ? 'Interview stage'
                      : status === 'offer'
                        ? 'Offer received'
                        : status === 'rejected'
                          ? 'Closed — rejected'
                          : 'Reopened';
            const at = new Date().toISOString();
            return withUserJobMutation(job, at, {
              status,
              timeline: [
                ...job.timeline,
                { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, date: at, label }
              ]
            });
          })
        })),

      markJobNotRelevant: (id, reason) =>
        set((state) => {
          const job = state.jobs.find((item) => item.id === id);
          if (!job) return state;
          const at = new Date().toISOString();
          const choice: NotRelevantReason = reason ?? 'role';
          // Only role-fit reasons should generalise to similar titles; others are one-off judgments.
          const learnSignals = choice === 'role' || choice === 'other' ? titleSignalsForFeedback(job.title) : [];
          const reasonText = reasonLabel(choice);
          const feedback: RelevanceFeedback = {
            jobId: job.id,
            company: job.company,
            title: job.title,
            titleSignals: learnSignals,
            createdAt: at,
            reason: choice
          };
          const label = learnSignals.length
            ? `Marked not relevant (${reasonText.toLowerCase()}); future “${learnSignals.join(', ')}” titles will be hidden`
            : `Marked not relevant (${reasonText.toLowerCase()}); this posting will stay hidden`;
          return {
            irrelevantFeedback: [
              ...state.irrelevantFeedback.filter((item) => item.jobId !== id),
              feedback
            ],
            jobs: state.jobs.map((item) =>
              item.id === id
                ? withUserJobMutation(item, at, {
                    status: 'dismissed' as const,
                    timeline: [
                      ...item.timeline,
                      { id: `${Date.now()}-nr`, date: at, label }
                    ]
                  })
                : item
            )
          };
        }),

      markJobApplied: (id, options) =>
        set((state) => ({
          jobs: state.jobs.map((job) => {
            if (job.id !== id) return job;
            if (job.status === 'interview' || job.status === 'offer') return job;
            const at = options?.at ?? new Date().toISOString();
            const followUpAt = (job.status==='applied'?job.followUpAt:undefined) ?? new Date(new Date(at).getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
            const applicationUrl = options?.applicationUrl ?? job.applicationUrl ?? job.url;
            const alreadyApplied = job.status === 'applied';
            const applicationChanged = options?.applicationUrl !== undefined && options.applicationUrl !== job.applicationUrl;
            const followUpChanged = followUpAt !== job.followUpAt;
            const timeline = alreadyApplied && !applicationChanged && !followUpChanged
              ? job.timeline
              : [
                  ...job.timeline,
                  {
                    id: `${Date.now()}-applied`,
                    date: at,
                    label: applicationUrl ? `Application sent — ${applicationUrl}` : 'Application details updated'
                  }
                ];
            return withUserJobMutation(job, at, {
              status: 'applied' as JobStatus,
              applicationUrl,
              followUpAt,
              applicationUpdatedAt: at,
              timeline
            });
          })
        })),

      removeJob: (id) =>
        set((state) => ({
          jobs: state.jobs.filter((job) => job.id !== id),
          deletedJobIds: Array.from(new Set([...(state.deletedJobIds ?? []), id]))
        })),

      saveTailored: (id, summary, bullets) =>
        set((state) => ({
          jobs: state.jobs.map((job) =>
            job.id === id
              ? withUserJobMutation(job, new Date().toISOString(), {
                  tailoredSummary: summary,
                  tailoredBullets: bullets,
                  status: job.status === 'new' || job.status === 'saved' ? 'tailoring' : job.status,
                  timeline: [
                    ...job.timeline,
                    { id: `${Date.now()}-t`, date: new Date().toISOString(), label: 'CV tailored for this role' }
                  ]
                })
              : job
          )
        })),

      saveCoverLetter: (id, letter, timelineLabel = 'Cover letter drafted', autoDraft = false) =>
        set((state) => {
          const at = new Date().toISOString();
          const job = state.jobs.find((item) => item.id === id);
          if (!job || (autoDraft && !isEmptyCoverLetter(job.coverLetter))) return state;
          const event = { id: `${Date.now()}-c`, date: at, label: timelineLabel };
          const updatedJob = autoDraft
            ? { ...withAutoDraftAt(job, at), coverLetter: letter, timeline: [...job.timeline, event] }
            : withUserJobMutation(job, at, { coverLetter: letter, timeline: [...job.timeline, event] });
          const draftId = job.applicationDraftId ?? `application:${job.id}`;
          const draft = state.applicationDrafts[draftId];
          const canUpdateDraft = !!draft && (!draft.sendAttempt || draft.sendAttempt.status === 'blocked');
          return {
            jobs: state.jobs.map((item) => item.id === id ? updatedJob : item),
            applicationDrafts: canUpdateDraft
              ? { ...state.applicationDrafts, [draftId]: { ...draft, coverLetter: letter, updatedAt: at } }
              : state.applicationDrafts
          };
        }),

      upsertCv: (cv) => set((state) => ({ cvs: [...state.cvs.filter((item) => item.id !== cv.id), withCurrentCv(cv)] })),

      updateCv: (id, patch) => set((state) => ({ cvs: state.cvs.map((cv) => cv.id === id ? { ...cv, ...patch, updatedAt: new Date().toISOString() } : cv) })),

      removeCv: (id) => set((state) => state.cvs.length <= 1 ? state : {
        cvs: state.cvs.filter((cv) => cv.id !== id),
        deletedCvIds: Array.from(new Set([...(state.deletedCvIds ?? []), id]))
      }),

      recordReceipt: (receipt) => set((state) => {
        const { jobId, draftId, id, url, result, message, at, answerEvidence } = receipt;
        const draft = state.applicationDrafts[draftId];
        const job = state.jobs.find(j => j.id === jobId);
        if (!job || !draft || draft.jobId !== jobId || draft.sendAttempt?.id !== id ||
            draft.sendAttempt.status !== 'pending' || draft.sendAttempt.url !== url || applicationTargetUrl(job) !== url) return state;
        if (result === 'ready') {
          if (draft.sendAttempt.message === message) return state;
          // Progress only: keep the attempt pending, show the message, record nothing.
          return { applicationDrafts: { ...state.applicationDrafts, [draftId]: { ...draft, sendAttempt: { id, url, status: 'pending', message } } } };
        }
        const confirmed = result === 'confirmed';
        const label = confirmed ? 'Application confirmed by employer site' :
          result === 'uncertain' ? 'Submission uncertain — verify before retrying' : 'Stopped before submission';
        const updated: ApplicationDraft = {
          ...draft, sendAttempt: { id, url, status: result, message },
          state: confirmed ? 'confirmed' : result === 'uncertain' ? 'submission-uncertain' : draft.state,
          updatedAt: new Date().toISOString(),
          evidence: [
            ...draft.evidence,
            ...(answerEvidence ?? []).map((item, index) => ({
              id: `answer:${id}:${index}`, kind: 'field' as const, source: 'browser' as const,
              confidence: item.confidence, capturedAt: at,
              label: `${item.question} · ${item.source}`, value: item.answer, reference: url
            })),
            { id, kind: result === 'blocked' ? 'browser' : 'confirmation',
              source: 'browser', confidence: confirmed ? 'high' : 'low', capturedAt: at, label, value: message, reference: url }
          ]
        };
        const jobs = confirmed ? state.jobs.map(j => j.id !== jobId ? j : withUserJobMutation(j, updated.updatedAt, {
          status: ['interview', 'offer', 'rejected'].includes(j.status) ? j.status : 'applied',
          applicationUrl: url, applicationUpdatedAt: at,
          followUpAt: j.followUpAt ?? new Date(Date.parse(at) + 14 * 86400000).toISOString(),
          timeline: [...j.timeline, { id, date: at, label }]
        })) : state.jobs;
        return { applicationDrafts: { ...state.applicationDrafts, [draftId]: updated }, jobs };
      }),

      createApplicationDraft: (draft) => set((state) => ({
        applicationDrafts: { ...state.applicationDrafts, [draft.id]: draft },
        jobs: state.jobs.map((job) => job.id === draft.jobId
          ? withUserJobMutation(job, new Date().toISOString(), { applicationDraftId: draft.id, selectedCvId: draft.cvAssetId })
          : job)
      })),

      updateApplicationDraft: (id, patch) => set((state) => ({
        applicationDrafts: { ...state.applicationDrafts, [id]: { ...state.applicationDrafts[id], ...patch, updatedAt: new Date().toISOString() } }
      })),

      createApplicationBatch: (batch) => set((state) => {
        const existing = state.applicationBatches[batch.id];
        if (existing?.approval && existing.manifestSha256 !== batch.manifestSha256) return state;
        return { applicationBatches: { ...state.applicationBatches, [batch.id]: existing?.approval ? existing : batch } };
      }),

      approveApplicationBatch: (id, approval) => {
        const batch = get().applicationBatches[id];
        if (!batch || batch.state !== 'draft' || approval.ownerId !== batch.manifest.ownerId || approval.manifestSha256 !== batch.manifestSha256) return false;
        set((state) => ({ applicationBatches: { ...state.applicationBatches, [id]: { ...batch, approval, state: 'approved', updatedAt: approval.approvedAt } } }));
        return true;
      },

      updateApplicationBatchState: (id, nextState) => set((state) => {
        const batch = state.applicationBatches[id];
        if (!batch || !batch.approval || batch.approval.manifestSha256 !== batch.manifestSha256) return state;
        return { applicationBatches: { ...state.applicationBatches, [id]: { ...batch, state: nextState, updatedAt: new Date().toISOString() } } };
      }),

      updateApplicationBatchItem: (id, item) => set((state) => {
        const batch = state.applicationBatches[id];
        if (!batch || !batch.approval || batch.approval.manifestSha256 !== batch.manifestSha256 || !batch.manifest.items.some((entry) => entry.jobId === item.jobId)) return state;
        return { applicationBatches: { ...state.applicationBatches, [id]: { ...batch, execution: { ...batch.execution, [item.jobId]: item }, updatedAt: item.updatedAt } } };
      }),
      recoverApplicationBatchBeforeSubmit: (id, jobId, receiptId, ownerId) => {
        let recovered = false;
        set((state) => {
          const batch = state.applicationBatches[id];
          const item = batch?.manifest.items.find((entry) => entry.jobId === jobId);
          const current = batch?.execution[jobId];
          const job = state.jobs.find((entry) => entry.id === jobId);
          const draft = job ? state.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
          if (!batch?.approval || batch.manifest.ownerId !== ownerId || batch.approval.ownerId !== ownerId ||
              batch.approval.manifestSha256 !== batch.manifestSha256 || !item?.eligible || !current ||
              !['running', 'prepared'].includes(current.status) || current.receiptId !== receiptId ||
              !job || !draft || draft.sendAttempt?.id !== receiptId || draft.sendAttempt.status !== 'pending' ||
              applicationTargetUrl(job) !== item.employerUrl) return state;
          const at = new Date().toISOString();
          const message = 'Runner recovered a ready receipt with no final-submit lock. The final employer action had not started; this approved item is queued again.';
          const evidenceId = `batch-pre-submit-recovery:${id}:${jobId}:${at}`;
          const updatedDraft: ApplicationDraft = {
            ...draft,
            sendAttempt: undefined,
            state: 'approved',
            updatedAt: at,
            evidence: [...draft.evidence, {
              id: evidenceId, kind: 'decision', source: 'browser', confidence: 'high',
              capturedAt: at, label: 'Runner recovered before final submission', value: message, reference: item.employerUrl
            }]
          };
          const execution = {
            ...batch.execution,
            [jobId]: { jobId, status: 'queued' as const, updatedAt: at, receiptMessage: message }
          };
          recovered = true;
          return {
            applicationDrafts: { ...state.applicationDrafts, [draft.id]: updatedDraft },
            applicationBatches: {
              ...state.applicationBatches,
              [id]: { ...batch, execution, state: 'approved', updatedAt: at }
            }
          };
        });
        return recovered;
      },
      resolveApplicationBatchItem: (id, jobId, ownerId, outcome) => {
        let resolved = false;
        set((state) => {
          const batch = state.applicationBatches[id];
          const manifestItem = batch?.manifest.items.find((entry) => entry.jobId === jobId);
          const current = batch?.execution[jobId];
          const job = state.jobs.find((entry) => entry.id === jobId);
          const draft = job ? state.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
          if (!batch?.approval || batch.manifest.ownerId !== ownerId || batch.approval.ownerId !== ownerId ||
              batch.approval.manifestSha256 !== batch.manifestSha256 || !manifestItem || !current ||
              current.status !== 'uncertain' || !manifestItem.eligible || !job || !draft ||
              applicationTargetUrl(job) !== manifestItem.employerUrl) return state;
          const at = new Date().toISOString();
          const message = outcome === 'confirmed'
            ? 'Owner manually verified the application in the employer account and confirmed submission.'
            : 'Owner manually checked the employer account and confirmed that this application was not submitted. Explicit retry authorized.';
          const evidenceId = `batch-reconcile:${id}:${jobId}:${at}`;
          if (outcome === 'confirmed') {
            if (!draft.sendAttempt || draft.sendAttempt.url !== manifestItem.employerUrl) return state;
            const receiptId = current.receiptId ?? draft.sendAttempt.id;
            const updatedDraft: ApplicationDraft = {
              ...draft,
              sendAttempt: { id: receiptId, url: manifestItem.employerUrl, status: 'confirmed', message },
              state: 'confirmed',
              updatedAt: at,
              evidence: [...draft.evidence, {
                id: evidenceId, kind: 'confirmation', source: 'user-entered', confidence: 'high',
                capturedAt: at, label: 'Owner manually verified employer submission', value: message, reference: manifestItem.employerUrl
              }]
            };
            const label = 'Application confirmed by owner after manual employer verification';
            const updatedJob = withUserJobMutation(job, at, {
              status: ['interview', 'offer', 'rejected'].includes(job.status) ? job.status : 'applied',
              applicationUrl: manifestItem.employerUrl,
              applicationUpdatedAt: at,
              followUpAt: job.followUpAt ?? new Date(Date.parse(at) + 14 * 86400000).toISOString(),
              timeline: [...job.timeline, { id: evidenceId, date: at, label }]
            });
            const execution = {
              ...batch.execution,
              [jobId]: { ...current, status: 'confirmed' as const, updatedAt: at, receiptMessage: message }
            };
            const allConfirmed = batch.manifest.items.filter(item => item.eligible)
              .every(item => execution[item.jobId]?.status === 'confirmed');
            resolved = true;
            return {
              jobs: state.jobs.map(entry => entry.id === jobId ? updatedJob : entry),
              applicationDrafts: { ...state.applicationDrafts, [draft.id]: updatedDraft },
              applicationBatches: {
                ...state.applicationBatches,
                [id]: { ...batch, execution, state: allConfirmed ? 'completed' : 'partial', updatedAt: at }
              }
            };
          }
          const updatedDraft: ApplicationDraft = {
            ...draft,
            sendAttempt: undefined,
            state: 'approved',
            updatedAt: at,
            evidence: [...draft.evidence, {
              id: evidenceId, kind: 'decision', source: 'user-entered', confidence: 'high',
              capturedAt: at, label: 'Owner verified no employer submission and authorized retry', value: message, reference: manifestItem.employerUrl
            }]
          };
          const execution = {
            ...batch.execution,
            [jobId]: { jobId, status: 'queued' as const, updatedAt: at, receiptId: current.receiptId, retryAuthorizedBy: ownerId, retryAuthorizedAt: at, receiptMessage: message }
          };
          resolved = true;
          return {
            applicationDrafts: { ...state.applicationDrafts, [draft.id]: updatedDraft },
            applicationBatches: {
              ...state.applicationBatches,
              [id]: { ...batch, execution, state: 'approved', updatedAt: at }
            }
          };
        });
        return resolved;
      },

      getPrep: (jobId) => get().preps[jobId] ?? emptyPrep(jobId),

      updatePrep: (jobId, patch) =>
        set((state) => ({
          preps: {
            ...state.preps,
            [jobId]: { ...(state.preps[jobId] ?? emptyPrep(jobId)), ...patch, updatedAt: new Date().toISOString() }
          }
        })),

      recordScan: (report) => set({ lastScan: report }),

      importState: (input) => {
        const state = sanitizeImportedState(input);
        set((current) => {
          const deletedJobIds = Array.from(
            new Set([...(current.deletedJobIds ?? []), ...(state.deletedJobIds ?? [])])
          );
          const deletedCvIds = Array.from(
            new Set([...(current.deletedCvIds ?? []), ...(state.deletedCvIds ?? [])])
          );
          const deleted = new Set(deletedJobIds);
          const deletedCvs = new Set(deletedCvIds);
          const irrelevantFeedback = state.irrelevantFeedback ?? current.irrelevantFeedback;
          return {
            profile: state.profile
              ? restoreRecord(current.profile, withCurrentContent({ ...current.profile, ...state.profile }), 'updatedAt')
              : current.profile,
            jobs: (state.jobs ?? current.jobs).filter(
              (job) => job.source !== 'Starter example' && !job.id.startsWith('starter:') && !deleted.has(job.id)
            ).filter((job) => !isExcludedByFeedback(job, irrelevantFeedback)),
            preps: state.preps ?? current.preps,
            settings: state.settings
              ? restoreRecord(current.settings, { ...current.settings, ...state.settings }, 'settingsUpdatedAt')
              : current.settings,
            lastScan: state.lastScan ?? current.lastScan,
            cvs: withoutSyntheticCv(state.cvs?.length ? state.cvs.map(withCurrentCv) : current.cvs).filter((cv) => !deletedCvs.has(cv.id)),
            applicationDrafts: state.applicationDrafts ?? current.applicationDrafts,
            applicationBatches: state.applicationBatches ?? current.applicationBatches,
            irrelevantFeedback,
            applicationRules: state.applicationRules?.length ? state.applicationRules : current.applicationRules,
            applicationAssetConfig: state.applicationAssetConfig ?? current.applicationAssetConfig,
            deletedJobIds,
            deletedCvIds
          };
        });
      },

      mergeRemoteState: (remote) =>
        set((state) => {
          const filterStarters = (jobs: Job[]) =>
            jobs.filter((job) => job.source !== 'Starter example' && !job.id.startsWith('starter:'));

          // Union of deletion tombstones, filtered out everywhere below.
          const deletedJobIds = Array.from(
            new Set([...(state.deletedJobIds ?? []), ...(remote.deletedJobIds ?? [])])
          );
          const deletedCvIds = Array.from(
            new Set([...(state.deletedCvIds ?? []), ...(remote.deletedCvIds ?? [])])
          );
          const deleted = new Set(deletedJobIds);
          const deletedCvs = new Set(deletedCvIds);

          // Feedback: union, de-duplicated by jobId+createdAt (and by jobId alone for legacy entries).
          const feedbackMap = new Map<string, RelevanceFeedback>();
          for (const item of sanitizeRelevanceFeedback([...(state.irrelevantFeedback ?? []), ...(remote.irrelevantFeedback ?? [])])) {
            feedbackMap.set(`${item.jobId}|${item.createdAt ?? ''}`, item);
          }
          const irrelevantFeedback = [...feedbackMap.values()];

          // Jobs: source fields follow fetchedAt; user fields follow explicit mutation evidence.
          const jobMap = new Map(state.jobs.map((job) => [job.id, job]));
          for (const job of remote.jobs ?? []) {
            const local = jobMap.get(job.id);
            jobMap.set(job.id, hydrateSyncedJob(local ? mergeJobState(local, job) : job));
          }
          const jobs = filterStarters([...jobMap.values()]).filter(
            (job) => !deleted.has(job.id) && !isExcludedByFeedback(job, irrelevantFeedback)
          );

          // Interview preps: per job, the newest copy wins per key; sparse fields never erase.
          const preps: Record<string, InterviewPrep> = { ...state.preps };
          for (const [jobId, prep] of Object.entries(remote.preps ?? {})) {
            const local = preps[jobId];
            preps[jobId] = local ? mergeNewest(local, prep, (entry) => entry.updatedAt ?? '') : prep;
          }

          // CVs: union by id, newest updatedAt wins per key (local-only bytes survive).
          const cvMap = new Map(state.cvs.map((cv) => [cv.id, cv]));
          for (const cv of remote.cvs ?? []) {
            const local = cvMap.get(cv.id);
            cvMap.set(cv.id, withCurrentCv(local ? mergeNewest(local, cv, (entry) => entry.updatedAt ?? '') : cv));
          }
          // Re-normalize local CVs too (e.g. portfolio links) while we are here.
          for (const [id, cv] of cvMap) cvMap.set(id, withCurrentCv(cv));

          // Application drafts: union by id, newest updatedAt wins. A size-capped sync
          // summary is not browser state: never materialise it over (or instead of) a draft.
          const draftMap = new Map(Object.entries(state.applicationDrafts));
          for (const [id, draft] of Object.entries(remote.applicationDrafts ?? {})) {
            if (isDraftSyncSummary(draft)) continue;
            const local = draftMap.get(id);
            const localIsSummary = local !== undefined && isDraftSyncSummary(local);
            draftMap.set(id, !local || localIsSummary ? draft : mergeNewest(local, draft, (entry) => entry.updatedAt ?? ''));
          }

          // Application rules: union by id, remote wins (rules are rarely device-specific).
          const ruleMap = new Map(state.applicationRules.map((rule) => [rule.id, rule]));
          for (const rule of remote.applicationRules ?? []) ruleMap.set(rule.id, rule);
          const applicationRules = [...ruleMap.values()].sort((a, b) => a.priority - b.priority);

          // Profile: newest updatedAt wins per key; a sparse newer copy keeps local fields.
          const remoteProfile = remote.profile;
          const profile = remoteProfile
            ? withCurrentContent(mergeNewest(state.profile, remoteProfile, (entry) => entry.updatedAt ?? ''))
            : state.profile;

          // Settings: the newest explicit preference mutation wins. This prevents
          // a stale browser snapshot from reverting a freshly selected theme.
          const settings = remote.settings &&
            (remote.settings.settingsUpdatedAt ?? '') >= (state.settings.settingsUpdatedAt ?? '')
            ? {
                ...state.settings,
                ...remote.settings,
                enabledSources: withoutRetiredSources({ ...state.settings.enabledSources, ...(remote.settings.enabledSources ?? {}) })
              }
            : state.settings;

          // Last scan: newest report wins per key (a sparse report keeps the rest).
          const lastScan = mergeNewest(state.lastScan, remote.lastScan, (entry) => entry.finishedAt ?? '');

          return {
            jobs,
            preps,
            settings,
            lastScan,
            cvs: withoutSyntheticCv([...cvMap.values()]).filter((cv) => !deletedCvs.has(cv.id)),
            applicationDrafts: Object.fromEntries(draftMap),
            applicationBatches: mergeApplicationBatches(state.applicationBatches, remote.applicationBatches ?? {}),
            irrelevantFeedback,
            applicationRules,
            applicationAssetConfig: remote.applicationAssetConfig ?? state.applicationAssetConfig,
            profile,
            deletedJobIds,
            deletedCvIds
          };
        }),

      resetAll: () => set({ profile: defaultProfile, jobs: [], preps: {}, settings: defaultSettings, lastScan: undefined, cvs: [], applicationDrafts: {}, applicationBatches: {}, irrelevantFeedback: [], applicationRules: DEFAULT_APPLICATION_RULES, applicationAssetConfig: DEFAULT_APPLICATION_ASSET_CONFIG, deletedJobIds: [], deletedCvIds: [] })
    }),
    {
      name: 'gmp-jobpilot-v1',
      storage: createJSONStorage(browserWorkspaceStorage),
      version: 8,
      migrate: (persisted) => {
        const migrated = migratePersistedState(persisted);
        return {
          ...migrated,
          profile: migrated.profile ? withCurrentContent(migrated.profile) : defaultProfile,
          cvs: withoutSyntheticCv(Array.isArray(migrated.cvs) ? migrated.cvs : []).map(withCurrentCv),
          irrelevantFeedback: migrated.irrelevantFeedback ?? [],
          deletedJobIds: migrated.deletedJobIds ?? [],
          deletedCvIds: migrated.deletedCvIds ?? [],
          applicationAssetConfig: migrated.applicationAssetConfig ?? DEFAULT_APPLICATION_ASSET_CONFIG
        };
      },
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<AppState>;
        const savedSettings = { ...(saved.settings ?? {}) } as Record<string, unknown>;
        delete savedSettings.dailyScanEnabled;
        delete savedSettings.dailyScanTime;
        const deletedJobIds = Array.from(
          new Set([...(current.deletedJobIds ?? []), ...(saved.deletedJobIds ?? [])])
        );
        const deletedCvIds = Array.from(
          new Set([...(current.deletedCvIds ?? []), ...(saved.deletedCvIds ?? [])])
        );
        const deleted = new Set(deletedJobIds);
        const deletedCvs = new Set(deletedCvIds);
        return {
          ...current,
          ...saved,
          deletedJobIds,
          deletedCvIds,
          profile: saved.profile ? withCurrentContent({ ...current.profile, ...saved.profile }) : current.profile,
          jobs: (saved.jobs ?? current.jobs).filter(
            (job) => job.source !== 'Starter example' && !job.id.startsWith('starter:') && !deleted.has(job.id)
          ).map(hydrateSyncedJob),
          settings: {
            ...current.settings,
            ...savedSettings,
            enabledSources: withoutRetiredSources({
              ...current.settings.enabledSources,
              ...(saved.settings?.enabledSources ?? {})
            })
          },
          cvs: withoutSyntheticCv(saved.cvs?.length ? saved.cvs : current.cvs).map(withCurrentCv).filter((cv) => !deletedCvs.has(cv.id)),
          applicationDrafts: saved.applicationDrafts ?? current.applicationDrafts,
          applicationBatches: saved.applicationBatches ?? current.applicationBatches,
          irrelevantFeedback: saved.irrelevantFeedback ?? current.irrelevantFeedback,
          applicationRules: saved.applicationRules?.length ? saved.applicationRules : current.applicationRules,
          applicationAssetConfig: saved.applicationAssetConfig ?? current.applicationAssetConfig
        };
      },
      partialize: (state) => ({
        profile: state.profile,
        jobs: state.jobs,
        preps: state.preps,
        settings: state.settings,
        lastScan: state.lastScan,
        cvs: state.cvs,
        applicationDrafts: state.applicationDrafts,
        applicationBatches: state.applicationBatches,
        irrelevantFeedback: state.irrelevantFeedback,
        applicationRules: state.applicationRules,
        applicationAssetConfig: state.applicationAssetConfig,
        deletedJobIds: state.deletedJobIds,
        deletedCvIds: state.deletedCvIds
      })
    }
  )
);

export function rescoreAll(): void {
  const state = useStore.getState();
  const jobs = rescoreJobs(state.jobs, state.profile, { remoteOnly: state.profile.remoteOnly });
  useStore.setState({ jobs });
}

export function scoreSingle(job: Job): Job {
  const { profile } = useStore.getState();
  return { ...job, score: scoreJob(job, profile, { remoteOnly: profile.remoteOnly }) };
}

export { defaultProfile, defaultSettings, dedupeJobs };
