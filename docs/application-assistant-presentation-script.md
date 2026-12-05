# Job Application Assistant — Stakeholder Presentation Script

## 1. Job Application Assistant

The goal is simple: turn a relevant job into a prepared, reviewable application without losing user control. JobPilot selects documents, maps visible form fields, and preserves evidence. The final decision remains with the candidate.

## 2. The operating principle

We automate the repetitive work, not the judgment. Discovery and document selection are deterministic. Sensitive answers, uncertainty, and final submission remain visible checkpoints. This keeps the workflow fast while reducing accidental or misleading applications.

## 3. System architecture

The assistant starts with a normalized job and candidate profile. It evaluates rules, selects assets, prepares tailored content, detects the ATS, and maps visible fields. Every stage writes to the application draft and evidence store. Greenhouse, Lever, and other ATS adapters share the same approval contract.

## 4. Configuration-driven document selection

Configuration makes selection explainable. Rules match title, skills, source, remote scope, seniority, and language. The first complete rule wins by priority. If nothing matches, the system uses a visible fallback and asks for review rather than silently choosing a document.

## 5. Draft state machine

The draft moves through explicit states from created to prepared, then to review and approval. Login expiry, CAPTCHA, duplicate suspicion, unsupported forms, and missing answers are blockers. An uncertain submission is never retried automatically.

## 6. Greenhouse and Lever adapters

ATS forms differ, even within the same platform. The adapter verifies the employer and job title, then maps only visible, high-confidence labels. It does not depend on private APIs or assume every custom question is the same. Unknown fields stop for user input.

## 7. Validation before browser automation

Validation happens before browser automation. The configuration validator checks asset references, rule integrity, profile completeness, formats, and sensitive work-authorization data. This prevents a malformed payload from reaching a live form.

## 8. Preview and approval screen

The review screen makes the decision concrete. Stakeholders can see the job, selected CV and letter, every answer, confidence, blocker, and upload. The approval button stays disabled until required issues are resolved. Approval is explicit for this specific application.

## 9. Safety, evidence and auditability

The safety model has several independent checks. Prepare-only is the default. Submission requires explicit command flags and an approved payload. CAPTCHA and identity mismatches stop the run. Sensitive fields are not guessed, credentials are not stored, and screenshots plus field results support auditing.

## 10. Implementation roadmap

The recommended rollout is incremental. Start with local rules and validation, then add draft review and browser preparation. Add ATS adapters and re-authentication handling next. Only after the evidence and approval workflow is reliable should any narrowly scoped submission option be considered.
