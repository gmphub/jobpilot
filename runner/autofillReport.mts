import type { RunnerFields } from './input.mts';
export interface AutofillReport {
  filled: string[];
  missing: string[];
  available?: string[];
  cv?: string;
}
export function autofillReportProblem(
  report: AutofillReport | null | undefined,
  fields: RunnerFields
): string | undefined {
  if (!report || !Array.isArray(report.filled) || !Array.isArray(report.missing) || !Array.isArray(report.available))
    return 'The employer form did not return a complete autofill report.';
  const filled = new Set(report.filled);
  const available = new Set(report.available);
  const missing: string[] = [];
  if (fields.name && (available.has('name') || available.has('firstName') || available.has('lastName')) &&
      !filled.has('name') && !(filled.has('firstName') && filled.has('lastName'))) missing.push('full name');
  if (fields.email && available.has('email') && !filled.has('email')) missing.push('email');
  return missing.length ? `Required profile fields present on this form step were not populated: ${missing.join(', ')}.` : undefined;
}
