// Independent first-party catalogues. No feed, applicant information or browser
// state is sent to these services. Discovery is not an eligibility decision.
const cycloid = 'https://cycloid.jobs.personio.com';
const aikido = 'https://aikidosecurity.recruitee.com';
const prism = 'https://prismstudio.bamboohr.com/careers';
const axiom = 'https://www.careers-page.com';
const jRecruit = 'https://j-recruit.careers-page.com';
const design = /\b(?:design(?:er)?|ux|ui|learning|instructional)\b/i;
const valid = date => date == null || (typeof date === 'string' && Date.parse(date) > Date.now());
const string = value => typeof value === 'string' ? value : '';
const visible = html => string(html).replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
const plain = html => visible(html)
  .replace(/<[^>]*>/g,' ')
  .replace(/&(?:amp|nbsp|quot|apos|ndash|mdash|#(?:\d{1,7}|x[\da-f]{1,6}));/gi, token => {
    const name = token.slice(1,-1).toLowerCase();
    if (name[0] !== '#') return {amp:'&',nbsp:' ',quot:'"',apos:"'",ndash:'–',mdash:'—'}[name];
    const code = name[1] === 'x' ? parseInt(name.slice(2),16) : Number(name.slice(1));
    return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  }).replace(/\s+/g,' ').trim();
const join = (...fields) => fields.map(plain).filter(Boolean).join(', ');

function applicationLink(html,path) {
  const page = visible(html);
  if (/<base\b/i.test(page)) return false;
  const actions = [...page.matchAll(/<a\b([^>]{1,2048})>([\s\S]{1,1000}?)<\/a>/gi)]
    .filter(([,,body])=>/^apply\b/i.test(plain(body)));
  return actions.length > 0 && actions.every(([,attrs])=>attrs.match(/\shref="([^"]+)"/i)?.[1] === path);
}

// One budget for the entire pass, including streaming the decompressed bytes.
// Stop a tenant on errors, never follow redirects, pagination or external URLs.
function reader(request) {
  const deadline = Date.now()+9000;
  const responses = new Map();
  return async (url, kind = 'html') => {
    if (responses.has(url)) return responses.get(url);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error('Employer discovery timed out');
    const headers = {Accept:{html:'text/html',json:'application/json',xml:'application/xml, text/xml'}[kind]};
    const signal = AbortSignal.timeout(Math.min(4500,remaining));
    const res = await request(url, {method:'GET', redirect:'error', credentials:'omit',
      referrerPolicy:'no-referrer', signal, headers});
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (res.status !== 200 || res.redirected || (res.url && res.url !== url) ||
        !headers.Accept.split(', ').includes(type)) {
      await res.body?.cancel();
      throw Error('Unavailable employer catalogue');
    }
    const decoder = new TextDecoder('utf-8',{fatal:true});
    let body = '', bytes = 0;
    for await (const chunk of res.body) {
      bytes += chunk.byteLength;
      if (bytes > 1500000) throw Error('Employer catalogue exceeds size limit');
      body += decoder.decode(chunk,{stream:true});
    }
    body += decoder.decode();
    const result = kind === 'json' ? JSON.parse(body) : body;
    responses.set(url,result);
    return result;
  };
}

