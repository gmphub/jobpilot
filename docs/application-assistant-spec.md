# GMP JobPilot — Application Assistant Specification

## 1. Goals and boundaries

The Application Assistant prepares an application from a selected job, CV, cover letter, and candidate profile. It may navigate and fill an ATS form, but the default policy is **approval before final submission**.

The assistant must:

- select the most appropriate CV and cover-letter template from explicit rules;
- generate a tailored cover letter only when permitted by the selected rule;
- preserve the master CV layout when producing a tailored CV;
- detect the ATS and adapt field mapping to that platform;
- save a complete draft and evidence of every field before submission;
- stop when a field is ambiguous, legally sensitive, unavailable, or requires a CAPTCHA;
- never submit without an explicit approval action for that application.

The assistant should store application metadata and short extracted answers, not unnecessary copies of third-party pages or sensitive credentials.

## 2. Rule configuration schema

A configuration can be stored as JSON or YAML. The following schema is the implementation contract.

### 2.1 JSON Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://jobpilot.local/schemas/application-rules.schema.json",
  "title": "JobPilot Application Rules",
  "type": "object",
  "required": ["version", "assets", "defaults", "rules"],
  "properties": {
    "version": { "type": "integer", "minimum": 1 },
    "assets": {
      "type": "object",
      "required": ["cvs", "coverLetters"],
      "properties": {
        "cvs": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/cvAsset"
          }
        },
        "coverLetters": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/coverLetterAsset"
          }
        }
      }
    },
    "defaults": {
      "type": "object",
      "required": ["cvId", "coverLetterId", "approvalMode"],
      "properties": {
        "cvId": { "type": "string" },
        "coverLetterId": { "type": "string" },
        "approvalMode": {
          "type": "string",
          "enum": ["prepare-only", "approval-required", "trusted-auto-submit"]
        },
        "generateTailoredCoverLetter": { "type": "boolean", "default": true },
        "allowTailoredCv": { "type": "boolean", "default": false }
      }
    },
    "rules": {
      "type": "array",
      "items": { "$ref": "#/$defs/rule" }
    }
  },
  "$defs": {
    "assetFile": {
      "type": "object",
      "required": ["id", "label", "path", "mimeType"],
      "properties": {
        "id": { "type": "string", "pattern": "^[a-z0-9._-]+$" },
        "label": { "type": "string" },
        "path": { "type": "string" },
        "mimeType": { "enum": ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"] },
        "active": { "type": "boolean", "default": true },
        "layoutSourceId": { "type": "string" },
        "notes": { "type": "string" }
      }
    },
    "cvAsset": {
      "allOf": [
        { "$ref": "#/$defs/assetFile" },
        { "type": "object", "properties": {
          "kind": { "const": "cv" },
          "targetRoles": { "type": "array", "items": { "type": "string" } },
          "seniority": { "type": "array", "items": { "enum": ["freelancer", "entry", "mid", "senior", "lead", "director"] } },
          "regions": { "type": "array", "items": { "type": "string" } }
        } }
      ]
    },
    "coverLetterAsset": {
      "allOf": [
        { "$ref": "#/$defs/assetFile" },
        { "type": "object", "properties": {
          "kind": { "const": "cover-letter" },
          "targetRoles": { "type": "array", "items": { "type": "string" } },
          "tone": { "enum": ["formal", "direct", "warm", "consultative"] },
          "variables": { "type": "array", "items": { "type": "string" } }
        } }
      ]
    },
    "match": {
      "type": "object",
      "properties": {
        "titleAny": { "type": "array", "items": { "type": "string" } },
        "titleAll": { "type": "array", "items": { "type": "string" } },
        "titleNone": { "type": "array", "items": { "type": "string" } },
        "keywordAny": { "type": "array", "items": { "type": "string" } },
        "keywordAll": { "type": "array", "items": { "type": "string" } },
        "sourceAny": { "type": "array", "items": { "type": "string" } },
        "remoteScopeAny": { "type": "array", "items": { "enum": ["worldwide", "region", "unknown"] } },
        "seniorityAny": { "type": "array", "items": { "enum": ["freelancer", "entry", "mid", "senior", "lead", "director"] } },
        "languageAny": { "type": "array", "items": { "type": "string" } }
      },
      "additionalProperties": false
    },
    "rule": {
      "type": "object",
      "required": ["id", "priority", "match", "cvId", "coverLetterId"],
      "properties": {
        "id": { "type": "string" },
        "priority": { "type": "integer", "minimum": 0 },
        "enabled": { "type": "boolean", "default": true },
        "match": { "$ref": "#/$defs/match" },
        "cvId": { "type": "string" },
        "coverLetterId": { "type": "string" },
        "generateTailoredCoverLetter": { "type": "boolean" },
        "approvalMode": { "enum": ["prepare-only", "approval-required", "trusted-auto-submit"] },
        "requiredChecks": { "type": "array", "items": { "enum": ["location", "salary", "workAuthorization", "availability", "duplicateApplication"] } }
      }
    }
  }
}
```

### 2.2 Example YAML configuration

```yaml
version: 1

