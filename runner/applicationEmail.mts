import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { AgentFile } from '../src/lib/agentTypes';
import type { AgentTask } from '../src/lib/agentDesk';
import { planEmail, type EmailPlan } from '../src/lib/emailPlan';
import { loadConfirmedFacts, readPrivateJson } from './confirmedAnswers.mts';

type Sender = {email:string;clientId:string;clientSecret:string;refreshToken:string};
type Ready = Extract<EmailPlan,{state:'ready'}>;
type Gate = { guard(): Promise<void>; reserve(): Promise<void>; fetchLetter?(): Promise<{file: AgentFile}> };
const blocked = (reason:string) => ({state:'blocked' as const,reason});
const sha = (data:Buffer|string) => createHash('sha256').update(data).digest('hex');
const connect = 'Connect the application Gmail sender on the Mac and recheck this vacancy. No message was sent.';

function localSender(email:string) {
  const answers = process.env.JOBPILOT_ANSWER_FILE;
  const path = process.env.JOBPILOT_MAIL_FILE || (answers && join(dirname(answers),'application-gmail.json'));
  if (!path || !isAbsolute(path) || !process.getuid) return;
  try {
    const folder = dirname(path);
    const dir = lstatSync(folder);
    if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077)) return;
    const c = readPrivateJson(path) as Sender & {version:number};
    if (c?.version !== 1 || Object.keys(c).length !== 5 ||
        ![c.email,c.clientId,c.clientSecret,c.refreshToken].every(x => typeof x === 'string' && x && !/\s/.test(x)) ||
        c.email.toLowerCase() !== email.toLowerCase() || !c.clientId.endsWith('.apps.googleusercontent.com')) return;
    return {folder,credentials:c};
  } catch { return; }
}

async function verifiedToken(c:Sender) {
  const response = await fetch('https://oauth2.googleapis.com/token',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,
      refresh_token:c.refreshToken,grant_type:'refresh_token'})
  });
  if (!response.ok) return;
  const data = await response.json() as {access_token:string;token_type:string;scope:string};
  if (typeof data.access_token !== 'string' || !data.access_token || data.token_type !== 'Bearer' ||
      typeof data.scope !== 'string') return;
  const scopes = new Set(data.scope.split(/\s+/).map(s => s === 'https://www.googleapis.com/auth/userinfo.email' ? 'email' : s));
  if (scopes.size !== 3 || !['openid','email','https://www.googleapis.com/auth/gmail.send'].every(s => scopes.has(s))) return;
  const who = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
    headers:{Authorization:'Bearer '+data.access_token},redirect:'error',signal:AbortSignal.timeout(12000)
  });
  if (!who.ok) return;
  const identity = await who.json() as {email:string;email_verified:boolean};
  if (identity.email_verified === true && identity.email.toLowerCase() === c.email.toLowerCase()) return data.access_token;
}

// Short encoded words keep UTF-8 characters intact across folded headers.
function encoded(value:string) {
  const words:string[] = [];
  let word = '';
  for (const char of value) {
    if (Buffer.byteLength(word+char) > 39) { words.push(word); word = ''; }
    word += char;
  }
  words.push(word);
  return words.map(w => '=?UTF-8?B?'+Buffer.from(w).toString('base64')+'?=').join('\r\n ');
}
const lines = (data:Buffer) => data.toString('base64').match(/.{1,76}/g)!.join('\r\n');
function mime(task:AgentTask, plan:Ready, letter?:AgentFile) {
  const {profile,cv} = task.materials;
  const headers = ['From: '+encoded(profile.name)+' <'+profile.email+'>','To: '+plan.to,
    'Subject: '+encoded(plan.subject),'Date: '+new Date().toUTCString(),'MIME-Version: 1.0'];
  const text = ['Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
    lines(Buffer.from(plan.body.replace(/\r?\n/g,'\r\n')))];
  if (!plan.attachCV) return [...headers,...text,''].join('\r\n');
  if (plan.attachLetter && !letter) return;
  const boundary = 'jobpilot-'+randomBytes(18).toString('hex');
  const parts = [...headers,'Content-Type: multipart/mixed; boundary="'+boundary+'"','','--'+boundary,...text];
  for (const [name,file] of [['CV.pdf',cv],['CoverLetter.pdf',letter]] as const) {
    if (!file) continue;
    const bytes = Buffer.from(file.base64,'base64');
    if (bytes.length > 10*1024*1024 || bytes.subarray(0,5).toString() !== '%PDF-' || sha(bytes) !== file.sha256) return;
    parts.push('--'+boundary,'Content-Type: application/pdf; name="'+name+'"',
      'Content-Disposition: attachment; filename="'+name+'"','Content-Transfer-Encoding: base64','',
      lines(bytes));
  }
  return [...parts,'--'+boundary+'--',''].join('\r\n');
}

// Only process the exact job bound to the active, authenticated queue claim.
// No credentials, address, body or provider response are returned to the browser.
export async function runEmailApplication(task:AgentTask, gate:Gate) {
  const {email:job,materials:m} = task;
  if (!job || job.id !== m.jobId || job.url !== task.url || job.title !== task.title || job.company !== task.company ||
      m.title !== task.title || m.company !== task.company) return blocked('The email vacancy changed.');
  const sender = m.profile.email;
  // A review answer belongs to this copy of these exact instructions. An
  // edit, redirect, or profile change must not silently authorize a recipient.
  const scope = sha(JSON.stringify([job.id,job.company,job.title,job.url,job.description,sender]))+':';
  const answers = Object.fromEntries(Object.entries(task.answers)
    .filter(([id]) => id.startsWith(scope)).map(([id,value]) => [id.slice(scope.length),value]));
  const plan = planEmail(job,m.profile,loadConfirmedFacts(sender) ?? {},answers);
  if (plan.state === 'review') return {...plan, questions:plan.questions.map(q => ({...q,id:scope+q.id}))};
  if (plan.state !== 'ready') return plan;
  const config = localSender(sender);
  if (!config) return blocked(connect);
  const letter = plan.attachLetter ? await gate.fetchLetter?.().catch(() => undefined) : undefined;
  const message = mime(task,plan,letter?.file);
  if (!message) return blocked('Check the application PDF before sending.');
  await gate.guard();
  const token = await verifiedToken(config.credentials).catch(() => undefined);
  if (!token) return blocked(connect);
  await gate.guard();
  // Firestore protects a listing across hosts. A second board can assign the
  // same job a different URL. Hold repeat employer/title pairs for review too.
  const key = sha(JSON.stringify([sender,job.company,job.title].map(s =>
    s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,''))));
  try {
    writeFileSync(join(config.folder,'email-'+key+'.lock'),sha(task.key)+'\n',
      {flag:'wx',mode:0o600,flush:true});
  } catch {
    return blocked('Check for a previous email attempt and verify the private sender folder.');
  }
  // From here on a lost acknowledgement must never result in an automatic retry.
  await gate.reserve();
  try {
    const result = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      redirect:'error',signal:AbortSignal.timeout(30000),
      body:JSON.stringify({raw:Buffer.from(message).toString('base64url')})
    });
    if (result.ok) {
      const sent = await result.json() as {id:string;labelIds:string[]};
      if (typeof sent.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(sent.id) &&
          Array.isArray(sent.labelIds) && sent.labelIds.includes('SENT'))
        return {state:'confirmed' as const,reason:'Gmail confirmed dispatch of the application.'};
    }
  } catch { /* No automatic retries, even for timeouts or invalid responses. */ }
  return {state:'uncertain' as const,reason:'Check Gmail Sent for this application before taking any further action.'};
}
