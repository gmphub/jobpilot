// Read public listings without credentials. The caller supplies public feed
// records only. No queue, browser session, CV or applicant data is available.
import { canonicalEmployerForm, publicBoardPage, scheduledEmployerUrl, uxTeamtailorIdentity } from '../src/lib/verifiedEmployerLinks.ts';
import { posting, applicationPortalKey, teamtailorHost } from '../src/lib/posting.ts';
import { availableForDiscovery, enrichBoardMatches, privateBoardDetails } from './linkedin-destinations.mjs';
import { italyRemoteEligibility } from '../src/lib/scoring.ts';

const decode = value => String(value ?? '').replace(/&(?:amp|apos|quot|nbsp|ndash|mdash|#(?:\d+|x[\da-f]+));/gi, token => {
  const name = token.slice(1,-1).toLowerCase();
  if (name[0] !== '#') return {amp:'&',apos:"'",quot:'"',nbsp:' ',ndash:'–',mdash:'—'}[name];
  const n = name[1] === 'x' ? parseInt(name.slice(2),16) : Number(name.slice(1));
  return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const text = s => decode(String(s ?? '').replace(/<[^>]*>/g, ' ')).normalize('NFKC').toLowerCase()
  .replace(/[‐‑‒–—−]/g, '-').replace(/\s+/g,' ').trim();
const same = (a,b) => !!text(a) && text(a) === text(b);
const attr = (tag, name) => {
  const matches = [...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
    .filter(m => m[1].toLowerCase() === name);
  if (matches.length !== 1) return '';
  const [, , a, b, c] = matches[0];
  return decode(a ?? b ?? c);
};
const key = url => posting(url)?.key ?? applicationPortalKey(url);

// Some public listings hide the offsite button behind sign-in but still
// publish eligibility conditions. Only inspect the vacancy's own text.
export function restrictedToUS(value) {
  const s = text(value).replace(/\bu\.s\.(?:a\.)?/g, 'united states');
  return /\bthis (?:role|position) is remote and may be located anywhere in the united states[.!]/.test(s) ||
    /\b(?:applicants?|candidates?|you) must (?:have permanent (?:work )?authorization to work in|reside in) the united states(?:[.!]|$| and be authorized to work in the united states)/.test(s) ||
    /\b(?:u\.?s\.?|united states) person required\s*[:=]\s*yes\b/.test(s);
}

function listingTitle(job, html) {
  const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  const title = text(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  const company = text(job.company);
  return { exact: headings.length === 1 && same(headings[0][1],job.title),
    employer: (' ' + title.replace(/[|·]/g,' ') + ' ').includes(' ' + company + ' ') };
}

function applyLink(job, href) {
  if (job.source !== 'LinkedIn alert') return href;
  try {
    const target = new URL(href,'https://www.linkedin.com');
    if (target.origin !== 'https://www.linkedin.com' || target.username || target.password) return href;
    const external = /^\/jobs\/view\/externalApply\/(\d+)\/?$/.exec(target.pathname);
    if (!external || 'linkedin:' + external[1] !== job.id || target.searchParams.getAll('url').length !== 1) return '';
    return target.searchParams.get('url');
  } catch { return ''; }
}

export function inspectPublicListing(job, html) {
  if (!html || typeof html !== 'string' || html.length > 1500000) return {};
  const {exact,employer} = listingTitle(job,html);
  if (exact && employer) {
    const description = html.match(/<div\b[^>]*class="show-more-less-html__markup[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1];
    if (description && restrictedToUS(description)) return { restricted:true };
  }
  return inspectBoardPage(job,html);
}

// JSON-LD allows type lists and full Schema.org IRIs. Never dereference a
// context, @id or URL template. Only concrete destinations go through add().
const values = value => Array.isArray(value) ? value : [value];
const schemaName = value => typeof value === 'string' ? value.replace(/^https?:\/\/schema\.org\//,'') : '';
const types = node => values(node?.['@type']).map(schemaName);
const expired = date => date !== undefined && (typeof date !== 'string' || !(Date.parse(date)>Date.now()));

function applicationTargets(action, add) {
  if (types(action).some(t => !['ApplyAction','Action','Thing'].includes(t)) ||
      expired(action.endTime) || expired(action.validThrough) ||
      (action.actionStatus !== undefined && schemaName(action.actionStatus?.['@id'] ?? action.actionStatus) !== 'PotentialActionStatus')) return false;
  const targets = values(action.target);
  if (!targets.length) return false;
  for (const target of targets) {
    if (typeof target === 'string') { add(target); continue; }
    if (!target || Array.isArray(target) ||
        (target.httpMethod !== undefined && target.httpMethod !== 'GET')) return false;
    // Keep supporting the older, untyped urlTemplate form. A generic url
    // on some other object is not proof of an application endpoint.
    const kinds = types(target);
    if (target['@type'] === undefined ? !Object.hasOwn(target,'urlTemplate') :
        !kinds.includes('EntryPoint') || kinds.some(t => !['EntryPoint','Intangible','Thing'].includes(t))) return false;
    const fields = ['urlTemplate','url'].filter(name => Object.hasOwn(target,name));
    if (!fields.length) return false;
    for (const field of fields) {
      const urls = values(target[field]);
      if (!urls.length) return false;
      for (const url of urls) {
        // A JSON-LD URL value may be expressed as a single IRI reference.
        if (field==='url' && url && typeof url==='object' && Object.keys(url).length===1) add(url['@id']);
        else add(url);
      }
    }
  }
  return true;
}

// The same action often appears in the main listing and a sticky footer.
// Resolve to a single requisition, never the first plausible link in the page.
export function inspectBoardPage(job, html) {
  if (typeof html !== 'string' || html.length > 1500000 || !text(job.title) || !text(job.company)) return {};
  const links = new Map();
  const team = uxTeamtailorIdentity(job);
  let teamPost, teamAction;
  let conflict = false;
  function add(raw) {
    const url = typeof raw === 'string' && !/[{}]/.test(raw) && canonicalEmployerForm(job,raw);
    if (!url || !key(url)) { conflict = true; return; }
    links.set(key(url),url);
  }
  const clean = html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(noscript|template|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  for (const [,tag,body] of clean.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (attr(tag,'type').toLowerCase() !== 'application/ld+json') continue;
    try {
      const data = JSON.parse(body);
      const posts = values(data).flatMap(v => v?.['@graph'] ?? v)
        .filter(p => types(p).includes('JobPosting'));
      for (const p of posts) {
        if (typeof p.title !== 'string' || typeof p.hiringOrganization?.name !== 'string' ||
            !same(p.title,job.title) || !same(p.hiringOrganization.name, job.company) ||
            expired(p.validThrough)) return { conflict:true };
        if (team) {
          if (teamPost || !uxMetadata(job) || p.url !== job.url || p.identifier?.value !== team.host+':'+team.guid ||
              !same(p.identifier.name,job.company) || p.jobLocationType !== 'TELECOMMUTE' ||
              !p.validThrough || requiredCountries(p.applicantLocationRequirements)?.length !== 0 ||
              (job.postedAt && Date.parse(p.datePosted) !== Date.parse(job.postedAt))) return { conflict:true };
          teamPost = p;
        }
        if (restrictedToUS(p.description)) return { restricted:true };
        if (p.applicationUrl) add(p.applicationUrl);
        for (const action of values(p.potentialAction))
          if (types(action).includes('ApplyAction') && !applicationTargets(action,add)) return { conflict:true };
        if (p.url && canonicalEmployerForm(job,p.url)) add(p.url);
      }
    } catch { /* An incomplete metadata block is not evidence. */ }
  }
  const content = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  const {exact,employer:titleNamesEmployer} = listingTitle(job,content);
  if (exact) {
    for (const [,tag,label] of content.matchAll(/<a\b([^>]{1,4096})>([\s\S]{0,3000}?)<\/a>/gi)) {
      if (!/^(?:apply(?:\s+(?:here|now|on|for|to|at|with)\b|\s*[^\w\s]*$)|submit application\b|candidati\b)/i.test(text(label))) continue;
      const employer = attr(tag,'data-company');
      if (team) {
        const href = attr(tag,'href');
        if (!same(employer,job.company) || attr(tag,'data-source') !== 'teamtailor' ||
            !attr(tag,'class').split(/\s+/).includes('apply') || (teamAction && teamAction !== href) ||
            canonicalEmployerForm(job,href) !== href+'/applications/new') return { conflict:true };
        teamAction = href;
      }
      if (employer ? !same(employer,job.company) : !titleNamesEmployer) continue;
      const href = attr(tag,'href');
      if (href && !href.startsWith('#')) add(applyLink(job,href));
    }
  }
  if (team && (!teamPost || !teamAction)) return { conflict:true };
  return conflict || links.size > 1 ? { conflict:true } : { url:links.values().next().value };
}

async function read(url, request, timeoutMs, json, throttled) {
  const accept = json === 'rss' ? 'application/rss+xml' : json ? 'application/json' : 'text/html';
  const response = await request(url, {
    redirect:'error', credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(timeoutMs),
    headers:{Accept:accept}
  });
  if (response.status === 429) throttled.add(new URL(url).origin);
  const type = response.headers.get('content-type') || '';
  if (!response.ok || response.redirected || (response.url && response.url !== url) ||
      type.split(';',1)[0].trim().toLowerCase() !== accept) return;
  const decoder = new TextDecoder();
  let bytes = 0, body = '';
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 1500000) return;
    body += decoder.decode(chunk,{stream:true});
  }
  return body + decoder.decode();
}

// A gated listing may still have the identical vacancy published by its
// employer. Require matching substantive copy, not just a common job title.
function sharedDescription(a,b) {
  const words = s => text(s).replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(' ');
  const source = words(a), employer = ' ' + words(b).join(' ') + ' ';
  let hits = 0;
  for (let i=0; i+16<=source.length; i+=16) {
    const sentence = source.slice(i,i+16);
    if (new Set(sentence).size >= 10 && employer.includes(' ' + sentence.join(' ') + ' ') && ++hits === 2) return true;
  }
  return false;
}

function fromOffers(job, offers, tenant, now) {
  if (!Array.isArray(offers)) return;
  const matches = offers.filter(v => same(v?.title,job.title) && same(v.company_name,job.company));
  if (matches.length !== 1) return;
  const offer = matches[0];
  const base = 'https://' + tenant + '.recruitee.com/o/' + offer.slug;
  if (offer.status !== 'published' || (offer.close_at != null && !(Date.parse(offer.close_at) > now)) ||
      !offer.remote || offer.hybrid || offer.on_site || offer.careers_url !== base ||
      offer.careers_apply_url !== base + '/c/new' || !sharedDescription(job.description,offer.description)) return;
  if (canonicalEmployerForm(job,offer.careers_apply_url) === offer.careers_apply_url) return offer;
}

// Cross-reference the email with an independently discovered opening, never
// with a link taken from email text or a LinkedIn page. Require a second board
// whose substantive copy matched the employer's current public catalogue.
function corroborateAlert(alert, verified, records, now) {
  if (!publicBoardPage(alert) || !/^linkedin:\d+$/.test(alert.id) ||
      alert.url !== 'https://www.linkedin.com/jobs/view/' + alert.id.slice(9) ||
      !Array.isArray(alert.tags) || !alert.tags.includes('LinkedIn job alert') ||
      !/^LinkedIn job alert match: /.test(alert.description) ||
      !/^(?:italy|italia) \(remote\)$/i.test(alert.location) || !italyRemoteEligibility(alert).eligible) return;
  const sameRole = other => same(alert.company,other?.company) && same(alert.title,other?.title);
  const matches = verified.filter(({job}) => sameRole(job));
  if (matches.length !== 1) return;
  const [{job,offer}] = matches;
  const applyUrl = offer.careers_apply_url;
  const recent = date => Date.parse(date) <= now && Date.parse(date) >= now - 14 * 86400000;
  if (!recent(alert.postedAt) || !recent(job.postedAt) || !italyRemoteEligibility(job).eligible ||
      !Number.isSafeInteger(offer.id) || offer.id <= 0 || offer.remote !== true ||
      offer.hybrid !== false || offer.on_site !== false || !/^(italy|italia)$/i.test(offer.country) ||
      typeof offer.description !== 'string' || !sharedDescription(job.description,copy(offer.description)) ||
      (offer.requirements != null && typeof offer.requirements !== 'string') ||
      (offer.country_code != null && offer.country_code !== 'IT') ||
      (offer.published_at != null && !recent(offer.published_at))) return;
  for (const other of records) {
    if (!sameRole(other) && other?.id !== alert.id && other?.id !== job.id) continue;
    if (!availableForDiscovery(other, now) || !sameRole(other) ||
        (other.applyUrl && other.applyUrl !== applyUrl) ||
        ![job.id, alert.id].includes(other.id) ||
        other.url !== (other.id === job.id ? job.url : alert.url)) return;
  }
  const description = copy([offer.description,offer.requirements].filter(Boolean).join(' '));
  const candidate = {...alert, applyUrl, description};
  if (description.length >= 120 && description.length <= 30000 && !restrictedToUS(description) &&
      italyRemoteEligibility(candidate).eligible && scheduledEmployerUrl(candidate) === applyUrl) return candidate;
}

// Read only the provider's public catalogue and a single canonical posting.
// The numeric ID, title, hiring organization, copy and form must agree.
async function careersForm(job, tenant, fetchOnce, now) {
  const host = teamtailorHost(tenant);
  if (!host) return;
  const root = 'https://' + host;
  const catalogue = await fetchOnce(root + '/jobs');
  if (!catalogue) return;
  const openings = new Map();
  const content = catalogue.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  for (const [,tag,label] of content.matchAll(/<a\b([^>]{1,4096})>([\s\S]{0,3000}?)<\/a>/gi)) {
    if (!same(label,job.title)) continue;
    const url = attr(tag,'href');
    if (!url.startsWith(root+'/jobs/') || canonicalEmployerForm(job,url) !== url+'/applications/new') return;
    openings.set(url, url.split('/jobs/')[1].split('-')[0]);
  }
  if (openings.size !== 1) return;
  const [[url,id]] = openings;
  const html = await fetchOnce(url);
  if (!html) return;
  const p = teamtailorPosting(job,url,id,html,now);
  if (p && sharedDescription(job.description,p.description)) return url+'/applications/new';
}

function teamtailorPosting(job,url,id,html,now) {
  const root = new URL(url).origin;
  html = withoutHidden(html);
  const posts = [];
  for (const [,tag,body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (attr(tag,'type').toLowerCase() !== 'application/ld+json') continue;
    for (const entry of [JSON.parse(body)].flat()) {
      for (const post of entry?.['@graph'] ?? [entry]) if (post?.['@type']==='JobPosting') posts.push(post);
    }
  }
  const [p] = posts;
  if (posts.length !== 1 || !same(p.title,job.title) || !same(p.hiringOrganization?.name,job.company) ||
      p.hiringOrganization.sameAs !== root || p.directApply !== true || String(p.identifier?.value) !== id ||
      (p.validThrough && !(Date.parse(p.validThrough) > now)) || p.jobLocationType !== 'TELECOMMUTE' ||
      typeof p.description !== 'string' || restrictedToUS(p.description)) return;
  const form = url+'/applications/new';
  const page = html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  const main = [...page.matchAll(/<main\b([^>]*)>/gi)];
  const frames = [...page.matchAll(/<turbo-frame\b([^>]*)>/gi)].filter(m=>attr(m[1],'id')==='application_form');
  const attribute = 'data-careersite--jobs--form-overlay-job-';
  if (main.length !== 1 || attr(main[0][1],attribute+'id-value') !== id ||
      attr(main[0][1],attribute+'application-url-value') !== form ||
      frames.length !== 1 || attr(frames[0][1],'src') !== form) return;
  return p;
}

// The partner export is metadata only. Read the matching public employer
// posting for eligibility, and keep the description out of published feeds.
const uxMetadata = job => job?.source === 'UX Jobs' && job.url?.startsWith('https://jobs.uxjobs.io/jobs/') &&
  (job.description == null || (typeof job.description === 'string' &&
    (!job.description.trim() || /^Metadata-only listing\./i.test(job.description))));
const withoutHidden = s => s.replace(/<!--[\s\S]*?-->/g,'')
  .replace(/<(noscript|template|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
const copy = s => decode(withoutHidden(s).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
  .replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();

function requiredCountries(requirements) {
  if (requirements == null) return [];
  const countries = new Set();
  const names = new Intl.DisplayNames(['en'],{ type:'region', fallback:'none' });
  for (const country of [requirements].flat()) {
    if (country?.['@type'] !== 'Country' || typeof country.name !== 'string') return;
    const name = country.name.trim();
    if (/^(it|ita|italy|italia)$/i.test(name)) return [];
    // Only positive, unambiguous ISO codes can exclude a listing here.
    // Unknown or mixed location formats require review.
    if (!/^[A-Z]{2}$/.test(name) || /^(EU|EZ|UN|ZZ)$/.test(name) || !names.of(name)) return;
    countries.add(names.of(name));
  }
  return countries.size ? [...countries] : undefined;
}

function jazzPosting(job, url, html, now) {
  const posts = [];
  for (const [,tag,body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (attr(tag,'type').toLowerCase() !== 'application/ld+json') continue;
    for (const entry of [JSON.parse(body)].flat()) {
      for (const post of entry?.['@graph'] ?? [entry]) if (post?.['@type']==='JobPosting') posts.push(post);
    }
  }
  const [p] = posts;
  if (posts.length !== 1 || p.url !== url || !same(p.title,job.title) ||
      !same(p.hiringOrganization?.name,job.company) || p.jobLocationType !== 'TELECOMMUTE' ||
      (p.validThrough && !(Date.parse(p.validThrough) > now))) return {};
  const countries = requiredCountries(p.applicantLocationRequirements);
  if (!countries) return {};
  if (countries.length) return {restriction:'The employer limits applicant locations to ' + countries.join(', ') + '.'};
  const page = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  const forms = [...page.matchAll(/<form\b([^>]+)>/gi)].filter(([,tag]) => attr(tag,'id') === 'form_submit_new_resume');
  if (forms.length !== 1 || attr(forms[0][1],'action') !== url || typeof p.description !== 'string') return {};
  return {description:copy(p.description)};
}

function douPosting(job, url, page) {
  const company = url.split('/vacancies/')[0] + '/';
  if (!listingTitle(job,page).exact || ![...page.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)]
    .some(([,tag,label]) => attr(tag,'href') === company && same(label,job.company))) return {};
  const sections = [...page.matchAll(/<div\b([^>]*)>/gi)]
    .filter(([,tag]) => attr(tag,'class').split(/\s+/).includes('vacancy-section'));
  if (sections.length !== 1 || !/<a\b[^>]*\bid="relogin-link"[^>]*href="#apply"/i.test(page)) return {};
  const section = page.slice(sections[0].index + sections[0][0].length).split(/<\/div>/i,1)[0];
  if (/<div\b/i.test(section)) return {};
  return {description:copy(section)};
}

// Read the single public job, never the application page or its questions.
// The board tenant and ID must agree independently with the partner feed.
async function greenhouseEvidence(job, url, fetchOnce, now) {
  const match = /^https:\/\/(?:job-boards|boards)\.greenhouse\.io\/([a-z0-9_-]{2,63})\/jobs\/([1-9]\d{0,12})$/.exec(url);
  if (!match) return {};
  const [,tenant,id] = match;
  const external = tenant+':'+id;
  if (job.id?.replace(/^scheduled:/,'') !== 'UXJobs:'+external ||
      (job.externalId != null && job.externalId !== external && job.externalId !== 'UXJobs:'+external)) return {};
  const raw = await fetchOnce('https://boards-api.greenhouse.io/v1/boards/'+tenant+'/jobs/'+id,true);
  if (!raw) return {};
  const post = JSON.parse(raw);
  if (!post || !Number.isSafeInteger(post.id) || String(post.id)!==id || post.absolute_url!==url ||
      typeof post.title!=='string' || typeof post.company_name!=='string' ||
      !same(post.title,job.title) || !same(post.company_name,job.company) ||
      post.active===false || post.closed || post.isListed===false || post.isRemote===false ||
      (post.first_published != null && !(typeof post.first_published==='string' && Date.parse(post.first_published)<=now)) ||
      (post.application_deadline != null && !(typeof post.application_deadline==='string' && Date.parse(post.application_deadline)>now)) ||
      typeof post.content!=='string' || typeof post.location?.name!=='string') return {};
  // Greenhouse returns an HTML-escaped fragment, including escaped tags.
  const description = copy(decode(post.content).replace(/&lt;/gi,'<').replace(/&gt;/gi,'>'));
  if (description.length < 120 || description.length > 30000) return {};
  if (restrictedToUS(description)) return {restriction:'The posting explicitly requires US residence or US work authorization.'};
  // A generic "remote" label is insufficient; an unrecognized location is
  // held for review, never converted into proof of a geographic exclusion.
  const location = post.location.name.trim();
  const place = location.replace(/^remote\s*(?:[-–—,:·]\s*([^()]+)|\(([^()]+)\))$/i,'$1$2')
    .replace(/^([^()]+?)\s*(?:\(\s*remote\s*\)|[-–—,:·]\s*remote)$/i,'$1');
  if (!/^(?:italy|italia|eu|europe|emea|european union|worldwide|global)$/i.test(place) || place===location ||
      !italyRemoteEligibility({title:job.title,location,description,remoteScope:'region',remoteEvidence:location}).eligible) return {};
  return {applyUrl:url,description};
}

// The provider's public feed links the UX Jobs GUID to the numeric job
// ID. Never navigate to an RSS link. It must match the board action.
function teamtailorFeedMatches(xml,job,guid,url) {
  if (!xml || /<!|<\?(?!xml\s)/i.test(xml)) return false;
  const one = (item,field) => {
    const matches = [...item.matchAll(new RegExp('<'+field+'>([^<]*)</'+field+'>','g'))];
    return matches.length === 1 ? matches[0][1].trim() : undefined;
  };
  const [header] = xml.split('<item>',1);
  if (!same(one(header,'title'),job.company) || one(header,'link') !== new URL(url).origin+'/jobs') return false;
  const matches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map(m => m[1]).filter(item => one(item,'guid') === guid || one(item,'link') === url);
  if (matches.length !== 1) return false;
  const [item] = matches;
  return one(item,'guid') === guid && one(item,'link') === url && same(one(item,'title'),job.title) &&
    one(item,'remoteStatus') === 'fully' && (!job.postedAt || Date.parse(one(item,'pubDate')) === Date.parse(job.postedAt));
}

function teamtailorApplication(html,root,form,id) {
  if (!html) return false;
  const page = withoutHidden(html).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  const meta = [...page.matchAll(/<meta\b([^>]+)>/gi)].filter(([,tag]) => attr(tag,'property') === 'og:url');
  if (meta.length !== 1 || attr(meta[0][1],'content') !== form || /<base\b|\sformaction\s*=/i.test(page)) return false;
  const forms = [...page.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)]
    .filter(([,tag]) => attr(tag,'id') === 'job-application-form');
  if (forms.length !== 1) return false;
  const [,tag,body] = forms[0];
  if (attr(tag,'method').toLowerCase() !== 'post' || attr(tag,'action') !== root+'/applications' ||
      attr(tag,'data-turbo-frame') !== 'application_form') return false;
  const inputs = [...body.matchAll(/<input\b([^>]+)>/gi)].map(m=>m[1]);
  const ids = inputs.filter(input => /^candidate\[job_applications_attributes\]\[\d+\]\[job_id\]$/.test(attr(input,'name')));
  return ids.length === 1 && attr(ids[0],'type') === 'hidden' && attr(ids[0],'value') === id &&
    inputs.some(input => attr(input,'name') === 'candidate[email]');
}

async function uxTeamtailorEvidence(job,team,form,fetchOnce,now) {
  const root = 'https://'+team.host;
  const url = form.replace(/\/applications\/new$/,'');
  const id = /^\/jobs\/([1-9]\d{4,12})-/.exec(url.slice(root.length))?.[1];
  if (!id || !url.startsWith(root+'/jobs/') || form !== url+'/applications/new' ||
      !teamtailorFeedMatches(await fetchOnce(root+'/jobs.rss','rss'),job,team.guid,url)) return {};
  const html = await fetchOnce(url);
  const p = html && teamtailorPosting(job,url,id,html,now);
  if (!p || !same(p.identifier.name,job.company) || (p.url && p.url !== url) ||
      (job.postedAt && Date.parse(p.datePosted) !== Date.parse(job.postedAt)) ||
      !p.applicantLocationRequirements || requiredCountries(p.applicantLocationRequirements)?.length !== 0) return {};
  const description = copy(p.description);
  if (description.length < 120 || description.length > 30000 ||
      !italyRemoteEligibility({...job,description}).eligible ||
      !teamtailorApplication(await fetchOnce(form),root,form,id)) return {};
  return {applyUrl:form,description};
}

async function postingEvidence(job, url, fetchOnce, now) {
  if (!uxMetadata(job) || !url || scheduledEmployerUrl({...job,applyUrl:url}) !== url) return {};
  // Never fetch a general-purpose application URL. Each path is also bound
  // to the provider vacancy ID and employer slug by scheduledEmployerUrl.
  if (posting(url)?.site === 'greenhouse') return greenhouseEvidence(job,url,fetchOnce,now);
  const team = uxTeamtailorIdentity(job);
  if (team) return uxTeamtailorEvidence(job,team,url,fetchOnce,now);
  const dou = /^https:\/\/jobs\.dou\.ua\/companies\/[a-z0-9-]+\/vacancies\/\d+\/$/.test(url);
  const jazz = /^https:\/\/[a-z0-9-]{1,63}\.applytojob\.com\/apply\/[a-zA-Z0-9]{6,32}\/[\w-]+$/.test(url);
  if (!dou && !jazz) return {applyUrl:url};
  // On a timeout, redirect or throttled response the next pass can retry.
  // Never publish the unchecked URL as a substitute for the employer page.
  const raw = await fetchOnce(url);
  if (!raw) return {};
  const html = withoutHidden(raw);
  const page = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  const canonical = [...page.matchAll(/<link\b([^>]+)>/gi)].filter(([,tag]) => attr(tag,'rel')==='canonical');
  if (canonical.length !== 1 || attr(canonical[0][1],'href') !== url) return {};
  const {description,restriction} = dou ? douPosting(job,url,page) : jazzPosting(job,url,html,now);
  if (restriction) return {restriction};
  if (!description || description.length < 120 || description.length > 30000) return {};
  if (restrictedToUS(description)) return {restriction:'The posting explicitly requires US residence or US work authorization.'};
  return {applyUrl:url,description};
}

// One bounded, credential-free board read and up to three fixed-provider
// reads. No caller-supplied employer URL is trusted without the board action.
export async function employerEvidence(job, request = globalThis.fetch) {
  try {
    if (!uxMetadata(job) || job.active === false || job.applicationUrl || job.manualImportAt ||
        !job.company || !job.title ||
        (job.expiresAt && !(Date.parse(job.expiresAt) > Date.now())) ||
        (job.status && job.status !== 'new') || /\brise(?:\s*data\s*labs)?\b/i.test(job.company)) return {};
    const board = publicBoardPage(job);
    if (!board) return {};
    const throttled = new Set();
    const fetchOnce = (url,json=false) => read(url,request,4500,json,throttled);
    const {url,restricted} = inspectPublicListing(job,await fetchOnce(board));
    if (restricted) return {restriction:'The posting explicitly requires US residence or US work authorization.'};
    if (!url || (job.applyUrl && job.applyUrl !== url)) return {};
    if (['lever','ashby'].includes(posting(url)?.site)) {
      if (scheduledEmployerUrl({...job,applyUrl:url}) !== url) return {};
      const details = await privateBoardDetails(job,url,fetchOnce,Date.now());
      if (!details || details.description.length < 120 || details.description.length > 30000) return {};
      if (restrictedToUS(details.description)) return {restriction:'The posting explicitly requires US residence or US work authorization.'};
      if (!italyRemoteEligibility({...details,title:job.title}).eligible) return {};
      return {applyUrl:url,description:details.description};
    }
    return await postingEvidence(job,url,fetchOnce,Date.now());
  } catch { return {}; }
}

export async function resolveBoardDestinations(jobs, options = {}) {
  const { fetchImpl = globalThis.fetch, now = Date.now(), timeoutMs = 4500 } = options;
  const result = jobs.slice();
  const candidates = [];
  for (const [i, job] of jobs.entries()) {
    if (!availableForDiscovery(job,now) || job.applyUrl || !job.company || !job.title ||
        /\brise(?:\s*data\s*labs)?\b/i.test(job.company) ||
        (posting(job.url) && !publicBoardPage(job)) || applicationPortalKey(job.url)) continue;
    candidates.push(i);
  }
  // Rotate each group independently, even if a provider is throttled.
  function batch(indices, limit, stride) {
    if (!indices.length || !limit) return [];
    // A two-hop lookup can exhaust the request budget partway through
    // either group. Use a coprime stride so each row eventually runs first.
    const gcd = (a,b) => b ? gcd(b,a%b) : a;
    if (stride >= indices.length) stride = 1;
    while (stride > 1 && gcd(indices.length,stride) !== 1) stride--;
    const start = Math.floor(now / 3600000) * stride % indices.length;
    return indices.slice(start).concat(indices.slice(0,start)).slice(0,limit);
  }
  // The public feed can have more board links than one lookup pass.
  // Reserve half the rotation for confirmed eligibility. Share spare slots
  // with the other group and keep both groups progressing independently.
  const boards = candidates.filter(i => jobs[i].source !== 'LinkedIn alert');
  const priority = boards.filter(i => options.priority?.has(jobs[i]));
  const others = boards.filter(i => !options.priority?.has(jobs[i]));
  const slots = Math.min(priority.length,Math.max(16,32-others.length));
  const confirmed = batch(priority,slots,slots);
  const remaining = batch(others,32-slots,32-slots);
  const order = [];
  for (let i=0;i<Math.max(confirmed.length,remaining.length);i++) {
    if (i<confirmed.length) order.push(confirmed[i]);
    if (i<remaining.length) order.push(remaining[i]);
  }
  const queue = order.values();
  const linkedIn = candidates.filter(i => jobs[i].source === 'LinkedIn alert');
  const verifiedOffers = [];
  const deadline = Date.now() + 20000;
  const cache = new Map();
  const throttled = new Set();
  function fetchOnce(url,json = false) {
    if (!cache.has(url) && cache.size < 40 && Date.now() < deadline && !throttled.has(new URL(url).origin))
      cache.set(url,read(url,fetchImpl,Math.max(1,Math.min(timeoutMs,deadline-Date.now())),json,throttled).catch(()=>undefined));
    return cache.get(url);
  }
  const fallback = [];
  const save = (i,url) => {
    const job = {...jobs[i],applyUrl:url};
    if (url && scheduledEmployerUrl(job)) result[i] = job;
  };
  function restrict(i, remoteEvidence = 'The posting explicitly requires US residence or US work authorization.') {
    result[i] = {...jobs[i],remoteScope:'country',remoteEvidence};
  }
  async function worker() {
    for (const i of queue) {
      const job = jobs[i];
      try {
        const board = publicBoardPage(job);
        const html = board ? await fetchOnce(board) : undefined;
        const evidence = inspectPublicListing(job,html);
        if (evidence.conflict) continue;
        if (evidence.restricted) { restrict(i); continue; }
        if (evidence.url) {
          if (uxMetadata(job)) {
            const {restriction,applyUrl} = await postingEvidence(job,evidence.url,fetchOnce,now);
            if (restriction) restrict(i,restriction);
            else save(i,applyUrl);
          } else save(i,evidence.url);
          continue;
        }
        // A missing board action must not fall through to a title lookup.
        if (uxTeamtailorIdentity(job)) continue;
        // Verified branded domains may serve job boards under any source.
        // Never follow a redirect from the source or a provider tenant.
        const company = text(job.company).replace(/[ .-]/g,'');
        const host = teamtailorHost(company);
        if (host && !host.endsWith('.teamtailor.com')) {
          const form = await careersForm(job,company,fetchOnce,now);
          if (form) { save(i,form); continue; }
        }
        // Query a fixed ATS endpoint only for a company explicitly named
        // in the listing path. Never follow a signup or tracking redirect.
        const tenant = board && /^https:\/\/himalayas\.app\/companies\/([a-z0-9-]{3,63})\//.exec(board)?.[1];
        if (tenant && tenant.replace(/-/g,'') === text(job.company).replace(/[ .-]/g,'')) {
          const raw = await fetchOnce('https://' + tenant + '.recruitee.com/api/offers',true);
          const offers = raw && JSON.parse(raw).offers;
          const offer = offers && fromOffers(job,offers,tenant,now);
          if (offer) {
            save(i,offer.careers_apply_url);
            if (result[i].applyUrl) verifiedOffers.push({job,offer});
            continue;
          }
          if (host?.endsWith('.teamtailor.com') && (!raw || (Array.isArray(offers) && !offers.length))) {
            const team = await careersForm(job,tenant,fetchOnce,now);
            if (team) { save(i,team); continue; }
          }
        }
        fallback.push(i);
      } catch { /* Defer malformed or unreachable listings to the next scan. */ }
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  if (fallback.length) {
    fallback.sort((a,b)=>a-b);
    const matches = await enrichBoardMatches(fallback.map(i => jobs[i]),{...options,existingJobs:[...(options.existingJobs ?? []), ...result]});
    matches.forEach((job,i)=>save(fallback[i],job.applyUrl));
  }
  if (verifiedOffers.length && linkedIn.length) {
    const records = [...(options.existingJobs ?? []), ...result];
    for (const i of linkedIn) {
      result[i] = corroborateAlert(jobs[i],verifiedOffers,records,now) ?? jobs[i];
    }
  }
  return result;
}
