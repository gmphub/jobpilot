# Himalayas ingestion and application status

Dashboard and Job Feed use the same list of jobs still awaiting action. The private queue and Pipeline are the sources of truth for application progress. An eligible role can leave the inbox before submission. Only an employer receipt matched to a persisted Pipeline card confirms an automated application. Daily Review keeps unresolved questions, blocked destinations and links to roles requiring attention. A paused or unavailable runner cannot hide a new job merely because it was once queued.

A dismissal is scoped to the posting. A syndicated copy of the same requisition stays out of the inbox and automated queue. New openings at the same employer remain independent. Explicit location exclusions and closed forms are reconciled on the next active runner check. Pending submissions remain locked across retries.

## Source recovery

The hourly Job scan and the daily scan button share the scheduled scanner. Browsers and the desktop server read a single role-filtered snapshot published alongside the scheduled feed. The previous adapters independently searched phrases and retried on rate limits. The scanner also interpreted Unix seconds as milliseconds.

The scanner uses the [Himalayas public API](https://himalayas.app/api) without credentials. It asks for recent jobs open to Italy and checks up to six pages per scan, four seconds apart. Each run revisits the newest pages and overlaps older results. The next older page, last successful check and any retry deadline travel with the published data. A rate limit stops further requests. If Retry-After is absent, the cooldown is one hour. Previously seen unexpired results remain available with a partial status. The next scheduled check resumes collection. A source outage, delays in publication or a withdrawn posting can still prevent an application.

The snapshot contains only public listing fields and scan metadata. Preserve the source application link. Keep user-specific decisions, queue records, credentials and applicant answers out of the scanner and public files.

## Verification

Run `pnpm generate:automation` after scanner or workflow changes. Run `pnpm test:feed`, `pnpm test:logic`, `pnpm test:agent` and `pnpm exec tsx scripts/test-dashboard-feed-parity.mts`. Check the published snapshot and relay after deployment, including the status and age of results. An HTTP 200 on its own does not establish a successful source refresh.