async function personio(read) {
  const xml = await read(cycloid + '/xml','xml');
  if (!/^\s*(?:<\?xml[^>]+>\s*)?<workzag-jobs>[\s\S]*<\/workzag-jobs>\s*$/.test(xml) || /<!DOCTYPE|<!ENTITY|<!--/i.test(xml)) return [];
  const jobs = [];
  let reads = 0;
  for (const [,block] of xml.matchAll(/<position>([\s\S]*?)<\/position>/g)) {
    // Match the top-level name, not the repeated section names inside the copy.
    const head = block.split('<jobDescriptions>')[0];
    const id = head.match(/<id>([1-9]\d{0,11})<\/id>/)?.[1];
    const title = plain(head.match(/<name>([^<]+)<\/name>/)?.[1]);
    const location = join(...Array.from(head.matchAll(/<office>([^<]+)<\/office>/g), m=>m[1]));
    const description = plain(block.match(/<jobDescriptionCombined>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/jobDescriptionCombined>/)?.[1]);
    const url = cycloid + '/job/' + id;
    if (!id || !design.test(title) || !description || !/\bremote\b/i.test(location) ||
        !block.trimEnd().endsWith('<applyUrl>' + url + '</applyUrl>')) continue;
    if (++reads > 3) break;
    const html = await read(url);
    const post = metadata(html);
    if (post?.hiringOrganization?.name !== 'Cycloid' || plain(post.title) !== title ||
        !string(post.identifier?.value).startsWith(id+'-') ||
        !applicationLink(html,'/job/'+id+'/apply')) continue;
    jobs.push({title,company:'Cycloid',url,applyUrl:url+'/apply',description,location});
  }
  return jobs;
}

async function recruitee(read) {
  const {offers} = await read(aikido + '/api/offers','json');
  if (!Array.isArray(offers)) return [];
  const jobs = [];
  for (const job of offers) {
    if (job?.company_name !== 'Aikido Security' || job.status !== 'published' || !valid(job.close_at) ||
        job.remote !== true || job.on_site !== false || typeof job.hybrid !== 'boolean' ||
        !/^[a-z0-9][a-z0-9-]{0,150}$/.test(string(job.slug))) continue;
    const url = aikido + '/o/' + job.slug;
    if (job.careers_url !== url || job.careers_apply_url !== url+'/c/new') continue;
    const title = plain(job.title), description = plain(job.description);
    if (!title || !description) continue;
    jobs.push({title,company:job.company_name,url,applyUrl:job.careers_apply_url,
      description:[description,plain(job.requirements)].filter(Boolean).join('\n'),
      location:join(job.hybrid ? 'Remote / hybrid' : 'Remote', job.city, job.country)});
  }
  return jobs;
}

// Avoid a request for every unrelated opening. Detail requests use validated
// IDs from the current official catalogue and fixed tenant origins only.
async function bamboo(read) {
  const {result} = await read(prism+'/list','json');
  if (!Array.isArray(result)) return [];
  const jobs = [];
  for (const row of result.filter(r=>design.test(string(r?.jobOpeningName))).slice(0,3)) {
    if (!/^[1-9]\d{0,9}$/.test(string(row.id))) continue;
    const url = prism+'/'+row.id;
    const detail = (await read(url+'/detail','json')).result;
    const job = detail?.jobOpening;
    if (job?.jobOpeningStatus !== 'Open' || job.jobOpeningShareUrl !== url ||
        job.jobOpeningName !== row.jobOpeningName || !detail.formFields?.email ||
        !detail.formFields?.resumeFileId || !valid(job.validThrough)) continue;
    const description = plain(job.description);
    const remote = description.match(/\bRemote \([\p{L} ,.-]{2,60}\)/iu)?.[0];
    const location = join(remote,job.atsLocation?.city,job.atsLocation?.country,job.location?.addressCountry);
    if (!location || !description) continue;
    // BambooHR renders the form on the vacancy page. Appending /apply is a 404.
    jobs.push({title:plain(job.jobOpeningName),company:'Prism Studio',url,applyUrl:url,description,location});
  }
  return jobs;
}