assets:
  cvs:
    - id: cv-lxd-master
      kind: cv
      label: "GMP — Learning Experience Design CV"
      path: "assets/cv/GMP_LXD_Master.pdf"
      mimeType: application/pdf
      targetRoles: ["learning experience design", "learning designer"]
      seniority: [entry, mid, senior]
      regions: [worldwide, europe]
      active: true

    - id: cv-instructional-design
      kind: cv
      label: "GMP — Instructional Design CV"
      path: "assets/cv/GMP_Instructional_Design.pdf"
      mimeType: application/pdf
      targetRoles: ["instructional design", "e-learning", "curriculum design"]
      seniority: [entry, mid, senior]
      regions: [worldwide, europe]
      active: true

  coverLetters:
    - id: cl-lxd
      kind: cover-letter
      label: "Learning Experience Design letter"
      path: "assets/letters/LXD_Master.docx"
      mimeType: application/vnd.openxmlformats-officedocument.wordprocessingml.document
      targetRoles: ["learning experience design", "learning designer"]
      tone: consultative
      variables: [company, jobTitle, matchedSkills, relevantAchievement]

    - id: cl-instructional-design
      kind: cover-letter
      label: "Instructional Design letter"
      path: "assets/letters/Instructional_Design_Master.docx"
      mimeType: application/vnd.openxmlformats-officedocument.wordprocessingml.document
      targetRoles: ["instructional design", "e-learning", "curriculum design"]
      tone: formal
      variables: [company, jobTitle, matchedSkills, relevantAchievement]

    - id: cl-general
      kind: cover-letter
      label: "General remote application letter"
      path: "assets/letters/General_Remote_Master.docx"
      mimeType: application/vnd.openxmlformats-officedocument.wordprocessingml.document
      targetRoles: ["general"]
      tone: direct
      variables: [company, jobTitle, matchedSkills]

defaults:
  cvId: cv-lxd-master
  coverLetterId: cl-general
  approvalMode: approval-required
  generateTailoredCoverLetter: true
  allowTailoredCv: false

rules:
  - id: instructional-design
    priority: 100
    enabled: true
    match:
      titleAny: ["instructional designer", "instructional design", "e-learning designer", "curriculum designer"]
      keywordAny: ["ADDIE", "Articulate Storyline", "Articulate Rise", "SCORM", "LMS"]
      remoteScopeAny: [worldwide, region, unknown]
    cvId: cv-instructional-design
    coverLetterId: cl-instructional-design
    generateTailoredCoverLetter: true
    approvalMode: approval-required
    requiredChecks: [location, workAuthorization, duplicateApplication]

  - id: learning-experience-design
    priority: 90
    enabled: true
    match:
      titleAny: ["learning experience designer", "learning designer", "learning experience design"]
      keywordAny: ["learner experience", "learning journey", "UX", "adult learning"]
      remoteScopeAny: [worldwide, region, unknown]
    cvId: cv-lxd-master
    coverLetterId: cl-lxd
    generateTailoredCoverLetter: true
    approvalMode: approval-required
    requiredChecks: [location, salary, workAuthorization, duplicateApplication]

  - id: senior-or-lead
    priority: 80
    enabled: true
    match:
      titleAny: ["senior", "lead", "principal", "director", "head"]
      titleNone: ["instructional design manager"]
    cvId: cv-lxd-master
    coverLetterId: cl-lxd
    generateTailoredCoverLetter: true
    approvalMode: approval-required
    requiredChecks: [location, salary, workAuthorization, duplicateApplication]
