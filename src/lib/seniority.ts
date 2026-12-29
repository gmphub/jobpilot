export type SeniorityCategory = 'entry' | 'associate' | 'mid-senior' | 'director' | 'executive' | 'freelancer';

export function seniorityCategory(title: string): SeniorityCategory {
  const value = title.toLowerCase();
  if (/freelance|freelancer|contractor|independent/.test(value)) return 'freelancer';
  if (/chief|c-suite|ceo|cto|cmo|vice president|\bvp\b|executive/.test(value)) return 'executive';
  if (/director|head of|\bhead\b/.test(value)) return 'director';
  if (/senior|sr\.?\b|lead|principal|manager|architect/.test(value)) return 'mid-senior';
  if (/junior|jr\.?\b|entry[- ]level|graduate|intern(ship)?/.test(value)) return 'entry';
  return 'associate';
}
