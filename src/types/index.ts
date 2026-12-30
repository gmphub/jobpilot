export type OpportunityChannel = 'employment' | 'freelance';

export type RemoteScope = 'worldwide' | 'region' | 'country' | 'onsite' | 'unknown';

export type JobStatus =
  | 'new'
  | 'saved'
  | 'dismissed'
  | 'tailoring'
  | 'applied'
  | 'interview'
  | 'offer'
  | 'rejected';

export interface Experience {
  id: string;
  role: string;
  organisation: string;
  period: string;
  location: string;
  bullets: string[];
}

export interface Education {
  id: string;
  degree: string;
  institution: string;
  period: string;
}

export interface JobSearchPreferences {
  titles: string[];
  levels: string[];
  types: string[];
  confirmedRemoteOnly: boolean;
}

export interface Profile {
  /** Optional narrowing of the private employment search, separate from CV targets. */
  jobSearch?: JobSearchPreferences;
  jobSearchUpdatedAt?: string;
  previousEmployer?: string;
  verifiedName?: boolean;
  formPreferences?: {remoteOnly?:boolean;declineDemographics?:boolean;source?:{question:string;answer:string}};
  countryAnswers?: Record<string,{authorisation?:'Yes'|'No';sponsorship?:'Yes'|'No'}>;
  firstName?: string;
  lastName?: string;
  street?: string;
  addressLine2?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  country?: string;
  name: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  portfolio: string;
  summary: string;
  skills: string[];
  tools: string[];
  languages: { name: string; level: string }[];
  targetTitles: string[];
  excludeKeywords: string[];
  timezone: string;
  remoteOnly: boolean;
  experiences: Experience[];
  education: Education[];
  certifications: string[];
  updatedAt: string;
}

export interface ScoreComponent {
  key: string;
  label: string;
  weight: number;
  value: number;
  points: number;
  reason: string;
}

export type CVCategory = 'lxd' | 'instructional-design' | 'teacher' | 'language-ability' | 'general';

export interface CVAsset {
  id: string;
  label: string;
  category: CVCategory;
  fileName?: string;
  mimeType?: string;
  size?: number;
  /** Where the bytes live: an in-browser upload, or a PDF in the user's connected folder. */
  source?: 'upload' | 'folder';
  /** The CV treated as the default outgoing file (falls back to the Learning Experience CV, then the first CV). */
  isMaster?: boolean;
  localDataUrl?: string;
  /** Cloud download URL for the CV binary (syncs across browsers). */
  storageUrl?: string;
  /** Cloud copy state. 'cloud-verified' means byte-exactly checked against the source or stored SHA-256. */
  storageStatus?: 'cloud-verified' | 'cloud-available' | 'local-only' | 'cloud-error';
  storageVerifiedAt?: string;
  storageSha256?: string;
  storageError?: string;
  extractedText?: string;
  profile: Profile;
  /** The owner confirmed this CV's structured profile matches its PDF, so tailored PDFs may be generated from it. */
  profileConfirmed?: boolean;
  active: boolean;
  defaultForCategories: CVCategory[];
  createdAt: string;
  updatedAt: string;
}

export type ATSPlatform = 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters' | 'linkedin' | 'generic';
export type ApplicationDraftState = 'created' | 'assets-selected' | 'prepared' | 'needs-user-input' | 'ready-for-approval' | 'approved' | 'submitted' | 'confirmed' | 'blocked-by-login' | 'captcha-required' | 'unsupported-form' | 'duplicate-suspected' | 'submission-uncertain';

export type ApplicationApprovalMode = 'prepare-only' | 'approval-required';
export type ApplicationCheckKey = 'location' | 'salary' | 'workAuthorization' | 'availability' | 'duplicateApplication';

export interface ApplicationRuleMatch {
  titleAny?: string[];
  titleAll?: string[];
  titleNone?: string[];
  keywordAny?: string[];
  keywordAll?: string[];
  sourceAny?: string[];
  remoteScopeAny?: RemoteScope[];
  seniorityAny?: string[];
  languageAny?: string[];
}

export interface ApplicationRule {
  id: string;
  priority: number;
  enabled: boolean;
  match: ApplicationRuleMatch;
  cvId: string;
  coverLetterId: string;
  generateTailoredCoverLetter: boolean;
  approvalMode: ApplicationApprovalMode;
  requiredChecks: ApplicationCheckKey[];
}

export interface ApplicationCoverLetterAsset {
  id: string;
  label: string;
  fileName?: string;
  mimeType?: string;
  active: boolean;
  targetRoles: string[];
  tone: 'formal' | 'direct' | 'warm' | 'consultative';
}

export interface ApplicationAssetConfig {
  version: number;
  assets: { cvIds: string[]; coverLetters: ApplicationCoverLetterAsset[] };
  defaults: {
    cvId: string;
    coverLetterId: string;
    approvalMode: ApplicationApprovalMode;
    generateTailoredCoverLetter: boolean;
    allowTailoredCv: boolean;
  };
  rules: ApplicationRule[];
}

