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

export interface Profile {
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
  externalId: string;
  title: string;
  company: string;
  companyLogo?: string;
  location: string;
  remoteScope: RemoteScope;
  remoteEvidence: string;
  url: string;
  description: string;
  tags: string[];
  active?: boolean;
  salary?: string;
  employmentType?: string;
  postedAt?: string;
  fetchedAt: string;
  status: JobStatus;
  score?: ScoreResult;
  notes: string;
  research: string;
  tailoredSummary?: string;
  tailoredBullets?: TailoredBullet[];
  coverLetter?: string;
  coverLetterTone?: Tone;
  followUpAt?: string;
  timeline: TimelineEvent[];
  contacts: Contact[];
}

export type Tone = 'direct' | 'warm' | 'formal';

export interface Settings {
  enabledSources: Record<string, boolean>;
  scanOnOpen: boolean;
  minScore: number;
  searchTerms: string[];
  proxyUrl: string;
  digestEmail: string;
  theme: 'light' | 'dark' | 'system';
  onboardingComplete: boolean;
  includeUnknownRemote: boolean;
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
  sources: { name: string; status: 'ok' | 'error'; count: number; visibleCount?: number; message?: string }[];
}

export interface AppState {
  profile: Profile;
  jobs: Job[];
  preps: Record<string, InterviewPrep>;
  settings: Settings;
  lastScan?: ScanReport;
}
