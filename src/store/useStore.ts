import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppState, ApplicationDraft, ApplicationRule, CVAsset, Job, JobStatus, InterviewPrep, Profile, RelevanceFeedback, ScanReport, Settings, TailoredBullet } from '../types';
import { dedupeJobs, filterRelevant } from '../lib/sources';
import { isExcludedByFeedback, rescoreJobs, scoreJob, titleSignalsForFeedback } from '../lib/scoring';
import { normalize } from '../lib/text';
import { DEFAULT_APPLICATION_RULES } from '../lib/applicationAssistant';

const PORTFOLIO_LINKS = 'professorparticular.info/LXD/index.html · fluencia.it/free-classes.html';

const defaultProfile: Profile = {
  name: 'Gian Mario Pintus',
  headline: 'Learning Experience Designer · Information Designer · EdTech',
  email: 'gmpintus@gmail.com',
  phone: '+39 350 163 5770',
  location: 'Sennori (SS), Italy',
  linkedin: 'linkedin.com/in/gian-mario-pintus',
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
    'Curriculum Designer'
  ],
  excludeKeywords: ['Arabic'],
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
  updatedAt: new Date().toISOString()
};

// Keep the portfolio links current across the master profile and every saved CV.
// Behance is retired; the LXD portfolio and the free language classes are the live links.
function withPortfolioLinks(profile: Profile): Profile {
  if (!profile) return profile;
  if ((profile.portfolio ?? '').trim() === PORTFOLIO_LINKS) return profile;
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
  return { ...withPortfolioLinks(profile), experiences };
}

function withCurrentCv(cv: CVAsset): CVAsset {
  const extractedText = cv.extractedText
    ?.replace(/behance(?:\.net\/[^\s,;)]*)?/gi, 'professorparticular.info/LXD/index.html')
    .replace(/www\.behance\.net\/[^\s,;)]*/gi, 'professorparticular.info/LXD/index.html');
  return { ...cv, profile: withCurrentContent(cv.profile), extractedText };
}

