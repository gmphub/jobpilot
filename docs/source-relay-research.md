# Source relay research

Research verified 4 December 2026 for the gmp JobPilot relay. The app targets active, fully remote Learning Experience Design, Instructional Design, e-learning and adjacent roles for a candidate based in Italy.

## Implemented sources

### Himalayas

- Official API search: https://himalayas.app/jobs/api/search
- API documentation: https://himalayas.app/docs/openapi.json
- Public API overview: https://himalayas.app/api
- RSS fallback: https://himalayas.app/jobs/rss
- Terms: https://himalayas.app/terms
- Direct PWA fetch is blocked by CORS, but the documented JSON API is publicly readable server-side.
- Search responses are paginated at 20 jobs per page and expose `locationRestrictions`, `timezoneRestrictions`, `pubDate`, `expiryDate`, `applicationLink` and `guid`.
- The relay requests up to three pages per configured role term, caches the result in memory for 15 minutes, and does not place credentials in the browser.
- The client maps empty restrictions to worldwide, Europe/EMEA restrictions to region, Italy restrictions to reviewable unknown scope, and other country restrictions to country-locked. Expired records are marked inactive.

### eLearning Industry Jobs

- Job board: https://jobs.elearningindustry.com/jobs
- Structured endpoint: https://jobs.elearningindustry.com/api/jobs
- Robots policy: https://jobs.elearningindustry.com/robots.txt
- Terms: https://jobs.elearningindustry.com/tos
- The API returns structured fields including `is_remote`, `remote_only`, `remote_required_location`, `published_at`, `expires_on`, salary fields, company fields and application fields.
- Direct browser calls from the PWA are treated as unreliable; the relay calls the endpoint server-side with `remote_only=true` and a low-frequency in-memory cache.
- The client rejects filled, draft and expired records, and maps North America/US/Canada/India/UK/Australia restrictions away from the Italy-eligible feed. Europe/EMEA is retained for review; worldwide language is treated as worldwide.

## Architecture decision

The published project now has the WebDev server capability enabled, a Dockerfile, `/api/health`, and two same-origin routes:

- `/api/relay/himalayas`
- `/api/relay/elearning-industry`

The local-first PWA still stores jobs and user data in the browser. The relay only retrieves and normalizes public job-board data; it does not store CVs, applications or user credentials. The Electron desktop shell reuses the same relay module so future desktop packages can query both sources as well.

## Follow-up verification

HigherEdJobs documents category 69 as its official “Instructional Technology and Design” RSS feed: https://www.higheredjobs.com/search/rss.cfm?JobCat=69. The feed can intermittently return an Incapsula `NOINDEX, NOFOLLOW` challenge, while a later retry can return valid RSS. The relay tries the official category fallbacks, validates that real RSS items are present, parses them when available, and reports `needs-re-authentication` when the challenge persists rather than attempting to bypass it.

Remote.co’s official current-jobs page, https://remote.co/remote-jobs/, contains current job cards with titles, companies, locations and remote labels. The relay now prefers that page and falls back to https://remote.co/latest-jobs-sitemap.xml. The host intermittently timed out from the relay runtime even though direct requests succeeded during isolated checks, so the relay uses bounded retries and returns a source error instead of blocking the complete scan indefinitely.

## Specialist recruiters and discovery sources — 22 December 2026

This source shortlist was reconstructed from the owner's prior research conversation and rechecked against current public source pages.

### Automatic integrations added

#### Teamed for Learning

- Job board: https://www.teamedforlearning.com/job-board/
- Detail URL pattern: `/job-v2/{slug}/`
- The public board is L&D-specialist, free to browse/apply, updated daily, and covers instructional design, LXD, eLearning development, curriculum, learning technology and L&D roles across employee, contract, full-time and part-time types.
- Job detail pages expose schema.org `JobPosting` JSON-LD, including title, description, employer, location, salary and employment type.
- JobPilot uses a bounded server-side relay: up to four configured role searches and at most 32 detail-page enrichments per invocation.
- The parser extracts employer application links when present and retains the Teamed detail page otherwise.
- Explicit US/Canada location restrictions are classified as country-locked before any generic wording in the description is considered. Europe/Italy and worldwide are kept distinct. Remote without eligibility evidence remains unknown.
- The global relevance/title filter still applies; source membership does not make sales, unrelated or excluded roles eligible.

#### Aquent

- Official AI/job-data documentation: https://aquent.com/en-fr/ai-resources
- Public XML feed: https://aquent.com/feeds/jobs.xml
- Feed is unauthenticated, covers active global vacancies and is refreshed every 15 minutes.
- Aquent explicitly requests visible source credit; JobPilot identifies ingested roles as **Aquent**.
- JobPilot parses common XML job fields for title, company, description, URL, location, date, employment type and salary. Geography is classified from the actual location before broad description wording.
- The XML adapter is covered by a mocked relay regression test. Live feed schema compatibility still needs confirmation against a successful production relay run.

### Additional recruiter/source directory

These are currently visible as direct public search links, not falsely represented as automatic ingestion feeds:

- Clarity Consultants — https://clarityconsultants.com/jobs/candidate-pool-instructional-designer-content-developer/ (specialist ID/content-development recruiting; contract and virtual work).
- Kelly Services — https://www.kellyservices.com/find-a-job/ (education and professional roles; temporary, contract and permanent).
- Creative Circle — https://candidateportal.creativecircle.com/search (creative/digital staffing; freelance and full-time).
- Adecco Italia — https://www.adecco.com/it-it (Italy-based recruitment).
- Robert Half Italia — https://www.roberthalf.com/it/it/visualizza-offerte (Italian professional recruitment; contract and permanent roles).

### Curated discovery resources

- eLearningDesign.org Career Hub — https://www.elearningdesign.org/career-hub. Free curated ID/L&D resource updated Tuesday/Thursday. Its “new this week” listings are sourced from Himalayas, so JobPilot does not ingest it as a separate feed and create duplicates.
- UX Jobs — https://jobs.uxjobs.io/developers/. Offers free JSON/RSS latest, remote and senior-remote UX/product-design feeds and a public MCP endpoint. Use only where a vacancy has genuine LXD/learning-design overlap. If integrated, retain the required “Sourced by UX Jobs” credit, refresh at least daily, and remove roles that leave the source feed.

### Geography and employment policy

- Primary coverage: worldwide/Europe remote and Italy.
- US/Canada listings are eligible only when the posting explicitly permits international applicants or otherwise establishes Italy eligibility.
- Permanent, contract/freelance, full-time and part-time roles are in scope; all seniorities remain searchable.
- Sales, customer/technical support, hospitality/hotel operations and revenue-management roles remain excluded.
- Do not infer international eligibility from “remote”, “global company” or an employer's worldwide presence. A specific country restriction on the listing takes precedence.
