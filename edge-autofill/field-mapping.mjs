export function mapAutomaticFields(identityFields = {}, settings = {}, site = '', job = '') {
  const fields = { ...identityFields };

  // Derive only deterministic components of facts already supplied by the owner.
  if (typeof fields.name === 'string' && fields.name.trim()) {
    const parts = fields.name.trim().split(/\s+/);
    if (!fields.firstName) fields.firstName = parts.shift() || '';
    if (!fields.lastName) fields.lastName = parts.join(' ');
  }

  if (typeof fields.phone === 'string' && fields.phone.trim()) {
    const match = fields.phone.trim().match(/^(\+\d{1,3})[\s().-]*(.*)$/);
    if (match) {
      if (!fields.dial) fields.dial = match[1];
      if (!fields.nationalPhone) fields.nationalPhone = match[2].replace(/\s+/g, ' ').trim();
    }
  }

  if (typeof fields.location === 'string' && fields.location.includes(',')) {
    const parts = fields.location.split(',').map(value => value.trim()).filter(Boolean);
    if (parts.length >= 2) {
      if (!fields.city) fields.city = parts[0];
      if (!fields.country) fields.country = parts.at(-1);
    }
  }

  if (site === 'careers.firstam.com' && !fields.source) fields.source = 'JobPilot';

  const key = site + ':' + job;
  const posting = settings.postings?.[key] || {};
  return {
    ...fields,
    ...(settings.professional || {}),
    ...(settings.address || {}),
    ...posting,
    exact: {...settings.professional?.exact, ...posting.exact}
  };
}
