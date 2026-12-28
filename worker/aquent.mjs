// Reuse the relay's per-instance cache and transport. Tests can inject a fresh relay.
export function createAquentAdapter({ cached, fetchText, uniqueById, htmlDecode, plainText, DEFAULT_TERMS, REQUEST_TIMEOUT_MS }) {
  function xmlField(block, names) {
    for (const name of names) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = String(block || '').match(new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)</${escaped}>`, 'i'));
      if (match) return htmlDecode(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  const AQUENT_EUROPE_COUNTRIES = new Set([
    'AL','AD','AT','BY','BE','BA','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT',
    'XK','LV','LI','LT','LU','MT','MD','MC','ME','NL','MK','NO','PL','PT','RO','SM','RS','SK','SI','ES',
    'SE','CH','UA','GB','VA'
  ]);

  const AQUENT_COUNTRY_NAMES = {
    US:'United States', CA:'Canada', GB:'United Kingdom', IT:'Italy', DE:'Germany', FR:'France',
    ES:'Spain', NL:'Netherlands', PL:'Poland', SE:'Sweden', CH:'Switzerland', NO:'Norway',
    DK:'Denmark', IE:'Ireland', PT:'Portugal', AU:'Australia', IN:'India', SG:'Singapore',
    JP:'Japan', NZ:'New Zealand', BE:'Belgium', AT:'Austria', FI:'Finland', CZ:'Czechia',
    HU:'Hungary', RO:'Romania', GR:'Greece', IL:'Israel'
  };

  function fetchAquentScope(location, description, workplace = '', country = '') {
    const place = String(location || '').toLowerCase();
    const workplaceText = String(workplace || '').toLowerCase();
    const text = (place + ' ' + String(description || '') + ' ' + workplaceText).toLowerCase();
    const code = String(country || '').trim().toUpperCase();
    const countryName = AQUENT_COUNTRY_NAMES[code] || country || location || 'country not stated';
    const remoteSignal = /remote|work from home|telecommut/.test(text);

    // An explicit hybrid/onsite workplace overrides generic remote wording.
    if (/hybrid|on.site|onsite|in.office/.test(workplaceText)) {
      return ['onsite', 'Aquent workplace is ' + workplace + '; this is not fully remote.'];
    }
    const explicitWorldwide = /(?:remote|work)\s+(?:from\s+)?anywhere(?:\s+in\s+the\s+world)?|open\s+to\s+(?:candidates|applicants)\s+worldwide|worldwide\s+(?:remote|candidates|applicants)|remote\s+globally|global\s+remote|location\s+independent/i.test(text);
    if (explicitWorldwide && remoteSignal) {
      return ['worldwide', 'Aquent listing explicitly states worldwide/global remote eligibility.'];
    }
    if (code === 'IT') {
      return remoteSignal
        ? ['region', 'Aquent explicitly lists Italy as an eligible remote location.']
        : ['unknown', 'Aquent lists Italy but does not confirm that the role is remote.'];
    }
    if (code && AQUENT_EUROPE_COUNTRIES.has(code)) {
      return remoteSignal
        ? ['country', 'Aquent lists a remote role restricted to ' + countryName + '; Europe-wide/Italy eligibility is not established.']
        : ['unknown', 'Aquent lists ' + countryName + ' but does not confirm that the role is remote.'];
    }
    if (code) {
      return remoteSignal
        ? ['country', 'Aquent lists a remote role in ' + countryName + '; Italy eligibility is not established.']
        : ['unknown', 'Aquent lists ' + countryName + ' but does not confirm that the role is remote.'];
    }
    if (/united states|\busa\b|\bu\.s\.\b|canada/.test(place)) {
      return remoteSignal
        ? ['country', 'Aquent feed is limited to a named country/market: ' + location + '.']
        : ['unknown', 'Aquent location is ' + location + '; remote status is not confirmed.'];
    }
    if (/\bitaly\b|\bitalia\b/.test(place)) {
      return remoteSignal
        ? ['region', 'Aquent feed location: ' + location + '.']
        : ['unknown', 'Aquent location is ' + location + '; remote status is not confirmed.'];
    }
    if (/europe|emea|european union/.test(place) && remoteSignal) {
      return ['region', 'Aquent description indicates European/EMEA remote eligibility.'];
    }
    if (remoteSignal) return ['unknown', 'Aquent says remote but does not list eligible countries: ' + location + '.'];
    return ['unknown', 'Aquent feed location needs eligibility review: ' + (location || 'not stated') + '.'];
  }

  function extractAquentJobBlocks(xml) {
    // Aquent's production feed is RSS 2.0: job records are direct <item> children
    // of <channel>. Prioritize these boundaries before generic XML fallback so
    // channel-level title/description/link metadata can never become a fake job.
    const source = String(xml || '');
    const isRssChannel = /<rss\b/i.test(source) && /<channel\b/i.test(source);
    const rssItems = [...source.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)]
      .map((match) => match[1]);
    // Never fall back to the RSS <channel> metadata as if it were a vacancy.
    // If the upstream RSS response contains no <item> records, surface a source
    // error instead of publishing a fake "Aquent Job Opportunities" job.
    if (isRssChannel) return rssItems;

    const valid = (block) =>
      Boolean(
        xmlField(block, ['title','jobTitle','job_title','name']) &&
        xmlField(block, ['description','jobDescription','job_description','summary']) &&
        xmlField(block, ['url','jobUrl','job_url','link','applyUrl','apply_url'])
      );

    const wrappers = /<(?:[A-Za-z_][\w.-]*:)?(?:job|JobPosting|posting|item|JobListing|JobOpportunity|vacancy|position)\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?(?:job|JobPosting|posting|item|JobListing|JobOpportunity|vacancy|position)>/gi;
    const known = [...String(xml || '').matchAll(wrappers)]
      .map((match) => ({ block: match[1], index: match.index ?? 0, end: (match.index ?? 0) + match[0].length }))
      .filter((entry) => valid(entry.block));
    if (known.length) return known.map((entry) => entry.block);

    // Aquent may change the wrapper element while keeping the job fields stable.
    // Find the smallest XML elements that contain the required title/description/URL
    // triple; discard outer containers when a nested valid job record exists.
    const candidates = [];
    const elements = /<([A-Za-z_][\w:.-]*)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    for (const match of String(xml || '').matchAll(elements)) {
      const index = match.index ?? 0;
      const end = index + match[0].length;
      if (valid(match[2])) candidates.push({ block: match[2], index, end });
    }
    return candidates
      .filter((candidate) => !candidates.some((other) =>
        other !== candidate && other.index > candidate.index && other.end < candidate.end
      ))
      .map((candidate) => candidate.block);
  }

  const AQUENT_MCP_ENDPOINT = 'https://jobs.mcp.skill.com/mcp';

  function parseMcpBody(raw, contentType = '') {
    const source = String(raw || '').trim();
    if (!source) return null;
    if (contentType.includes('text/event-stream') || source.startsWith('event:') || source.startsWith('data:')) {
      const data = [...source.matchAll(/^data:\s*(.+)$/gm)].map((match) => match[1]);
      for (const item of data.reverse()) {
        try { return JSON.parse(item); } catch { /* Continue to the preceding event. */ }
      }
      throw new Error('Aquent MCP returned an unparseable event stream.');
    }
    try { return JSON.parse(source); } catch {
      throw new Error('Aquent MCP returned an unparseable response.');
    }
  }

  async function aquentMcpRequest(method, params, sessionId, id) {
    const response = await fetch(AQUENT_MCP_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-03-26',
        ...(sessionId ? { 'mcp-session-id': sessionId } : {})
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, ...(params ? { params } : {}) })
    });
    const nextSession = response.headers.get('mcp-session-id') || sessionId;
    if (!response.ok) throw new Error('Aquent MCP ' + method + ' HTTP ' + response.status);
    if (response.status === 202 || method === 'notifications/initialized') return { result: null, sessionId: nextSession };
    const raw = await response.text();
    const payload = parseMcpBody(raw, response.headers.get('content-type') || '');
    if (payload?.error) throw new Error('Aquent MCP ' + method + ': ' + (payload.error.message || 'JSON-RPC error'));
    return { result: payload?.result ?? payload, sessionId: nextSession };
  }

  function aquentMcpValue(result) {
    if (result?.structuredContent) return result.structuredContent;
    for (const item of result?.content || []) {
      if (item.type !== 'text' || !item.text) continue;
      try { return JSON.parse(item.text); } catch { /* Some MCP servers return explanatory text alongside structured data. */ }
    }
    return result;
  }

  function aquentMcpRecords(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'object') return [];
    for (const key of ['jobs', 'postings', 'jobPostings', 'results', 'items', 'records', 'data', 'result']) {
      if (Array.isArray(value[key])) return value[key];
      if (value[key] && typeof value[key] === 'object') {
        const nested = aquentMcpRecords(value[key]);
        if (nested.length) return nested;
      }
    }
    return [];
  }

  function aquentMcpDetail(value) {
    if (!value || typeof value !== 'object') return {};
    for (const key of ['job', 'posting', 'jobPosting', 'details', 'data', 'result']) {
      if (value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) return aquentMcpDetail(value[key]);
    }
    // The live API stores title and description inside one translation.
    // Its language/country pair is a locale, not applicant eligibility.
    const translations = Array.isArray(value.localizedPostings)
      ? value.localizedPostings.filter(row => row && typeof row.jobDescription === 'string'
        && row.jobDescription.trim() && (row.jobPostingId == null || String(row.jobPostingId) === String(value.jobPostingId)))
      : [];
    const localized = translations.find(row => /^en(?:[-_]|$)/i.test(row.langCode)) || translations[0];
    if (!localized) return value;
    return {
      ...value,
      ...(localized.jobTitle ? { jobTitle: localized.jobTitle } : {}),
      jobDescription: [localized.jobDescription, localized.otherReqs].filter(v => typeof v === 'string' && v.trim()).join(' '),
      ...(localized.salary ? { salary: localized.salary } : {}),
      ...(!value.location && localized.location ? { location: localized.location } : {})
    };
  }

  function aquentMcpField(value, keys) {
    for (const key of keys) {
      const item = value?.[key];
      if (typeof item === 'string' && item.trim()) return item.trim();
      if (typeof item === 'number') return String(item);
      if (item && typeof item === 'object') {
        const nested = item.name || item.label || item.value;
        if (typeof nested === 'string' && nested.trim()) return nested.trim();
      }
    }
    return '';
  }

  function normalizeAquentMcpPosting(item) {
    const id = aquentMcpField(item, ['jobPostingId', 'postingId', 'id', 'jobId', 'job_id']);
    const title = aquentMcpField(item, ['title', 'jobTitle', 'job_title', 'name']);
    const company = aquentMcpField(item, ['company', 'companyName', 'clientName', 'employer', 'hiringOrganization']) || 'Aquent client';
    const description = plainText(aquentMcpField(item, ['description', 'jobDescription', 'job_description', 'text', 'summary']));
    const rawUrl = aquentMcpField(item, ['applyUrl', 'applicationUrl', 'jobUrl', 'postingUrl', 'url', 'externalUrl', 'link']);
    if (!id || !title || !rawUrl) return null;
    let url;
    try {
      url = new URL(rawUrl);
      if (url.protocol !== 'https:') return null;
    } catch { return null; }
    const location = aquentMcpField(item, ['location', 'locations', 'eligibleLocations', 'workLocation']);
    const country = aquentMcpField(item, ['countryCode', 'country_code', 'country']);
    const workplace = aquentMcpField(item, ['offSitePreference', 'workplaceType', 'workplace', 'workArrangement']);
    const scope = fetchAquentScope(location, description, workplace, country);
    const postedAt = aquentMcpField(item, ['postedAt', 'posted_at', 'datePosted', 'createdAt', 'postingDate']);
    const employmentType = aquentMcpField(item, ['placementType', 'employmentType', 'jobType', 'type']);
    const salary = aquentMcpField(item, ['salary', 'salaryRange', 'compensation']);
    return {
      id: 'Aquent:' + id,
      externalId: id,
      source: 'Aquent',
      sourceUrl: 'https://aquent.com/',
      title,
      company,
      location: location || 'Geographic eligibility not stated',
      description: description.slice(0, 7000),
      url: url.toString(),
      postedAt: postedAt || undefined,
      active: true,
      remoteScope: scope[0],
      remoteEvidence: scope[1],
      employmentType: employmentType || undefined,
      salary: salary || undefined,
      tags: ['Aquent', 'Creative & Digital Staffing', workplace].filter(Boolean)
    };
  }

  async function fetchAquentMcp(terms) {
    let sessionId;
    const initialized = await aquentMcpRequest('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'jobpilot-relay', version: '1.0.0' }
    }, undefined, 1);
    sessionId = initialized.sessionId;
    await aquentMcpRequest('notifications/initialized', undefined, sessionId, undefined);
    const byId = new Map();
    const rawById = new Map();
    let requestId = 2;
    const queries = [...new Set((terms?.length ? terms : DEFAULT_TERMS).map((term) => term.trim()).filter(Boolean))].slice(0, 6);
    for (const keyword of queries) {
      const response = await aquentMcpRequest('tools/call', {
        name: 'jobs_search_postings',
        arguments: { keyword, offSitePreference: 'remote', limit: 100, offset: 0 }
      }, sessionId, requestId++);
      sessionId = response.sessionId;
      const payload = aquentMcpValue(response.result);
      for (const item of aquentMcpRecords(payload)) {
        const id = aquentMcpField(item, ['jobPostingId', 'postingId', 'id', 'jobId', 'job_id']);
        if (!id) continue;
        const previous = rawById.get(id);
        if (!previous || (!normalizeAquentMcpPosting(previous)?.description && normalizeAquentMcpPosting(item)?.description)) {
          rawById.set(id, item);
        }
      }
    }
    // Preserve complete search hits even when a different posting expires.
    // Reserve subrequests for initialization, search and the RSS fallback.
    let remainingDetails = 36;
    let incompleteCount = 0;
    for (const [id, summary] of rawById) {
      let job = normalizeAquentMcpPosting(summary);
      if (!job?.description && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && remainingDetails > 0) {
        remainingDetails--;
        try {
          const detailResponse = await aquentMcpRequest('tools/call', {
            name: 'jobs_get_details',
            arguments: { jobPostingId: Number(id) }
          }, sessionId, requestId++);
          sessionId = detailResponse.sessionId;
          if (!detailResponse.result?.isError) {
            const detail = aquentMcpDetail(aquentMcpValue(detailResponse.result));
            const detailId = aquentMcpField(detail, ['jobPostingId', 'postingId', 'id', 'jobId', 'job_id']);
            if (!detailId || detailId === id) job = normalizeAquentMcpPosting({ ...summary, ...detail });
          }
        } catch (error) {
          // Do not keep requesting details after throttling or a timeout.
          if (/HTTP 429|timeout|timed out/i.test(String(error))) remainingDetails = 0;
        }
      }
      if (job?.description) byId.set(job.id, job);
      else incompleteCount++;
    }
    // Aquent exposes a separate document index. Its opaque IDs are valid only
    // with fetch, never with jobs_get_details. Require explicit remote evidence.
    if (!byId.size && remainingDetails > 0) {
      const seenDocuments = new Set();
      let budget = Math.min(remainingDetails, 12);
      for (const keyword of queries) {
        if (budget < 2) break;
        budget--;
        const search = await aquentMcpRequest('tools/call', {
          name: 'search', arguments: { query: keyword + ' remote' }
        }, sessionId, requestId++);
        sessionId = search.sessionId;
        if (search.result?.isError) continue;
        const index = aquentMcpValue(search.result);
        const hits = Array.isArray(index?.ids) ? index.ids.map(id => ({ id })) : aquentMcpRecords(index);
        for (const hit of hits) {
          if (budget <= 0) break;
          const id = aquentMcpField(hit, ['id']);
          if (!id || seenDocuments.has(id)) continue;
          seenDocuments.add(id);
          budget--;
          try {
            const doc = await aquentMcpRequest('tools/call', {
              name: 'fetch', arguments: { id }
            }, sessionId, requestId++);
            sessionId = doc.sessionId;
            if (doc.result?.isError) continue;
            const detail = aquentMcpDetail(aquentMcpValue(doc.result));
            if (detail.id != null && String(detail.id) !== id) continue;
            const description = aquentMcpField(detail, ['description', 'jobDescription', 'text']);
            if (!description) continue;
            const job = normalizeAquentMcpPosting({ ...hit, ...detail, id, description });
            if (!job?.description || job.remoteScope === 'onsite') continue;
            const evidence = [job.location, detail.offSitePreference, job.description].join(' ');
            if (!/\bremote\b|work from home|telecommut/i.test(evidence)
                || /\b(?:not remote|no remote|hybrid|on[- ]?site only)\b/i.test(evidence)) continue;
            byId.set(job.id, job);
          } catch (error) {
            incompleteCount++;
            if (/HTTP 429|timeout|timed out/i.test(String(error))) budget = 0;
          }
        }
        if (byId.size) break;
      }
    }
    const jobs = [...byId.values()];
    if (!jobs.length) throw new Error('Aquent public MCP returned no complete remote job records (' + rawById.size + ' primary IDs, ' + incompleteCount + ' incomplete).');
    return { source: 'Aquent', fetchedAt: new Date().toISOString(), jobs: jobs.slice(0, 180), ...(incompleteCount ? { incompleteCount } : {}) };
  }

  async function fetchAquent(terms) {
    return cached('aquent:public-mcp-v1:' + (terms || []).join('|'), async () => {
      try { return await fetchAquentMcp(terms); }
      catch (mcpError) {
        // Keep RSS as a secondary route for future upstream recovery; MCP is the
        // primary source because the public RSS endpoints currently contain no jobs.
        try { return await fetchAquentRssFallback(); }
        catch (rssError) {
          throw new Error('Aquent public MCP unavailable: ' + String(mcpError?.message || mcpError) + '; RSS fallback unavailable: ' + String(rssError?.message || rssError));
        }
      }
    });
  }

  async function fetchAquentRssFallback() {
    return cached('aquent:rss-v2', async () => {
      const feedUrls = [
        'https://www.aquent.com/feeds/jobs.xml',
        'https://aquent.com/feeds/jobs.xml'
      ];
      let xml = '';
      let blocks = [];
      let lastFeedError;
      for (const feedUrl of feedUrls) {
        try {
          const candidate = await fetchText(feedUrl, 'application/xml, text/xml', 45000, 2);
          const candidateBlocks = extractAquentJobBlocks(candidate);
          if (candidateBlocks.length) {
            xml = candidate;
            blocks = candidateBlocks;
            break;
          }
          lastFeedError = new Error('Aquent RSS host returned channel metadata but no <item> job records.');
        } catch (error) {
          lastFeedError = error;
        }
      }
      if (!blocks.length) {
        throw new Error('Aquent feed unavailable: neither www nor apex RSS endpoint returned parseable <item> records. ' + String(lastFeedError?.message || 'Empty response.'));
      }
      const jobs = blocks.flatMap((block) => {
        const title = xmlField(block, ['title','jobTitle','job_title','name']);
        const company = xmlField(block, ['company','companyName','hiringOrganization','employer']) || 'Aquent client';
        const description = plainText(xmlField(block, ['description','jobDescription','job_description','summary']));
        const url = xmlField(block, ['url','jobUrl','job_url','link','applyUrl','apply_url']);
        if (!title || !description || !url) return [];
        let safeUrl;
        try {
          const parsed = new URL(url, 'https://aquent.com');
          if (parsed.protocol !== 'https:') return [];
          safeUrl = parsed.toString();
        } catch { return []; }

        // The live Aquent XML feed uses city/state/country/workplace fields.
        const legacyLocation = xmlField(block, ['location','jobLocation','job_location','workLocation']);
        const city = xmlField(block, ['city']);
        const state = xmlField(block, ['state','region']);
        const country = xmlField(block, ['country','countryCode','country_code']);
        const countryName = xmlField(block, ['countryName','country_name']) || AQUENT_COUNTRY_NAMES[String(country).toUpperCase()] || country;
        const workplace = xmlField(block, ['workplace','workplaceType','workLocationType','locationType','remotetype','remoteType']);
        const location = [...new Set([legacyLocation, city, state, countryName, workplace].filter(Boolean))].join(', ') || 'Remote — geographic eligibility not stated';
        const scope = fetchAquentScope(location, description, workplace, country);
        const postedAt = xmlField(block, ['datePosted','date_posted','postedAt','createdAt','date','pubDate','pubdate','updated','moddate']);
        const employmentType = xmlField(block, ['employmentType','employment_type','jobType','job_type','jobtype','placement_type','placementType','type']);
        const salary = xmlField(block, ['salary','salaryRange','salary_range','compensation']);
        const externalId = xmlField(block, ['id','jobId','job_id','requisitionId','requisition_id','referenceNumber']) || safeUrl;
        const category = xmlField(block, ['category','jobCategory']);
        return [{
          id: 'Aquent:' + externalId,
          externalId,
          source: 'Aquent',
          sourceUrl: 'https://aquent.com/ai-resources',
          title,
          company,
          location,
          description: description.slice(0, 7000),
          url: safeUrl,
          postedAt: postedAt || undefined,
          active: true,
          remoteScope: scope[0],
          remoteEvidence: scope[1],
          employmentType: employmentType || undefined,
          salary: salary || undefined,
          tags: ['Aquent', 'Creative & Digital Staffing', workplace, countryName, category].filter(Boolean)
        }];
      });
      return { source: 'Aquent', fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
    });
  }
  return {fetchAquent, AQUENT_COUNTRY_NAMES, AQUENT_EUROPE_COUNTRIES};
}
