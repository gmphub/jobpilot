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
    name: 'Jobicy',
    rootUrl: 'https://jobicy.com/',
    jobsUrl: 'https://jobicy.com/jobs',
    access: 'automatic',
    description: 'Official remote-jobs JSON API. Uses the current unified /api/jobs endpoint; Jobicy requires a clear source credit and all application links to point to the original Jobicy posting. Geographic restrictions are parsed from jobGeo; a listed country is not assumed to mean Italy-eligible.'
  },
  {
    name: 'Himalayas',
    rootUrl: 'https://himalayas.app/',
    jobsUrl: 'https://himalayas.app/jobs/worldwide/instructional-design?currency=EUR',
    access: 'automatic',
    description: 'Official free remote-jobs API. Searches the Italy country endpoint (which includes worldwide-friendly roles), removes expired listings, preserves original application links and displays a visible source credit linking to Himalayas.'
  },
  {
    name: 'eLearning Industry Jobs',
    rootUrl: 'https://elearningindustry.com/',
    jobsUrl: 'https://jobs.elearningindustry.com/jobs',
    access: 'automatic',
    description: 'Specialist learning and development board collected through its structured remote-job API and expiry fields.'
  },
  {
    name: 'Teamed for Learning',
    rootUrl: 'https://www.teamedforlearning.com/',
    jobsUrl: 'https://www.teamedforlearning.com/job-board/',
    access: 'automatic',
    description: 'Specialist L&D recruiter and job board. Public JobPosting pages are ingested through the JobPilot relay; roles are still checked for Italy/Europe eligibility and title relevance.'
  },
  {
    name: 'eLearningDesign.org Career Hub',
    rootUrl: 'https://www.elearningdesign.org/',
    jobsUrl: 'https://www.elearningdesign.org/career-hub',
    access: 'public-link',
    description: 'Free curated instructional-design resource hub updated twice weekly. Use as a discovery index; its weekly list is sourced from Himalayas, so JobPilot avoids duplicating the same feed.'
  },
  {
    name: 'Instructional Technology Careers',
    rootUrl: 'https://www.instructionaltechnologycareers.com/',
    jobsUrl: 'https://www.instructionaltechnologycareers.com/search-jobs/',
    access: 'public-link',
    description: 'Niche higher-education and instructional-technology job board. Check location carefully; many listings are US campus roles.'
  },
  {
    name: 'Learning Strategy & Design',
    rootUrl: 'https://learningstrategyanddesign.com/',
    jobsUrl: 'https://learningstrategyanddesign.com/jobs/',
    access: 'public-link',
    description: 'Free instructional-design job board screened for roles requiring five years of experience or less; secondary source for early-career vacancies only.'
  },
  {
    name: 'Hiring Cafe',
    rootUrl: 'https://hiring.cafe/',
    jobsUrl: 'https://hiring.cafe/',
    access: 'public-link',
    description: 'Remote job discovery engine. Use targeted LXD/Instructional Design searches and verify each employer’s country eligibility and canonical posting.'
  },
  {
    name: 'UX Jobs',
    rootUrl: 'https://jobs.uxjobs.io/',
    jobsUrl: 'https://jobs.uxjobs.io/developers/',
    access: 'automatic',
    description: 'Official partner JSON feeds for latest, remote and senior-remote UX/product roles. Metadata only; each vacancy links to its UX Jobs role page and displays a source credit linked to the feed-provided source_url.'
  },
  {
    name: 'Aquent',
    rootUrl: 'https://aquent.com/',
    jobsUrl: 'https://aquent.com/feeds/jobs.xml',
    access: 'automatic',
    description: 'Global creative/technology staffing agency. JobPilot ingests its public XML feed of active vacancies, refreshed every 15 minutes; the source is credited in each vacancy.'
  },
  {
    name: 'Clarity Consultants',
    rootUrl: 'https://clarityconsultants.com/',
    jobsUrl: 'https://clarityconsultants.com/jobs/candidate-pool-instructional-designer-content-developer/',
    access: 'public-link',
    description: 'Specialist L&D consultancy with contract and virtual project roles. Public candidate-pool listings may carry U.S. W-2, PC-only or other client-specific requirements; verify physical location, work authorization and equipment requirements before treating a role as Italy-eligible. No public feed API confirmed.'
  },
  {
    name: 'Kelly Services',
    rootUrl: 'https://www.kellyservices.com/',
    jobsUrl: 'https://www.kellyservices.com/find-a-job/',
    access: 'public-link',
    description: 'Staffing agency with temporary and full-time roles. myKelly search filters currently target the U.S., Canada and Puerto Rico; use only where a specific posting explicitly permits work from Italy/Europe. No public job-feed API confirmed.'
  },
  {
    name: 'Creative Circle',
    rootUrl: 'https://www.creativecircle.com/',
    jobsUrl: 'https://candidateportal.creativecircle.com/search',
    access: 'public-link',
    description: 'Creative/digital staffing with freelance and full-time roles, but candidate guidance requires workers to be physically located in the U.S. or Canada and authorized to work there without sponsorship. Not eligible for an Italy-based applicant unless that policy changes; no public job-feed API confirmed.'
  },
  {
    name: 'Adecco Italia',
    rootUrl: 'https://www.adecco.com/it-it',
    jobsUrl: 'https://www.adecco.com/it-it',
    access: 'public-link',
    description: 'Official Italian staffing agency. Useful for Italy-based L&D, training, digital-learning and instructional-design vacancies.'
  },
  {
    name: 'Robert Half Italia',
    rootUrl: 'https://www.roberthalf.com/it/it',
    jobsUrl: 'https://www.roberthalf.com/it/it/visualizza-offerte',
    access: 'public-link',
    description: 'Official Italian recruitment agency; monitor HR, technology, marketing/creative and contract opportunities for genuine L&D design overlap.'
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
    name: 'Adzuna',
    rootUrl: 'https://www.adzuna.com/',
    jobsUrl: 'https://www.adzuna.com/',
    access: 'automatic',
    description: 'Optional personal-search API. Needs your own app_id/app_key, stored only in this browser and sent to the JobPilot relay in a POST body; refreshes are rate limited. Jobs by Adzuna, and the original Adzuna redirect link is preserved. US/UK/Canada results are country-limited unless the posting is explicitly worldwide, Europe or Italy eligible.'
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
    name: 'Instinct Resourcing',
    rootUrl: 'https://www.instinct.co.uk/',
    jobsUrl: 'https://jobs.evolc.com/job/instinct-resourcing-learning-designer-contract-u79u2',
    access: 'public-link',
    description: 'Specialist UK learning and digital-learning recruiter covering Instructional Designers, Digital Learning Designers, eLearning Developers and LMS specialists. Research identified a remote 10–11 month Learning Designer contract using Articulate Rise 360; overseas contractor eligibility and current vacancy status must be confirmed. Manual recruiter watchlist; no automated feed authorized.'
  },
  {
    name: 'Interval Group',
    rootUrl: 'https://www.intervalgroup.com/',
    jobsUrl: 'https://www.intervalgroup.com/recruitment-europe',
    access: 'public-link',
    description: 'European recruitment and consulting agency covering L&D, Instructional Design, trainers and eLearning Developers; permanent, contract, interim and consulting recruitment. High-priority European recruiter watchlist. Confirm remote-only and Italy eligibility for each assignment; no automated feed confirmed.'
  },
  {
    name: 'Blue Eskimo',
    rootUrl: 'https://www.blueeskimo.com/',
    jobsUrl: 'https://www.blueeskimo.com/',
    access: 'public-link',
    description: 'Specialist Learning & Development recruiter covering Learning Designers, Instructional Designers and digital learning professionals, including freelance and contract work. Register interest for remote-only roles and state Italy residence; many assignments may be UK/on-site. Manual monitoring; no automated feed confirmed.'
  },
  {
    name: 'Nicoll Curtin',
    rootUrl: 'https://www.nicollcurtin.com/',
    jobsUrl: 'https://www.nicollcurtin.com/',
    access: 'public-link',
    description: 'International technology and digital recruitment agency. Monitor narrowly for Digital Learning Developer, Learning Technology and Instructional Design roles. Research identified a European remote opportunity listing Italy among eligible countries; verify the original employer vacancy and current status. No automated feed confirmed.'
  },
  {
    name: 'ISSUP',
    rootUrl: 'https://www.issup.net/',
    jobsUrl: 'https://grn.issup.net/node/69651',
    access: 'public-link',
    description: 'Direct employer opportunity watchlist. Research identified an Instructional Designer vacancy for Moodle Workplace and online course development, remote for applicants within UTC to UTC+3; Italy falls within this time-zone range. Non-UK appointments described as renewable 12-month consultancy contracts. Recheck that the vacancy is still open; individual public listing, not an automated feed.'
  },
  {
    name: 'Psst',
    rootUrl: 'https://psstjobs.com/',
    jobsUrl: 'https://psstjobs.com/job/middle-digital-l-d-specialist-8b072149460a/',
    access: 'public-link',
    description: 'Discovery listing for a Middle Digital L&D Specialist involving digital course design, SCORM, TalentLMS and AI-generated video. Europe-remote label does not confirm Italy eligibility; verify the original employer\'s country list before applying. Manual discovery only.'
  },
  {
    name: 'Learning Guild',
    rootUrl: 'https://www.learningguild.com/',
    jobsUrl: 'https://www.learningguild.com/',
    access: 'public-link',
    description: 'Specialist learning-technology and digital-learning professional community with a job board and résumé directory. US-heavy; use for manual discovery only and verify international eligibility. Distinct from LXD Guild; no automated collection enabled.'
  },
  {
    name: 'SAP SuccessFactors',
    rootUrl: 'https://career4.successfactors.com/',
    jobsUrl: 'https://career4.successfactors.com/',
    access: 'public-link',
    description: 'ATS infrastructure; a specific employer tenant is required for useful searches.'
  }
];
