import {mkdir, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const ttl = 7 * 86400000;
const filename = /^[a-f0-9-]{36}\.json$/;

// Shared only by the approved extensions running under this OS account.
// No form values, browser IDs, referral parameters or profile data.
export async function receipts({action, url, id}, dir = join(homedir(), '.config/jobpilot/receipts')) {
  await mkdir(dir, {recursive:true, mode:0o700});
  if (action === 'save') {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password || target.href.length > 1024 ||
        !['jobs.ashbyhq.com','jobs.lever.co','job-boards.greenhouse.io','boards.greenhouse.io',
          'my.greenhouse.io','careers.firstam.com','talent.aquent.com'].includes(target.host)) return {ok:false};
    if (target.host === 'talent.aquent.com' &&
        !/^\/quick-apply\/\d+\/(?:start|submit|success|confirmation|thanks|thank-you)\/?$/.test(target.pathname)) return {ok:false};
    const param = target.host === 'careers.firstam.com' ? 'jobSeqNo' :
      target.pathname === '/embed/job_app' ? 'token' : null;
    const value = param && target.searchParams.get(param);
    target.search = target.hash = '';
    if (param && value && /^[\w-]+$/.test(value)) target.searchParams.set(param,value);
    const file = join(dir,randomUUID()+'.json');
    await writeFile(file+'.tmp', JSON.stringify({url:target.href,at:Date.now()}), {mode:0o600,flag:'wx'});
    await rename(file+'.tmp',file);
    return {ok:true};
  }
  if (action === 'ack' && typeof id === 'string' && filename.test(id)) {
    await rm(join(dir,id),{force:true});
    return {ok:true};
  }
  if (action !== 'list') return {ok:false};
  const items = [];
  for (const id of await readdir(dir)) {
    if (!filename.test(id)) continue;
    try {
      const {url,at} = JSON.parse(await readFile(join(dir,id),'utf8'));
      if (!Number.isFinite(at) || Date.now()-at > ttl) await rm(join(dir,id),{force:true});
      else items.push({id,url,at});
    } catch (error) {
      // Another profile may have acknowledged the record while listing.
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }
  return {items};
}
