import type { ApplicationDraft, Settings } from '../types';

/**
 * Answers the supervised runner types into employer form questions (radio
 * groups, selects, free text) on the owner's behalf.
 *
 * Every value is a fact the owner already recorded — nothing is invented:
 * - Work authorisation and sponsorship come from the standing answers in Settings.
 * - The demographic survey answers (gender, race/ethnicity, Hispanic or Latino,
 *   transgender, veteran, disability) come from the owner's recorded CodePath
 *   application session and are replayed here as standing facts.
 * - "How did you hear about us" is answered "Other": no referral channel is recorded.
 * - Sexual orientation is INTENTIONALLY left blank: the question is voluntary and
 *   no truthful value is recorded, so no key is ever emitted for it and the
 *   runner reports it as still needing the owner.
 * - Notice period / availability is answered "Immediately" only when an approved
 *   draft answer already records immediate availability; otherwise it is omitted.
 * - Every approved draft answer is additionally mapped by its exact label, so the
 *   owner's prepared answers flow through unchanged (unapproved answers are
 *   excluded, mirroring runner/draft.mts `answersFromDraft`).
 *
 * Keys are plain question-label fragments, not regexes: the runner's matchers
 * score these keys against the labels found on the employer form.
 */
export function buildFormAnswers(draft: ApplicationDraft, settings: Settings): Record<string, string> {
  const answers: Record<string, string> = {};
  const standing = settings.standingAnswers;
  if (standing?.workAuthorisation === 'no') {
    // Both spellings: employer forms use either.
    answers['authorized to work'] = 'No';
    answers['authorised to work'] = 'No';
  }
  if (standing?.sponsorshipRequired) {
    answers['sponsorship'] = 'Yes';
    answers['visa support'] = 'Yes';
  }
  answers['how did you hear'] = 'Other';
  answers['where did you hear'] = 'Other';
  answers['referral source'] = 'Other';
  answers['gender identity'] = 'Man';
  answers['gender'] = 'Man';
  answers['race'] = 'White or European';
  answers['ethnicity'] = 'White or European';
  answers['hispanic or latino'] = 'No';
  answers['hispanic'] = 'No';
  answers['transgender'] = 'No';
  answers['veteran'] = 'No, I am not a veteran or active member';
  answers['armed forces'] = 'No, I am not a veteran or active member';
  answers['disability'] = 'No';
  answers['disabled'] = 'No';
  if (recordsImmediateAvailability(draft)) {
    answers['notice period'] = 'Immediately';
    answers['availability'] = 'Immediately';
    answers['available to start'] = 'Immediately';
    answers['earliest start date'] = 'Immediately';
    answers['when can you start'] = 'Immediately';
  }
  // Approved draft answers by their exact label; the approval rules are the same
  // ones runner/draft.mts applies, so the two paths never disagree.
  for (const answer of draft.answers) {
    if (!answer.value.trim()) continue;
    if (answer.requiresApproval && answer.approved !== true) continue;
    answers[answer.label] = answer.value;
  }
  return answers;
}

/**
 * True only when the owner's own prepared draft already answers an availability
 * question with an immediate start. The runner never infers availability from
 * the profile: without this recorded fact the question is left to the owner.
 */
function recordsImmediateAvailability(draft: ApplicationDraft): boolean {
  return draft.answers.some(
    (answer) =>
      answer.value.trim() &&
      /notice|availab|start/i.test(answer.label) &&
      /immediat|any ?time|asap|right away/i.test(answer.value) &&
      (answer.approved === true || !answer.requiresApproval)
  );
}
