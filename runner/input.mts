import type { CVAsset, Profile } from '../src/types';
import { portfolioForForm, identityValueOrEmpty, isSyntheticIdentityValue } from '../src/lib/identity';

/** The subset of the profile the autofill script consumes. */
export interface RunnerFields {
  name: string;
  firstName: string;
  lastName: string;
  preferredFirstName: string;
  country: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  portfolio: string;
}

export interface RunnerCv {
  fileName: string;
  /** base64 of the PDF bytes (no data: prefix) */
  base64: string;
  mime?: string;
}

const clean = (value: string | undefined): string => (value ?? '').trim();

/** Profile values, with any explicit override winning. Empty values are dropped by the caller. */
export function fieldsFromProfile(
  profile: Partial<Profile>,
  overrides: Partial<RunnerFields> = {}
): RunnerFields {
  const name = identityValueOrEmpty('name', overrides.name ?? profile.name);
  const parts = name.split(/\s+/).filter(Boolean);
  const firstName = clean(overrides.firstName ?? (parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] ?? ''));
  const lastName = clean(overrides.lastName ?? (parts.length > 1 ? parts[parts.length - 1] : ''));
  return {
    name,
    firstName: isSyntheticIdentityValue('name', firstName) ? '' : firstName,
    lastName: isSyntheticIdentityValue('name', lastName) ? '' : lastName,
    preferredFirstName: isSyntheticIdentityValue('name', clean(overrides.preferredFirstName ?? overrides.firstName ?? (parts[0] ?? ''))) ? '' : clean(overrides.preferredFirstName ?? overrides.firstName ?? (parts[0] ?? '')),
    country: clean(overrides.country ?? selectDefaultsFromProfile(profile).country),
    email: identityValueOrEmpty('email', overrides.email ?? profile.email),
    phone: identityValueOrEmpty('phone', overrides.phone ?? profile.phone),
    location: identityValueOrEmpty('location', overrides.location ?? profile.location),
    linkedin: identityValueOrEmpty('linkedin', overrides.linkedin ?? profile.linkedin),
    portfolio: portfolioForForm(overrides.portfolio ?? profile.portfolio)
  };
}

/** Conservative defaults for clearly labeled country-of-residence and timezone selects. */
export function selectDefaultsFromProfile(profile: Partial<Profile>, at = new Date()): { country?: string; timezone?: string; timezoneShort?: string; offsetMinutes?: number } {
  const location = clean(profile.location);
  const candidate = location.includes(',') ? location.split(',').pop()?.trim() : location;
  let country: string | undefined;
  if (candidate) {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    const matches = new Set<string>();
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const name = names.of(code);
      if (name && name !== code && name.toLocaleLowerCase('en') === candidate.toLocaleLowerCase('en')) matches.add(name);
    }
    if (matches.size === 1) country = [...matches][0];
  }
  const timezone = clean(profile.timezone);
  if (!timezone) return { country };
  try {
    const short = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value;
    const offset = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value;
    const m = /^(?:GMT|UTC)(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(offset ?? '');
    const offsetMinutes = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) : undefined;
    return { country, timezone, timezoneShort: short && /^[A-Z]{2,5}$/.test(short) && short !== 'GMT' ? short : undefined, offsetMinutes };
  } catch { return { country }; }
}

/** Split a `data:<mime>;base64,<bytes>` URL. Returns null for anything else (e.g. an R2 https URL). */
export function parseDataUrl(dataUrl: string | undefined): { mime: string; base64: string } | null {
  if (!dataUrl) return null;
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!match || !match[2]) return null;
  return { mime: match[1] || 'application/octet-stream', base64: match[3] };
}

/**
 * Pick the CV to send: an explicit id / label / filename wins; `master` is the
 * master CV; with no selector the master CV is used, else the first active one.
 */
export function pickCv(cvs: CVAsset[], selector?: string): CVAsset | undefined {
  const active = cvs.filter((cv) => cv.active !== false);
  if (selector && selector !== 'master') {
    return (
      active.find((cv) => cv.id === selector) ??
      active.find((cv) => cv.label === selector) ??
      active.find((cv) => (cv.fileName ?? '') === selector)
    );
  }
  if (selector === 'master') return active.find((cv) => cv.isMaster);
  return active.find((cv) => cv.isMaster) ?? active[0];
}

/** CV bytes from a browser-backed asset. Cloud-only assets (storageUrl) have none locally. */
export function cvFromAsset(cv: CVAsset): RunnerCv | undefined {
  const parsed = parseDataUrl(cv.localDataUrl);
  if (!parsed) return undefined;
  return {
    fileName: cv.fileName ?? cv.label ?? 'cv.pdf',
    base64: parsed.base64,
    mime: cv.mimeType ?? parsed.mime
  };
}

/** Keep only non-empty string answers: question label → answer. */
export function normalizeAnswers(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && key.trim() && value.trim()) out[key.trim()] = value.trim();
  }
  return out;
}

/** Base64 without Node's Buffer, so the helper stays portable and testable. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
