/**
 * Per-ATS step signals for the runner: how to recognise the review/submit page
 * and what a "next step" button looks like for each supported ATS.
 */
export function submitSelectors(ats: string): string[] {
  switch (ats) {
    case 'greenhouse':
      return ['#submit_app', 'button[data-qa="submit-application"]'];
    case 'lever':
      return ['button[type="submit"]', '.postings-btn-wrapper button'];
    case 'ashby':
      return ['[data-testid="submit-application-button"]', 'button[type="submit"]'];
    case 'workable':
      return ['button[data-ui="submit-application"]', 'button[type="submit"]'];
    case 'smartrecruiters':
      return ['button[type="submit"]', '[data-testid="submit-application"]'];
    default:
      return ['button[type="submit"]'];
  }
}

export function submitTexts(): string[] {
  return ['submit application', 'send application', 'finish application', 'submit my application'];
}

export function nextTexts(): string[] {
  return ['next', 'continue', 'save and continue', 'next step', 'review'];
}

/** Headings that mean the form is on its review page even if the submit button is custom. */
export function reviewTexts(): string[] {
  return ['review your application', 'review and submit', 'review application', 'please review and submit'];
}

/** Heuristic: a login/registration wall rather than an application form. */
export function looksLikeLoginWall(text: string): boolean {
  const t = (text || '').toLowerCase();
  if (!/(sign in|log in|login|create an account|create account|sign up)/.test(t)) return false;
  // The word "application" alone is not a form: login walls say "view this application".
  return !/(apply now|resume|cover letter|upload|attach)/.test(t);
}