export interface ApplicationCheck {
  key: ApplicationCheckKey;
  label: string;
  status: 'pass' | 'warning' | 'blocker' | 'needs-user-input';
  detail: string;
  required: boolean;
}

export interface ApplicationDecision {
  selectedCvId?: string;
  selectedCoverLetterId: string;
  matchedRuleId?: string;
  ruleScore: number;
  fallback: boolean;
  reasons: string[];
  warnings: string[];
}

export interface ApplicationUpload {
  id: string;
  label: string;
  assetId?: string;
  mimeType?: string;
  status: 'ready' | 'uploaded' | 'missing' | 'blocked';
}

export interface ApplicationEvidence {
  id: string;
  kind: 'field' | 'decision' | 'upload' | 'browser' | 'confirmation';
  label: string;
  value?: string;
  source: 'profile' | 'rule' | 'job' | 'user-entered' | 'browser';
  confidence: 'high' | 'medium' | 'low';
  capturedAt: string;
  reference?: string;
}

export interface ApplicationAnswer {
  id: string;
  label: string;
  value: string;
  source: 'profile' | 'jobpilot-generated' | 'user-entered';
  confidence: 'high' | 'medium' | 'low';
  sensitive: boolean;
  requiresApproval: boolean;
  approved?: boolean;
}

/**
 * Owner approval for the exact tailored PDF bytes shown before Apply. Optional for backward
 * compatibility: drafts saved before this field existed simply require a fresh review.
 */
export interface TailoredCvApproval {
  id: string;
  fileName: string;
  /** SHA-256 of the exact tailored PDF bytes the runner is allowed to attach. */
  sha256: string;
  sizeBytes: number;
  cvAssetId: string;
  jobId: string;
  /** Stable key over every input that shapes the tailored PDF; a change requires re-approval. */
  contentKey: string;
  /** Deterministic PDF metadata used to reproduce the same bytes for verification. */
  createdAt: string;
  fileId: string;
  approvedAt: string;
  atsScore: number;
  atsVerdict: 'ready' | 'review' | 'risky';
}

