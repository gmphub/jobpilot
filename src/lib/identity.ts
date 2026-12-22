export type IdentityField = 'name' | 'email' | 'phone' | 'location' | 'linkedin' | 'portfolio';

/**
 * Reject obvious demo/fixture values before they can become employer-form answers.
 * This is deliberately conservative: uncertain or placeholder data stays blank
 * and requires the owner to correct the profile rather than being autofilled.
 */
export function isSyntheticIdentityValue(field: IdentityField, value: string | undefined | null): boolean {
  const raw = (value ?? '').trim();
  if (!raw) return false;
  const normalized = raw.toLowerCase().replace(/\s+/g, ' ').trim();

  if (field === 'name') {
    return /\b(?:example|fixture)\b/i.test(raw)
      || /^(?:your name|candidate name|test candidate|first last|full name|john doe|jane doe|riley example|alex example)$/i.test(normalized);
  }

  if (field === 'email') {
    const domain = normalized.split('@').pop() ?? '';
    return /^(?:example\.com|example\.org|example\.net|example\.test|test|invalid|localhost)$/i.test(domain)
      || /\.(?:example|test|invalid)$/i.test(domain)
      || /^(?:you|test|riley\.example|example)@/i.test(normalized);
  }

  if (field === 'phone') {
    const digits = raw.replace(/\D/g, '');
    return !digits
      || /^(\d)\1{5,}$/.test(digits)
      || /^1?55501\d{2}$/.test(digits)
      || /^1?0000000+$/.test(digits)
      || /0{6,}$/.test(digits);
  }

  if (field === 'location') {
    return /example state|springfield\s*,?\s*example|your location|current location|^remote(?:\s*\(remote\))?$|^europe\s*\(remote\)$/i.test(normalized);
  }

  if (field === 'linkedin') {
    return /linkedin\.com\/in\/(?:your-profile|riley-example|alex-example|example|candidate)(?:\/|$)/i.test(normalized)
      || /(?:your-profile|riley-example|alex-example)/i.test(normalized);
  }

  return /(?:example\.test|example\.com|your-portfolio|fixture)/i.test(normalized);
}

export function identityValueOrEmpty(field: IdentityField, value: string | undefined | null): string {
  const clean = (value ?? '').trim();
  return isSyntheticIdentityValue(field, clean) ? '' : clean;
}

export function identityPlaceholderLabel(field: IdentityField): string {
  const labels: Record<IdentityField, string> = {
    name: 'full name',
    email: 'email',
    phone: 'phone number',
    location: 'current location',
    linkedin: 'LinkedIn URL',
    portfolio: 'portfolio URL'
  };
  return labels[field];
}

// A CV may list several sites, but an ATS URL control accepts only one.
export function portfolioForForm(value?: string): string {
  const first = identityValueOrEmpty('portfolio', value?.split('·')[0]);
  if (!first || /\s/.test(first)) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(first) ? first : 'https://' + first);
    return url.hostname.includes('.') && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
