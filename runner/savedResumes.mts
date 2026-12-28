import type { Locator } from 'playwright';

// LinkedIn's saved resumes are keyed by file name. Comparison ignores case, spaces and underscores,
// which is all that ever differs between the CV's stored name and the resume saved on LinkedIn.
const resumeFile = /\.(?:pdf|docx?|rtf|txt|odt|pages)\b/i;
const resumeKey = (name: string) => name.toLowerCase().replace(/[\s_]+/g, '');
const stemKey = (name: string) => resumeKey(name.replace(/\.[^./]+$/, ''));

/** One visible radio on LinkedIn's "upload resume" step that names a saved resume. */
export type SavedResume = { index: number; name: string };

/**
 * How a resume is attached on LinkedIn's "upload resume" step. The resume saved under the CV's exact
 * name always wins; a substitute is only considered when nothing is saved under that name, and it is
 * always a resume already saved on LinkedIn — a new file is never uploaded there.
 */
export type ResumeChoice =
  | { kind: 'exact' }
  | { kind: 'substitute'; resume: SavedResume; why: string }
  | { kind: 'blocked'; message: string };

export function chooseSavedResume(want: string, saved: SavedResume[]): ResumeChoice {
  if (saved.some((resume) => resume.name === want)) return { kind: 'exact' };
  const named = saved.filter(
    (resume) => resumeKey(resume.name) === resumeKey(want) || stemKey(resume.name) === stemKey(want)
  );
  if (named.length === 1)
    return {
      kind: 'substitute',
      resume: named[0],
      why: 'the name matches ignoring case, spaces and underscores'
    };
  // A single saved resume is the only unambiguous choice left. Several are not: guessing which one
  // the owner meant would attach the wrong CV, so the run stops and says what to do.
  if (saved.length === 1)
    return { kind: 'substitute', resume: saved[0], why: 'the only resume saved on LinkedIn' };
  return { kind: 'blocked', message: resumeBlockedMessage(want, saved) };
}

function resumeBlockedMessage(want: string, saved: SavedResume[]): string {
  const advice =
    'JobPilot never uploads a new file to LinkedIn: rename the CV in JobPilot to match a resume already saved on LinkedIn, or save this resume on LinkedIn, then prepare again. Nothing sent.';
  return saved.length
    ? `No saved resume on LinkedIn is named "${want}" and ${saved.length} are available (${saved
        .map((resume) => `"${resume.name}"`)
        .join(', ')}), so there is no safe choice. ${advice}`
    : `No saved resume on LinkedIn is named "${want}" and none is available to choose from. ${advice}`;
}

/** The saved-resume radios of the step currently open, in document order. */
export async function savedResumes(scope: Locator): Promise<SavedResume[]> {
  const radios = scope.getByRole('radio');
  if (!(await radios.count())) return [];
  return radios.evaluateAll(
    (els, pattern) =>
      els.flatMap((el, index) => {
        const input = el as HTMLInputElement;
        const name =
          (input.getAttribute('aria-label') || '').trim() ||
          (input.getAttribute('aria-labelledby') || '')
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent || '')
            .join(' ')
            .trim() ||
          Array.from(input.labels || [], (label) => (label.textContent || '').trim())
            .join(' ')
            .trim() ||
          input.closest('label')?.textContent?.trim() ||
          (input.textContent || '').trim();
        return el.getClientRects().length && new RegExp(pattern, 'i').test(name) ? [{ index, name }] : [];
      }),
    resumeFile.source
  );
}
