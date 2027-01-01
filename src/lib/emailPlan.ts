import type { AgentQuestion } from './agentTypes';
import { byEmailOnly, portfolioInstruction, subjectLine } from './emailApplication';
import { safeListingUrl } from './jobLinks';

type EmailJob = { id: string; title: string; company: string; url: string; description: string };
type EmailProfile = { name: string; email: string; portfolio: string };
export type EmailPlan =
  | { state: 'ready'; to: string; subject: string; body: string; attachCV: boolean; attachLetter?: boolean }
  | { state: 'review'; questions: AgentQuestion[]; reason: string }
  | { state: 'blocked'; reason: string };

const blocked = (reason: string): EmailPlan => ({ state: 'blocked', reason });
const header = /^\s*to\s*:|\b(?:cc|bcc|reply-to|from|sender|return-path|content-type|mime-version)\s*:|%(?:0a|0d)/im;
const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;
function plain(value: unknown, max = 800): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= max &&
    !unsafe.test(value) && !header.test(value);
}
function address(value: unknown): value is string {
  if (!plain(value, 254) || value.includes('..')) return false;
  const [local, domain, extra] = value.split('@');
  return extra === undefined && !!domain && local.length <= 64 && /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/i.test(local) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain);
}
function webLink(value: unknown): value is string {
  if (!plain(value, 1000) || /\s|\\/.test(value) || !safeListingUrl(value)) return false;
  const url = new URL(value);
  return !url.port && !/^(?:\d+\.)+\d+$|\.(?:local|internal|localhost)$/i.test(url.hostname);
}

// A board host, an arbitrary contact line or a lookalike domain cannot verify a mailbox.
function employerDomain(job: EmailJob, email: string) {
  const domain = email.split('@')[1].toLowerCase();
  const host = new URL(job.url).hostname.toLowerCase();
  // The tenant and recipient domain were separately verified. A board
  // footer, matching display name or similar tenant never establishes this.
  if (host === 'j-recruit.careers-page.com' && job.company === 'J-Recruit Recruitment Agency' &&
      /^\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(new URL(job.url).pathname) &&
      job.id === 'employer:'+job.url.slice(8)) return domain === 'j-recruit.com';
  const company = job.company.toLowerCase().replace(/\b(?:ltd|inc|llc|limited|corp)\.?$/,'').replace(/[^a-z0-9]/g,'');
  const [brand, ...suffix] = domain.split('.');
  const plausibleSuffix = suffix.length === 1 || /^(?:co|com|org|net)\.[a-z]{2}$/.test(suffix.join('.'));
  return company.length >= 2 && brand === company && plausibleSuffix &&
    (host === domain || host.endsWith('.' + domain));
}

const applicationInstruction = /\b(?:(?:send|submit|e-?mail) (?:your |a |the )?(?:cv|resume|résumé|application|these|answers|three short answers) (?:by |via )?(?:e-?mail )?to|apply (?:by|via) e-?mail(?: only)?(?: to)?|to apply,? (?:please )?e-?mail)\s*:?\s*$/i;

function recipient(job: EmailJob, text: string, facts: Record<string,unknown>, answers: Record<string,string>) {
  const supplied = facts.recipientJobId === job.id ? facts.vacancyRecipient : undefined;
  const reviewed = Object.hasOwn(answers,'email:recipient') ? answers['email:recipient'] : undefined;
  const matches = [...text.matchAll(/(?:^|[\s:])([^\s,;:<>@]+@[^\s,;:<>@]+)/g)];
  const emails = matches.map(m => m[1].replace(/[.!]$/,''));
  if (emails.length !== text.split('@').length - 1 || emails.some(e => !address(e)) ||
      new Set(emails).size > 1 || (supplied !== undefined && !address(supplied)) ||
      (reviewed !== undefined && !address(reviewed))) return { conflict: true };

  const actionable = matches.some(m => {
    const start = m.index! + m[0].length - m[1].length;
    return applicationInstruction.test(text.slice(Math.max(start - 90, 0), start));
  });
  const listed = actionable || portfolioInstruction.test(text) ? emails[0] : undefined;
  const approved = supplied ?? reviewed;
  if ((supplied && reviewed && supplied !== reviewed) || (listed && approved && listed !== approved)) return { conflict: true };
  const to = approved ?? (listed && employerDomain(job, listed) ? listed : undefined);
  if (to && /^(?:no[-_.]?reply|privacy|support|help|accommodations?|accessibility|dpo|abuse|unsubscribe)(?:[+._-]|@)/i.test(to)) {
    return { conflict: true };
  }
  return { to, listed };
}

