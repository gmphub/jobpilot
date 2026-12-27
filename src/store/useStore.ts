Warning: truncated output (original token count: 14778)
Total output lines: 1173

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
  label: 'Master…9778 tokens truncated…v) => !deletedCvs.has(cv.id)),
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
