export type SourceAccess = 'automatic' | 'public-link' | 'login-required' | 'not-a-job-source';

export interface SourceDirectoryEntry {
  name: string;
  rootUrl: string;
  jobsUrl: string;
  access: SourceAccess;
  description: string;
}

export const SOURCE_DIRECTORY: SourceDirectoryEntry[] = [
  {
    name: 'Himalayas',
    rootUrl: 'https://himalayas.app/',
    jobsUrl: 'https://himalayas.app/jobs/worldwide/instructional-design?currency=EUR',
    access: 'automatic',
    description: 'Worldwide remote-job board collected through the server relay API with Italy/worldwide eligibility and expiry checks.'
  },
  {
    name: 'eLearning Industry Jobs',
    rootUrl: 'https://elearningindustry.com/',
    jobsUrl: 'https://jobs.elearningindustry.com/jobs',
    access: 'automatic',
    description: 'Specialist learning and development board collected through its structured remote-job API and expiry fields.'
  },
  {
    name: 'HigherEdJobs',
    rootUrl: 'https://www.higheredjobs.com/',
    jobsUrl: 'https://www.higheredjobs.com/rss/categoryFeed.cfm?catID=218',
    access: 'automatic',
    description: 'Instructional-design RSS feed polled through the relay; anti-bot responses are reported as needing re-authentication.'
  },
  {
    name: 'TES',
    rootUrl: 'https://www.tes.com/',
    jobsUrl: 'https://www.tes.com/jobs',
    access: 'automatic',
    description: 'Active education-job sitemap sampled server-side and normalized when a matching job page remains active.'
  },
  {
    name: 'Remote.co',
    rootUrl: 'https://remote.co/',
    jobsUrl: 'https://remote.co/remote-jobs/',
    access: 'automatic',
    description: 'Current-job sitemap sampled server-side; matching pages pass through the Italy/worldwide eligibility rules.'
  },
  {
    name: 'Welocalize',
    rootUrl: 'https://www.welocalize.com/',
    jobsUrl: 'https://www.welocalize.com/careers/',
    access: 'public-link',
    description: 'Company careers; roles can be country-restricted, so check remote eligibility.'
  },
  {
    name: 'Instahyre',
    rootUrl: 'https://www.instahyre.com/',
    jobsUrl: 'https://www.instahyre.com/remote-jobs/',
    access: 'login-required',
    description: 'Remote-job marketplace; candidate opportunities require account access.'
  },
  {
    name: 'OmniJobs',
    rootUrl: 'https://omnijobs.io/',
    jobsUrl: 'https://omnijobs.io/en/jobs',
    access: 'public-link',
    description: 'Remote-job aggregator; use the site to open current listings.'
  },
  {
    name: 'Toloka AI / Mindrift',
    rootUrl: 'https://toloka.ai/',
    jobsUrl: 'https://apply.workable.com/toloka-ai/',
    access: 'public-link',
    description: 'Public company openings board; roles may be country-limited.'
  },
  {
    name: 'RWS',
    rootUrl: 'https://www.rws.com/',
    jobsUrl: 'https://www.rws.com/about/careers/',
    access: 'public-link',
    description: 'Official careers hub with corporate, localization, and TrainAI opportunities.'
  },
  {
    name: 'Ashby careers',
    rootUrl: 'https://www.ashbyhq.com/careers',
    jobsUrl: 'https://www.ashbyhq.com/careers',
    access: 'public-link',
    description: 'Public ATS pages; each employer has its own board and remote policy.'
  },
  {
    name: 'Remote Rocketship',
    rootUrl: 'https://www.remoterocketship.com/',
    jobsUrl: 'https://www.remoterocketship.com/country/worldwide/',
    access: 'public-link',
    description: 'Worldwide remote-job board; its API requires an account and subscription.'
  },
  {
    name: 'Remote Army',
    rootUrl: 'https://remotearmy.io/',
    jobsUrl: 'https://remotearmy.io/jobs',
    access: 'public-link',
    description: 'Remote board with public listings; many roles are country or timezone restricted.'
  },
  {
    name: 'Mondosol / SmartRecruiters',
    rootUrl: 'https://careers.smartrecruiters.com/Mondosol',
    jobsUrl: 'https://careers.smartrecruiters.com/Mondosol',
    access: 'public-link',
    description: 'Public company careers board; application-status pages require OTP login.'
  },
  {
    name: 'Find Your Career',
    rootUrl: 'https://findyourcareer.io/',
    jobsUrl: 'https://findyourcareer.io/jobs',
    access: 'public-link',
    description: 'Aggregated job search; remote results can still have location restrictions.'
  },
  {
    name: 'Foundever',
    rootUrl: 'https://jobs.foundever.com/',
    jobsUrl: 'https://jobs.foundever.com/go/Work-from-Home-Global/9234100/50/',
    access: 'public-link',
    description: 'Work-from-Home Global page and RSS feed; direct PWA fetch is blocked by the site CORS policy, so use the browser link.'
  },
  {
    name: 'Landing.jobs',
    rootUrl: 'https://landing.jobs/',
    jobsUrl: 'https://landing.jobs/jobs/remote',
    access: 'public-link',
    description: 'Remote European tech board; not worldwide-only.'
  },
  {
    name: 'Remotify Europe',
    rootUrl: 'https://remotifyeurope.com/',
    jobsUrl: 'https://remotifyeurope.com/remote-jobs',
    access: 'public-link',
    description: 'Remote European/timezone-focused board; individual eligibility varies.'
  },
  {
    name: 'JobBoard.io',
    rootUrl: 'https://jobboard.io/',
    jobsUrl: 'https://jobboard.io/',
    access: 'not-a-job-source',
    description: 'Job-board software, not a job listing directory.'
  },
  {
    name: 'Free-LLM GitHub',
    rootUrl: 'https://github.com/nejib1/Free-LLM',
    jobsUrl: 'https://github.com/nejib1/Free-LLM',
    access: 'not-a-job-source',
    description: 'LLM/model catalogue, not a jobs source; kept visible so the supplied link is accounted for.'
  },
  {
    name: 'SAP SuccessFactors',
    rootUrl: 'https://career4.successfactors.com/',
    jobsUrl: 'https://career4.successfactors.com/',
    access: 'public-link',
    description: 'ATS infrastructure; a specific employer tenant is required for useful searches.'
  }
];