function metadata(html) {
  const records = Array.from(html.matchAll(/<script\b[^>]*\stype="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi), m=>JSON.parse(m[1]));
  const posts = records.flat().filter(p=>p?.['@type']==='JobPosting');
  if (posts.length > 1 || (posts.length && !valid(posts[0].validThrough))) throw Error('Ambiguous or expired listing');
  return posts[0];
}

// Manatal has two different public board formats. The current J-Recruit tenant
// publishes UUIDs. Never resolve a legacy hash from a previous recruitment site.
async function manatalTenant(read) {
  const index = visible(await read(jRecruit+'/'));
  const links = index.matchAll(/<a\s+href="\/jobs\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})"([^>]{1,2048})>/gi);
  const jobs = [];
  let reads = 0;
  for (const [,id,attrs] of links) {
    const title = plain(attrs.match(/\sdata-job-title="([^"]+)"/)?.[1]);
    if (!design.test(title) || !attrs.includes('data-job-id="'+id+'"')) continue;
    if (++reads > 3) break;
    const path = '/jobs/'+id, url = jRecruit+path;
    const html = await read(url);
    const post = metadata(html);
    if (!post?.validThrough || post.hiringOrganization?.name !== 'Agensi Pekerjaan J-Recruit Sdn Bhd' ||
        post.hiringOrganization.sameAs !== 'https://www.j-recruit.com/' || plain(post.title) !== title ||
        post.jobLocationType !== 'TELECOMMUTE' || !applicationLink(html,'..'+path+'/apply')) continue;
    const required = post.applicantLocationRequirements;
    if (required?.['@type'] !== 'Country' || !plain(required.name)) continue;
    jobs.push({title,company:'J-Recruit Recruitment Agency',url,applyUrl:url+'/apply',
      description:plain(post.description),location:join('Remote',required.name)});
  }
  return jobs;
}

async function manatalBoard(read) {
  const {results} = await read(axiom+'/api/v1.0/c/axiom-recruit/jobs/?page_size=50&page=1&search=designer&ordering=-is_pinned_in_career_page,-last_published_at','json');
  if (!Array.isArray(results)) return [];
  const jobs = [];
  for (const row of results.filter(r=>design.test(string(r?.position_name))).slice(0,3)) {
    const title = plain(row.position_name), description = plain(row.description);
    if (!/^[A-Z0-9]{8}$/.test(string(row.hash)) || !valid(row.validThrough) || !description ||
        !/\bremote\b/i.test(title+' '+description)) continue;
    const path = '/axiom-recruit/job/'+row.hash, url = axiom+path;
    const html = await read(url);
    const post = metadata(html);
    if ((post && (post.hiringOrganization?.name !== 'Axiom Recruit' || plain(post.title)!==title)) ||
        plain(html.match(/<title>([^<]+)<\/title>/i)?.[1]) !== title+' - Axiom Recruit | Career Page' ||
        plain(html.match(/<h1\b[^>]*>([^<]+)<\/h1>/i)?.[1]) !== title ||
        !applicationLink(html,path+'/apply')) continue;
    jobs.push({title,company:'Axiom Recruit',url,applyUrl:url+'/apply',description,
      location:join('Remote',row.location_display || row.country)});
  }
  return jobs;
}

export async function employerOpenings(request=fetch) {
  const read = reader(request);
  const providers = [personio,recruitee,bamboo,manatalTenant,manatalBoard];
  const rows = (await Promise.all(providers.map(load=>load(read).catch(()=>[])))).flat();
  const unique = new Map();
  for (const row of rows) {
    if (!row.title || row.title.length > 250 || row.description.length < 80 || row.description.length > 50000) continue;
    const previous = unique.get(row.url);
    if (previous === undefined) unique.set(row.url,row);
    else if (JSON.stringify(previous) !== JSON.stringify(row)) unique.set(row.url,null);
  }
  return [...unique.values()].filter(Boolean);
}

// A reviewed email can wait for days. Never send it against a disappeared
// listing, changed recipient, revised instructions or changed geography.
// Only the fixed public recruitment index is read, never the input URL.
export async function currentEmailOpening(job, request=fetch) {
  if (!job?.url?.startsWith(jRecruit+'/jobs/') || job.id!=='employer:'+job.url.slice(8)) return false;
  const rows=await manatalTenant(reader(request)).catch(()=>[]);
  return rows.length>0 && rows.filter(r=>r.url===job.url).length===1 &&
    rows.some(r=>['company','title','url','description','location'].every(k=>r[k]===job[k]));
}