```

### 2.3 Rule evaluation

Rules are evaluated in descending priority. The first enabled rule with a complete match wins. The decision record should include:

```json
{
  "selectedCvId": "cv-instructional-design",
  "selectedCoverLetterId": "cl-instructional-design",
  "matchedRuleId": "instructional-design",
  "ruleScore": 0.94,
  "reasons": [
    "Title contains instructional designer",
    "Description contains Articulate Storyline",
    "Remote scope is worldwide"
  ],
  "warnings": []
}
```

If no rule matches, use the defaults but display **Fallback selection** prominently in the approval screen.

## 3. Technical architecture

```text
Job Feed
  |
  v
Application Assistant Orchestrator
  |-- Job normalizer and duplicate checker
  |-- Rule evaluator
  |-- Document selector
  |-- Cover-letter tailoring service
  |-- ATS detector
  |-- Field-mapping engine
  |-- Browser/session controller
  |-- Evidence and draft store
  |-- Approval gate
  |
  +--> Greenhouse adapter
  +--> Lever adapter
  +--> Workable / Ashby / SmartRecruiters adapters
  +--> Generic browser-form adapter
```

### 3.1 Components

**Orchestrator.** Creates an `ApplicationDraft` from a saved job and candidate profile. It owns state transitions:

`created → assets-selected → prepared → needs-user-input → ready-for-approval → approved → submitted → confirmed`

Failure states include `blocked-by-login`, `captcha-required`, `unsupported-form`, `duplicate-suspected`, and `submission-uncertain`.

**Rule evaluator.** Normalizes the title, description, tags, source, remote scope, seniority, and detected skills. It returns the selected assets plus an explainable decision record.

**Document service.** Reads only approved local assets. It can fill placeholders in a cover-letter template and export PDF/DOCX. Tailored CV generation remains opt-in because layout fidelity is important.

**ATS detector.** Uses the job URL, hostname, DOM markers, and form structure. Detection must be conservative. If the site cannot be identified confidently, use the generic adapter and stop for review when fields are uncertain.

**Browser/session controller.** Uses a persistent browser session where permitted. It does not store raw passwords in JobPilot. If a login expires, the draft becomes `blocked-by-login` and asks the user to re-authenticate.

**Field-mapping engine.** Maps known candidate-profile fields to visible form labels. Each filled value stores the source, confidence, and DOM label. Sensitive questions such as demographic information, disability, sponsorship, criminal history, and voluntary disclosures are never guessed.

**Approval gate.** The final submit control is isolated behind an explicit user action. The assistant can fill and upload files before approval, but cannot click the final submit control automatically in the default mode.

### 3.2 Greenhouse interaction

Greenhouse-hosted forms commonly expose an application page containing a job identifier and an application form. The adapter should:

1. open the job application URL;
2. detect the Greenhouse form and job title;
3. compare the page job identity with the saved JobPilot job;
4. select the CV and cover letter;
5. fill only high-confidence fields;
6. map custom questions by exact label and known question type;
7. stop for missing, ambiguous, or sensitive answers;
8. show the completed form in the preview screen;
9. after approval, click the final submit control;
10. verify a confirmation page or confirmation message and save a timestamp/screenshot reference.

The adapter must not assume that every Greenhouse form has the same custom questions. Questions are mapped per form and stored as an application-specific evidence record.

### 3.3 Lever interaction

Lever-hosted forms commonly expose a job page with an application form and resume upload. The adapter should:

1. open the Lever job application URL;
2. verify the employer, title, and location;
3. select the chosen CV and cover letter;
4. fill standard contact fields;
5. map custom questions using visible labels and input types;
6. preserve user control over legally sensitive or uncertain questions;
7. show uploads, answers, and generated text in the preview;
8. require approval before final submission;
9. verify the confirmation state and record the result.

The adapter should not rely on undocumented private APIs. Browser interaction is the default integration because form fields and questions vary by employer. If an official employer-provided integration is later added, it must use the same draft, evidence, and approval interfaces.

### 3.4 Core data model

```ts
interface ApplicationDraft {
  id: string;
  jobId: string;
  ats: 'greenhouse' | 'lever' | 'workable' | 'ashby' | 'smartrecruiters' | 'generic' | 'unknown';
  status: ApplicationStatus;
  selectedCvId: string;
  selectedCoverLetterId: string;
  generatedCoverLetter?: string;
  answers: ApplicationAnswer[];
  uploads: ApplicationUpload[];
  warnings: string[];
  blockers: string[];
  evidence: EvidenceItem[];
  createdAt: string;
  updatedAt: string;
}

