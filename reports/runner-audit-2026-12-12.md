# Runner audit validation — 2026-12-12

At base commit 145be40, generated Apply and application-page scripts failed to parse, the sign-in check missed password forms, supervised navigation could produce an uncertain submission without a submit action, and uncertain outcomes marked jobs applied. The runner was excluded from typechecking and its browser orchestration was not exercised in CI.

This change corrects script escaping, adds login checks, observes a recognized trusted submission click before recording an outcome, leaves uncertain jobs unchanged, requires an identified backup job, handles same-URL Apply transitions, warns before restoring a full backup, and adds runner typechecking and browser-signal tests.

Local validation: typecheck, runner typecheck, runner helper and Chromium browser signal tests, production build and app browser smoke passed. A separate local fixture was inspected in Chrome for Testing: Apply opened the form on the same URL, name and email were filled, Next reached the review page, and a user-like click on the synthetic fixture Submit produced a confirmed outcome with the fixture job applied. No external application was submitted.

Limits: the Rise Data Labs authenticated application, published Settings restore flow, live sync and actual submitted outcome remain unverified. Site-specific controls and confirmations can require manual verification. A fresh backup and a matching job or draft ID are required before outcome backup use; restoring an old complete backup can overwrite newer workspace state. CI and published-site verification are pending.

## 2026-12-13 follow-up

A fresh workspace export showed placeholder identity details even though saved CV profiles contained a real identity. The precise historical cause is not established. The default profile previously received a current timestamp on module initialization, so a new browser's untouched defaults could outrank an older saved profile in timestamp-based sync. The default now carries an epoch timestamp, and a regression check confirms that an existing profile wins. This does not restore already-overwritten profile data; recovery and authenticated cross-browser verification remain pending.

## Profile form follow-up

The Rise profile page exposed additional select and number controls. The runner now derives a country from an unambiguous saved location and chooses a time-zone option from the saved IANA zone, using its abbreviation or a unique current offset. Existing selections are preserved, and citizenship is not inferred. Explicit answers can fill numeric fields and add skills to the observed tag-entry controls. Browser fixture checks cover summer and winter time-zone selection, number and text answers, skill tags and duplicate prevention. Live validation is still pending.
