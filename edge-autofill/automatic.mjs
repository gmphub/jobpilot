import {receipts} from './receipts.mjs';
import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {handleMessage} from './responder.ts';
import {mapAutomaticFields} from './field-mapping.mjs';

// Only the owner-configured, hash-pinned PDF is eligible for automatic use.
// Explicit employer decisions never transfer between postings.
export async function automatic(message) {
  if (message.receipt) return receipts(message.receipt);
  const settings = JSON.parse(await readFile(join(homedir(), '.config/jobpilot/automatic.json'), 'utf8'));
  const {site,job,file} = message;
  if (!settings.sites?.includes(site) || !job) return {error:'site-disabled'};
  const aquent = site === 'talent.aquent.com';
  if (aquent && (!/^\/quick-apply\/\d+\/(?:start|submit)\/?$/.test(job) ||
      (file && !message.application && !job.endsWith('/submit')))) return {error:'site-disabled'};
  const cv = await handleMessage({type:'cv.info'});
  if (!cv.ok || cv.sha256 !== settings.approvedHash) return {error:'cv-changed'};
  if (file) return handleMessage({type:'cv.request', approvalHash:settings.approvedHash});
  const identity = await handleMessage({type:'answers.request', ats:site.includes('ashby')?'ashby':site.includes('lever')?'lever':'greenhouse'});
  if (!identity.ok || !identity.fields.email || !identity.fields.name) return {error:'profile-incomplete'};
  if (aquent && !message.application && /\/start\/?$/.test(job)) return {ok:true,fields:{email:identity.fields.email}};
  return {ok:true, fields:mapAutomaticFields(identity.fields, settings, site, job), hash:cv.sha256};
}
