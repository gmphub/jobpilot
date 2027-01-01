import { currentEmailOpening } from '../scripts/direct-employers.mjs';
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import type { AgentFile } from '../src/lib/agentTypes';
import type { AgentTask } from '../src/lib/agentDesk';
import { planEmail, type EmailPlan } from '../src/lib/emailPlan';

// This module runs in both the Worker and the desktop runner. Send credentials
// stay with the caller, outside the browser and the application queue.
export type Sender = {version:1;email:string;clientId:string;clientSecret:string;refreshToken:string};
export type EmailGate = {guard():Promise<void>;reserve():Promise<void>;fetchLetter?():Promise<{file:AgentFile}>};
type Dispatch = {
  credentials?: Sender;
  facts: Record<string,unknown>;
  claim(key:string): Promise<boolean>;
};
type Ready = Extract<EmailPlan,{state:'ready'}>;
const blocked = (reason:string) => ({state:'blocked' as const,reason});
const sha = (data:Buffer|string) => createHash('sha256').update(data).digest('hex');
const connect = 'Check the application Gmail connection and recheck this vacancy. No message was sent.';

export function validSender(value:unknown,expected:string): value is Sender {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof expected !== 'string') return false;
  const c = value as Sender;
  return Object.keys(c).length === 5 && Object.hasOwn(c,'version') && c.version === 1 &&
    (['email','clientId','clientSecret','refreshToken'] as const).every(k =>
      Object.hasOwn(c,k) && typeof c[k] === 'string' && c[k].length > 0 && c[k].length <= 8192 &&
      !/[\s\p{Cc}\p{Cf}]/u.test(c[k])) &&
    c.email.length <= 254 && /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(c.email) &&
    c.email.toLowerCase() === expected.toLowerCase() && /^[a-z0-9_.-]+\.apps\.googleusercontent\.com$/i.test(c.clientId);
}

// Identical to the existing desktop lock, even if a different board changed
// the application URL. The reservation for the specific job is still required.
export function emailClaimKey(sender:string,company:string,title:string) {
  return sha(JSON.stringify([sender,company,title].map(s =>
    s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,''))));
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
  const scopes = new Set(data.scope.trim().split(/\s+/).map(s => s === 'https://www.googleapis.com/auth/userinfo.email' ? 'email' : s));
  if (scopes.size !== 3 || !['openid','email','https://www.googleapis.com/auth/gmail.send'].every(s => scopes.has(s))) return;
  const who = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
    headers:{Authorization:'Bearer '+data.access_token},redirect:'error',signal:AbortSignal.timeout(12000)
  });
  if (!who.ok) return;
  const identity = await who.json() as {email:string;email_verified:boolean};
  if (identity.email_verified === true && typeof identity.email === 'string' && identity.email.toLowerCase() === c.email.toLowerCase()) return data.access_token;
}

export async function verifySender(c:Sender):Promise<boolean> {
  return validSender(c,c?.email) && !!await verifiedToken({...c}).catch(() => undefined);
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
function mime(profile:{name:string;email:string}, plan:Ready, cv?:AgentFile, letter?:AgentFile) {
  const headers = ['From: '+encoded(profile.name)+' <'+profile.email+'>','To: '+plan.to,
    'Subject: '+encoded(plan.subject),'Date: '+new Date().toUTCString(),'MIME-Version: 1.0'];
  const text = ['Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
    lines(Buffer.from(plan.body.replace(/\r?\n/g,'\r\n')))];
  if (!plan.attachCV) return [...headers,...text,''].join('\r\n');
  if (!cv || (plan.attachLetter && !letter)) return;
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

async function send(token:string,message:string) {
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
        return 'confirmed';
    }
  } catch { /* No automatic retries, even for timeouts or invalid responses. */ }
  return 'uncertain';
}

// The one-time delivery check never accepts a recipient, custom content,
// attachments, or a job. Its claim is separate from application reservations.
export async function dispatchSelfTest(c:Sender,claim:()=>Promise<boolean>):Promise<'confirmed'|'blocked'|'uncertain'> {
  if (!validSender(c,c?.email)) return 'blocked';
  const sender = {...c};
  const token = await verifiedToken(sender).catch(() => undefined);
  if (!token) return 'blocked';
  const message = mime({name:'JobPilot',email:sender.email},{
    state:'ready',to:sender.email,subject:'JobPilot cloud delivery test JP-CLOUD-01',attachCV:false,
    body:'This is a JobPilot email test from Cloudflare. It was sent only to your own address. No employer was contacted and no application was submitted.'
  });
  if (!message) return 'blocked';
  try {
    if (await claim() !== true) return 'blocked';
  } catch { return 'blocked'; }
  return send(token,message);
}

// Only process the exact job bound to the active, authenticated queue claim.
// No credentials, address, body or provider response are returned to the browser.
export async function dispatchApplication(task:AgentTask, gate:EmailGate, config:Dispatch) {
  const {email:job,materials:m} = task;
  if (!job || job.id !== m.jobId || job.url !== task.url || job.title !== task.title || job.company !== task.company ||
      m.title !== task.title || m.company !== task.company) return blocked('The email vacancy changed.');
  const sender = m.profile.email;
  // A review answer belongs to this copy of these exact instructions. An
  // edit, redirect, or profile change must not silently authorize a recipient.
  const scope = sha(JSON.stringify([job.id,job.company,job.title,job.url,job.description,sender]))+':';
  const answers = Object.fromEntries(Object.entries(task.answers)
    .filter(([id]) => id.startsWith(scope)).map(([id,value]) => [id.slice(scope.length),value]));
  const plan = planEmail(job,m.profile,config.facts,answers);
  if (plan.state === 'review') return {...plan, questions:plan.questions.map(q => ({...q,id:scope+q.id}))};
  if (plan.state !== 'ready') return plan;
  if (job.id.startsWith('employer:') && !await currentEmailOpening(job))
    return blocked('Recheck the current employer listing and email instructions. No message was sent.');
  if (!validSender(config.credentials,sender)) return blocked(connect);
  const credentials = {...config.credentials};
  const letter = plan.attachLetter ? await gate.fetchLetter?.().catch(() => undefined) : undefined;
  const message = mime(m.profile,plan,m.cv,letter?.file);
  if (!message) return blocked('Check the application PDF before sending.');
  const key = emailClaimKey(sender,job.company,job.title);
  let token:string|undefined;
  try {
    await gate.guard();
    token = await verifiedToken(credentials).catch(() => undefined);
    if (!token) return blocked(connect);
    await gate.guard();
  } catch { throw Error('Email authorization could not be verified.'); }
  try {
    if (await config.claim(key) !== true) return blocked('Check for a previous email attempt for this role.');
  } catch {
    return blocked('Unable to verify the email reservation. No message was sent.');
  }
  // Never send unless the server has committed the reservation. Losing its
  // acknowledgement must not release the second, cross-board claim.
  try { await gate.reserve(); }
  catch { throw Error('Email reservation could not be verified.'); }
  return await send(token,message) === 'confirmed'
    ? {state:'confirmed' as const,reason:'Gmail confirmed dispatch of the application.'}
    : {state:'uncertain' as const,reason:'Check Gmail Sent for this application before taking any further action.'};
}