interface ApplicationAnswer {
  fieldLabel: string;
  value?: string;
  source: 'profile' | 'jobpilot-generated' | 'user-entered';
  confidence: 'high' | 'medium' | 'low';
  sensitive: boolean;
  approved: boolean;
}
```

## 4. Preview and approval UI wireframe

### 4.1 Entry point

Clicking **Apply** on a job card opens an Application Assistant drawer or full-screen route. The job card remains visible in a compact header.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Application Assistant                         Draft • Not submitted   │
├──────────────────────────────────────────────────────────────────────┤
│ Instructional Designer                                               │
│ MedAmerica  ·  USA Only  ·  We Work Remotely                         │
│                                                                      │
│ [1 Select assets] ── [2 Review answers] ── [3 Approve submission]    │
└──────────────────────────────────────────────────────────────────────┘
```

### 4.2 Asset selection panel

```text
┌──────────────────────── Selected documents ──────────────────────────┐
│ CV                                                                   │
│ ● GMP — Instructional Design CV.pdf                         [Change] │
│   Matched rule: instructional-design                                 │
│   Why: title + Articulate Storyline + instructional design            │
│                                                                      │
│ Cover letter                                                         │
│ ● Instructional Design letter                         [Preview] [Edit]│
│   Tailored for: MedAmerica                                            │
│                                                                      │
│ [ ] Create a tailored CV while preserving the master layout          │
└──────────────────────────────────────────────────────────────────────┘
```

If the rule engine falls back to defaults, show a yellow warning: **“Fallback selection — please verify the documents.”**

### 4.3 Answers and blockers panel

```text
┌──────────────────────── Application fields ──────────────────────────┐
│ ✓ Full name                 Gian Mario Pintus              High       │
│ ✓ Email                     gmp@example.com                High       │
│ ✓ Phone                     +39 ...                        High       │
│ ✓ LinkedIn                  linkedin.com/in/...            High       │
│ ? Salary expectation        Not provided                   Required   │
│ ! Work authorization        Needs your confirmation        Sensitive  │
│                                                                      │
│ [Edit profile] [Answer missing fields]                               │
└──────────────────────────────────────────────────────────────────────┘
```

Sensitive or uncertain fields must be highlighted and cannot be silently filled.

### 4.4 Final review panel

```text
┌──────────────────────── Final review ─────────────────────────────────┐
│ Destination        Greenhouse · MedAmerica                            │
│ Job URL             https://...                                       │
│ CV                  GMP — Instructional Design CV.pdf                 │
│ Cover letter        Instructional Design letter                      │
│ Attachments         2                                                  │
│ Missing fields      0                                                  │
│ Warnings            1: employer asks for US work authorization         │
│                                                                      │
│ [Open form preview] [Save draft] [Cancel] [Approve & submit]          │
└──────────────────────────────────────────────────────────────────────┘
```

The primary button should be disabled until all required blockers are resolved. If the role is ineligible under the user’s Italy/worldwide rules, the button should be replaced with **Do not apply — location restricted**.

### 4.5 Submission confirmation

After approval, the assistant submits once and verifies the result:

```text
┌──────────────────────── Application result ──────────────────────────┐
│ Submitted successfully                                                │
│ Employer       MedAmerica                                             │
│ Submitted at   04 Dec 2026, 23:30 CET                                │
│ Confirmation   Application received                                   │
│                                                                      │
│ [View job] [Open application timeline] [Close]                       │
└──────────────────────────────────────────────────────────────────────┘
```

If confirmation is uncertain, show **Submission status uncertain — do not retry automatically** and preserve the evidence for manual verification.

## 5. Recommended implementation sequence

1. Add asset records and rule configuration to the local store.
2. Implement deterministic rule evaluation with explanations.
3. Build the Application Draft data model and preview route.
4. Implement profile-field mapping without browser submission.
5. Add Greenhouse and Lever detection plus document upload preparation.
6. Add persistent browser-session handling and re-authentication notices.
7. Add approval-gated final submission.
8. Add confirmation detection, duplicate protection, and application timeline entries.
9. Add trusted auto-submit only as an explicit per-source/per-user opt-in after the approval workflow is reliable.
