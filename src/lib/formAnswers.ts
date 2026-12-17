import type { Settings } from '../types';
import { standingAnswersOf } from './standingAnswers';

/**
 * Convert only the owner's explicit standing decisions into employer-form answers.
 * Never invent demographic, disability, veteran, ethnicity, gender or referral values.
 */
export function buildStandingFormAnswers(
  settings: Pick<Settings, 'standingAnswers'>
): { question: string; answer: string }[] {
  const standing = standingAnswersOf(settings);
  const answers: { question: string; answer: string }[] = [];

  if (standing.workAuthorisation !== 'ask') {
    answers.push({
      question: 'Are you legally authorized to work in the country where this job is located?',
      answer: standing.workAuthorisation === 'yes' ? 'Yes' : 'No'
    });
  }

  answers.push({
    question: 'Will you now or in the future require visa sponsorship?',
    answer: standing.sponsorshipRequired ? 'Yes' : 'No'
  });

  if (standing.availability === 'immediate') {
    answers.push({
      question: 'When can you start?',
      answer: 'Immediately'
    });
  }

  return answers;
}
