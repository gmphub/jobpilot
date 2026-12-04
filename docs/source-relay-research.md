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
