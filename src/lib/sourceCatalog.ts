export type SourceAccess = 'automatic' | 'public-link' | 'login-required' | 'not-a-job-source';

export interface SourceDirectoryEntry {
  name: string;
  rootUrl: string;
  jobsUrl: string;
  access: SourceAccess;
  /** Concrete scanner coverage. 'automatic' must never mean merely a public link. */
  automatedIn?: Array<'app' | 'scheduled'>;
  description: string;
}

export const SOURCE_DIRECTORY: SourceDirectoryEntry[] = [
  {
    name: 'EdTech.com',
    rootUrl: 'https://www.edtech.com/',
    jobsUrl: 'https://www.edtech.com/jobs/instructional-design-jobs',
    access: 'public-link',
    description: 'Browse instructional design openings and import an individual posting link from the feed.'
  },
  {
    name: 'EdTechJobs.io',
    rootUrl: 'https://edtechjobs.io/',
    jobsUrl: 'https://edtechjobs.io/jobs/instructional-design',
    access: 'public-link',
    description: 'Browse instructional design opportunities and save individual links for review.'
  },
  {
    name: 'Jobicy',
    rootUrl: 'https://jobicy.com/',
    jobsUrl: 'https://jobicy.com/jobs',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Official remote-jobs JSON API. Uses the current unified /api/jobs endpoint; Jobicy requires a clear source credit and all application links to point to the original Jobicy posting. Geographic restrictions are parsed from jobGeo; a listed country is not assumed to mean Italy-eligible.'
  },
  {
    name: 'Himalayas',
    rootUrl: 'https://himalayas.app/',
    jobsUrl: 'https://himalayas.app/jobs/worldwide/instructional-design?currency=EUR',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Official free remote-jobs API. Searches the Italy country endpoint (which includes worldwide-friendly roles), removes expired listings, preserves original application links and displays a visible source credit linking to Himalayas.'
  },
  {
    name: 'eLearning Industry',
    rootUrl: 'https://elearningindustry.com/',
    jobsUrl: 'https://jobs.elearningindustry.com/jobs',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Specialist learning and development board collected through its structured remote-job API and expiry fields.'
  },
  {
    name: 'Teamed for Learning',
    rootUrl: 'https://www.teamedforlearning.com/',
    jobsUrl: 'https://www.teamedforlearning.com/job-board/',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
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
    automatedIn: ["app","scheduled"],
    description: 'Official partner JSON feeds for latest, remote and senior-remote UX/product roles. Metadata only; each vacancy links to its UX Jobs role page and displays a source credit linked to the feed-provided source_url.'
  },
  {
    name: 'Aquent',
    rootUrl: 'https://aquent.com/',
    jobsUrl: 'https://aquent.com/feeds/jobs.xml',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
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
    automatedIn: ["app"],
    description: 'Instructional-design RSS feed polled through the relay; anti-bot responses are reported as needing re-authentication.'
  },
  {
    name: 'TES',
    rootUrl: 'https://www.tes.com/',
    jobsUrl: 'https://www.tes.com/jobs',
    access: 'automatic',
    automatedIn: ["app"],
    description: 'Active education-job sitemap sampled server-side and normalized when a matching job page remains active.'
  },
  {
    name: 'Remote.co',
    rootUrl: 'https://remote.co/',
    jobsUrl: 'https://remote.co/remote-jobs/',
    access: 'public-link',
    description: 'Manual discovery only. No Remote.co ingestion adapter is currently enabled in JobPilot; do not count this directory link as an automated feed.'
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
    description: 'Manual discovery only. Remote Rocketship prohibits scraping and automated browser collection; its live API requires a personal API key and active paid subscription. Do not collect automatically without an authorized API account.'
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
    access: 'automatic',
    automatedIn: ["app"],
    description: 'Work-from-Home Global page and RSS feed; direct PWA fetch is blocked by the site CORS policy, so use the browser link.'
  },
  {
    name: 'Adzuna',
    rootUrl: 'https://www.adzuna.com/',
    jobsUrl: 'https://www.adzuna.com/',
    access: 'automatic',
    automatedIn: ["app"],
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
    name: 'Generation',
    rootUrl: 'https://www.generation.org/',
    jobsUrl: 'https://generation.bamboohr.com/careers',
    access: 'public-link',
    description: 'Employer watchlist — global workforce training and curriculum design. A Europe-eligible Global Curriculum Designer vacancy was identified in the supplied research; verify that it remains open and confirm the eligible payroll countries on the employer posting before applying. BambooHR public careers page; no authorized automated feed confirmed.'
  },
  {
    name: 'SGS',
    rootUrl: 'https://www.sgs.com/',
    jobsUrl: 'https://jobs.smartrecruiters.com/SGS/',
    access: 'public-link',
    description: 'Employer watchlist — global digital learning, instructional design, accessibility and learning content. Research identified an international remote Global Digital Learning Experience Designer vacancy; confirm Italy employment eligibility directly. SmartRecruiters public employer listings; no automated collection enabled.'
  },
  {
    name: 'Alcon',
    rootUrl: 'https://www.alcon.com/',
    jobsUrl: 'https://alcon.wd5.myworkdayjobs.com/careers_alcon',
    access: 'public-link',
    description: 'Employer watchlist — international commercial learning design and capability development. Senior Manager Learning Design was listed as Remote–Europe/England; Italy payroll eligibility is unconfirmed. Workday public careers search; manual monitoring only.'
  },
  {
    name: 'Viseven',
    rootUrl: 'https://www.viseven.com/',
    jobsUrl: 'https://jobs.lever.co/viseven',
    access: 'public-link',
    description: 'Employer watchlist — Learning Experience Designer, instructional design, eLearning, video and customer education. Known Madrid and Warsaw postings are country-specific and do not establish Italy eligibility. Lever public job board; investigate individual location restrictions before applying.'
  },
  {
    name: 'Moodle',
    rootUrl: 'https://moodle.com/',
    jobsUrl: 'https://moodle.com/jobs/',
    access: 'public-link',
    description: 'Employer watchlist — LMS and education technology; monitor learning design, product education and instructional content roles. Public careers page; no direct vacancy feed confirmed.'
  },
  {
    name: 'Docebo',
    rootUrl: 'https://www.docebo.com/',
    jobsUrl: 'https://www.docebo.com/company/careers/',
    access: 'public-link',
    description: 'Employer watchlist — corporate learning platform; monitor customer education, learning content, instructional design and enablement design. Public careers page; check country eligibility per role.'
  },
  {
    name: 'LearnUpon',
    rootUrl: 'https://www.learnupon.com/',
    jobsUrl: 'https://www.learnupon.com/careers/',
    access: 'public-link',
    description: 'Employer watchlist — learning management platform; monitor learning design, customer education and digital learning roles. Public careers page; no direct vacancy feed confirmed.'
  },
  {
    name: 'Multiverse',
    rootUrl: 'https://www.multiverse.io/',
    jobsUrl: 'https://www.multiverse.io/en-US/careers',
    access: 'public-link',
    description: 'Employer watchlist — workforce education and apprenticeship programmes; monitor curriculum, learning design and digital education roles. Public careers page; country eligibility varies.'
  },
  {
    name: 'Sana',
    rootUrl: 'https://sanalabs.com/',
    jobsUrl: 'https://sanalabs.com/careers',
    access: 'public-link',
    description: 'Employer watchlist — AI-powered learning and knowledge platform; monitor learning experience, content design and customer education. Public careers page; verify Italy eligibility per vacancy.'
  },
  {
    name: 'EF Education First',
    rootUrl: 'https://www.ef.com/',
    jobsUrl: 'https://careers.ef.com/',
    access: 'public-link',
    description: 'Employer watchlist — international education and digital learning; monitor curriculum, instructional design and learning content roles. Public careers page; country eligibility varies.'
  },
  {
    name: 'Pearson',
    rootUrl: 'https://www.pearson.com/',
    jobsUrl: 'https://pearson.jobs/',
    access: 'public-link',
    description: 'Employer watchlist — digital education, curriculum, assessment and learning products. Monitor instructional design and learning experience roles; verify remote country eligibility.'
  },
  {
    name: 'Coursera',
    rootUrl: 'https://www.coursera.org/',
    jobsUrl: 'https://careers.coursera.com/',
    access: 'public-link',
    description: 'Employer watchlist — online education and learning products; monitor course design, learning experience and content development. Public careers page; verify Italy eligibility.'
  },
  {
    name: 'Kahoot!',
    rootUrl: 'https://kahoot.com/',
    jobsUrl: 'https://kahoot.com/careers/',
    access: 'public-link',
    description: 'Employer watchlist — educational technology and learning experiences; monitor learning content, curriculum and instructional design roles. Public careers page; verify remote location restrictions.'
  },
  {
    name: 'GitLab',
    rootUrl: 'https://about.gitlab.com/',
    jobsUrl: 'https://about.gitlab.com/jobs/',
    access: 'public-link',
    description: 'Employer watchlist — distributed employer with enablement and customer education functions. Search narrowly for learning experience, instructional design and learning content roles; exclude sales enablement and support. Check the published eligible-country list for every role.'
  },
  {
    name: 'YPAI',
    rootUrl: 'https://freelancer.ypai.ai/',
    jobsUrl: 'https://freelancer.ypai.ai/jobs/openings/learning-assessment-designer-ai-training-europe',
    access: 'public-link',
    description: 'Specialist freelance AI-training opportunity source. Research identified a Learning and Assessment Designer project explicitly listing Italy as eligible. Project-based pay is not guaranteed work or guaranteed income; verify vacancy status, country eligibility and terms on the live posting. Individual public opportunity link only; no automated feed confirmed.'
  },
  {
    name: 'Malt',
    rootUrl: 'https://www.malt.com/',
    jobsUrl: 'https://www.malt.com/all-freelances',
    access: 'public-link',
    description: 'European freelance marketplace for Instructional Design, eLearning development, LXD, digital-learning strategy and LMS consulting. Specialist project search is manual; official API/partner access requires verification. Keep projects in the separate freelance/contract channel.'
  },
  {
    name: 'Upwork',
    rootUrl: 'https://www.upwork.com/',
    jobsUrl: 'https://www.upwork.com/freelance-jobs/instructional-design/',
    access: 'login-required',
    description: 'Worldwide freelance projects for Instructional Design, Storyline/Rise, eLearning, curriculum, LMS and SCORM. API access is restricted; use manual discovery or an authorized integration. Do not scrape logged-in pages.'
  },
  {
    name: 'Learnexus',
    rootUrl: 'https://www.learnexus.com/',
    jobsUrl: 'https://www.learnexus.com/experts',
    access: 'public-link',
    description: 'Specialist L&D consultant network for instructional designers, eLearning developers, LMS architects and learning consultants. Confirm Italy-based consultant onboarding and project matching; no public vacancy feed confirmed.'
  },
  {
    name: 'Contra',
    rootUrl: 'https://contra.com/',
    jobsUrl: 'https://contra.com/hire/instructional-designers',
    access: 'public-link',
    description: 'Portfolio-oriented freelance marketplace with an Instructional Design category; relevant to LXD, UX/UI and digital-learning product projects. No authorized public vacancy feed confirmed; manual discovery.'
  },
  {
    name: 'PeoplePerHour',
    rootUrl: 'https://www.peopleperhour.com/',
    jobsUrl: 'https://www.peopleperhour.com/',
    access: 'login-required',
    description: 'International freelance marketplace for course development, eLearning production, educational content and design services. No authorized public feed confirmed; use manual discovery or approved access.'
  },
  {
    name: 'Challenge Network',
    rootUrl: 'https://www.challengenetwork.it/',
    jobsUrl: 'https://challengenetwork.factorial.it/job_posting/digital-learning-specialist-273168',
    access: 'public-link',
    description: 'Italian learning and training company. Research identified a remote freelance Digital Learning Specialist listing covering LMS management, instructional design, Articulate, microlearning and gamification. Factorial public posting; verify current vacancy status before treating it as open. Investigate official ATS access before automation.'
  },
  {
    name: 'TransPerfect',
    rootUrl: 'https://www.transperfect.com/',
    jobsUrl: 'https://www.transperfect.com/about/careers',
    access: 'public-link',
    description: 'Employer and learning-technology services provider; monitor LMS administration, Adobe Learning Manager, SCORM, instructional design and learning technology contracts. Research identified a remote freelance listing indexed near Cagliari, but that does not prove Italy-wide eligibility. Verify the employer\'s live posting and country rules.'
  },
  {
    name: 'SweetRush',
    rootUrl: 'https://www.sweetrush.com/',
    jobsUrl: 'https://www.sweetrush.com/careers/',
    access: 'public-link',
    description: 'Specialist custom learning and LXD company; monitor instructional design and contract learning-experience projects. Many opportunities may be US-oriented; verify Italy/Europe eligibility. No authorized feed confirmed.'
  },
  {
    name: 'GP Strategies',
    rootUrl: 'https://www.gpstrategies.com/',
    jobsUrl: 'https://www.gpstrategies.com/careers/',
    access: 'public-link',
    description: 'Enterprise learning and instructional-design consultancy. Monitor European contract and permanent learning-design roles; verify country eligibility for each vacancy.'
  },
  {
    name: 'Kineo',
    rootUrl: 'https://kineo.com/',
    jobsUrl: 'https://kineo.com/',
    access: 'public-link',
    description: 'Digital learning and eLearning provider; monitor European learning-design, content-production and consulting opportunities. No direct public vacancy feed confirmed.'
  },
  {
    name: 'ELB Learning',
    rootUrl: 'https://www.elblearning.com/',
    jobsUrl: 'https://www.elblearning.com/',
    access: 'public-link',
    description: 'Learning technology and content company; monitor eLearning development and instructional-design contracts. Confirm Europe/Italy eligibility; no authorized public feed confirmed.'
  },
  {
    name: 'NIIT',
    rootUrl: 'https://www.niit.com/',
    jobsUrl: 'https://www.niit.com/',
    access: 'public-link',
    description: 'Enterprise learning solutions provider; monitor instructional design, digital learning and curriculum contracts. Check role-specific hiring country and remote-work restrictions.'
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
    name: 'Remotive',
    rootUrl: 'https://remotive.com/remote-jobs',
    jobsUrl: 'https://remotive.com/remote-jobs',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Automatic public remote-job feed. JobPilot filters the broad inventory for LXD, Instructional Design and UX/Product Design roles, then applies Italy eligibility and relevance checks.'
  },
  {
    name: 'Arbeitnow',
    rootUrl: 'https://www.arbeitnow.com/',
    jobsUrl: 'https://www.arbeitnow.com/',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Automatic public job feed. JobPilot applies remote-only, applicant-country eligibility and target-role filters before publication.'
  },
  {
    name: 'Remote OK',
    rootUrl: 'https://remoteok.com/',
    jobsUrl: 'https://remoteok.com/',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Collected automatically. Only records with a direct employer link can appear in the feed. Remote OK landing pages are excluded.'
  },
  {
    name: 'We Work Remotely',
    rootUrl: 'https://weworkremotely.com/',
    jobsUrl: 'https://weworkremotely.com/',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Automatic public remote-job feed. JobPilot filters listings for target roles and applicant-country eligibility.'
  },
  {
    name: 'LXD Guild',
    rootUrl: 'https://lxdguild.com/',
    jobsUrl: 'https://lxdguild.com/',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Automatic specialist learning-experience-design job source through the configured public relay; listings are still checked for role fit and Italy eligibility.'
  },
  {
    name: 'Working Nomads',
    rootUrl: 'https://www.workingnomads.com/jobs',
    jobsUrl: 'https://www.workingnomads.com/jobs',
    access: 'automatic',
    automatedIn: ["app","scheduled"],
    description: 'Automatic remote-job source through the configured relay. JobPilot filters for LXD, Instructional Design and UX/Product Design and checks country eligibility.'
  },
  {
    name: 'Remote Leaf',
    rootUrl: 'https://remoteleaf.com/',
    jobsUrl: 'https://remoteleaf.com/',
    access: 'automatic',
    automatedIn: ["app"],
    description: 'Automatic remote-job source through the JobPilot application relay. Listings are filtered for target roles and Italy eligibility.'
  },
  {
    name: 'SAP SuccessFactors',
    rootUrl: 'https://career4.successfactors.com/',
    jobsUrl: 'https://career4.successfactors.com/',
    access: 'public-link',
    description: 'ATS infrastructure; a specific employer tenant is required for useful searches.'
  }
];