// Only answer the supported three-part brief, in the requested units. A fourth
// question in the hiring process before the application instructions is unrelated.
function designBrief(text: string) {
  const marker = text.search(/\be-?mail (?:these|your answers) to\b/i);
  if (marker === -1) return false;
  const brief = text.slice(marker);
  return /\bportfolio\b/i.test(brief) && /\b(?:number|data|chart)[- ](?:heavy|dense) screen\b/i.test(brief) &&
    /\b(?:own (?:part|role)|contribution|did you (?:design|contribute))\b/i.test(brief) &&
    /\bproduct\b.{0,80}\b(?:charts?|numbers?)\b/i.test(brief) &&
    /\bdays (?:a|per) week\b[^?£]{0,100}(?:£|GBP)\s*1,?000(?: (?:a month|per month|monthly))?,? and (?:at |for )?(?:£|GBP)\s*2,?000 (?:a month|per month|monthly)\b/i.test(brief) &&
    !/\b(?:[4-9][.)] |fourth (?:answer|question)|per year|a year|annual(?:ly)?|tell us|list your|mention|state your|confirm your|explain why you)\b/i.test(brief) &&
    (brief.match(/\?/g)?.length ?? 0) <= 2;
}

const cvRequest = /\b(?:attach|send|submit|include|e-?mail) (?:your |a |an? updated )?(?:cv|resume|résumé)(?!\p{L})/iu;
const additionalRequests = /\b(?:cover(?:ing)? letter|salary expectations?|passport|references?|transcript|work permit|video (?:link|introduction)|please answer|copy in|copy to|blind copy|carbon copy|forward (?:to|this)|cc|bcc|no attachments?|without attachments?|no cv|no resume)\b/i;
const extraMaterials = /\b(?:attach|send|submit|provide|include|enclose|upload|share) (?!(?:your |a |an? updated )?(?:cv|resume|résumé)(?!\p{L})|money\b|the closest one you can share)/iu;

// Accept a short CV request only if every instruction following it is understood.
// Never repeat unknown instructions, suggested body text or arbitrary page content.
function cvOnly(text: string, subject?: string) {
  const start = text.search(cvRequest);
  if (start < 0 || /[?]|\b(?:portfolio|questions?|answers?|work samples?|motivation|availability|expected (?:salary|rate)|quoting)\b/i.test(text)) return false;
  let tail = text.slice(start).replace(cvRequest,'');
  if (subject) {
    const value = subject.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const quoted = '["“‘\\x27]?' + value + '["”’\\x27]?';
    tail = tail
      .replace(new RegExp('(?:with|use|using) '+quoted+' as (?:the |your )?(?:e-?mail )?subject(?: line)?','i'),'')
      .replace(new RegExp('(?:(?:with|use|using) )?(?:(?:the|your) )?subject(?: line)?[ :]*'+quoted,'i'),'');
  }
  tail = tail.replace(/^(?: (?:by|via) e-?mail)?(?: to)?\s*:?\s*(?:[\w.+-]+@[\w.-]+)?/i,'');
  return /^[\s.,]*$/.test(tail);
}