const defaultSettings: Settings = {
  enabledSources: {
    Remotive: true,
    Jobicy: true,
    Himalayas: true,
    'eLearning Industry': true,
    HigherEdJobs: true,
    TES: true,
    'Remote.co': true,
    Arbeitnow: true,
    'Remote OK': true,
    'We Work Remotely': true,
    Foundever: false,
    'Working Nomads': true,
    Jobspresso: true,
    'Remote Leaf': true,
    'Authentic Jobs': true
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
  digestEmail: 'gmpintus@gmail.com',
  theme: 'light',
  onboardingComplete: false,
  includeUnknownRemote: true,
  dailyScanEnabled: true,
  dailyScanTime: '08:00',
  notifyOnNewJobs: true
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

interface StoreActions {
  updateProfile: (patch: Partial<Profile>) => void;
  setProfile: (profile: Profile) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  upsertJobs: (jobs: Job[]) => { added: number; updated: number };
  syncSourceActivity: (sources: string[], activeIds: string[]) => void;
  updateJob: (id: string, patch: Partial<Job>) => void;
  setJobStatus: (id: string, status: JobStatus) => void;
  markJobNotRelevant: (id: string) => void;
  markJobApplied: (id: string, options?: { applicationUrl?: string; at?: string }) => void;
  removeJob: (id: string) => void;
  saveTailored: (id: string, summary: string, bullets: TailoredBullet[]) => void;
  saveCoverLetter: (id: string, letter: string) => void;
  upsertCv: (cv: CVAsset) => void;
  updateCv: (id: string, patch: Partial<CVAsset>) => void;
  removeCv: (id: string) => void;
  createApplicationDraft: (draft: ApplicationDraft) => void;
  updateApplicationDraft: (id: string, patch: Partial<ApplicationDraft>) => void;
  getPrep: (jobId: string) => InterviewPrep;
  updatePrep: (jobId: string, patch: Partial<InterviewPrep>) => void;
  recordScan: (report: ScanReport) => void;
  importState: (state: Partial<AppState>) => void;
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
      cvs: [defaultCv],
      applicationDrafts: {},
      irrelevantFeedback: [],
      applicationRules: DEFAULT_APPLICATION_RULES,
      deletedJobIds: [],

      updateProfile: (patch) =>
        set((state) => ({ profile: { ...state.profile, ...patch, updatedAt: new Date().toISOString() } })),

      setProfile: (profile) => set({ profile }),

      updateSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),

      upsertJobs: (incoming) => {
        const state = get();
        const scored = rescoreJobs(incoming, state.profile, { remoteOnly: state.profile.remoteOnly });
        const existing = new Map(state.jobs.map((job) => [job.id, job]));
        let added = 0;
        let updated = 0;
        for (const job of scored) {
          const roleKey = `${normalize(job.company)}|${normalize(job.title)}`;
          const previous = existing.get(job.id) ?? [...existing.values()].find((item) => `${normalize(item.company)}|${normalize(item.title)}` === roleKey);
          if (previous) {
            if (previous.id !== job.id) existing.delete(previous.id);
            existing.set(job.id, {
              ...previous,
              title: job.title,
              company: job.company,
              description: job.description,
              url: job.url,
              salary: job.salary,
              tags: job.tags,
              postedAt: job.postedAt,
              fetchedAt: job.fetchedAt,
              remoteScope: job.remoteScope,
              remoteEvidence: job.remoteEvidence,
              score: job.score
            });
            updated += 1;
          } else {
            existing.set(job.id, job);
            added += 1;
          }
        }
        const jobs = filterRelevant([...existing.values()]).filter(
          (job) => !isExcludedByFeedback(job, state.irrelevantFeedback)
        );
        set({ jobs });
        return { added, updated };
      },

      syncSourceActivity: (sources, activeIds) =>
        set((state) => {
          const sourceSet = new Set(sources);
          const activeSet = new Set(activeIds);
          return {
            jobs: state.jobs.map((job) =>
              sourceSet.has(job.source) ? { ...job, active: activeSet.has(job.id) } : job
            )
          };
        }),

      updateJob: (id, patch) =>
        set((state) => ({
          jobs: state.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job))
        })),

      setJobStatus: (id, status) =>
        set((state) => ({
          jobs: state.jobs.map((job) => {
            if (job.id !== id) return job;
            const label =
              status === 'saved'
                ? 'Saved to pipeline'
                : status === 'tailoring'
                  ? 'Started tailoring'
                  : status === 'applied'
                    ? 'Application sent'
                    : status === 'interview'
                      ? 'Interview stage'
                      : status === 'offer'
                        ? 'Offer received'
                        : status === 'rejected'
                          ? 'Closed — rejected'
                          : 'Reopened';
            return {
              ...job,
              status,
              timeline: [
                ...job.timeline,
                { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, date: new Date().toISOString(), label }
              ]
            };
          })
        })),

      markJobNotRelevant: (id) =>
        set((state) => {
          const job = state.jobs.find((item) => item.id === id);
          if (!job) return state;
          const feedback: RelevanceFeedback = {
            jobId: job.id,
            company: job.company,
            title: job.title,
            titleSignals: titleSignalsForFeedback(job.title),
            createdAt: new Date().toISOString()
          };
          const label = feedback.titleSignals.length
            ? `Marked unrelated; future “${feedback.titleSignals.join(', ')}” titles will be hidden`
            : 'Marked unrelated; this posting will stay hidden';
          return {
            irrelevantFeedback: [
              ...state.irrelevantFeedback.filter((item) => item.jobId !== id),
              feedback
            ],
            jobs: state.jobs.map((item) =>
              item.id === id
                ? {
                    ...item,
                    status: 'dismissed' as const,
                    timeline: [
                      ...item.timeline,
                      { id: `${Date.now()}-nr`, date: new Date().toISOString(), label }
                    ]
                  }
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
            const followUpAt = job.followUpAt ?? new Date(new Date(at).getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
            const applicationUrl = options?.applicationUrl ?? job.applicationUrl ?? job.url;
            const alreadyApplied = job.status === 'applied';
            return {
              ...job,
              status: 'applied' as JobStatus,
              applicationUrl,
              followUpAt,
              timeline: alreadyApplied
                ? job.timeline
                : [
                    ...job.timeline,
                    {
                      id: `${Date.now()}-applied`,
                      date: at,
                      label: applicationUrl ? `Application sent — ${applicationUrl}` : 'Application sent'
                    }
                  ]
            };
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
              ? {
                  ...job,
                  tailoredSummary: summary,
                  tailoredBullets: bullets,
                  status: job.status === 'new' || job.status === 'saved' ? 'tailoring' : job.status,
                  timeline: [
                    ...job.timeline,
                    { id: `${Date.now()}-t`, date: new Date().toISOString(), label: 'CV tailored for this role' }
                  ]
                }
              : job
          )
        })),

      saveCoverLetter: (id, letter) =>
        set((state) => ({
          jobs: state.jobs.map((job) =>
            job.id === id
              ? {
                  ...job,
                  coverLetter: letter,
                  timeline: [
                    ...job.timeline,
                    { id: `${Date.now()}-c`, date: new Date().toISOString(), label: 'Cover letter drafted' }
                  ]
                }
              : job
          )
        })),

      upsertCv: (cv) => set((state) => ({ cvs: [...state.cvs.filter((item) => item.id !== cv.id), withCurrentCv(cv)] })),

      updateCv: (id, patch) => set((state) => ({ cvs: state.cvs.map((cv) => cv.id === id ? { ...cv, ...patch, updatedAt: new Date().toISOString() } : cv) })),

      removeCv: (id) => set((state) => ({ cvs: state.cvs.length <= 1 ? state.cvs : state.cvs.filter((cv) => cv.id !== id) })),

      createApplicationDraft: (draft) => set((state) => ({
        applicationDrafts: { ...state.applicationDrafts, [draft.id]: draft },
        jobs: state.jobs.map((job) => job.id === draft.jobId ? { ...job, applicationDraftId: draft.id, selectedCvId: draft.cvAssetId } : job)
      })),

      updateApplicationDraft: (id, patch) => set((state) => ({
        applicationDrafts: { ...state.applicationDrafts, [id]: { ...state.applicationDrafts[id], ...patch, updatedAt: new Date().toISOString() } }
      })),

      getPrep: (jobId) => get().preps[jobId] ?? emptyPrep(jobId),

      updatePrep: (jobId, patch) =>
        set((state) => ({
          preps: {
            ...state.preps,
            [jobId]: { ...(state.preps[jobId] ?? emptyPrep(jobId)), ...patch, updatedAt: new Date().toISOString() }
          }
        })),

      recordScan: (report) => set({ lastScan: report }),

      importState: (state) =>
        set((current) => {
          const deletedJobIds = Array.from(
            new Set([...(current.deletedJobIds ?? []), ...(state.deletedJobIds ?? [])])
          );
          const deleted = new Set(deletedJobIds);
          return {
            profile: state.profile ?? current.profile,
            jobs: (state.jobs ?? current.jobs).filter(
              (job) => job.source !== 'Starter example' && !job.id.startsWith('starter:') && !deleted.has(job.id)
            ),
            preps: state.preps ?? current.preps,
            settings: { ...current.settings, ...(state.settings ?? {}) },
            lastScan: state.lastScan ?? current.lastScan,
            cvs: state.cvs?.length ? state.cvs : current.cvs,
            applicationDrafts: state.applicationDrafts ?? current.applicationDrafts,
            irrelevantFeedback: state.irrelevantFeedback ?? current.irrelevantFeedback,
            applicationRules: state.applicationRules ?? current.applicationRules,
            deletedJobIds
          };
        }),

      mergeRemoteState: (remote) =>
        set((state) => {
          const filterStarters = (jobs: Job[]) =>
            jobs.filter((job) => job.source !== 'Starter example' && !job.id.startsWith('starter:'));

          // Union of deletion tombstones, filtered out everywhere below.
          const deletedJobIds = Array.from(
            new Set([...(state.deletedJobIds ?? []), ...(remote.deletedJobIds ?? [])])
          );
          const deleted = new Set(deletedJobIds);

          // Feedback: union, de-duplicated by jobId+createdAt (and by jobId alone for legacy entries).
          const feedbackMap = new Map<string, RelevanceFeedback>();
          for (const item of [...(state.irrelevantFeedback ?? []), ...(remote.irrelevantFeedback ?? [])]) {
            feedbackMap.set(`${item.jobId}|${item.createdAt ?? ''}`, item);
          }
          const irrelevantFeedback = [...feedbackMap.values()];

          // Jobs: union by id, remote wins on conflict; drop tombstoned and feedback-excluded jobs.
          const jobMap = new Map(state.jobs.map((job) => [job.id, job]));
          for (const job of remote.jobs ?? []) jobMap.set(job.id, job);
          const jobs = filterStarters([...jobMap.values()]).filter(
            (job) => !deleted.has(job.id) && !isExcludedByFeedback(job, irrelevantFeedback)
          );

          // Interview preps: per job, keep the most recently updated.
          const preps: Record<string, InterviewPrep> = { ...state.preps };
          for (const [jobId, prep] of Object.entries(remote.preps ?? {})) {
            const local = preps[jobId];
            preps[jobId] = !local || (prep.updatedAt ?? '') >= (local.updatedAt ?? '') ? prep : local;
          }

          // CVs: union by id, newest updatedAt wins.
          const cvMap = new Map(state.cvs.map((cv) => [cv.id, cv]));
          for (const cv of remote.cvs ?? []) {
            const local = cvMap.get(cv.id);
            const winner = !local || (cv.updatedAt ?? '') >= (local.updatedAt ?? '') ? cv : local;
            cvMap.set(cv.id, withCurrentCv(winner));
          }
          // Re-normalize local CVs too (e.g. portfolio links) while we are here.
          for (const [id, cv] of cvMap) cvMap.set(id, withCurrentCv(cv));

          // Application drafts: union by id, newest updatedAt wins.
          const draftMap = new Map(Object.entries(state.applicationDrafts));
          for (const [id, draft] of Object.entries(remote.applicationDrafts ?? {})) {
            const local = draftMap.get(id);
            draftMap.set(id, !local || (draft.updatedAt ?? '') >= (local.updatedAt ?? '') ? draft : local);
          }

          // Application rules: union by id, remote wins (rules are rarely device-specific).
          const ruleMap = new Map(state.applicationRules.map((rule) => [rule.id, rule]));
          for (const rule of remote.applicationRules ?? []) ruleMap.set(rule.id, rule);
          const applicationRules = [...ruleMap.values()].sort((a, b) => a.priority - b.priority);

          // Profile: newest updatedAt wins.
          const remoteProfile = remote.profile;
          const profile =
            remoteProfile && (remoteProfile.updatedAt ?? '') >= (state.profile.updatedAt ?? '')
              ? withCurrentContent(remoteProfile)
              : state.profile;

          // Settings: remote wins shallowly; merge source toggles so no browser loses one.
          const settings = remote.settings
            ? {
                ...state.settings,
                ...remote.settings,
                enabledSources: { ...state.settings.enabledSources, ...(remote.settings.enabledSources ?? {}) }
              }
            : state.settings;

          // Last scan: newest report wins.
          const lastScan =
            !remote.lastScan || (state.lastScan && (state.lastScan.finishedAt ?? '') >= (remote.lastScan.finishedAt ?? ''))
              ? state.lastScan
              : remote.lastScan;

          return {
            jobs,
            preps,
            settings,
            lastScan,
            cvs: [...cvMap.values()],
            applicationDrafts: Object.fromEntries(draftMap),
            irrelevantFeedback,
            applicationRules,
            profile,
            deletedJobIds
          };
        }),

      resetAll: () => set({ profile: defaultProfile, jobs: [], preps: {}, settings: defaultSettings, lastScan: undefined, cvs: [defaultCv], applicationDrafts: {}, irrelevantFeedback: [], applicationRules: DEFAULT_APPLICATION_RULES, deletedJobIds: [] })
    }),
    {
      name: 'gmp-jobpilot-v1',
      version: 7,
      migrate: (persisted) => {
        const saved = persisted as Partial<AppState>;
        return {
          profile: saved.profile
            ? withCurrentContent({ ...defaultProfile, ...saved.profile, excludeKeywords: Array.from(new Set(['Arabic', ...(saved.profile.excludeKeywords ?? [])])) })
            : defaultProfile,
          jobs: saved.jobs ?? [],
          preps: saved.preps ?? {},
          settings: {
            ...defaultSettings,
            ...(saved.settings ?? {}),
            scanOnOpen: saved.settings?.scanOnOpen !== false,
            enabledSources: {
              ...defaultSettings.enabledSources,
              ...(saved.settings?.enabledSources ?? {}),
              Himalayas: true,
              'eLearning Industry': true,
              HigherEdJobs: true,
              TES: true,
              'Remote.co': true
            }
          },
          lastScan: saved.lastScan,
          cvs: (saved.cvs?.length ? saved.cvs : [defaultCv]).map(withCurrentCv),
          applicationDrafts: saved.applicationDrafts ?? {},
          irrelevantFeedback: saved.irrelevantFeedback ?? [],
          applicationRules: saved.applicationRules?.length ? saved.applicationRules : DEFAULT_APPLICATION_RULES,
          deletedJobIds: Array.isArray(saved.deletedJobIds) ? saved.deletedJobIds : []
        };
      },
      merge: (persisted, current) => {
        const saved = persisted as Partial<AppState>;
        const deletedJobIds = Array.from(
          new Set([...(current.deletedJobIds ?? []), ...(saved.deletedJobIds ?? [])])
        );
        const deleted = new Set(deletedJobIds);
        return {
          ...current,
          ...saved,
          deletedJobIds,
          profile: saved.profile ? withCurrentContent({ ...current.profile, ...saved.profile }) : current.profile,
          jobs: (saved.jobs ?? current.jobs).filter(
            (job) => job.source !== 'Starter example' && !job.id.startsWith('starter:') && !deleted.has(job.id)
          ),
          settings: {
            ...current.settings,
            ...(saved.settings ?? {}),
            enabledSources: {
              ...current.settings.enabledSources,
              ...(saved.settings?.enabledSources ?? {})
            }
          },
          cvs: (saved.cvs?.length ? saved.cvs : current.cvs).map(withCurrentCv),
          applicationDrafts: saved.applicationDrafts ?? current.applicationDrafts,
          irrelevantFeedback: saved.irrelevantFeedback ?? current.irrelevantFeedback,
          applicationRules: saved.applicationRules?.length ? saved.applicationRules : current.applicationRules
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
        irrelevantFeedback: state.irrelevantFeedback,
        applicationRules: state.applicationRules,
        deletedJobIds: state.deletedJobIds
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
  const { profile, settings } = useStore.getState();
  return { ...job, score: scoreJob(job, profile, { remoteOnly: profile.remoteOnly }) };
}

export { defaultProfile, defaultSettings, dedupeJobs };
