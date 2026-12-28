import { canonicalJobUrl, SOURCE_NAME } from '../public/automation/linkedin-alerts.mjs';
import {
  detectScope, isItalyEligibleRemote, isUnknownRemoteCandidate, relevant, scoreJob
} from '../public/automation/scan.mjs';

// The importer also accepts links embedded in prose. Here the URL itself must
// be a LinkedIn posting, never a tracking link containing one in its query.
function posting(raw) {
  try {
    const url = new URL(raw);
    if (!/^(?:https?:)$/.test(url.protocol) || url.username || url.password || url.port ||
        !/(^|\.)linkedin\.com$/i.test(url.hostname)) return;
    return canonicalJobUrl(url.origin + url.pathname);
  } catch { return; }
}

const remote = /\b(?:remote|work from (?:home|anywhere)|home[- ]based|distributed team)\b/i;
// The shared scanner handles US and most non-European locations. Some alerts
// also limit remote work to one European country other than Italy.
const localOnly = /\b(?:austria|belgium|bulgaria|croatia|cyprus|czechia|czech republic|denmark|estonia|finland|france|germany|greece|hungary|iceland|ireland|latvia|lithuania|luxembourg|malta|netherlands|norway|poland|portugal|romania|slovakia|slovenia|spain|sweden|switzerland|ukraine|uk|united kingdom|usa?|united states|canada|australia|india)\s*[- ]\s*only\b/i;

/** Notification candidates only. An unknown remote geography is not proof of eligibility. */
export function linkedinMatches(jobs, minScore = 40) {
  const floor = Number.isFinite(minScore) ? minScore : 40;
  const matches = new Map();
  for (const raw of jobs) {
    if (!raw || raw.active === false || (raw.source && raw.source !== SOURCE_NAME) ||
        ['onsite', 'country'].includes(raw.remoteScope)) continue;
    const link = posting(raw.url);
    const title = String(raw.title ?? '').trim();
    if (!link || !relevant(title)) continue;
    const location = String(raw.location ?? '').trim();
    const description = String(raw.description ?? '').trim();
    // Generated alert text repeats the company name. "International Rescue
    // Committee" is not a promise of worldwide eligibility.
    const detail = /^LinkedIn job alert match\b/i.test(description) ? '' : description;
    const evidence = [title, location, detail].join('\n');
    if (!remote.test(evidence) || localOnly.test(evidence) ||
        /\b(?:no|excluding|except) (?:italy|italia)\b/i.test(evidence)) continue;
    const scope = detectScope(detail || (remote.test(title) ? 'Remote' : ''), location);
    const geo = { title, location, description: detail, remoteScope: scope.scope, remoteEvidence: scope.evidence };
    if (!isItalyEligibleRemote(geo) && !isUnknownRemoteCandidate(geo)) continue;
    const job = {
      ...raw, ...geo, id: 'linkedin:' + link.id, url: link.url, source: SOURCE_NAME,
      company: String(raw.company ?? '').trim() || 'Unknown company',
      description, tags: Array.isArray(raw.tags) ? raw.tags : []
    };
    const scored = { ...job, ...scoreJob(job) };
    if (scored.score >= floor && (!matches.has(link.id) || matches.get(link.id).score < scored.score)) {
      matches.set(link.id, scored);
    }
  }
  return [...matches.values()].sort((a, b) => b.score - a.score);
}
