/** Return a safe, directly navigable external listing URL. */
export function safeExternalPostingUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function posting(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return;
    const path = u.pathname.replace(/\/$/, '');
    // Board aliases and referral parameters share a vacancy, but a board
    // URL alone is never permission to send applicant details.
    if (u.host === 'himalayas.app' && /^\/companies\/[\w.-]+\/jobs\/[\w.-]+$/.test(path))
      return {site:'himalayas', key:u.host+path};
    if (u.host === 'jobs.uxjobs.io' && /^\/jobs\/[\w.-]+-[a-z0-9]{6,}$/i.test(path))
      return {site:'uxjobs', key:u.host+path};
    if (/^[a-z0-9-]+\.bamboohr\.com$/.test(u.host) && /^\/careers\/\d+(?:\/apply)?$/.test(path))
      return {site:'bamboohr', key:u.host+path.replace(/\/apply$/, '')};
    if (u.hostname === 'weworkremotely.com' && /^\/remote-jobs\/[a-z0-9-]+$/.test(path))
      return { site: 'wwr', key: 'wwr' + path };
    if (['www.linkedin.com', 'linkedin.com'].includes(u.hostname)) {
      const match = path.match(/^\/jobs\/view\/(?:[\w-]+-)?(\d+)$/);
      if (match && (!u.searchParams.has('currentJobId') || u.searchParams.get('currentJobId') === match[1]))
        return { site: 'linkedin', key: 'linkedin/' + match[1] };
    }
    if (/^jobs(\.eu)?\.lever\.co$/.test(u.hostname) && /^\/[\w.-]+\/[\w-]+(\/apply)?$/.test(path))
      return { site: 'lever', key: u.host + path.replace(/\/apply$/, '') };
    if (/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/.test(u.hostname) && /^\/[\w.-]+\/jobs\/\d+$/.test(path))
      return { site: 'greenhouse', key: 'greenhouse' + path };
    if (/^(www\.)?veriff\.com$/.test(u.hostname)) {
      const match = path.match(/^\/careers\/position\/(\d+)$/);
      const greenhouseId = u.searchParams.get('gh_jid');
      if (match && (!greenhouseId || greenhouseId === match[1]))
        return { site: 'greenhouse', key: `greenhouse/veriff/jobs/${match[1]}` };
    }
    if (u.host === 'jobs.ashbyhq.com' && /^\/[\w.-]+\/[\w-]+(\/application)?$/.test(path))
      return { site: 'ashby', key: u.host + path.replace(/\/application$/, '') };
  } catch {
    return;
  }
}

/** Board-only identity for application history and duplicate suppression.
 * Jobicy is deliberately not a submission destination recognized by posting(). */
export function applicationBoardKey(url: string): string | undefined {
  if (typeof url !== 'string') return;
  const listing = posting(url);
  if (listing) return ['linkedin', 'wwr', 'himalayas', 'uxjobs'].includes(listing.site) ? listing.key : undefined;
  const jobicy = /^https:\/\/jobicy\.com\/jobs\/(\d+)-[a-z0-9]+(?:-[a-z0-9]+)*\/?(?:[?#]\S*)?$/i.exec(url);
  if (jobicy) return 'jobicy/' + jobicy[1];
}

// Branded Teamtailor sites are explicit, independently verified aliases.
// Do not derive a registrable domain from a board-supplied employer name.
export function teamtailorHost(tenant: string): string | undefined {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(tenant) ||
      /^(?:www|jobs?|careers?|apply|api|admin|support|app|company|unknown|remote|confidential)$/.test(tenant)) return;
  if (tenant === 'belka') return 'careers.belkadigital.com';
  if (tenant === 'investengine') return 'careers.investengine.com';
  return tenant + '.teamtailor.com';
}

/** Identity only. This does not expand the runner's batch approval list. */
export function applicationPortalKey(raw: string): string | undefined {
  if (typeof raw !== 'string') return;
  // Do not collapse a different job selector or a form redirect into
  // the approved posting merely because the path before it matches.
  if (/[?#]/.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.hash && !['#app','#apply'].includes(url.hash)) return;
      if ([...url.searchParams.keys()].some(k => !/^(?:utm_(?:source|medium|campaign|content|term)|ref|source)$/i.test(k))) return;
    } catch { return; }
  }
  const path = raw.split(/[?#]/, 1)[0].replace(/\/$/, '');
  // The regional Personio domains represent the same tenant and posting.
  // Keep the actual navigation origin fixed in the application runner.
  const personio = /^https:\/\/([a-z0-9-]+)\.jobs\.personio\.(?:de|com)\/job\/([1-9]\d{2,13})(?:\/apply)?$/.exec(path);
  if (personio) return personio[1] + '.jobs.personio.com/job/' + personio[2];
  if (/^https:\/\/www\.careers-page\.com\/[a-z0-9-]+\/job\/[A-Z0-9]{6,20}(?:\/apply)?$/.test(path) ||
      /^https:\/\/[a-z0-9-]+\.careers-page\.com\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/apply)?$/.test(path))
    return path.slice(8).replace(/\/apply$/, '');
  const career = /^https:\/\/([a-z0-9-]+\.teamtailor\.com|careers\.investengine\.com|careers\.belkadigital\.com)\/jobs\/([1-9]\d{4,12})-[a-z0-9]+(?:-[a-z0-9]+)*(?:\/applications\/new)?$/.exec(path);
  if (career) return career[1] + '/jobs/' + career[2];
  if (/^https:\/\/[a-z0-9-]+\.applytojob\.com\/apply\/[a-zA-Z0-9]{6,32}\/[\w-]+$/.test(path))
    return path.slice(8).split('/').slice(0,3).join('/');
  if (/^https:\/\/jobs\.dou\.ua\/companies\/[a-z0-9-]+\/vacancies\/\d+$/.test(path))
    return path.slice(8);
  if (/^https:\/\/[a-z0-9-]+\.recruitee\.com\/o\/[a-z0-9-]+(?:\/c\/new)?$/.test(path))
    return path.slice(8).replace(/\/c\/new$/, '');
  if (/^https:\/\/apply\.workable\.com\/[a-z0-9-]+\/j\/[A-Za-z0-9]+(?:\/apply)?$/.test(path))
    return path.slice(8).replace(/\/apply$/, '');
  if (/^https:\/\/jobs\.smartrecruiters\.com\/[\w-]+\/\d{6,}-[\w-]+$/.test(path))
    return path.slice(8).split(/-(?=[^/]+$)/)[0];
}