/** Prepare only a plain-text draft. The caller owns authorization, delivery and receipts. */
export function planEmail(job: EmailJob, profile: EmailProfile, facts: Record<string,unknown>,
    answers: Record<string,string>): EmailPlan {
  if (!job.id || !webLink(job.url) || !plain(job.title,120) || job.title.includes('@') || !plain(job.company,100) ||
      !plain(profile.name,100) || !address(profile.email)) return blocked('Check the listing and applicant profile.');
  const raw = job.description || '';
  const normalized = raw.replace(/\s+/g,' ').trim().replace(/ Originally posted on Himalayas$/i,'');
  // Only an explicit joint document request adds a letter. Other mentions of a
  // letter (for example a writing assignment) still require human review.
  const text = normalized.replace(/(\b(?:send|submit|e-?mail) (?:your |a )?(?:cv|résumé|resume)) and (?:a |your )?cover letter(?= (?:by |via )?(?:e-?mail )?to )/i,'$1');
  const letter = text !== normalized;
  if (!byEmailOnly(raw) || header.test(raw) || unsafe.test(text) || /\bmailto:|(?:\?|&)(?:cc|bcc|to)=/i.test(raw)) {
    return blocked('Verify the email instructions and the single application address.');
  }
  const subject = subjectLine(raw);
  if ((!subject && /\bsubject\b/i.test(raw)) || (subject && !plain(subject,90))) {
    return blocked('Check the exact email subject requested by the employer.');
  }

  const portfolioRequest = portfolioInstruction.exec(text);
  if (portfolioRequest && (subject || /[?]|\b(?:portfolio|questions?|answers?|availability|motivation)\b/i.test(
    text.slice(0, portfolioRequest.index)))) return blocked('Check the portfolio request.');
  const design = designBrief(text);
  const cv = cvRequest.test(text);
  if (cv === design || additionalRequests.test(text) || extraMaterials.test(text) || (cv && !portfolioRequest && !cvOnly(text,subject))) {
    return blocked('Check the employer’s requested materials and questions before composing an email.');
  }

  const { to, listed, conflict } = recipient(job, text, facts, answers);
  if (conflict || to?.toLowerCase() === profile.email.toLowerCase()) return blocked('Check the conflicting or unsafe recipient details.');
  const questions: AgentQuestion[] = [];
  function ask(key: string, label: string) {
    questions.push({id:'email:'+key,label,options:[]});
  }
  if (!to) ask('recipient',listed
    ? 'Verify this application address against the employer listing and type it to confirm '+listed
    : 'What exact email address does the employer specify for this vacancy? Check the original listing.');
  let message = 'I have attached my CV'+(letter ? ' and cover letter' : '')+' for your consideration.';
  if (portfolioRequest) {
    const link = profile.portfolio?.trim().split(/\s+/)[0];
    if (!webLink(link)) return blocked('Check the public portfolio link.');
    message += '\nMy portfolio is at '+link;
    if (facts.workCountry === 'Italy') message += '\nI am based in Italy and available for remote work.';
  }
  if (design) {
    function answer(key: string, label: string, valid: (value: string) => boolean, fallback: unknown = facts[key]) {
      const id = 'email:'+key;
      const value = Object.hasOwn(answers,id) ? answers[id] : fallback;
      if (plain(value) && valid(value.trim())) return value.trim();
      ask(key,label);
      return '';
    }
    const portfolio = answer('portfolio','What public portfolio link should I include?',webLink,profile.portfolio?.trim().split(/\s+/)[0]);
    const sample = answer('progressSampleUrl','Link to a public screen you designed with detailed numbers.',webLink);
    const contribution = answer('progressContribution','What did you personally design or build for that screen?',v => v.length > 10);
    const critique = answer('chartDesignExample','Name a product with strong chart design and explain one detail that works well.',v => v.length > 10);
    const days = (v: string) => /^\d(?:\.\d{1,2})?$/.test(v) && Number(v)>0 && Number(v)<=7;
    const low = answer('gbp1000Days','How many days per week can you offer for £1,000 per month? Enter a number.',days);
    const high = answer('gbp2000Days','How many days per week can you offer for £2,000 per month? Enter a number.',days);
    if (low && high && Number(high)<Number(low)) ask('gbp2000Days','Recheck the days per week at £2,000 per month. This is less time than your £1,000 offer.');
    const weekly = (v: string) => v+(Number(v)===1?' day':' days')+' a week';
    message = ['1. My portfolio is at '+portfolio+'\nMy work sample is at '+sample+'\n'+contribution,
      '2. '+critique, '3. I can offer '+weekly(low)+' at £1,000 per month and '+weekly(high)+' at £2,000 per month.'].join('\n\n');
  }
  if (!to || questions.length) return {state:'review',questions,reason:'Complete the email application details in Daily Review.'};
  const body = ['Hello,','I am applying for the '+job.title+' position at '+job.company+'.',message,
    'Best regards,\n'+profile.name].join('\n\n');
  return {state:'ready',to,subject:subject ?? 'Application – '+job.title,body,attachCV:cv,...(letter ? {attachLetter:true} : {})};
}
