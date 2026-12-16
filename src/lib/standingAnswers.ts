import type { Settings, StandingAnswers } from '../types';

/**
 * The owner's decisions (Italy-based, remote work, needs sponsorship for work outside the EU).
 * They apply until changed in Settings, including for settings saved before this existed.
 */
export const DEFAULT_STANDING_ANSWERS: StandingAnswers = {
  locationEligibility: 'pass',
  workAuthorisation: 'no',
  sponsorshipRequired: true,
  salaryNotStated: 'proceed',
  availability: 'immediate'
};

export function standingAnswersOf(settings: Pick<Settings, 'standingAnswers'>): StandingAnswers {
  const saved = settings.standingAnswers;
  return {
    locationEligibility: saved?.locationEligibility === 'blocker' ? 'blocker' : saved?.locationEligibility === 'ask' || saved?.locationEligibility === 'needs-input' ? 'ask' : 'pass',
    workAuthorisation: saved?.workAuthorisation === 'yes' || saved?.workAuthorisation === 'ask' ? saved.workAuthorisation : 'no',
    sponsorshipRequired: saved?.sponsorshipRequired === false ? false : true,
    salaryNotStated: saved?.salaryNotStated === 'ask' ? 'ask' : 'proceed',
    availability: saved?.availability === 'ask' ? 'ask' : 'immediate'
  };
}

/** One honest sentence for the work-authorisation check, built only from the owner's own answers. */
export function authorisationDetail(standing: StandingAnswers): string {
  const authorised = standing.workAuthorisation === 'yes' ? 'authorised to work' : 'not authorised to work outside your home country';
  return `Your standing answer: ${authorised}; sponsorship ${standing.sponsorshipRequired ? 'required' : 'not required'}.`;
}
