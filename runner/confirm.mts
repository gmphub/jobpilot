/**
 * Submission outcome detection for the runner. Mirrors the app's
 * detectSubmissionConfirmation (src/lib/applicationAssistant.ts) so the runner
 * and the Application Assistant agree on what a confirmation looks like.
 */
const CONFIRMATION_PATTERNS = [
  /thank you for (your )?appl/i,
  /application (was |has been )?(successfully )?(received|submitted)/i,
  /we('ve| have) received your application/i,
  /your application (was|has been) (received|submitted)/i,
  /application (is )?complete/i
];

export function detectConfirmation(text: string | undefined): boolean {
  return Boolean(text) && CONFIRMATION_PATTERNS.some((pattern) => pattern.test(text as string));
}

export function confirmationEvidence(text: string | undefined): string | undefined {
  const source = (text ?? '').replace(/\s+/g, ' ').trim();
  const match = CONFIRMATION_PATTERNS.map((pattern) => source.match(pattern)).find(Boolean);
  return match ? match[0] : undefined;
}