export interface ApplicationDraft {
  sendAttempt?: { id: string; url: string; status: 'pending' | 'blocked' | 'confirmed' | 'uncertain'; message: string };
  /** Owner approval for the exact pre-Apply tailored PDF bytes reviewed for this application. Optional for older drafts. */
  tailoredApproval?: TailoredCvApproval;
  id: string;
  jobId: string;
  ats: ATSPlatform;
  state: ApplicationDraftState;
  cvAssetId?: string;
  selectedCoverLetterId?: string;
  coverLetter?: string;
  /** Exact employer questions and answers entered for this application only. */
  formAnswers?: { id: string; question: string; answer: string }[];
  answers: ApplicationAnswer[];
  checks: ApplicationCheck[];
  decision: ApplicationDecision;
  uploads: ApplicationUpload[];
  evidence: ApplicationEvidence[];
  blockers: string[];
  warnings: string[];
  selectedReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScoreResult {
  total: number;
  components: ScoreComponent[];
  matchedKeywords: string[];
  missingKeywords: string[];
  verdict: string;
}

export interface TimelineEvent {
  id: string;
  date: string;
  label: string;
  detail?: string;
}

export interface Contact {
  id: string;
  name: string;
  role: string;
  email: string;
}

export interface TailoredBullet {
  id: string;
  experienceId: string;
  role: string;
  text: string;
  matchedKeywords: string[];
  relevance: number;
}

export interface Job {
  id: string;
  source: string;
  /** Separate independent-contractor/project channel; omitted legacy records default to employment. */
  opportunityChannel?: OpportunityChannel;
  /** Hourly, fixed-price, day-rate or salary compensation basis; preserve source wording. */
  compensationBasis?: 'salary' | 'hourly' | 'day-rate' | 'fixed-price' | 'project' | 'unknown';
  /** Publisher attribution URL for sources whose feed requires a linked credit. */
  sourceUrl?: string;
  externalId: string;
  /** Explicit re-import overrides older relevance feedback for this job only. */
  manualImportAt?: string;
  title: string;
  company: string;
  companyLogo?: string;
  location: string;
  remoteScope: RemoteScope;
  remoteEvidence: string;
  /** A restriction in text omitted from the synced copy, scoped to this source revision. */
  locationBlock?: { at: string; kind: 'italy' | 'onsite' | 'country' };
  /** Owner-supplied employer ATS destination; url remains the original discovery/source URL. */
  applyUrl?: string;
  url: string;
  description: string;
  capturedDescriptionAt?: string;
  tags: string[];
  active?: boolean;
  salary?: string;
  employmentType?: string;
  postedAt?: string;
  /** First observation survives refreshes and sync. */
  firstSeenAt?: string;
  /** A source may refresh a scheduled listing under a different ID. */
  latestSourceId?: string;
  fetchedAt: string;
  expiresAt?: string;
  status: JobStatus;
  score?: ScoreResult;
  notes: string;
  research: string;
  /** Source CV for this job's edited summary and experience bullets. */
  tailoredCvId?: string;
  tailoredSummary?: string;
  tailoredBullets?: TailoredBullet[];
  coverLetter?: string;
  coverLetterTone?: Tone;
  /** Explicit Save to job, scoped to this vacancy and employer. */
  letterSavedFor?: string;
  autoDraftAt?: string;
  followUpAt?: string;
  /** Last mutation to user-managed job state; independent from source freshness. */
  userStateUpdatedAt?: string;
  /** Last mutation to application URL/follow-up metadata. */
  applicationUpdatedAt?: string;
  selectedCvId?: string;
  applicationDraftId?: string;
  applicationUrl?: string;
  /** Owner-verified alternate board links for duplicate detection only. */
  applicationAliases?: string[];
  timeline: TimelineEvent[];
  contacts: Contact[];
}

export type Tone = 'direct' | 'warm' | 'formal';

/**
 * Decisions the owner has already made, applied to every application so the Apply page never asks again.
 * JobPilot still never invents an answer: these are the owner's own, editable in Settings.
 */
export interface StandingAnswers {
  /** Remote-scoped postings (worldwide, region, unclear-but-remote) count as eligible. Country-limited or on-site never do. */
  locationEligibility: 'pass' | 'ask' | 'needs-input' | 'blocker';
  /** Are you authorised to work in the employer's country? 'ask' brings the question back each time. */
  workAuthorisation: 'yes' | 'no' | 'ask';
  /** Will you need visa sponsorship? */
  sponsorshipRequired: boolean;
  /** A posting that states no salary is not a reason to stop. The employer form still asks about salary expectations. */
  salaryNotStated?: 'proceed' | 'ask';
  /** You are available to start immediately. 'ask' brings the availability question back each time. */
  availability?: 'immediate' | 'ask';
}

export interface Settings {
  /** Last user preference mutation, used for cross-browser conflict resolution. */
  settingsUpdatedAt?: string;
  enabledSources: Record<string, boolean>;
  scanOnOpen: boolean;
  minScore: number;
  searchTerms: string[];
  proxyUrl: string;
  digestEmail: string;
  theme: 'light' | 'dark' | 'system';
  onboardingComplete: boolean;
  includeUnknownRemote: boolean;
  notifyOnNewJobs: boolean;
  /** Draft a first cover letter for strong matches that have real posting text. Default on. */
  autoDraftLetters?: boolean;
  /** Minimum match score for auto-drafting. Default 70. */
  autoDraftMinScore?: number;
  /** Send a per-job tailored, ATS-safe PDF instead of the stored original, where the CV allows it. Default on. */
  attachTailoredCv?: boolean;
  /** The owner's standing answers to the checks every application raises. Defaults to the owner's decisions. */
  standingAnswers?: StandingAnswers;
}

export interface StarStory {
  id: string;
  question: string;
  situation: string;
  task: string;
  action: string;
  result: string;
}

export interface InterviewPrep {
  jobId: string;
  notes: string;
  stories: StarStory[];
  questionsToAsk: string[];
  updatedAt: string;
}

export interface ScanReport {
  startedAt: string;
  finishedAt: string;
  fetched: number;
  added: number;
  updated: number;
  sources: { name: string; status: 'ok' | 'error'; count: number; visibleCount?: number; unknownRemoteCount?: number; message?: string }[];
  /** Health of the hourly scheduled feed (GitHub Action), incl. source errors and unconfirmed remote geography. */
  scheduledFeed?: {
    generatedAt?: string;
    minScore?: number;
    snapshotSource?: 'pages' | 'scheduled-feed-branch';
    unknownRemoteCount?: number;
    sources: { name: string; status: 'ok' | 'error'; count?: number; unknownRemoteCount?: number; emails?: number; entries?: number; message?: string }[];
  };
}

export type NotRelevantReason = 'role' | 'location' | 'not-remote' | 'language' | 'seniority' | 'compensation' | 'duplicate' | 'company' | 'closed' | 'other';

export interface RelevanceFeedback {
  jobId: string;
  company: string;
  title: string;
  titleSignals: string[];
  createdAt: string;
  /** Why the user marked it irrelevant. Undefined means pre-reasons-era feedback (treated as 'role'). */
  reason?: NotRelevantReason;
}

export interface AppState {
  profile: Profile;
  jobs: Job[];
  preps: Record<string, InterviewPrep>;
  settings: Settings;
  lastScan?: ScanReport;
  cvs: CVAsset[];
  applicationDrafts: Record<string, ApplicationDraft>;
  /** Immutable owner-reviewed application batches and their receipt-backed execution state. */
  applicationBatches: Record<string, import('../lib/batchApproval').StoredApplicationBatch>;
  irrelevantFeedback: RelevanceFeedback[];
  applicationRules: ApplicationRule[];
  applicationAssetConfig: ApplicationAssetConfig;
  /** Jobs deleted by the user on any device. Tombstones keep sync from resurrecting them. */
  deletedJobIds: string[];
  /** CVs deleted by the user on any device. Tombstones keep sync from resurrecting them. */
  deletedCvIds: string[];
}
