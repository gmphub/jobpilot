import type { NotRelevantReason } from '../types';

export const NOT_RELEVANT_REASONS: { id: NotRelevantReason; label: string; hint: string }[] = [
  { id: 'role', label: 'Not my role', hint: 'Wrong discipline or craft for me' },
  { id: 'location', label: 'Location / eligibility', hint: 'Country, region or time-zone rules block me' },
  { id: 'not-remote', label: 'Not remote', hint: 'Onsite or hybrid, or not remote-eligible for me' },
  { id: 'language', label: 'Language', hint: 'Required language(s) I do not work in' },
  { id: 'seniority', label: 'Seniority', hint: 'Too junior or too senior for this' },
  { id: 'compensation', label: 'Pay or contract', hint: 'Compensation or contract type doesn’t work' },
  { id: 'duplicate', label: 'Duplicate', hint: 'Same posting seen elsewhere' },
  { id: 'company', label: 'Company or industry', hint: 'Not an employer I want to work with' },
  { id: 'closed', label: 'Closed / not interested', hint: 'The posting closed, or I am not interested' },
  { id: 'other', label: 'Other', hint: 'Doesn’t fit for another reason' }
];

export function reasonLabel(reason: NotRelevantReason | undefined): string {
  return NOT_RELEVANT_REASONS.find((r) => r.id === reason)?.label ?? 'Not relevant';
}
